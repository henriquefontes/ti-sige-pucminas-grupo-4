import { Router } from 'express';
import { XMLBuilder } from 'fast-xml-parser';
import type { Prisma, TransmissaoSngpc as TransmissaoDb, Usuario } from '@prisma/client';
import {
  CHAVES_CONFIGURACAO,
  dataParaISO,
  hojeNaLoja,
  intervaloDoDiaNaLoja,
  isoParaData,
  rotasEstoque,
  somarDias,
  type CorrecaoMovimentoEntrada,
  type PeriodoEntrada,
  type ResultadoValidacao,
  type StatusSngpc,
  type TransmissaoSngpc,
} from '@vitalis/shared';
import {
  ErroNaoEncontrado,
  ErroRegraNegocio,
  ErroValidacao,
  emTransacao,
  exigirPerfil,
  idParam,
  obterConfiguracao,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type ClienteBanco,
} from '../../core';
import {
  INCLUIR_MOVIMENTO,
  efeitoNoSaldo,
  inconsistenciasBasicas,
  mapearMovimentos,
  receitaEfetiva,
  tipoReceitaDoProduto,
  type DadosReceita,
  type MovimentoCompleto,
} from './livro';

export const routerControlados = Router();
const somenteFarmaceutico = exigirPerfil('FARMACEUTICO');

/** Intervalo UTC que cobre os dias inteiros [inicio, fim] no fuso da loja. */
function intervaloPeriodo(inicio: string, fim: string): Prisma.DateTimeFilter {
  return { gte: intervaloDoDiaNaLoja(inicio).inicio, lt: intervaloDoDiaNaLoja(fim).fim };
}

// RF-EST-07: livro de movimentações por período.
registrarRota(
  routerControlados,
  rotasEstoque.listarMovimentos,
  somenteFarmaceutico,
  async (req, res) => {
    const q = req.query as {
      inicio?: string;
      fim?: string;
      status?: 'OK' | 'INCONSISTENTE' | 'TRANSMITIDO';
    };
    const fim = q.fim ?? hojeNaLoja();
    const inicio = q.inicio ?? somarDias(fim, -30);
    const movimentos = await prisma.movimentoControlado.findMany({
      where: { data: intervaloPeriodo(inicio, fim), ...(q.status ? { status: q.status } : {}) },
      include: INCLUIR_MOVIMENTO,
      orderBy: [{ data: 'asc' }, { id: 'asc' }],
    });
    res.json(await mapearMovimentos(movimentos));
  },
);

/**
 * Saldo de cada lote imediatamente antes de cada movimento físico (que mexeu no estoque).
 * Reconstruído de trás para frente a partir do saldo atual do lote.
 */
async function saldosAntesDosMovimentos(
  db: ClienteBanco,
  loteIds: number[],
): Promise<Map<number, number>> {
  const saldos = new Map<number, number>();
  if (loteIds.length === 0) return saldos;
  const lotes = await db.lote.findMany({ where: { id: { in: loteIds } } });
  const fisicos = await db.movimentoControlado.findMany({
    where: { loteId: { in: loteIds }, origemTipo: { not: 'CORRECAO' } },
    orderBy: { id: 'desc' },
  });
  for (const lote of lotes) {
    let saldo = lote.quantidade;
    for (const m of fisicos.filter((f) => f.loteId === lote.id)) {
      saldo -= efeitoNoSaldo(m);
      saldos.set(m.id, saldo);
    }
  }
  return saldos;
}

/** Movimento original (físico) de uma cadeia de correções. */
async function movimentoRaiz(db: ClienteBanco, m: MovimentoCompleto) {
  let atual: { id: number; loteId: number | null; corrigeMovimentoId: number | null } = m;
  while (atual.corrigeMovimentoId) {
    const anterior = await db.movimentoControlado.findUnique({
      where: { id: atual.corrigeMovimentoId },
      select: { id: true, loteId: true, corrigeMovimentoId: true },
    });
    if (!anterior) break;
    atual = anterior;
  }
  return atual;
}

/**
 * RF-EST-08: verifica os movimentos vigentes (não corrigidos e não transmitidos) do período e
 * marca como INCONSISTENTE os que tiverem dados obrigatórios ausentes, lote diferente do estoque
 * ou quantidade maior que o saldo do lote. Só o status e os motivos mudam (RNF-EST-02).
 */
