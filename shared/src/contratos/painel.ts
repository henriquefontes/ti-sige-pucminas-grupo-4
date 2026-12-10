import { z } from 'zod';
import { DataISO, rota } from './comum';

/*
 * Painel inicial (partes 1 e 2). O módulo só lê as tabelas dos outros módulos.
 *
 * O que cada perfil vê (RF-PAI-04; ADMIN vê tudo):
 * - vendas do dia e gráfico: todos os perfis;
 * - lotes que vencem em até 60 dias: FARMACEUTICO e ATENDENTE;
 * - contas a pagar na semana: FINANCEIRO.
 * Bloco que o perfil não pode ver volta como `null` (não é omitido).
 */

// ---------- Resumo do dia (RF-PAI-01) ----------

export const ResumoPainel = z.object({
  /** Dia de referência, no fuso da loja. */
  data: DataISO,
  vendas: z
    .object({
      /** Soma do total das vendas finalizadas do dia (sem as canceladas). */
      totalCentavos: z.number().int(),
      quantidadeVendas: z.number().int(),
      ticketMedioCentavos: z.number().int(),
      /** Total do mesmo dia da semana anterior, para comparação. */
      totalSemanaAnteriorCentavos: z.number().int(),
      /** Variação percentual em relação à semana anterior; null se não houve venda nela. */
      variacaoPercentual: z.number().nullable(),
    })
    .nullable(),
  lotesVencendo: z
    .object({
      /** Lotes com saldo que vencem em até `diasAlertaValidade` (padrão 60). */
      quantidadeLotes: z.number().int(),
      /** Saldo × custo unitário desses lotes. */
      custoCentavos: z.number().int(),
      dias: z.number().int(),
    })
    .nullable(),
  contasPagarSemana: z
    .object({
      /** Contas a pagar abertas que vencem de hoje até hoje + 7 dias. */
      totalCentavos: z.number().int(),
      quantidade: z.number().int(),
      /** Contas a pagar abertas já vencidas. */
      atrasadas: z.number().int(),
    })
    .nullable(),
});
export type ResumoPainel = z.infer<typeof ResumoPainel>;

// ---------- Gráfico de vendas (RF-PAI-02) ----------

export const VendasPainelQuery = z.object({
  dias: z.coerce
    .number()
    .int()
    .refine((d) => d === 7 || d === 30, 'Use 7 ou 30 dias')
    .default(7),
});

export const SerieVendasPainel = z.object({
  dias: z.number().int(),
  totalCentavos: z.number().int(),
  /** Um ponto por dia, do mais antigo até hoje, incluindo dias sem venda (zero). */
  pontos: z.array(
    z.object({
      data: DataISO,
      totalCentavos: z.number().int(),
      quantidadeVendas: z.number().int(),
    }),
  ),
});
export type SerieVendasPainel = z.infer<typeof SerieVendasPainel>;

// ---------- Pendências (RF-PAI-03) ----------

/**
 * Tipos de pendência, a tela de destino e os perfis que a veem:
 * - SNGPC_INCONSISTENTE → /controlados (FARMACEUTICO)
 * - ABAIXO_MINIMO → /reposicao (FARMACEUTICO)
 * - LOTES_VENCENDO → /estoque (FARMACEUTICO, ATENDENTE)
 * - CONTAS_ATRASADAS → /financeiro (FINANCEIRO)
 */
export const TIPOS_PENDENCIA_PAINEL = [
  'SNGPC_INCONSISTENTE',
  'ABAIXO_MINIMO',
  'LOTES_VENCENDO',
  'CONTAS_ATRASADAS',
] as const;
export const TipoPendenciaPainel = z.enum(TIPOS_PENDENCIA_PAINEL);
export type TipoPendenciaPainel = z.infer<typeof TipoPendenciaPainel>;

export const PendenciaPainel = z.object({
  tipo: TipoPendenciaPainel,
  /** Ex.: "2 inconsistências no SNGPC". */
  titulo: z.string(),
  /** Ex.: "Losartana, Metformina e mais 3". */
  detalhe: z.string(),
  quantidade: z.number().int(),
  /** Caminho da tela que resolve a pendência. */
  caminho: z.string(),
  /** ALTA: vermelho (SNGPC, contas atrasadas); MEDIA: laranja. */
  gravidade: z.enum(['ALTA', 'MEDIA']),
});
export type PendenciaPainel = z.infer<typeof PendenciaPainel>;

// ---------- Rotas ----------

export const rotasPainel = {
  /** RF-PAI-01, RF-PAI-04 — todos os perfis (blocos filtrados pelo perfil) */
  resumo: rota({ metodo: 'GET', caminho: '/api/painel/resumo', resposta: ResumoPainel }),
  /** RF-PAI-02 — todos os perfis */
  vendas: rota({
    metodo: 'GET',
    caminho: '/api/painel/vendas',
    query: VendasPainelQuery,
    resposta: SerieVendasPainel,
  }),
  /** RF-PAI-03, RF-PAI-04 — só as pendências com quantidade > 0 e visíveis ao perfil */
  pendencias: rota({
    metodo: 'GET',
    caminho: '/api/painel/pendencias',
    resposta: z.array(PendenciaPainel),
  }),
};
