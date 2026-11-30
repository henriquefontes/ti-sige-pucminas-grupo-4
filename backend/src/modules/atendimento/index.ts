/**
 * Módulo de atendimento ao cliente (integrante 3).
 * Clientes, convênios, disponibilidade, Farmácia Popular (simulado) e solicitações da LGPD.
 * Registra os ganchos `descontoVenda` (RF-ATD-05) e `mascararCpf` (RNF-ATD-01).
 */
import { Router } from 'express';
import type { ModuloBackend } from '../../core';
import { routerClientes } from './clientes';
import { mascararCpf } from './comum';
import { descontoDoConvenio, routerConvenios } from './convenios';
import { routerDisponibilidade } from './disponibilidade';
import { routerFarmaciaPopular } from './farmaciaPopular';
import { routerLgpd } from './lgpd';

const router = Router();
router.use(
  routerClientes,
  routerConvenios,
  routerDisponibilidade,
  routerFarmaciaPopular,
  routerLgpd,
);

export default {
  nome: 'atendimento',
  router,
  registrar(ctx) {
    ctx.registrarGancho('descontoVenda', descontoDoConvenio);
    ctx.registrarGancho('mascararCpf', mascararCpf);
  },
} satisfies ModuloBackend;