async function validarPeriodo(db: ClienteBanco, periodo: PeriodoEntrada) {
  const movimentos = await db.movimentoControlado.findMany({
    where: {
      data: intervaloPeriodo(periodo.inicio, periodo.fim),
      status: { not: 'TRANSMITIDO' },
      correcoes: { none: {} },
    },
    include: INCLUIR_MOVIMENTO,
    orderBy: [{ data: 'asc' }, { id: 'asc' }],
  });

  const raizes = new Map<number, { id: number; loteId: number | null }>();
  for (const m of movimentos) raizes.set(m.id, await movimentoRaiz(db, m));
  const loteIds = [
    ...new Set([...raizes.values()].map((r) => r.loteId).filter((id): id is number => id != null)),
  ];
  const saldoAntes = await saldosAntesDosMovimentos(db, loteIds);

  for (const m of movimentos) {
    const motivos = inconsistenciasBasicas(m, receitaEfetiva(m));
    if ((m.tipo === 'SAIDA' || m.tipo === 'PERDA') && m.lote) {
      const raiz = raizes.get(m.id);
      // Mesmo lote do movimento original: compara com o saldo daquele momento.
      // Lote trocado na correção: compara com o saldo atual do lote informado.
      const saldo = raiz && raiz.loteId === m.loteId ? saldoAntes.get(raiz.id) : m.lote.quantidade;
      if (saldo !== undefined && m.quantidade > saldo) {
        motivos.push(`Quantidade maior que o saldo do lote (${saldo})`);
      }
    }
    const status = motivos.length > 0 ? 'INCONSISTENTE' : 'OK';
    await db.movimentoControlado.update({
      where: { id: m.id },
      data: { status, inconsistencias: motivos },
    });
    m.status = status;
    m.inconsistencias = motivos;
  }
  return movimentos;
}

registrarRota(
  routerControlados,
  rotasEstoque.validarControlados,
  somenteFarmaceutico,
  async (req, res) => {
    const periodo = req.body as PeriodoEntrada;
    const movimentos = await emTransacao((tx) => validarPeriodo(tx, periodo));
    const resposta: ResultadoValidacao = {
      total: movimentos.length,
      inconsistentes: movimentos.filter((m) => m.status === 'INCONSISTENTE').length,
      movimentos: await mapearMovimentos(movimentos),
    };
    await registrarAuditoria({
      usuarioId: usuarioDe(req).id,
      acao: 'controlados.validar',
      entidade: 'MovimentoControlado',
      dados: { ...periodo, total: resposta.total, inconsistentes: resposta.inconsistentes },
    });
    res.json(resposta);
  },
);

// RNF-EST-02: a correção cria um novo movimento que aponta para o original, que fica intacto.
registrarRota(
  routerControlados,
  rotasEstoque.corrigirMovimento,
  somenteFarmaceutico,
  async (req, res) => {
    const id = idParam(req);
    const entrada = req.body as CorrecaoMovimentoEntrada;
    const usuario = usuarioDe(req);

    const novo = await emTransacao(async (tx) => {
      const original = await tx.movimentoControlado.findUnique({
        where: { id },
        include: INCLUIR_MOVIMENTO,
      });
      if (!original) throw new ErroNaoEncontrado('Movimento não encontrado');
      if (original.correcoes.length > 0) {
        throw new ErroRegraNegocio(
          `Este movimento já foi corrigido pelo movimento #${original.correcoes[0].id}. Corrija o mais recente.`,
        );
      }
      if (original.status === 'TRANSMITIDO') {
        throw new ErroRegraNegocio('Movimento já transmitido ao SNGPC não pode ser corrigido');
      }

      let lote = original.lote;
      if (entrada.loteId !== undefined) {
        lote = await tx.lote.findUnique({ where: { id: entrada.loteId } });
        if (!lote || lote.produtoId !== original.produtoId) {
          throw new ErroValidacao('O lote informado não pertence a este produto');
        }
      }

      let receitaInformada: DadosReceita | null = receitaEfetiva(original);
      if (entrada.receita) {
        receitaInformada = {
          ...(receitaInformada ?? { tipo: tipoReceitaDoProduto(original.produto) }),
          ...entrada.receita,
        };
      }

      const dados = {
        tipo: original.tipo,
        produtoId: original.produtoId,
        loteNumero: lote?.numero ?? original.loteNumero,
        lote,
      };
      const motivos = inconsistenciasBasicas(dados, receitaInformada);
      const criado = await tx.movimentoControlado.create({
        data: {
          produtoId: original.produtoId,
          loteId: lote?.id ?? null,
          loteNumero: dados.loteNumero,
          tipo: original.tipo,
          quantidade: entrada.quantidade ?? original.quantidade,
          // Mantém a data do fato para o movimento ficar no mesmo período.
          data: original.data,
          origemTipo: 'CORRECAO',
          origemId: original.id,
          receitaId: original.receitaId,
          receitaInformada: (receitaInformada ?? undefined) as Prisma.InputJsonValue | undefined,
          corrigeMovimentoId: original.id,
          observacao: entrada.justificativa,
          usuarioId: usuario.id,
          status: motivos.length > 0 ? 'INCONSISTENTE' : 'OK',
          inconsistencias: motivos,
        },
        include: INCLUIR_MOVIMENTO,
      });
      // RNF-GER-03
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'controlados.corrigir',
          entidade: 'MovimentoControlado',
          entidadeId: criado.id,
          dados: { corrige: original.id, justificativa: entrada.justificativa },
        },
        tx,
      );
      return criado;
    });
    const [mapeado] = await mapearMovimentos([novo]);
    res.status(201).json(mapeado);
  },
);

