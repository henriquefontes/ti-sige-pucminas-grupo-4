/**
 * Histórico de exemplo (todos os dados são fictícios): 60 dias de vendas, NF-e de entrada,
 * livro de controlados já transmitido, perdas por vencimento e despesas pagas.
 * Dá dados ao painel, à reposição (giro e último fornecedor) e aos relatórios.
 *
 * Coerência com o estoque: o saldo dos lotes definido em seed.ts é o que sobrou depois deste
 * histórico. A quantidade de cada lote na NF-e de entrada = vendido + perdido + saldo atual.
 * As vendas seguem FEFO entre os lotes já recebidos e ainda não vencidos no dia da venda.
 *
 * Os efeitos de cada venda são os mesmos que os módulos gerariam: dinheiro e Pix entram no caixa,
 * cartão gera conta a receber (baixada se já venceu) e controlados/antimicrobianos têm receita e
 * movimento no livro. O sorteio usa semente fixa; só as vendas de hoje dependem da hora.
 */
import type {
  FormaPagamento,
  Fornecedor,
  Prisma,
  Sexo,
  TipoControle,
  Usuario,
} from '@prisma/client';
import {
  CHAVES_CONFIGURACAO,
  dataParaISO,
  diasEntre,
  intervaloDoDiaNaLoja,
  isoParaData,
  somarDias,
} from '@vitalis/shared';

type Tx = Prisma.TransactionClient;

export interface ContextoHistorico {
  hoje: string;
  admin: Usuario;
  farmaceutico: Usuario;
  atendente: Usuario;
  financeiro: Usuario;
  fornecedores: Fornecedor[];
}

/** Dias de histórico de vendas (de hoje − 60 até hoje). */
export const DIAS_HISTORICO = 60;

/** Unidades vendidas por dia, em média, pela primeira palavra do nome do produto. */
const GIRO: Record<string, number> = {
  Dipirona: 11.8,
  Novalgina: 1.0,
  Paracetamol: 4.5,
  Tylenol: 0.8,
  Ibuprofeno: 2.5,
  Losartana: 4.2,
  Metformina: 3.1,
  Glifage: 0.6,
  Omeprazol: 5.6,
  Sinvastatina: 1.5,
  Enalapril: 1.8,
  Hidroclorotiazida: 1.2,
  Atenolol: 0.9,
  Loratadina: 0.4,
  // Sem venda no período: a reposição não sugere compra (RF-REP-01).
  Dexclorfeniramina: 0,
  Nimesulida: 1.4,
  Buscopan: 0.7,
  Dorflex: 2.2,
  Neosaldina: 0.9,
  Soro: 2.8,
  Protetor: 0.5,
  Fralda: 1.9,
  Vitamina: 0.6,
  Amoxicilina: 2.4,
  Azitromicina: 0.8,
  Cefalexina: 0.5,
  Ciprofloxacino: 0.4,
  Clonazepam: 0.6,
  Sertralina: 0.8,
  Fluoxetina: 0.5,
};

/** Fator de movimento por dia da semana (domingo = 0). */
const FATOR_DIA_SEMANA = [0.6, 1.0, 0.95, 0.95, 1.05, 1.2, 1.25];

/** Lotes recebidos depois do início do histórico, de outro fornecedor (dias em relação a hoje). */
const LOTES_RECENTES: Record<string, number> = {
  PC5510: -25,
  SV8801: -22,
  AX9020: -20,
  SE1180: -18,
};
const EMISSAO_PADRAO = -75;

/**
 * Lotes antigos, já sem saldo, cujo resto venceu e foi descartado (RF-REL-03).
 * [produto, lote, validade (dias), unidades perdidas, custo unitário]
 */
const LOTES_DESCARTADOS: [string, string, number, number, number][] = [
  ['Dipirona', 'DP1980', -160, 24, 200],
  ['Ibuprofeno', 'IB3910', -128, 18, 620],
  ['Loratadina', 'LR2870', -98, 15, 400],
  ['Vitamina', 'VC0920', -70, 20, 600],
  ['Protetor', 'PS4410', -44, 4, 3000],
  ['Omeprazol', 'OM7101', -20, 12, 800],
  ['Nimesulida', 'NM6002', -8, 10, 290],
];

