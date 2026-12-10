import {
  dataNoFusoLoja,
  hojeNaLoja,
  intervaloDoDiaNaLoja,
  ROTULOS_CATEGORIA_PRODUTO,
  type ClasseAbc,
  type CurvaAbc,
  type Dre,
  type PerdasVencimento,
  type VendasPorCategoria,
} from '@vitalis/shared';
import { ErroValidacao, prisma } from '../../core';

export interface Periodo {
  inicio: string;
  fim: string;
}

/** Período do relatório: sem datas, do primeiro dia do mês atual até hoje (RF-REL-05). */
export function resolverPeriodo(q: { inicio?: string; fim?: string }): Periodo {
  const hoje = hojeNaLoja();
  const inicio = q.inicio ?? `${hoje.slice(0, 8)}01`;
  const fim = q.fim ?? hoje;
  if (inicio > fim) throw new ErroValidacao('A data inicial deve ser anterior à final');
  return { inicio, fim };
}

/** Uma casa decimal, para percentuais. */
const umaCasa = (n: number) => Math.round(n * 10) / 10;
const percentual = (parte: number, total: number) =>
  total > 0 ? umaCasa((parte / total) * 100) : 0;

/**
 * Itens vendidos no período: só de vendas finalizadas e não cancelados.
 * O custo é o do lote de origem do item (RF-REL-04).
 */
async function itensVendidos({ inicio, fim }: Periodo) {
  return prisma.itemVenda.findMany({
    where: {
      cancelado: false,
      venda: {
        status: 'FINALIZADA',
        criadoEm: { gte: intervaloDoDiaNaLoja(inicio).inicio, lt: intervaloDoDiaNaLoja(fim).fim },
      },
    },
    select: {
      quantidade: true,
      subtotalCentavos: true,
      produtoId: true,
      produto: { select: { nome: true, categoria: true } },
      lote: { select: { custoUnitarioCentavos: true } },
    },
  });
}

// RF-REL-01: faturamento, custo e margem por categoria (linha de produto).
export async function vendasPorCategoria(periodo: Periodo): Promise<VendasPorCategoria> {
  const itens = await itensVendidos(periodo);
  const grupos = new Map<
    keyof typeof ROTULOS_CATEGORIA_PRODUTO,
    { quantidade: number; faturamento: number; custo: number }
  >();
  for (const i of itens) {
    const g = grupos.get(i.produto.categoria) ?? { quantidade: 0, faturamento: 0, custo: 0 };
    g.quantidade += i.quantidade;
    g.faturamento += i.subtotalCentavos;
    g.custo += i.quantidade * i.lote.custoUnitarioCentavos;
    grupos.set(i.produto.categoria, g);
  }
  const total = [...grupos.values()].reduce((s, g) => s + g.faturamento, 0);
  return {
    ...periodo,
    faturamentoCentavos: total,
    linhas: [...grupos]
      .map(([categoria, g]) => ({
        categoria,
        rotulo: ROTULOS_CATEGORIA_PRODUTO[categoria],
        quantidade: g.quantidade,
        faturamentoCentavos: g.faturamento,
        custoCentavos: g.custo,
        margemCentavos: g.faturamento - g.custo,
        margemPercentual: percentual(g.faturamento - g.custo, g.faturamento),
        participacaoPercentual: percentual(g.faturamento, total),
      }))
      .sort((a, b) => b.faturamentoCentavos - a.faturamentoCentavos),
  };
}

/**
 * RF-REL-02: classe pelo acumulado *antes* do produto: A enquanto < 80%, B enquanto < 95%, senão C.
 * O produto que cruza os 80% ainda é A.
 */
export function classeAbc(acumuladoAnterior: number, total: number): ClasseAbc {
  const fracao = total > 0 ? acumuladoAnterior / total : 0;
  return fracao < 0.8 ? 'A' : fracao < 0.95 ? 'B' : 'C';
}