// ---------- Transmissão ao SNGPC (simulada) ----------

function mapearTransmissao(
  t: TransmissaoDb & { usuario: Pick<Usuario, 'nome'>; _count: { movimentos: number } },
): TransmissaoSngpc {
  return {
    id: t.id,
    periodoInicio: dataParaISO(t.periodoInicio),
    periodoFim: dataParaISO(t.periodoFim),
    protocolo: t.protocolo,
    status: t.status,
    totalMovimentos: t._count.movimentos,
    usuarioNome: t.usuario.nome,
    criadoEm: t.criadoEm.toISOString(),
  };
}

const INCLUIR_TRANSMISSAO = {
  usuario: { select: { nome: true } },
  _count: { select: { movimentos: true } },
} satisfies Prisma.TransmissaoSngpcInclude;

/**
 * RNF-EST-01 (simplificado): XML com a estrutura geral do leiaute da Anvisa
 * (cabeçalho com estabelecimento e período; corpo com entradas, saídas e perdas).
 */
function gerarXmlSngpc(
  periodo: PeriodoEntrada,
  nomeLoja: string,
  movimentos: Awaited<ReturnType<typeof mapearMovimentos>>,
): string {
  const medicamento = (m: (typeof movimentos)[number]) => ({
    registroMedicamento: m.produtoId,
    nomeMedicamento: m.produtoNome,
    classeTerapeutica: m.tipoControle === 'ANTIMICROBIANO' ? 'ANTIMICROBIANO' : 'CONTROLADO',
    listaPortaria344: m.listaPortaria344 ?? '',
    numeroLote: m.loteNumero,
    quantidade: Math.abs(m.quantidade),
  });
  const porTipo = (tipo: string) => movimentos.filter((m) => m.tipo === tipo);
  const documento = {
    '?xml': { '@_version': '1.0', '@_encoding': 'UTF-8' },
    mensagemSNGPC: {
      '@_simulado': 'true',
      cabecalho: {
        estabelecimento: nomeLoja,
        dataInicio: periodo.inicio,
        dataFim: periodo.fim,
        dataGeracao: new Date().toISOString(),
        totalMovimentos: movimentos.length,
      },
      corpo: {
        entradas: {
          entradaMedicamento: porTipo('ENTRADA').map((m) => ({
            data: m.data,
            origem: m.origemDescricao,
            medicamento: medicamento(m),
          })),
        },
        saidas: {
          saidaMedicamento: porTipo('SAIDA').map((m) => ({
            data: m.data,
            origem: m.origemDescricao,
            receita: m.receita
              ? {
                  tipo: m.receita.tipo,
                  numero: m.receita.numero,
                  dataPrescricao: m.receita.dataEmissao,
                  prescritor: {
                    nome: m.receita.prescritorNome,
                    crm: m.receita.crm,
                    uf: m.receita.uf,
                  },
                  paciente: {
                    nome: m.receita.pacienteNome,
                    idade: m.receita.pacienteIdade ?? '',
                    sexo: m.receita.pacienteSexo ?? '',
                  },
                }
              : '',
            medicamento: medicamento(m),
          })),
        },
        perdas: {
          perdaMedicamento: porTipo('PERDA').map((m) => ({
            data: m.data,
            origem: m.origemDescricao,
            medicamento: medicamento(m),
          })),
        },
        ajustes: {
          ajusteMedicamento: porTipo('AJUSTE').map((m) => ({
            data: m.data,
            origem: m.origemDescricao,
            diferenca: m.quantidade,
            medicamento: medicamento(m),
          })),
        },
      },
    },
  };
  return new XMLBuilder({ ignoreAttributes: false, format: true, suppressEmptyNode: true }).build(
    documento,
  );
}

