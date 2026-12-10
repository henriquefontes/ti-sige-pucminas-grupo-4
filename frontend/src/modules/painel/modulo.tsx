/**
 * Painel inicial (integrante 2): indicadores do dia, gráfico de vendas e pendências.
 */
import type { ModuloFrontend } from '../../core/modulo';
import './painel.css';
import { TelaPainel } from './TelaPainel';

export default {
  // RF-PAI-04: todos os perfis entram no painel; cada um vê só os blocos que pode acessar.
  rotas: [
    {
      caminho: '/',
      elemento: <TelaPainel />,
      perfis: ['FARMACEUTICO', 'ATENDENTE', 'FINANCEIRO'],
    },
  ],
} satisfies ModuloFrontend;
