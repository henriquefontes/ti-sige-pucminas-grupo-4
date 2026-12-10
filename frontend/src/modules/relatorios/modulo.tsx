/**
 * Relatórios gerenciais (integrante 8): quatro visões com período, gráfico, tabela e CSV.
 */
import type { ModuloFrontend } from '../../core/modulo';
import './relatorios.css';
import { TelaRelatorios } from './TelaRelatorios';

export default {
  // O demonstrativo de resultado aparece só para financeiro e administrador (RNF-REL-02).
  rotas: [
    {
      caminho: '/relatorios',
      elemento: <TelaRelatorios />,
      perfis: ['FARMACEUTICO', 'ATENDENTE', 'FINANCEIRO'],
    },
  ],
} satisfies ModuloFrontend;
