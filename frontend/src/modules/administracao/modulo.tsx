/**
 * Administração (integrante 4): auditoria, usuários e backups.
 * RNF-ADM-01: só o perfil administrador (perfis vazios = só ADMIN).
 */
import type { ModuloFrontend } from '../../core/modulo';
import './administracao.css';
import { TelaAuditoria } from './TelaAuditoria';
import { TelaBackups } from './TelaBackups';
import { TelaUsuarios } from './TelaUsuarios';

export default {
  rotas: [
    { caminho: '/administracao/auditoria', elemento: <TelaAuditoria />, perfis: [] },
    { caminho: '/administracao/usuarios', elemento: <TelaUsuarios />, perfis: [] },
    { caminho: '/administracao/backups', elemento: <TelaBackups />, perfis: [] },
  ],
} satisfies ModuloFrontend;