const PRESCRITORES = [
  ['Dra. Helena Duarte', '48211'],
  ['Dr. Paulo Mendes', '52930'],
  ['Dra. Carla Antunes', '39817'],
  ['Dr. Ricardo Lemos', '61204'],
] as const;
const PACIENTES = [
  'Joana Pereira',
  'Marcos Teixeira',
  'Luiza Fernandes',
  'Rafael Moreira',
  'Beatriz Campos',
  'Sérgio Almeida',
  'Patrícia Rocha',
  'Eduardo Lima',
];

// ---------- sorteio com semente fixa ----------

function criarSorteio(semente: number) {
  let a = semente >>> 0;
  const proximo = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    numero: proximo,
    inteiro: (min: number, max: number) => min + Math.floor(proximo() * (max - min + 1)),
    poisson(media: number) {
      if (media <= 0) return 0;
      const limite = Math.exp(-media);
      let k = 0;
      let p = 1;
      do {
        k++;
        p *= proximo();
      } while (p > limite);
      return k - 1;
    },
    escolher<T>(lista: readonly T[]): T {
      return lista[Math.floor(proximo() * lista.length)];
    },
  };
}

// ---------- tipos internos ----------

interface ProdutoHist {
  id: number;
  nome: string;
  chave: string;
  precoVendaCentavos: number;
  tipoControle: TipoControle;
  indice: number;
}

interface LoteHist {
  id: number;
  produto: ProdutoHist;
  numero: string;
  validadeDias: number;
  emissaoDias: number;
  custo: number;
  saldoAtual: number;
  perda: number;
  vendido: number;
  fornecedor: Fornecedor;
}

interface LinhaHist {
  lote: LoteHist;
  quantidade: number;
  cancelado: boolean;
}

interface VendaHist {
  dia: number;
  instante: Date;
  operador: Usuario;
  forma: FormaPagamento;
  linhas: LinhaHist[];
  cancelada: boolean;
  itemCancelado: boolean;
  /** Controlado ou antimicrobiano: uma linha, com receita. */
  controlada: boolean;
}

const controlado = (p: ProdutoHist) => p.tipoControle !== 'NENHUM';

