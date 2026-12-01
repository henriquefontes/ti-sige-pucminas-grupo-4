/**
 * Livro de movimentações de controlados e antimicrobianos (RF-EST-07, RF-EST-08, RNF-EST-02).
 * Funções usadas pelas rotas e pelos ouvintes de eventos do módulo.
 */
import type {
  Lote,
  MovimentoControlado as MovimentoDb,
  OrigemMovimentoControlado,
  Prisma,
  Produto,
  Receita,
  TipoMovimentoControlado,
} from '@prisma/client';
import {
  dataParaISO,
  type MovimentoControlado,
  type Sexo,
  type TipoReceita,
} from '@vitalis/shared';
import { prisma, type ClienteBanco } from '../../core';
import { ehControlado } from './comum';

export const INCLUIR_MOVIMENTO = {
  produto: true,
  lote: true,
  receita: true,
  correcoes: { select: { id: true } },
} satisfies Prisma.MovimentoControladoInclude;

export type MovimentoCompleto = MovimentoDb & {
  produto: Produto;
  lote: Lote | null;
  receita: Receita | null;
  correcoes: { id: number }[];
};

/** Dados de receita de um movimento: os da venda ou os informados numa correção. */
export interface DadosReceita {
  tipo: TipoReceita;
  numero?: string;
  prescritorNome?: string;
  crm?: string;
  uf?: string;
  dataEmissao?: string;
  pacienteNome?: string;
  pacienteIdade?: number | null;
  pacienteSexo?: Sexo | null;
}

export function tipoReceitaDoProduto(produto: Pick<Produto, 'tipoControle'>): TipoReceita {
  return produto.tipoControle === 'ANTIMICROBIANO' ? 'ANTIMICROBIANO' : 'CONTROLE_ESPECIAL';
}

export function receitaParaDados(receita: Receita): DadosReceita {
  return {
    tipo: receita.tipo,
    numero: receita.numero,
    prescritorNome: receita.prescritorNome,
    crm: receita.crm,
    uf: receita.uf,
    dataEmissao: dataParaISO(receita.dataEmissao),
    pacienteNome: receita.pacienteNome,
    pacienteIdade: receita.pacienteIdade,
    pacienteSexo: receita.pacienteSexo,
  };
}

/** Receita vigente do movimento: a informada na correção tem prioridade sobre a da venda. */
export function receitaEfetiva(
  m: Pick<MovimentoDb, 'receitaInformada'> & { receita: Receita | null },
): DadosReceita | null {
  const informada = m.receitaInformada as unknown as DadosReceita | null;
  if (informada) return informada;
  return m.receita ? receitaParaDados(m.receita) : null;
}

/**
 * RF-EST-08: verificações que não dependem do saldo histórico.
 * - Saída (dispensação) sem receita, com dados da receita ou do paciente ausentes.
 * - Lote inexistente ou diferente do estoque (número ou produto não conferem).
 */
export function inconsistenciasBasicas(
  m: { tipo: TipoMovimentoControlado; produtoId: number; loteNumero: string; lote: Lote | null },
  receita: DadosReceita | null,
): string[] {
  const motivos: string[] = [];
  if (!m.lote || m.lote.produtoId !== m.produtoId || m.lote.numero !== m.loteNumero) {
    motivos.push('Lote não encontrado no estoque');
  }
  if (m.tipo === 'SAIDA') {
    if (!receita) {
      motivos.push('Saída sem receita');
    } else {
      const faltaReceita = [
        receita.numero,
        receita.prescritorNome,
        receita.crm,
        receita.uf,
        receita.dataEmissao,
      ].some((v) => !v);
      if (faltaReceita) motivos.push('Dados da receita incompletos');
      const faltaPaciente =
        !receita.pacienteNome || receita.pacienteIdade == null || !receita.pacienteSexo;
      if (faltaPaciente) motivos.push('Dados do paciente ausentes');
    }
  }
  return motivos;
}

export interface NovoMovimento {
  produto: Pick<Produto, 'id' | 'tipoControle'>;
  lote: Lote;
  tipo: TipoMovimentoControlado;
  /** Positivo; em AJUSTE, com sinal (contado - sistema). */
  quantidade: number;
  origemTipo: OrigemMovimentoControlado;
  origemId: number | null;
  receita?: Receita | null;
  usuarioId: number | null;
  observacao?: string;
}

/**
 * RF-EST-07: escritura um movimento no livro, se o produto for controlado ou antimicrobiano.
 * O status inicial já reflete as inconsistências básicas (RF-EST-08).
 */
