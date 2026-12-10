import { z } from 'zod';
import { OrigemBackup, Perfil, StatusBackup } from '../enums';
import { DataHoraISO, DataISO, Id, rota, TextoObrigatorio } from './comum';

/*
 * Administração (partes 3 e 4). Todas as rotas exigem o perfil ADMIN (RNF-ADM-01)
 * e toda ação de escrita vai para a auditoria.
 */

// ---------- RF-ADM-01: auditoria ----------

export const AuditoriaQuery = z.object({
  usuarioId: Id.optional(),
  /** Período inclusivo, no fuso da loja. */
  inicio: DataISO.optional(),
  fim: DataISO.optional(),
  /** Ação exata, ex.: "venda.finalizar". */
  acao: z.string().trim().optional(),
  /** Entidade exata, ex.: "Venda". */
  entidade: z.string().trim().optional(),
  pagina: z.coerce.number().int().min(1).default(1),
  tamanhoPagina: z.coerce.number().int().min(1).max(100).default(20),
});

export const RegistroAuditoria = z.object({
  id: z.number().int(),
  criadoEm: DataHoraISO,
  usuario: z.object({ id: z.number().int(), nome: z.string(), login: z.string() }).nullable(),
  acao: z.string(),
  entidade: z.string(),
  entidadeId: z.string().nullable(),
  /** Dados registrados pela operação (JSON livre). */
  dados: z.unknown(),
});
export type RegistroAuditoria = z.infer<typeof RegistroAuditoria>;

export const PaginaAuditoria = z.object({
  itens: z.array(RegistroAuditoria),
  pagina: z.number().int(),
  tamanhoPagina: z.number().int(),
  total: z.number().int(),
  totalPaginas: z.number().int(),
  /** Valores distintos existentes, para preencher os filtros da tela. */
  opcoes: z.object({ acoes: z.array(z.string()), entidades: z.array(z.string()) }),
});
export type PaginaAuditoria = z.infer<typeof PaginaAuditoria>;

// ---------- RF-ADM-02: usuários ----------

export const UsuarioAdmin = z.object({
  id: z.number().int(),
  nome: z.string(),
  login: z.string(),
  perfil: Perfil,
  ativo: z.boolean(),
  criadoEm: DataHoraISO,
});
export type UsuarioAdmin = z.infer<typeof UsuarioAdmin>;

export const LoginUsuario = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,30}$/, 'Login com 3 a 30 letras minúsculas, números, ponto, hífen ou _');

export const UsuarioEntrada = z.object({
  nome: TextoObrigatorio(3, 'Informe o nome'),
  login: LoginUsuario,
  perfil: Perfil,
});
export type UsuarioEntrada = z.input<typeof UsuarioEntrada>;

export const UsuarioAtualizacao = z.object({
  nome: TextoObrigatorio(3, 'Informe o nome').optional(),
  perfil: Perfil.optional(),
});
export type UsuarioAtualizacao = z.input<typeof UsuarioAtualizacao>;

/**
 * Senha temporária gerada pelo servidor, devolvida uma única vez (não é guardada em texto).
 * O usuário entra com ela; não há troca obrigatória nesta etapa.
 */
export const SenhaTemporaria = z.object({
  usuario: UsuarioAdmin,
  senhaTemporaria: z.string(),
});
export type SenhaTemporaria = z.infer<typeof SenhaTemporaria>;

// ---------- RF-ADM-03, RF-ADM-04: backups ----------

export const Backup = z.object({
  id: z.number().int(),
  /** Caminho completo do arquivo. */
  arquivo: z.string(),
  tamanhoBytes: z.number().int().nullable(),
  iniciadoEm: DataHoraISO,
  finalizadoEm: DataHoraISO.nullable(),
  status: StatusBackup,
  mensagemErro: z.string().nullable(),
  origem: OrigemBackup,
  usuarioNome: z.string().nullable(),
  /** Apagado pela retenção (RNF-ADM-02); o registro continua na lista. */
  removidoEm: DataHoraISO.nullable(),
});
export type Backup = z.infer<typeof Backup>;

export const ListaBackups = z.object({
  configuracao: z.object({
    /** HH:MM, no fuso da loja. */
    horario: z.string(),
    /** Pasta efetiva (configuração, BACKUP_DIR ou ./backups). */
    pasta: z.string(),
    mantidos: z.number().int(),
    /** Falso quando o agendamento está desligado (ex.: testes). */
    agendamentoAtivo: z.boolean(),
    proximaExecucao: DataHoraISO.nullable(),
  }),
  backups: z.array(Backup),
});
export type ListaBackups = z.infer<typeof ListaBackups>;

// ---------- Rotas ----------

export const rotasAdministracao = {
  /** RF-ADM-01 */
  auditoria: rota({
    metodo: 'GET',
    caminho: '/api/administracao/auditoria',
    query: AuditoriaQuery,
    resposta: PaginaAuditoria,
  }),
  /** RF-ADM-02 */
  listarUsuarios: rota({
    metodo: 'GET',
    caminho: '/api/administracao/usuarios',
    resposta: z.array(UsuarioAdmin),
  }),
  /** RF-ADM-02: cria com senha temporária. Login repetido é recusado. */
  criarUsuario: rota({
    metodo: 'POST',
    caminho: '/api/administracao/usuarios',
    corpo: UsuarioEntrada,
    resposta: SenhaTemporaria,
  }),
  /** RF-ADM-02: rebaixar o último administrador ativo é recusado. */
  atualizarUsuario: rota({
    metodo: 'PUT',
    caminho: '/api/administracao/usuarios/:id',
    corpo: UsuarioAtualizacao,
    resposta: UsuarioAdmin,
  }),
  /** RF-ADM-02: recusa desativar a si mesmo e o último administrador ativo. */
  desativarUsuario: rota({
    metodo: 'POST',
    caminho: '/api/administracao/usuarios/:id/desativar',
    resposta: UsuarioAdmin,
  }),
  reativarUsuario: rota({
    metodo: 'POST',
    caminho: '/api/administracao/usuarios/:id/reativar',
    resposta: UsuarioAdmin,
  }),
  /** RF-ADM-02 */
  redefinirSenha: rota({
    metodo: 'POST',
    caminho: '/api/administracao/usuarios/:id/redefinir-senha',
    resposta: SenhaTemporaria,
  }),
  /** RF-ADM-04 */
  listarBackups: rota({
    metodo: 'GET',
    caminho: '/api/administracao/backups',
    resposta: ListaBackups,
  }),
  /** RF-ADM-04: gera na hora e devolve o registro já finalizado (SUCESSO ou ERRO). */
  gerarBackup: rota({
    metodo: 'POST',
    caminho: '/api/administracao/backups',
    resposta: Backup,
  }),
};