/** Insere o histórico. Chamado dentro da transação do seed, depois dos dados básicos. */
export async function semearHistorico(tx: Tx, ctx: ContextoHistorico): Promise<void> {
  const { hoje, fornecedores } = ctx;
  const sorteio = criarSorteio(20261210);
  const dia = (d: number) => isoParaData(somarDias(hoje, d));
  /** Instante no fuso da loja: dia relativo a hoje + minutos desde a meia-noite. */
  const instante = (d: number, minutos: number) =>
    new Date(intervaloDoDiaNaLoja(somarDias(hoje, d)).inicio.getTime() + minutos * 60_000);

  // ---------- produtos e lotes ----------
  const produtosDb = await tx.produto.findMany({
    orderBy: { id: 'asc' },
    include: { lotes: true },
  });
  const produtos: ProdutoHist[] = produtosDb.map((p, indice) => ({
    id: p.id,
    nome: p.nome,
    chave: p.nome.split(' ')[0],
    precoVendaCentavos: p.precoVendaCentavos,
    tipoControle: p.tipoControle,
    indice,
  }));
  const porChave = new Map(produtos.map((p) => [p.chave, p]));
  const fornecedorBase = (p: ProdutoHist) => fornecedores[p.indice % fornecedores.length];
  const outroFornecedor = (p: ProdutoHist) => fornecedores[(p.indice + 1) % fornecedores.length];

  const lotes: LoteHist[] = [];
  for (const p of produtosDb) {
    const produto = produtos.find((x) => x.id === p.id)!;
    for (const l of p.lotes) {
      const recente = LOTES_RECENTES[l.numero];
      lotes.push({
        id: l.id,
        produto,
        numero: l.numero,
        validadeDias: diasEntre(hoje, dataParaISO(l.validade)),
        emissaoDias: recente ?? EMISSAO_PADRAO,
        custo: l.custoUnitarioCentavos,
        saldoAtual: l.quantidade,
        perda: 0,
        vendido: 0,
        fornecedor: recente === undefined ? fornecedorBase(produto) : outroFornecedor(produto),
      });
    }
  }
  for (const [chave, numero, validadeDias, perda, custo] of LOTES_DESCARTADOS) {
    const produto = porChave.get(chave)!;
    const emissaoDias = validadeDias - 240;
    const criado = await tx.lote.create({
      data: {
        produtoId: produto.id,
        numero,
        validade: dia(validadeDias),
        quantidade: 0,
        custoUnitarioCentavos: custo,
        criadoEm: instante(emissaoDias, 14 * 60),
      },
    });
    lotes.push({
      id: criado.id,
      produto,
      numero,
      validadeDias,
      emissaoDias,
      custo,
      saldoAtual: 0,
      perda,
      vendido: 0,
      fornecedor: fornecedorBase(produto),
    });
  }

  /** FEFO entre os lotes já recebidos e ainda válidos no dia. */
  const loteDoDia = (p: ProdutoHist, d: number) =>
    lotes
      .filter((l) => l.produto.id === p.id && l.emissaoDias <= d && l.validadeDias > d)
      .sort((a, b) => a.validadeDias - b.validadeDias)[0];

  // ---------- vendas ----------
  const vendas: VendaHist[] = [];
  const agora = new Date();
  const minutosAgora = Math.floor(
    (agora.getTime() - intervaloDoDiaNaLoja(hoje).inicio.getTime()) / 60_000,
  );
  const formaSorteada = (): FormaPagamento => {
    const x = sorteio.numero();
    return x < 0.18 ? 'DINHEIRO' : x < 0.55 ? 'PIX' : x < 0.75 ? 'CARTAO_DEBITO' : 'CARTAO_CREDITO';
  };

  for (let d = -DIAS_HISTORICO; d <= 0; d++) {
    const inicioMin = 8 * 60;
    const fimMin = d === 0 ? Math.min(20 * 60, minutosAgora - 5) : 20 * 60;
    if (fimMin <= inicioMin) continue;
    const fracao = (fimMin - inicioMin) / (12 * 60);
    const fator = FATOR_DIA_SEMANA[isoParaData(somarDias(hoje, d)).getUTCDay()] * fracao;
    const horario = () => instante(d, sorteio.inteiro(inicioMin, fimMin - 1));

    const livres: LinhaHist[] = [];
    for (const p of produtos) {
      let unidades = sorteio.poisson((GIRO[p.chave] ?? 0) * fator);
      while (unidades > 0) {
        const lote = loteDoDia(p, d);
        if (!lote) break;
        const qtd = p.precoVendaCentavos < 1500 && unidades > 1 && sorteio.numero() < 0.25 ? 2 : 1;
        unidades -= qtd;
        const linha = { lote, quantidade: qtd, cancelado: false };
        if (controlado(p)) {
          vendas.push({
            dia: d,
            instante: horario(),
            operador: ctx.farmaceutico,
            forma: formaSorteada(),
            linhas: [linha],
            cancelada: false,
            itemCancelado: false,
            controlada: true,
          });
        } else {
          livres.push(linha);
        }
      }
    }
    // Embaralha e agrupa as linhas livres em vendas de 1 a 3 itens.
    for (let i = livres.length - 1; i > 0; i--) {
      const j = Math.floor(sorteio.numero() * (i + 1));
      [livres[i], livres[j]] = [livres[j], livres[i]];
    }
    while (livres.length > 0) {
      const x = sorteio.numero();
      const tamanho = x < 0.5 ? 1 : x < 0.85 ? 2 : 3;
      const linhas = livres.splice(0, tamanho);
      // Junta linhas repetidas do mesmo lote.
      const unicas: LinhaHist[] = [];
      for (const l of linhas) {
        const igual = unicas.find((u) => u.lote === l.lote);
        if (igual) igual.quantidade += l.quantidade;
        else unicas.push(l);
      }
      const forma = formaSorteada();
      const dinheiroOuPix = forma === 'DINHEIRO' || forma === 'PIX';
      const cancelada = d < 0 && dinheiroOuPix && sorteio.numero() < 0.015;
      const itemCancelado = !cancelada && d < 0 && unicas.length > 1 && sorteio.numero() < 0.03;
      if (cancelada) unicas.forEach((l) => (l.cancelado = true));
      if (itemCancelado) unicas[unicas.length - 1].cancelado = true;
      vendas.push({
        dia: d,
        instante: horario(),
        operador: sorteio.numero() < 0.6 ? ctx.atendente : ctx.farmaceutico,
        forma,
        linhas: unicas,
        cancelada,
        itemCancelado,
        controlada: false,
      });
    }
  }
  vendas.sort((a, b) => a.instante.getTime() - b.instante.getTime());
  for (const v of vendas) {
    for (const l of v.linhas) if (!l.cancelado) l.lote.vendido += l.quantidade;
  }

  // ---------- NF-e de entrada (RF-EST-01) e contas a pagar (RF-FIN-02) ----------
  const grupos = new Map<string, LoteHist[]>();
  for (const l of lotes) {
    const chave = `${l.emissaoDias}|${l.fornecedor.id}`;
    grupos.set(chave, [...(grupos.get(chave) ?? []), l]);
  }
  const ordemGrupos = [...grupos.values()].sort((a, b) => a[0].emissaoDias - b[0].emissaoDias);
  let numeroNota = 70_100;
  const movimentosEntrada: { lote: LoteHist; quantidade: number; notaId: number; data: Date }[] =
    [];
  for (const grupo of ordemGrupos) {
    const { emissaoDias, fornecedor } = grupo[0];
    numeroNota += 37;
    const emissao = instante(emissaoDias, 10 * 60);
    const itens = grupo.map((l) => ({ lote: l, quantidade: l.saldoAtual + l.vendido + l.perda }));
    const valor = itens.reduce((s, i) => s + i.quantidade * i.lote.custo, 0);
    const aamm = dataParaISO(emissao).slice(2, 7).replace('-', '');
    const chave = `31${aamm}${fornecedor.cnpj}55001${String(numeroNota).padStart(9, '0')}1${String(
      numeroNota * 7,
    ).padStart(9, '0')}`.slice(0, 44);
    const nota = await tx.notaEntrada.create({
      data: {
        fornecedorId: fornecedor.id,
        numero: String(numeroNota),
        serie: '1',
        chave,
        emissao,
        valorTotalCentavos: valor,
        xmlOriginal: `<!-- NF-e de exemplo gerada pelo seed (nº ${numeroNota}) -->`,
        usuarioId: ctx.farmaceutico.id,
        criadoEm: emissao,
        itens: {
          create: itens.map((i) => ({
            produtoId: i.lote.produto.id,
            loteId: i.lote.id,
            quantidade: i.quantidade,
            custoUnitarioCentavos: i.lote.custo,
          })),
        },
      },
    });
    for (const i of itens) {
      await tx.lote.update({
        where: { id: i.lote.id },
        data: { notaEntradaId: nota.id, criadoEm: emissao },
      });
      if (controlado(i.lote.produto)) {
        movimentosEntrada.push({
          lote: i.lote,
          quantidade: i.quantidade,
          notaId: nota.id,
          data: emissao,
        });
      }
    }
    const vencimentoDias = emissaoDias + 30;
    const duplicata = await tx.duplicataNota.create({
      data: {
        notaId: nota.id,
        numero: '001',
        vencimento: dia(vencimentoDias),
        valorCentavos: valor,
      },
    });
    const paga = vencimentoDias < 0;
    const conta = await tx.contaPagar.create({
      data: {
        credor: fornecedor.nome,
        fornecedorId: fornecedor.id,
        origemTipo: 'NOTA_ENTRADA',
        origemId: nota.id,
        duplicataId: duplicata.id,
        descricao: `NF-e ${numeroNota} · parcela 001`,
        vencimento: dia(vencimentoDias),
        valorCentavos: valor,
        formaPagamento: 'BOLETO',
        status: paga ? 'PAGA' : 'ABERTA',
        pagaEm: paga ? instante(vencimentoDias, 12 * 60) : null,
        criadoPorId: ctx.farmaceutico.id,
        criadoEm: emissao,
      },
    });
    if (paga) {
      await tx.movimentoCaixa.create({
        data: {
          tipo: 'SAIDA',
          origemTipo: 'CONTA_PAGAR',
          origemId: conta.id,
          valorCentavos: valor,
          data: instante(vencimentoDias, 12 * 60),
          descricao: `Pagamento: NF-e ${numeroNota} · parcela 001`,
          usuarioId: ctx.financeiro.id,
        },
      });
    }
  }

  // ---------- perdas por vencimento (RF-EST-05) ----------
  await tx.perda.createMany({
    data: lotes
      .filter((l) => l.perda > 0)
      .map((l) => ({
        loteId: l.id,
        quantidade: l.perda,
        motivo: 'VENCIMENTO' as const,
        observacao: 'Lote vencido descartado',
        usuarioId: ctx.farmaceutico.id,
        criadoEm: instante(l.validadeDias + 1, 9 * 60),
      })),
  });

  // ---------- vendas no banco (ids e números explícitos, em ordem cronológica) ----------
  const ultimo = await tx.venda.aggregate({ _max: { id: true, numero: true } });
  const baseId = Math.max(ultimo._max.id ?? 0, ultimo._max.numero ?? 0);
  const registros = vendas.map((v, i) => {
    const ativos = v.linhas.filter((l) => !l.cancelado);
    const base = v.cancelada ? v.linhas : ativos;
    const subtotal = base.reduce((s, l) => s + l.quantidade * l.lote.produto.precoVendaCentavos, 0);
    const numero = baseId + i + 1;
    const criadoEm = new Date(v.instante.getTime() + (i % 1000));
    return { v, id: numero, numero, subtotal, criadoEm };
  });
  const motivoVenda = 'Cliente desistiu da compra';
  const motivoItem = 'Item registrado em duplicidade';
  await tx.venda.createMany({
    data: registros.map(({ v, id, numero, subtotal, criadoEm }) => ({
      id,
      numero,
      operadorId: v.operador.id,
      status: v.cancelada ? ('CANCELADA' as const) : ('FINALIZADA' as const),
      subtotalCentavos: subtotal,
      descontoCentavos: 0,
      totalCentavos: subtotal,
      formaPagamento: v.forma,
      chaveDocumentoFiscal: chaveFiscal(numero, criadoEm),
      criadoEm,
      canceladaEm: v.cancelada ? new Date(criadoEm.getTime() + 20 * 60_000) : null,
      motivoCancelamento: v.cancelada ? motivoVenda : null,
      canceladaPorId: v.cancelada ? ctx.farmaceutico.id : null,
    })),
  });
  // Mantém as sequências à frente dos ids usados.
  await tx.$executeRawUnsafe(
    `SELECT setval(pg_get_serial_sequence('"Venda"', 'id'), (SELECT MAX(id) FROM "Venda"))`,
  );
  await tx.$executeRawUnsafe(
    `SELECT setval(pg_get_serial_sequence('"Venda"', 'numero'), (SELECT MAX(numero) FROM "Venda"))`,
  );
  await tx.itemVenda.createMany({
    data: registros.flatMap(({ v, id, criadoEm }) =>
      v.linhas.map((l) => ({
        vendaId: id,
        produtoId: l.lote.produto.id,
        loteId: l.lote.id,
        quantidade: l.quantidade,
        precoUnitarioCentavos: l.lote.produto.precoVendaCentavos,
        subtotalCentavos: l.quantidade * l.lote.produto.precoVendaCentavos,
        cancelado: l.cancelado,
        motivoCancelamento: l.cancelado ? (v.cancelada ? motivoVenda : motivoItem) : null,
        canceladoEm: l.cancelado ? new Date(criadoEm.getTime() + 20 * 60_000) : null,
        canceladoPorId: l.cancelado ? ctx.farmaceutico.id : null,
      })),
    ),
  });

  // ---------- efeitos financeiros das vendas (como o módulo financeiro faria) ----------
  const prazoDebito = Number(
    (
      await tx.configuracao.findUnique({
        where: { chave: CHAVES_CONFIGURACAO.prazoCartaoDebitoDias },
      })
    )?.valor ?? '1',
  );
  const prazoCredito = Number(
    (
      await tx.configuracao.findUnique({
        where: { chave: CHAVES_CONFIGURACAO.prazoCartaoCreditoDias },
      })
    )?.valor ?? '30',
  );
  const emDinheiro = registros.filter(({ v }) => v.forma === 'DINHEIRO' || v.forma === 'PIX');
  const simples = emDinheiro.filter(({ v }) => !v.cancelada && !v.itemCancelado);
  await tx.movimentoCaixa.createMany({
    data: simples.map(({ v, id, numero, subtotal, criadoEm }) => ({
      tipo: 'ENTRADA' as const,
      origemTipo: 'VENDA' as const,
      origemId: id,
      valorCentavos: subtotal,
      formaPagamento: v.forma,
      data: criadoEm,
      descricao: `Venda ${numero}`,
      usuarioId: v.operador.id,
    })),
  });
  // Cancelamentos: entrada do valor original e saída de estorno (RNF-FIN-02).
  for (const { v, id, numero, subtotal, criadoEm } of emDinheiro) {
    if (!v.cancelada && !v.itemCancelado) continue;
    const original = v.linhas.reduce(
      (s, l) => s + l.quantidade * l.lote.produto.precoVendaCentavos,
      0,
    );
    const entrada = await tx.movimentoCaixa.create({
      data: {
        tipo: 'ENTRADA',
        origemTipo: 'VENDA',
        origemId: id,
        valorCentavos: original,
        formaPagamento: v.forma,
        data: criadoEm,
        descricao: `Venda ${numero}`,
        usuarioId: v.operador.id,
      },
    });
    await tx.movimentoCaixa.create({
      data: {
        tipo: 'SAIDA',
        origemTipo: 'CANCELAMENTO_VENDA',
        origemId: id,
        valorCentavos: v.cancelada ? original : original - subtotal,
        formaPagamento: v.forma,
        data: new Date(criadoEm.getTime() + 20 * 60_000),
        descricao: v.cancelada
          ? `Cancelamento da venda ${numero}`
          : `Cancelamento de item da venda ${numero}`,
        estornoDeId: entrada.id,
        usuarioId: ctx.farmaceutico.id,
      },
    });
  }
  const emCartao = registros.filter(
    ({ v }) => v.forma === 'CARTAO_DEBITO' || v.forma === 'CARTAO_CREDITO',
  );
  const contasCartao = await tx.contaReceber.createManyAndReturn({
    data: emCartao.map(({ v, id, numero, subtotal, criadoEm }) => {
      const credito = v.forma === 'CARTAO_CREDITO';
      const vencimentoDias = v.dia + (credito ? prazoCredito : prazoDebito);
      const recebida = vencimentoDias < 0;
      return {
        pagador: `Operadora de cartão (${credito ? 'crédito' : 'débito'})`,
        origemTipo: 'VENDA_CARTAO' as const,
        origemId: id,
        descricao: `Venda ${numero} · cartão de ${credito ? 'crédito' : 'débito'}`,
        vencimento: dia(vencimentoDias),
        valorCentavos: subtotal,
        status: recebida ? ('RECEBIDA' as const) : ('ABERTA' as const),
        recebidaEm: recebida ? instante(vencimentoDias, 12 * 60) : null,
        criadoEm,
      };
    }),
  });
  await tx.movimentoCaixa.createMany({
    data: contasCartao
      .filter((c) => c.status === 'RECEBIDA')
      .map((c) => ({
        tipo: 'ENTRADA' as const,
        origemTipo: 'CONTA_RECEBER' as const,
        origemId: c.id,
        valorCentavos: c.valorCentavos,
        data: c.recebidaEm!,
        descricao: `Recebimento: ${c.descricao}`,
        usuarioId: ctx.financeiro.id,
      })),
  });

  // ---------- receitas e livro de controlados (RF-VEN-04, RF-EST-07) ----------
  const controladas = registros.filter(({ v }) => v.controlada);
  // As duas últimas saídas ficam sem dados do paciente: inconsistências para o painel (RF-EST-08).
  const semPaciente = new Set(controladas.slice(-2).map((r) => r.id));
  const receitas = await tx.receita.createManyAndReturn({
    data: controladas.map(({ v, id }) => {
      const [prescritor, crm] = sorteio.escolher(PRESCRITORES);
      const incompleta = semPaciente.has(id);
      const produto = v.linhas[0].lote.produto;
      return {
        vendaId: id,
        tipo:
          produto.tipoControle === 'ANTIMICROBIANO'
            ? ('ANTIMICROBIANO' as const)
            : ('CONTROLE_ESPECIAL' as const),
        numero: `RX${String(id).padStart(6, '0')}`,
        prescritorNome: prescritor,
        crm,
        uf: 'MG',
        dataEmissao: dia(v.dia - sorteio.inteiro(0, 4)),
        pacienteNome: sorteio.escolher(PACIENTES),
        pacienteIdade: incompleta ? null : sorteio.inteiro(18, 82),
        pacienteSexo: incompleta ? null : (sorteio.escolher(['F', 'M']) as Sexo),
        criadoEm: v.instante,
      };
    }),
  });
  const receitaDaVenda = new Map(receitas.map((r) => [r.vendaId, r]));

  // Transmissões semanais já aceitas, até anteontem; ontem e hoje ficam pendentes.
  const primeiroDia = Math.min(EMISSAO_PADRAO, ...movimentosEntrada.map((m) => m.lote.emissaoDias));
  const janelas: { inicio: number; fim: number; id: number }[] = [];
  for (let fim = -2; fim - 6 >= primeiroDia - 6; fim -= 7) {
    janelas.unshift({ inicio: fim - 6, fim, id: 0 });
  }
  for (const j of janelas) {
    const inicio = somarDias(hoje, j.inicio);
    const fim = somarDias(hoje, j.fim);
    const t = await tx.transmissaoSngpc.create({
      data: {
        periodoInicio: isoParaData(inicio),
        periodoFim: isoParaData(fim),
        arquivoXml: `<!-- Arquivo de exemplo gerado pelo seed: período ${inicio} a ${fim} -->`,
        status: 'ACEITA',
        usuarioId: ctx.farmaceutico.id,
        criadoEm: instante(j.fim + 1, 9 * 60),
      },
    });
    j.id = t.id;
    await tx.transmissaoSngpc.update({
      where: { id: t.id },
      data: { protocolo: `SIM${fim.replace(/-/g, '')}${String(t.id).padStart(6, '0')}` },
    });
  }
  const transmissaoDoDia = (d: number) => janelas.find((j) => d >= j.inicio && d <= j.fim)?.id;

  await tx.movimentoControlado.createMany({
    data: [
      ...movimentosEntrada.map((m) => {
        const transmissaoId = transmissaoDoDia(m.lote.emissaoDias);
        return {
          produtoId: m.lote.produto.id,
          loteId: m.lote.id,
          loteNumero: m.lote.numero,
          tipo: 'ENTRADA' as const,
          quantidade: m.quantidade,
          data: m.data,
          origemTipo: 'NOTA_ENTRADA' as const,
          origemId: m.notaId,
          status: transmissaoId ? ('TRANSMITIDO' as const) : ('OK' as const),
          inconsistencias: [],
          transmissaoId: transmissaoId ?? null,
          usuarioId: ctx.farmaceutico.id,
          criadoEm: m.data,
        };
      }),
      ...controladas.map(({ v, id, criadoEm }) => {
        const linha = v.linhas[0];
        const incompleta = semPaciente.has(id);
        const transmissaoId = incompleta ? undefined : transmissaoDoDia(v.dia);
        return {
          produtoId: linha.lote.produto.id,
          loteId: linha.lote.id,
          loteNumero: linha.lote.numero,
          tipo: 'SAIDA' as const,
          quantidade: linha.quantidade,
          data: criadoEm,
          origemTipo: 'VENDA' as const,
          origemId: id,
          receitaId: receitaDaVenda.get(id)!.id,
          status: incompleta
            ? ('INCONSISTENTE' as const)
            : transmissaoId
              ? ('TRANSMITIDO' as const)
              : ('OK' as const),
          inconsistencias: incompleta ? ['Dados do paciente ausentes'] : [],
          transmissaoId: transmissaoId ?? null,
          usuarioId: v.operador.id,
          criadoEm,
        };
      }),
    ],
  });

  // ---------- despesas pagas (RF-REL-04) ----------
  const [ano, mes] = hoje.split('-').map(Number);
  const diaDoMes = (deslocamentoMes: number, d: number) => {
    const data = new Date(Date.UTC(ano, mes - 1 + deslocamentoMes, d));
    return data.toISOString().slice(0, 10);
  };
  const despesasMensais: [
    string,
    string,
    number,
    number,
    'TRANSFERENCIA' | 'DEBITO_AUTOMATICO' | 'BOLETO' | 'PIX',
  ][] = [
    ['Imobiliária Central', 'Aluguel · Loja Savassi', 5, 650_000, 'TRANSFERENCIA'],
    ['Folha de pagamento', 'Salários e encargos', 5, 560_000, 'TRANSFERENCIA'],
    ['Companhia de Energia', 'Conta de energia do mês', 10, 88_000, 'DEBITO_AUTOMATICO'],
    ['Conecta Telecom', 'Internet e telefone', 15, 18_990, 'BOLETO'],
    ['Escritório Contábil Exato', 'Honorários contábeis', 20, 120_000, 'PIX'],
  ];
  for (const deslocamento of [-2, -1, 0]) {
    for (const [credor, descricao, d, valorBase, forma] of despesasMensais) {
      // No mês atual, as demais contas já estão no seed básico.
      if (deslocamento === 0 && credor !== 'Folha de pagamento') continue;
      const data = diaDoMes(deslocamento, d);
      if (data >= hoje) continue;
      const valor = valorBase + (credor.startsWith('Companhia') ? deslocamento * 2_317 : 0);
      const pagaEm = new Date(`${data}T12:00:00-03:00`);
      const conta = await tx.contaPagar.create({
        data: {
          credor,
          descricao,
          vencimento: isoParaData(data),
          valorCentavos: valor,
          formaPagamento: forma,
          status: 'PAGA',
          pagaEm,
          criadoPorId: ctx.financeiro.id,
          criadoEm: new Date(pagaEm.getTime() - 10 * 86_400_000),
        },
      });
      await tx.movimentoCaixa.create({
        data: {
          tipo: 'SAIDA',
          origemTipo: 'CONTA_PAGAR',
          origemId: conta.id,
          valorCentavos: valor,
          data: pagaEm,
          descricao: `Pagamento: ${descricao}`,
          usuarioId: ctx.financeiro.id,
        },
      });
    }
  }

  // ---------- administrador antigo, desativado (RF-ADM-02) ----------
  await tx.usuario.create({
    data: {
      nome: 'Roberto Nunes',
      login: 'roberto.admin',
      senhaHash: ctx.admin.senhaHash,
      perfil: 'ADMIN',
      ativo: false,
      criadoEm: instante(-120, 9 * 60),
    },
  });
}

/** Chave fictícia de 44 dígitos, no mesmo formato da gerada pelo módulo de vendas. */
function chaveFiscal(numero: number, data: Date): string {
  const aamm = data.toISOString().slice(2, 7).replace('-', '');
  const base = `31${aamm}6789012300011665001${String(numero).padStart(9, '0')}1${String(
    (numero * 7919) % 100_000_000,
  ).padStart(8, '0')}`;
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += Number(base[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return base + (resto < 2 ? 0 : 11 - resto);
}
