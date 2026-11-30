/**
 * Telas do módulo financeiro (integrante 8): contas e fluxo de caixa; caixa diário.
 */
import { rotasFinanceiro } from '@vitalis/shared';
import { chamar } from '../../core/api';
import type { ModuloFrontend } from '../../core/modulo';
import './financeiro.css';
import { TelaCaixa } from './TelaCaixa';
import { TelaFinanceiro } from './TelaFinanceiro';

export default {
  rotas: [
    { caminho: '/financeiro', elemento: <TelaFinanceiro />, perfis: ['FINANCEIRO'] },
    { caminho: '/caixa', elemento: <TelaCaixa />, perfis: ['FINANCEIRO', 'ATENDENTE'] },
  ],
  // Número vermelho no menu: contas vencidas (RF-FIN-06). Outros perfis recebem 403 e veem 0.
  pendencias: async () => {
    const alertas = await chamar(rotasFinanceiro.alertas).catch(() => null);
    return {
      '/financeiro': alertas ? alertas.vencidas.pagar.length + alertas.vencidas.receber.length : 0,
    };
  },
} satisfies ModuloFrontend;