// RF-EST-09 (simulado): recusa com inconsistências; gera o XML, guarda o protocolo e marca os
// movimentos como TRANSMITIDO.
registrarRota(routerControlados, rotasEstoque.transmitir, somenteFarmaceutico, async (req, res) => {
  const periodo = req.body as PeriodoEntrada;
  const usuario = usuarioDe(req);

  // A validação é gravada mesmo que a transmissão seja recusada, para a tela mostrar os motivos.
  const validados = await emTransacao((tx) => validarPeriodo(tx, periodo));
  const inconsistentes = validados.filter((m) => m.status === 'INCONSISTENTE');
  if (inconsistentes.length > 0) {
    throw new ErroRegraNegocio(
      `Há ${inconsistentes.length} movimento(s) inconsistente(s) no período. Corrija antes de transmitir.`,
      { movimentos: inconsistentes.map((m) => m.id) },
    );
  }

  const transmissao = await emTransacao(async (tx) => {
    const nomeLoja = await obterConfiguracao(CHAVES_CONFIGURACAO.nomeLoja, tx);
    const xml = gerarXmlSngpc(periodo, nomeLoja, await mapearMovimentos(validados, tx));
    const criada = await tx.transmissaoSngpc.create({
      data: {
        periodoInicio: isoParaData(periodo.inicio),
        periodoFim: isoParaData(periodo.fim),
        arquivoXml: xml,
        status: 'ACEITA',
        usuarioId: usuario.id,
      },
    });
    const protocolo = `SIM${periodo.fim.replace(/-/g, '')}${String(criada.id).padStart(6, '0')}`;
    await tx.movimentoControlado.updateMany({
      where: { id: { in: validados.map((m) => m.id) } },
      data: { status: 'TRANSMITIDO', transmissaoId: criada.id },
    });
    const final = await tx.transmissaoSngpc.update({
      where: { id: criada.id },
      data: { protocolo },
      include: INCLUIR_TRANSMISSAO,
    });
    await registrarAuditoria(
      {
        usuarioId: usuario.id,
        acao: 'sngpc.transmitir',
        entidade: 'TransmissaoSngpc',
        entidadeId: criada.id,
        dados: { ...periodo, protocolo, movimentos: validados.length },
      },
      tx,
    );
    return final;
  });
  res.status(201).json(mapearTransmissao(transmissao));
});

registrarRota(
  routerControlados,
  rotasEstoque.listarTransmissoes,
  somenteFarmaceutico,
  async (_req, res) => {
    const lista = await prisma.transmissaoSngpc.findMany({
      include: INCLUIR_TRANSMISSAO,
      orderBy: { id: 'desc' },
    });
    res.json(lista.map(mapearTransmissao));
  },
);

registrarRota(
  routerControlados,
  rotasEstoque.arquivoTransmissao,
  somenteFarmaceutico,
  async (req, res) => {
    const t = await prisma.transmissaoSngpc.findUnique({ where: { id: idParam(req) } });
    if (!t) throw new ErroNaoEncontrado('Transmissão não encontrada');
    res
      .type('application/xml')
      .attachment(`sngpc-${dataParaISO(t.periodoInicio)}-a-${dataParaISO(t.periodoFim)}.xml`)
      .send(t.arquivoXml);
  },
);

// Usado pelo cabeçalho de todas as telas (qualquer perfil).
registrarRota(routerControlados, rotasEstoque.statusSngpc, async (_req, res) => {
  const vigentes = { correcoes: { none: {} } } satisfies Prisma.MovimentoControladoWhereInput;
  const [inconsistencias, pendentesEnvio, ultima] = await Promise.all([
    prisma.movimentoControlado.count({ where: { ...vigentes, status: 'INCONSISTENTE' } }),
    prisma.movimentoControlado.count({ where: { ...vigentes, status: { not: 'TRANSMITIDO' } } }),
    prisma.transmissaoSngpc.findFirst({ where: { status: 'ACEITA' }, orderBy: { id: 'desc' } }),
  ]);
  const situacao: StatusSngpc['situacao'] =
    inconsistencias > 0 ? 'INCONSISTENTE' : pendentesEnvio > 0 ? 'PENDENTE' : 'EM_DIA';
  const rotulo =
    situacao === 'INCONSISTENTE'
      ? `SNGPC: ${inconsistencias} inconsistência(s)`
      : situacao === 'PENDENTE'
        ? `SNGPC: ${pendentesEnvio} a transmitir`
        : 'SNGPC em dia';
  const resposta: StatusSngpc = {
    situacao,
    rotulo,
    inconsistencias,
    pendentesEnvio,
    ultimaTransmissao: ultima
      ? {
          protocolo: ultima.protocolo,
          criadoEm: ultima.criadoEm.toISOString(),
          periodoFim: dataParaISO(ultima.periodoFim),
        }
      : null,
  };
  res.json(resposta);
});
