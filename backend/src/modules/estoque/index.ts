/**
 * Módulo de estoque com controle (integrante 5).
 * Produtos e lotes, entrada por NF-e, alertas, perdas, inventário e livro de controlados (SNGPC).
 */
import { Router } from 'express';
import type { ModuloBackend } from '../../core';
import { routerControlados } from './controlados';
import { routerInventarios } from './inventarios';
import { routerNfe } from './nfe';
import { aoCancelarVenda, aoFinalizarVenda } from './ouvintes';
import { routerPerdas } from './perdas';
import { routerProdutos } from './produtos';

const router = Router();
router.use(routerProdutos, routerNfe, routerPerdas, routerInventarios, routerControlados);

export default {
  nome: 'estoque',
  router,
  registrar(ctx) {
    ctx.ouvir('venda.finalizada', aoFinalizarVenda);
    ctx.ouvir('venda.cancelada', aoCancelarVenda);
  },
} satisfies ModuloBackend;
