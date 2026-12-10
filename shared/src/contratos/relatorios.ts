import { z } from 'zod';
import { CategoriaProduto } from '../enums';
import { DataISO, rota } from './comum';

/*
 * Relatórios gerenciais (partes 7 e 8).
 * Perfis: vendas por categoria, curva ABC e perdas — todos; demonstrativo de resultado —
 * FINANCEIRO e ADMIN (RNF-REL-02).
 *
 * Período: `inicio` e `fim` inclusivos, no fuso da loja. Sem período, vale do primeiro dia do
 * mês atual até hoje. Todos os valores em centavos.
 *
 * CSV (RF-REL-05): a mesma rota com `formato=csv` devolve `text/csv; charset=utf-8`, com BOM,
 * separador `;`, uma linha de cabeçalho e valores em reais com vírgula decimal (ex.: 1234,56).
 * No contrato, as variantes `...Csv` descrevem essa resposta; o backend registra só a rota JSON
 * e decide pelo `formato`.
 */

const Formato = z.enum(['json', 'csv']).default('json');

export const PeriodoQuery = z.object({
  inicio: DataISO.optional(),
  fim: DataISO.optional(),
  formato: Formato,
});

const Periodo = { inicio: DataISO, fim: DataISO };

// ---------- RF-REL-01: vendas por categoria ----------

export const VendasPorCategoria = z.object({
  ...Periodo,
  faturamentoCentavos: z.number().int(),
  linhas: z.array(
    z.object({
      categoria: CategoriaProduto,
      rotulo: z.string(),
      /** Unidades vendidas (itens não cancelados de vendas finalizadas). */
      quantidade: z.number().int(),
      /** Soma dos subtotais dos itens. */
      faturamentoCentavos: z.number().int(),
      /** Quantidade × custo unitário do lote de origem. */
      custoCentavos: z.number().int(),
      margemCentavos: z.number().int(),
      /** margem ÷ faturamento × 100, com uma casa. */
      margemPercentual: z.number(),
      /** faturamento da categoria ÷ faturamento total × 100, com uma casa. */
      participacaoPercentual: z.number(),
    }),
  ),
});
export type VendasPorCategoria = z.infer<typeof VendasPorCategoria>;

// ---------- RF-REL-02: curva ABC ----------

export const CLASSES_ABC = ['A', 'B', 'C'] as const;
export const ClasseAbc = z.enum(CLASSES_ABC);
export type ClasseAbc = z.infer<typeof ClasseAbc>;

/**
 * Produtos em ordem decrescente de faturamento. Classe pelo percentual acumulado *antes* de somar
 * o produto: A enquanto o acumulado anterior for < 80%, B enquanto for < 95%, depois C.
 * Assim o produto que cruza 80% ainda é A.
 */
export const CurvaAbc = z.object({
  ...Periodo,
  faturamentoCentavos: z.number().int(),
  linhas: z.array(
    z.object({
      posicao: z.number().int(),
      produtoId: z.number().int(),
      produtoNome: z.string(),
      quantidade: z.number().int(),
      faturamentoCentavos: z.number().int(),
      participacaoPercentual: z.number(),
      acumuladoPercentual: z.number(),
      classe: ClasseAbc,
    }),
  ),
  resumo: z.array(
    z.object({
      classe: ClasseAbc,
      produtos: z.number().int(),
      faturamentoCentavos: z.number().int(),
      participacaoPercentual: z.number(),
    }),
  ),
});
export type CurvaAbc = z.infer<typeof CurvaAbc>;

// ---------- RF-REL-03: perdas por vencimento ----------

export const PerdasQuery = z.object({
  meses: z.coerce.number().int().min(1).max(24).default(12),
  formato: Formato,
});

export const PerdasVencimento = z.object({
  meses: z.number().int(),
  custoTotalCentavos: z.number().int(),
  /** Um item por mês, do mais recente para o mais antigo, incluindo meses sem perda. */
  linhas: z.array(
    z.object({
      /** AAAA-MM */
      mes: z.string().regex(/^\d{4}-\d{2}$/),
      /** Unidades perdidas com motivo VENCIMENTO. */
      quantidade: z.number().int(),
      /** Quantidade × custo unitário do lote. */
      custoCentavos: z.number().int(),
    }),
  ),
});
export type PerdasVencimento = z.infer<typeof PerdasVencimento>;

// ---------- RF-REL-04: demonstrativo de resultado ----------

/**
 * - receita bruta: soma dos subtotais dos itens não cancelados de vendas finalizadas;
 * - descontos: soma do desconto dessas vendas;
 * - CMV: quantidade vendida × custo unitário do lote de origem;
 * - despesas: contas a pagar PAGAS no período (pela data de pagamento), sem compras de
 *   mercadoria: ficam fora as origens NOTA_ENTRADA e PEDIDO_COMPRA e as contas manuais ligadas
 *   a um fornecedor; contas estornadas não contam;
 * - resultado = receita bruta − descontos − CMV − despesas.
 */
export const Dre = z.object({
  ...Periodo,
  receitaBrutaCentavos: z.number().int(),
  descontosCentavos: z.number().int(),
  receitaLiquidaCentavos: z.number().int(),
  cmvCentavos: z.number().int(),
  lucroBrutoCentavos: z.number().int(),
  despesasCentavos: z.number().int(),
  resultadoCentavos: z.number().int(),
  /** Despesas agrupadas por credor, em ordem decrescente de valor. */
  despesas: z.array(z.object({ credor: z.string(), valorCentavos: z.number().int() })),
});
export type Dre = z.infer<typeof Dre>;

// ---------- Rotas ----------

const Csv = z.string();

export const rotasRelatorios = {
  /** RF-REL-01 */
  vendasPorCategoria: rota({
    metodo: 'GET',
    caminho: '/api/relatorios/vendas-por-categoria',
    query: PeriodoQuery,
    resposta: VendasPorCategoria,
  }),
  /** RF-REL-02 */
  curvaAbc: rota({
    metodo: 'GET',
    caminho: '/api/relatorios/curva-abc',
    query: PeriodoQuery,
    resposta: CurvaAbc,
  }),
  /** RF-REL-03 */
  perdasVencimento: rota({
    metodo: 'GET',
    caminho: '/api/relatorios/perdas-vencimento',
    query: PerdasQuery,
    resposta: PerdasVencimento,
  }),
  /** RF-REL-04, RNF-REL-02 — FINANCEIRO e ADMIN */
  dre: rota({
    metodo: 'GET',
    caminho: '/api/relatorios/dre',
    query: PeriodoQuery,
    resposta: Dre,
  }),
  /** RF-REL-05: variantes CSV (use `chamar(..., { query: { ..., formato: 'csv' } })`). */
  vendasPorCategoriaCsv: rota({
    metodo: 'GET',
    caminho: '/api/relatorios/vendas-por-categoria',
    query: PeriodoQuery,
    resposta: Csv,
    tipoResposta: 'text/csv',
  }),
  curvaAbcCsv: rota({
    metodo: 'GET',
    caminho: '/api/relatorios/curva-abc',
    query: PeriodoQuery,
    resposta: Csv,
    tipoResposta: 'text/csv',
  }),
  perdasVencimentoCsv: rota({
    metodo: 'GET',
    caminho: '/api/relatorios/perdas-vencimento',
    query: PerdasQuery,
    resposta: Csv,
    tipoResposta: 'text/csv',
  }),
  dreCsv: rota({
    metodo: 'GET',
    caminho: '/api/relatorios/dre',
    query: PeriodoQuery,
    resposta: Csv,
    tipoResposta: 'text/csv',
  }),
};