export async function curvaAbc(periodo: Periodo): Promise<CurvaAbc> {
  const itens = await itensVendidos(periodo);
  const porProduto = new Map<number, { nome: string; quantidade: number; faturamento: number }>();
  for (const i of itens) {
    const p = porProduto.get(i.produtoId) ?? {
      nome: i.produto.nome,
      quantidade: 0,
      faturamento: 0,
    };
    p.quantidade += i.quantidade;
    p.faturamento += i.subtotalCentavos;
    porProduto.set(i.produtoId, p);
  }
  const ordenados = [...porProduto].sort(
    ([, a], [, b]) => b.faturamento - a.faturamento || a.nome.localeCompare(b.nome, 'pt-BR'),
  );
  const total = ordenados.reduce((s, [, p]) => s + p.faturamento, 0);
  let acumulado = 0;
  const linhas = ordenados.map(([produtoId, p], indice) => {
    const classe = classeAbc(acumulado, total);
    acumulado += p.faturamento;
    return {
      posicao: indice + 1,
      produtoId,
      produtoNome: p.nome,
      quantidade: p.quantidade,
      faturamentoCentavos: p.faturamento,
      participacaoPercentual: percentual(p.faturamento, total),
      acumuladoPercentual: percentual(acumulado, total),
      classe,
    };
  });
  const resumo = (['A', 'B', 'C'] as const).map((classe) => {
    const daClasse = linhas.filter((l) => l.classe === classe);
    const faturamento = daClasse.reduce((s, l) => s + l.faturamentoCentavos, 0);
    return {
      classe,
      produtos: daClasse.length,
      faturamentoCentavos: faturamento,
      participacaoPercentual: percentual(faturamento, total),
    };
  });
  return { ...periodo, faturamentoCentavos: total, linhas, resumo };
}

/** AAAA-MM de `deslocamento` meses antes do mês de hoje. */
function mesAnterior(hoje: string, deslocamento: number): string {
  const [ano, mes] = hoje.split('-').map(Number);
  const d = new Date(Date.UTC(ano, mes - 1 - deslocamento, 1));
  return d.toISOString().slice(0, 7);
}

// RF-REL-03: perdas por vencimento, pelo valor de custo do lote, mês a mês.
export async function perdasVencimento(meses: number): Promise<PerdasVencimento> {
  const hoje = hojeNaLoja();
  const lista = Array.from({ length: meses }, (_, i) => mesAnterior(hoje, i));
  const primeiro = `${lista[lista.length - 1]}-01`;
  const perdas = await prisma.perda.findMany({
    where: { motivo: 'VENCIMENTO', criadoEm: { gte: intervaloDoDiaNaLoja(primeiro).inicio } },
    select: { quantidade: true, criadoEm: true, lote: { select: { custoUnitarioCentavos: true } } },
  });
  const porMes = new Map(lista.map((m) => [m, { quantidade: 0, custoCentavos: 0 }]));
  for (const p of perdas) {
    const mes = porMes.get(dataNoFusoLoja(p.criadoEm).slice(0, 7));
    if (!mes) continue;
    mes.quantidade += p.quantidade;
    mes.custoCentavos += p.quantidade * p.lote.custoUnitarioCentavos;
  }
  const linhas = lista.map((mes) => ({ mes, ...porMes.get(mes)! }));
  return {
    meses,
    custoTotalCentavos: linhas.reduce((s, l) => s + l.custoCentavos, 0),
    linhas,
  };
}

/**
 * RF-REL-04: demonstrativo de resultado simplificado, em centavos.
 * Despesas = contas a pagar pagas no período, sem compras de mercadoria (notas, pedidos e contas
 * manuais de fornecedor), para não contar o custo duas vezes: ele já está no CMV.
 */
export async function dre(periodo: Periodo): Promise<Dre> {
  const intervalo = {
    gte: intervaloDoDiaNaLoja(periodo.inicio).inicio,
    lt: intervaloDoDiaNaLoja(periodo.fim).fim,
  };
  const [itens, descontos, despesas] = await Promise.all([
    itensVendidos(periodo),
    prisma.venda.aggregate({
      where: { status: 'FINALIZADA', criadoEm: intervalo },
      _sum: { descontoCentavos: true },
    }),
    prisma.contaPagar.groupBy({
      by: ['credor'],
      where: { status: 'PAGA', pagaEm: intervalo, origemTipo: 'MANUAL', fornecedorId: null },
      _sum: { valorCentavos: true },
    }),
  ]);
  const receitaBruta = itens.reduce((s, i) => s + i.subtotalCentavos, 0);
  const descontosCentavos = descontos._sum.descontoCentavos ?? 0;
  const cmv = itens.reduce((s, i) => s + i.quantidade * i.lote.custoUnitarioCentavos, 0);
  const linhasDespesa = despesas
    .map((d) => ({ credor: d.credor, valorCentavos: d._sum.valorCentavos ?? 0 }))
    .sort((a, b) => b.valorCentavos - a.valorCentavos);
  const totalDespesas = linhasDespesa.reduce((s, d) => s + d.valorCentavos, 0);
  const receitaLiquida = receitaBruta - descontosCentavos;
  return {
    ...periodo,
    receitaBrutaCentavos: receitaBruta,
    descontosCentavos,
    receitaLiquidaCentavos: receitaLiquida,
    cmvCentavos: cmv,
    lucroBrutoCentavos: receitaLiquida - cmv,
    despesasCentavos: totalDespesas,
    resultadoCentavos: receitaLiquida - cmv - totalDespesas,
    despesas: linhasDespesa,
  };
}
