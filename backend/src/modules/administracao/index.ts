/**
 * Administração (integrante 3).
 * Consulta da auditoria, cadastro de usuários e backup diário com retenção (RF-ADM-01 a 04).
 * Todas as rotas exigem o perfil administrador (RNF-ADM-01).
 */
import type { ModuloBackend } from '../../core';
import { iniciarAgendamento } from './agendamento';
import { routerAdministracao } from './rotas';

export default {
  nome: 'administracao',
  router: routerAdministracao,
  registrar() {
    // RF-ADM-03: liga o backup diário (desligado durante os testes).
    iniciarAgendamento();
  },
} satisfies ModuloBackend;
