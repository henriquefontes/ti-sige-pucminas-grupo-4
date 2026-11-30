/**
 * Módulo de registro de vendas (integrante 1).
 * Busca de produtos, prévia com desconto e exigência de receita, finalização em uma transação,
 * cancelamento de venda ou item e documento fiscal simulado.
 */
import { Router } from 'express';
import type { ModuloBackend } from '../../core';
import { routerCancelamento } from './cancelamento';
import { routerVendas } from './vendas';

const router = Router();
router.use(routerVendas, routerCancelamento);

export default { nome: 'vendas', router } satisfies ModuloBackend;
