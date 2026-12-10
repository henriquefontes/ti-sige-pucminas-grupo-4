import type { Prisma } from '@prisma/client';
import {
  CHAVES_CONFIGURACAO,
  dataParaISO,
  hojeNaLoja,
  somarDias,
  type ContaPagar,
  type ContaReceber,
  type SituacaoPrazo,
} from '@vitalis/shared';
import { exigirPerfil, obterConfiguracaoNumero, type ClienteBanco } from '../../core';

// Permissões: FINANCEIRO e ADMIN; o caixa diário também para ATENDENTE.
export const somenteFinanceiro = exigirPerfil('FINANCEIRO');
export const perfisCaixa = exigirPerfil('FINANCEIRO', 'ATENDENTE');

export interface ContextoPrazo {
  hoje: string;
  limite: string;
}

export async function contextoPrazo(db?: ClienteBanco): Promise<ContextoPrazo> {
  const hoje = hojeNaLoja();
  const dias = await obterConfiguracaoNumero(CHAVES_CONFIGURACAO.diasAlertaContas, db);
  return { hoje, limite: somarDias(hoje, dias) };
}

// RF-FIN-06: destaque das vencidas e das que vencem nos próximos dias (só contas abertas).
export function situacaoPrazo(
  vencimento: Date,
  aberta: boolean,
  ctx: ContextoPrazo,
): SituacaoPrazo | null {
  if (!aberta) return null;
  const v = dataParaISO(vencimento);
  if (v < ctx.hoje) return 'VENCIDA';
  if (v <= ctx.limite) return 'VENCE_EM_BREVE';
  return 'NO_PRAZO';
}

/** Data/hora da baixa: o dia informado (meio-dia no fuso da loja) ou agora. */
export function instanteDaBaixa(data?: string): Date {
  return data ? new Date(`${data}T12:00:00-03:00`) : new Date();
}

export const INCLUIR_CONTA_PAGAR = {
  duplicata: { include: { nota: { select: { numero: true } } } },
} satisfies Prisma.ContaPagarInclude;

export type ContaPagarCompleta = Prisma.ContaPagarGetPayload<{
  include: typeof INCLUIR_CONTA_PAGAR;
}>;

export function mapearContaPagar(c: ContaPagarCompleta, ctx: ContextoPrazo): ContaPagar {
  return {
    id: c.id,
    credor: c.credor,
    fornecedorId: c.fornecedorId,
    origemTipo: c.origemTipo,
    origemId: c.origemId,
    origemDescricao:
      c.origemTipo === 'NOTA_ENTRADA'
        ? c.duplicata
          ? `NF-e ${c.duplicata.nota.numero} · dup. ${c.duplicata.numero}`
          : `NF-e #${c.origemId}`
        : c.origemTipo === 'PEDIDO_COMPRA'
          ? `Previsão · pedido de compra #${c.origemId}`
          : 'Lançamento manual',
    descricao: c.descricao,
    vencimento: dataParaISO(c.vencimento),
    valorCentavos: c.valorCentavos,
    formaPagamento: c.formaPagamento,
    status: c.status,
    pagaEm: c.pagaEm?.toISOString() ?? null,
    estornoDeId: c.estornoDeId,
    // RNF-FIN-02: lançamento automático não pode ser excluído, só estornado.
    automatica: c.origemTipo !== 'MANUAL',
    situacaoPrazo: situacaoPrazo(c.vencimento, c.status === 'ABERTA', ctx),
    criadoEm: c.criadoEm.toISOString(),
  };
}

export const INCLUIR_CONTA_RECEBER = {
  itensFatura: { where: { estornadoEm: null }, select: { id: true } },
} satisfies Prisma.ContaReceberInclude;

export type ContaReceberCompleta = Prisma.ContaReceberGetPayload<{
  include: typeof INCLUIR_CONTA_RECEBER;
}>;

export async function mapearContasReceber(
  contas: ContaReceberCompleta[],
  ctx: ContextoPrazo,
  db: ClienteBanco,
): Promise<ContaReceber[]> {
  const vendaIds = contas
    .filter((c) => c.origemTipo === 'VENDA_CARTAO' && c.origemId)
    .map((c) => c.origemId as number);
  const vendas = await db.venda.findMany({
    where: { id: { in: vendaIds } },
    select: { id: true, numero: true },
  });
  const numero = new Map(vendas.map((v) => [v.id, v.numero]));
  return contas.map((c) => ({
    id: c.id,
    pagador: c.pagador,
    origemTipo: c.origemTipo,
    origemId: c.origemId,
    origemDescricao:
      c.origemTipo === 'VENDA_CARTAO'
        ? `Venda ${numero.get(c.origemId ?? 0) ?? c.origemId}`
        : c.origemTipo === 'FATURA_CONVENIO'
          ? `Fatura de convênio${c.periodoInicio && c.periodoFim ? ` · ${dataParaISO(c.periodoInicio)} a ${dataParaISO(c.periodoFim)}` : ''}`
          : 'Lançamento manual',
    convenioId: c.convenioId,
    descricao: c.descricao,
    vencimento: dataParaISO(c.vencimento),
    valorCentavos: c.valorCentavos,
    status: c.status,
    recebidaEm: c.recebidaEm?.toISOString() ?? null,
    estornoDeId: c.estornoDeId,
    automatica: c.origemTipo !== 'MANUAL',
    situacaoPrazo: situacaoPrazo(c.vencimento, c.status === 'ABERTA', ctx),
    quantidadeVendasFatura: c.origemTipo === 'FATURA_CONVENIO' ? c.itensFatura.length : null,
    criadoEm: c.criadoEm.toISOString(),
  }));
}

/** Filtro comum das listagens: status e intervalo de vencimento. */
export function filtroListagem(
  q: { status?: string; inicio?: string; fim?: string },
  statusValidos: readonly string[],
) {
  return {
    ...(q.status && statusValidos.includes(q.status) ? { status: q.status } : {}),
    ...(q.inicio || q.fim
      ? {
          vencimento: {
            ...(q.inicio ? { gte: new Date(`${q.inicio}T00:00:00Z`) } : {}),
            ...(q.fim ? { lte: new Date(`${q.fim}T00:00:00Z`) } : {}),
          },
        }
      : {}),
  };
}
