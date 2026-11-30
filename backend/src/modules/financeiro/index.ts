/**
 * Módulo financeiro (integrante 7).
 * Contas a pagar e a receber, lançamentos automáticos (NF-e e vendas), estornos, indicadores,
 * fluxo de caixa semanal e caixa diário.
 */
import { Router } from 'express';
import type { ModuloBackend } from '../../core';
import { routerCaixa } from './caixa';
import { routerContas } from './contas';
import { routerIndicadores } from './indicadores';
import { aoCancelarVenda, aoFinalizarVenda, aoRegistrarNota } from './ouvintes';

const router = Router();
router.use(routerContas, routerIndicadores, routerCaixa);

export default {
  nome: 'financeiro',
  router,
  registrar(ctx) {
    ctx.ouvir('nota.entrada.registrada', aoRegistrarNota);
    ctx.ouvir('venda.finalizada', aoFinalizarVenda);
    ctx.ouvir('venda.cancelada', aoCancelarVenda);
  },
} satisfies ModuloBackend;
