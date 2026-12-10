/**
 * Painel inicial (integrante 1).
 * Indicadores do dia, gráfico de vendas e pendências, conforme o perfil (RF-PAI-01 a 04).
 * O módulo só lê as tabelas dos outros módulos e não grava nada.
 */
import type { ModuloBackend } from '../../core';
import { routerPainel } from './rotas';

export default {
  nome: 'painel',
  router: routerPainel,
} satisfies ModuloBackend;
