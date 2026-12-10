/**
 * Reposição automática (integrante 5).
 * Giro, cobertura e sugestão de compra; pedidos por fornecedor com previsão em contas a pagar,
 * reconhecidos e estornados quando a NF-e chega (RF-REP-01 a 07, RNF-REP-01).
 */
import type { ModuloBackend } from '../../core';
import { aoRegistrarNota, routerReposicao } from './pedidos';

export default {
  nome: 'reposicao',
  router: routerReposicao,
  registrar(ctx) {
    // RF-REP-06: pedido recebido quando a NF-e do fornecedor é registrada.
    ctx.ouvir('nota.entrada.registrada', aoRegistrarNota);
  },
} satisfies ModuloBackend;
