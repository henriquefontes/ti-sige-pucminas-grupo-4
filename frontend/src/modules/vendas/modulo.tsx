/**
 * Telas do registro de vendas (integrante 2): nova venda e vendas do dia.
 */
import type { ModuloFrontend } from '../../core/modulo';
import { TelaHistorico } from './TelaHistorico';
import { TelaVendas } from './TelaVendas';
import './vendas.css';

export default {
  rotas: [
    {
      caminho: '/vendas',
      elemento: <TelaVendas />,
      perfis: ['ATENDENTE', 'FARMACEUTICO'],
      titulo: 'Nova venda',
    },
    {
      caminho: '/vendas/historico',
      elemento: <TelaHistorico />,
      perfis: ['ATENDENTE', 'FARMACEUTICO'],
      titulo: 'Vendas do dia',
    },
  ],
} satisfies ModuloFrontend;