export async function escriturar(db: ClienteBanco, dados: NovoMovimento): Promise<void> {
  if (!ehControlado(dados.produto)) return;
  const receita = dados.receita ? receitaParaDados(dados.receita) : null;
  const inconsistencias = inconsistenciasBasicas(
    {
      tipo: dados.tipo,
      produtoId: dados.produto.id,
      loteNumero: dados.lote.numero,
      lote: dados.lote,
    },
    receita,
  );
  await db.movimentoControlado.create({
    data: {
      produtoId: dados.produto.id,
      loteId: dados.lote.id,
      loteNumero: dados.lote.numero,
      tipo: dados.tipo,
      quantidade: dados.quantidade,
      origemTipo: dados.origemTipo,
      origemId: dados.origemId,
      receitaId: dados.receita?.id ?? null,
      usuarioId: dados.usuarioId,
      observacao: dados.observacao,
      status: inconsistencias.length > 0 ? 'INCONSISTENTE' : 'OK',
      inconsistencias,
    },
  });
}

/** Efeito de um movimento no saldo do lote. */
export function efeitoNoSaldo(m: Pick<MovimentoDb, 'tipo' | 'quantidade'>): number {
  if (m.tipo === 'ENTRADA') return m.quantidade;
  if (m.tipo === 'AJUSTE') return m.quantidade;
  return -m.quantidade;
}

/** Converte para o formato da API, com a descrição da origem. */
export async function mapearMovimentos(
  movimentos: MovimentoCompleto[],
  db: ClienteBanco = prisma,
): Promise<MovimentoControlado[]> {
  const idsDe = (tipos: OrigemMovimentoControlado[]) => [
    ...new Set(
      movimentos
        .filter((m) => tipos.includes(m.origemTipo) && m.origemId != null)
        .map((m) => m.origemId as number),
    ),
  ];
  const [notas, vendas] = await Promise.all([
    db.notaEntrada.findMany({
      where: { id: { in: idsDe(['NOTA_ENTRADA']) } },
      select: { id: true, numero: true },
    }),
    db.venda.findMany({
      where: { id: { in: idsDe(['VENDA', 'CANCELAMENTO_VENDA']) } },
      select: { id: true, numero: true },
    }),
  ]);
  const numeroNota = new Map(notas.map((n) => [n.id, n.numero]));
  const numeroVenda = new Map(vendas.map((v) => [v.id, v.numero]));

  const descrever = (m: MovimentoCompleto): string => {
    const id = m.origemId ?? 0;
    switch (m.origemTipo) {
      case 'NOTA_ENTRADA':
        return `NF-e ${numeroNota.get(id) ?? id}`;
      case 'VENDA':
        return `Venda ${numeroVenda.get(id) ?? id}`;
      case 'CANCELAMENTO_VENDA':
        return `Cancelamento da venda ${numeroVenda.get(id) ?? id}`;
      case 'PERDA':
        return `Perda #${id}`;
      case 'INVENTARIO':
        return `Inventário #${id}`;
      case 'CORRECAO':
        return `Correção do movimento #${m.corrigeMovimentoId ?? id}`;
    }
  };

  return movimentos.map((m) => {
    const receita = receitaEfetiva(m);
    return {
      id: m.id,
      data: m.data.toISOString(),
      tipo: m.tipo,
      produtoId: m.produtoId,
      produtoNome: m.produto.nome,
      tipoControle: m.produto.tipoControle,
      listaPortaria344: m.produto.listaPortaria344,
      loteId: m.loteId,
      loteNumero: m.loteNumero,
      quantidade: m.quantidade,
      origemTipo: m.origemTipo,
      origemId: m.origemId,
      origemDescricao: descrever(m),
      receita: receita
        ? {
            id: m.receitaId ?? 0,
            tipo: receita.tipo,
            numero: receita.numero ?? '',
            prescritorNome: receita.prescritorNome ?? '',
            crm: receita.crm ?? '',
            uf: receita.uf ?? '',
            dataEmissao: receita.dataEmissao ?? '',
            pacienteNome: receita.pacienteNome ?? '',
            pacienteIdade: receita.pacienteIdade ?? null,
            pacienteSexo: receita.pacienteSexo ?? null,
          }
        : null,
      status: m.status,
      inconsistencias: Array.isArray(m.inconsistencias) ? (m.inconsistencias as string[]) : [],
      corrigeMovimentoId: m.corrigeMovimentoId,
      corrigidoPorId: m.correcoes[0]?.id ?? null,
      transmissaoId: m.transmissaoId,
      observacao: m.observacao,
    };
  });
}
