import {
  CHAVES_CONFIGURACAO,
  dataParaISO,
  diasEntre,
  hojeNaLoja,
  intervaloDoDiaNaLoja,
  isoParaData,
  somarDias,
  type SugestaoReposicao,
  type SugestoesReposicao,
} from '@vitalis/shared';
import { obterConfiguracaoNumero, prisma } from '../../core';

/** Janela do giro, em dias (RF-REP-01). */
export const JANELA_GIRO_DIAS = 30;
/** Prazo usado quando o produto nunca foi comprado (mesmo padrão do cadastro de fornecedor). */
export const PRAZO_PADRAO_DIAS = 7;

export interface LoteCalculo {
  quantidade: number;
  /** Dias de hoje até a validade (0 = vence hoje, ainda vendável). */
  diasParaVencer: number;
}

/**
 * RF-REP-02: saldo útil, simulando a venda FEFO no ritmo do giro.
 * Cada lote só conta com as unidades que serão vendidas até o dia da sua validade; o que sobraria
 * vencido não conta. Ex.: giro 2/dia, lote de 30 que vence em 4 dias → só 10 unidades úteis.
 */
export function saldoUtil(lotes: LoteCalculo[], giroDiario: number): number {
  const validos = lotes
    .filter((l) => l.quantidade > 0 && l.diasParaVencer >= 0)
    .sort((a, b) => a.diasParaVencer - b.diasParaVencer);
  if (giroDiario <= 0) return validos.reduce((s, l) => s + l.quantidade, 0);
  let vendidoAntes = 0;
  let util = 0;
  for (const lote of validos) {
    // Até o fim do dia da validade, o ritmo atual vende giro × (dias + 1) unidades no total.
    const limite = giroDiario * (lote.diasParaVencer + 1);
    const vendavel = Math.max(0, Math.min(lote.quantidade, Math.floor(limite - vendidoAntes)));
    util += vendavel;
    vendidoAntes += vendavel;
  }
  return util;
}

/**
 * RF-REP-01 a 03: giro, cobertura e quantidade sugerida de um produto.
 * Quantidade = giro × (prazo + segurança) − saldo útil, arredondada para cima, nunca negativa.
 * Sem venda no período, não há sugestão.
 */
export function calcularSugestao(
  vendidos30Dias: number,
  lotes: LoteCalculo[],
  prazoEntregaDias: number,
  diasSeguranca: number,
) {
  const giro = vendidos30Dias / JANELA_GIRO_DIAS; // RF-REP-01
  const saldoTotal = lotes
    .filter((l) => l.quantidade > 0 && l.diasParaVencer >= 0)
    .reduce((s, l) => s + l.quantidade, 0);
  const util = saldoUtil(lotes, giro); // RF-REP-02
  if (giro === 0) {
    return {
      giroDiario: 0,
      saldoTotal,
      saldoUtil: util,
      diasCobertura: null,
      quantidadeSugerida: 0,
    };
  }
  const necessario = giro * (prazoEntregaDias + diasSeguranca) - util; // RF-REP-03
  return {
    giroDiario: Math.round(giro * 100) / 100,
    saldoTotal,
    saldoUtil: util,
    diasCobertura: Math.floor(util / giro),
    // Tolerância de ponto flutuante antes do arredondamento para cima.
    quantidadeSugerida: Math.max(0, Math.ceil(necessario - 1e-9)),
  };
}

/** Unidades vendidas por produto nos últimos 30 dias (vendas finalizadas, itens não cancelados). */
export async function vendidosPorProduto(hoje = hojeNaLoja()): Promise<Map<number, number>> {
  const inicio = intervaloDoDiaNaLoja(somarDias(hoje, -(JANELA_GIRO_DIAS - 1))).inicio;
  const fim = intervaloDoDiaNaLoja(hoje).fim;
  const grupos = await prisma.itemVenda.groupBy({
    by: ['produtoId'],
    where: {
      cancelado: false,
      venda: { status: 'FINALIZADA', criadoEm: { gte: inicio, lt: fim } },
    },
    _sum: { quantidade: true },
  });
  return new Map(grupos.map((g) => [g.produtoId, g._sum.quantidade ?? 0]));
}

