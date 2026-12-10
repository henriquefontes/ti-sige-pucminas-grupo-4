import { z } from 'zod';
import { StatusContaPagar, StatusPedidoCompra } from '../enums';
import { DataHoraISO, DataISO, Id, rota, TextoObrigatorio } from './comum';

/*
 * Reposição automática (partes 5 e 6). Perfis: FARMACEUTICO e ADMIN.
 *
 * Regras do cálculo (RF-REP-01 a 03):
 * - giro diário = unidades vendidas (itens não cancelados de vendas finalizadas) nos últimos 30 dias ÷ 30;
 * - dias de cobertura = saldo útil ÷ giro;
 * - saldo útil = soma dos lotes com validade posterior à data em que o saldo acabaria no ritmo atual;
 * - quantidade sugerida = giro × (prazo de entrega + dias de segurança) − saldo útil,
 *   arredondada para cima e nunca negativa;
 * - produto sem venda no período não recebe sugestão (quantidade sugerida 0).
 */

// ---------- Sugestões ----------

/** Aceita "true"/"false" na query (z.coerce.boolean trataria "false" como verdadeiro). */
const BooleanoQuery = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

export const SugestoesQuery = z.object({
  busca: z.string().trim().optional(),
  /** Padrão: true (só produtos com quantidade sugerida > 0). */
  somenteNecessarios: BooleanoQuery,
});

export const FornecedorResumo = z.object({
  id: z.number().int(),
  nome: z.string(),
  prazoEntregaDias: z.number().int(),
});
export type FornecedorResumo = z.infer<typeof FornecedorResumo>;

export const SugestaoReposicao = z.object({
  produtoId: z.number().int(),
  produtoNome: z.string(),
  estoqueMinimo: z.number().int(),
  /** RF-REP-01: unidades vendidas nos últimos 30 dias. */
  vendidos30Dias: z.number().int(),
  /** RF-REP-01: vendidos30Dias ÷ 30, com duas casas. */
  giroDiario: z.number(),
  /** Soma de todos os lotes com saldo e não vencidos. */
  saldoTotal: z.number().int(),
  /** RF-REP-02: saldo que ainda estará válido quando for vendido. */
  saldoUtil: z.number().int(),
  /** RF-REP-02: saldo útil ÷ giro, arredondado para baixo; null sem giro. */
  diasCobertura: z.number().int().nullable(),
  /** RF-REP-03 */
  prazoEntregaDias: z.number().int(),
  diasSeguranca: z.number().int(),
  quantidadeSugerida: z.number().int(),
  /** RF-REP-04: último fornecedor que vendeu o produto (NF-e de entrada); null se nunca comprado. */
  fornecedor: FornecedorResumo.nullable(),
  /** Custo unitário da última entrada, usado na estimativa do pedido. */
  custoUnitarioCentavos: z.number().int(),
  /** Já existe pedido ABERTO com este produto (a tela pode avisar). */
  emPedidoAberto: z.boolean(),
});
export type SugestaoReposicao = z.infer<typeof SugestaoReposicao>;

export const SugestoesReposicao = z.object({
  /** Janela usada no giro (30). */
  janelaDias: z.number().int(),
  /** Configuração `diasSegurancaReposicao`. */
  diasSeguranca: z.number().int(),
  itens: z.array(SugestaoReposicao),
});
export type SugestoesReposicao = z.infer<typeof SugestoesReposicao>;

// ---------- Pedidos de compra ----------

export const GerarPedidosEntrada = z.object({
  /** RF-REP-05: itens selecionados, com a quantidade ajustada. Um pedido por fornecedor. */
  itens: z
    .array(
      z.object({
        produtoId: Id,
        fornecedorId: Id,
        quantidade: z.number().int().positive('Quantidade deve ser maior que zero'),
        /** Quantidade que o sistema sugeriu (guardada para comparação). */
        quantidadeSugerida: z.number().int().min(0),
      }),
    )
    .min(1, 'Selecione ao menos um item'),
});
export type GerarPedidosEntrada = z.input<typeof GerarPedidosEntrada>;

export const PrevisaoPedido = z.object({
  contaPagarId: z.number().int(),
  status: StatusContaPagar,
  vencimento: DataISO,
  valorCentavos: z.number().int(),
});

export const PedidoCompra = z.object({
  id: z.number().int(),
  numero: z.number().int(),
  fornecedor: FornecedorResumo,
  status: StatusPedidoCompra,
  valorEstimadoCentavos: z.number().int(),
  quantidadeItens: z.number().int(),
  quantidadeUnidades: z.number().int(),
  usuarioNome: z.string(),
  criadoEm: DataHoraISO,
  entregaPrevista: DataISO,
  recebidoEm: DataHoraISO.nullable(),
  notaEntradaId: z.number().int().nullable(),
  canceladoEm: DataHoraISO.nullable(),
  motivoCancelamento: z.string().nullable(),
  /** RF-REP-06: conta a pagar de origem PEDIDO_COMPRA (ESTORNADA depois de recebido ou cancelado). */
  previsao: PrevisaoPedido.nullable(),
});
export type PedidoCompra = z.infer<typeof PedidoCompra>;

export const ItemPedidoCompra = z.object({
  produtoId: z.number().int(),
  produtoNome: z.string(),
  quantidadeSugerida: z.number().int(),
  quantidadePedida: z.number().int(),
  custoEstimadoCentavos: z.number().int(),
  subtotalCentavos: z.number().int(),
});
export type ItemPedidoCompra = z.infer<typeof ItemPedidoCompra>;

export const PedidoCompraDetalhe = PedidoCompra.extend({ itens: z.array(ItemPedidoCompra) });
export type PedidoCompraDetalhe = z.infer<typeof PedidoCompraDetalhe>;

export const ListarPedidosQuery = z.object({ status: StatusPedidoCompra.optional() });

export const CancelarPedidoEntrada = z.object({
  motivo: TextoObrigatorio(3, 'Informe o motivo do cancelamento'),
});

// ---------- Rotas ----------

export const rotasReposicao = {
  /** RF-REP-01 a 04 */
  sugestoes: rota({
    metodo: 'GET',
    caminho: '/api/reposicao/sugestoes',
    query: SugestoesQuery,
    resposta: SugestoesReposicao,
  }),
  /**
   * RF-REP-05, RF-REP-06: um pedido por fornecedor e uma previsão em contas a pagar
   * (vencimento na entrega prevista), tudo numa transação.
   */
  gerarPedidos: rota({
    metodo: 'POST',
    caminho: '/api/reposicao/pedidos',
    corpo: GerarPedidosEntrada,
    resposta: z.array(PedidoCompra),
  }),
  /** RF-REP-07 */
  listarPedidos: rota({
    metodo: 'GET',
    caminho: '/api/reposicao/pedidos',
    query: ListarPedidosQuery,
    resposta: z.array(PedidoCompra),
  }),
  obterPedido: rota({
    metodo: 'GET',
    caminho: '/api/reposicao/pedidos/:id',
    resposta: PedidoCompraDetalhe,
  }),
  /** RF-REP-06, RNF-REP-01: só pedido ABERTO; a previsão é estornada, nada é apagado. */
  cancelarPedido: rota({
    metodo: 'POST',
    caminho: '/api/reposicao/pedidos/:id/cancelar',
    corpo: CancelarPedidoEntrada,
    resposta: PedidoCompraDetalhe,
  }),
};
