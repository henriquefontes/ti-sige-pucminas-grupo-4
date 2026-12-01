/**
 * Telas do atendimento ao cliente (integrante 4): clientes, convênios, disponibilidade e
 * Farmácia Popular.
 */
import type { ModuloFrontend } from '../../core/modulo';
import './atendimento.css';
import { TelaClientes } from './TelaClientes';
import { TelaConvenios } from './TelaConvenios';
import { TelaDisponibilidade } from './TelaDisponibilidade';
import { TelaFarmaciaPopular } from './TelaFarmaciaPopular';

export default {
  rotas: [
    { caminho: '/clientes', elemento: <TelaClientes />, perfis: ['ATENDENTE', 'FARMACEUTICO'] },
    {
      caminho: '/convenios',
      elemento: <TelaConvenios />,
      perfis: ['ATENDENTE', 'FARMACEUTICO', 'FINANCEIRO'],
    },
    {
      caminho: '/disponibilidade',
      elemento: <TelaDisponibilidade />,
      perfis: ['ATENDENTE', 'FARMACEUTICO'],
    },
    {
      caminho: '/farmacia-popular',
      elemento: <TelaFarmaciaPopular />,
      perfis: ['ATENDENTE', 'FARMACEUTICO'],
    },
  ],
} satisfies ModuloFrontend;