/**
 * RF-REP-04: último fornecedor de cada produto, pela NF-e de entrada mais recente,
 * e o custo unitário dessa entrada.
 */
export async function ultimaEntradaPorProduto() {
  const itens = await prisma.itemNotaEntrada.findMany({
    include: { nota: { include: { fornecedor: true } } },
    orderBy: [{ nota: { emissao: 'desc' } }, { id: 'desc' }],
  });
  const ultima = new Map<
    number,
    { fornecedor: { id: number; nome: string; prazoEntregaDias: number }; custo: number }
  >();
  for (const i of itens) {
    if (ultima.has(i.produtoId)) continue;
    const { id, nome, prazoEntregaDias } = i.nota.fornecedor;
    ultima.set(i.produtoId, {
      fornecedor: { id, nome, prazoEntregaDias },
      custo: i.custoUnitarioCentavos,
    });
  }
  return ultima;
}

/** Sugestões de reposição de todos os produtos ativos (RF-REP-01 a 04). */
export async function calcularSugestoes(
  opcoes: { busca?: string; somenteNecessarios?: boolean } = {},
): Promise<SugestoesReposicao> {
  const hoje = hojeNaLoja();
  const diasSeguranca = await obterConfiguracaoNumero(CHAVES_CONFIGURACAO.diasSegurancaReposicao);
  const busca = opcoes.busca?.trim();
  const [produtos, vendidos, entradas, emPedido] = await Promise.all([
    prisma.produto.findMany({
      where: {
        ativo: true,
        ...(busca
          ? {
              OR: [
                { nome: { contains: busca, mode: 'insensitive' as const } },
                { principioAtivo: { contains: busca, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      include: {
        lotes: {
          where: { quantidade: { gt: 0 }, validade: { gte: isoParaData(hoje) } },
          orderBy: { validade: 'desc' },
        },
      },
    }),
    vendidosPorProduto(hoje),
    ultimaEntradaPorProduto(),
    prisma.itemPedidoCompra.findMany({
      where: { pedido: { status: 'ABERTO' } },
      select: { produtoId: true },
    }),
  ]);
  const comPedido = new Set(emPedido.map((i) => i.produtoId));

  const itens: SugestaoReposicao[] = produtos.map((p) => {
    const entrada = entradas.get(p.id);
    const prazo = entrada?.fornecedor.prazoEntregaDias ?? PRAZO_PADRAO_DIAS;
    const vendidos30Dias = vendidos.get(p.id) ?? 0;
    const calculo = calcularSugestao(
      vendidos30Dias,
      p.lotes.map((l) => ({
        quantidade: l.quantidade,
        diasParaVencer: diasEntre(hoje, dataParaISO(l.validade)),
      })),
      prazo,
      diasSeguranca,
    );
    return {
      produtoId: p.id,
      produtoNome: p.nome,
      estoqueMinimo: p.estoqueMinimo,
      vendidos30Dias,
      ...calculo,
      prazoEntregaDias: prazo,
      diasSeguranca,
      fornecedor: entrada?.fornecedor ?? null,
      // Sem entrada registrada, usa o custo do lote mais recente.
      custoUnitarioCentavos: entrada?.custo ?? p.lotes[0]?.custoUnitarioCentavos ?? 0,
      emPedidoAberto: comPedido.has(p.id),
    };
  });

  const filtrados =
    opcoes.somenteNecessarios === false ? itens : itens.filter((i) => i.quantidadeSugerida > 0);
  // Menor cobertura primeiro; produtos sem giro no fim.
  filtrados.sort(
    (a, b) =>
      (a.diasCobertura ?? Number.MAX_SAFE_INTEGER) - (b.diasCobertura ?? Number.MAX_SAFE_INTEGER) ||
      a.produtoNome.localeCompare(b.produtoNome, 'pt-BR'),
  );
  return { janelaDias: JANELA_GIRO_DIAS, diasSeguranca, itens: filtrados };
}
