/**
 * Relatórios gerenciais (integrante 7).
 * Vendas por categoria, curva ABC, perdas por vencimento e demonstrativo de resultado,
 * com filtro de período e exportação em CSV (RF-REL-01 a 05).
 */
import type { ModuloBackend } from '../../core';
import { routerRelatorios } from './rotas';

export default {
  nome: 'relatorios',
  router: routerRelatorios,
} satisfies ModuloBackend;
