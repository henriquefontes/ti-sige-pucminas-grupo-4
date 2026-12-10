import { randomInt } from 'node:crypto';
import { Router } from 'express';
import type { Prisma, Usuario } from '@prisma/client';
import {
  CHAVES_CONFIGURACAO,
  intervaloDoDiaNaLoja,
  rotasAdministracao,
  type AuditoriaQuery,
  type ListaBackups,
  type PaginaAuditoria,
  type SenhaTemporaria,
  type UsuarioAdmin,
  type UsuarioAtualizacao,
  type UsuarioEntrada,
} from '@vitalis/shared';
import type { z } from 'zod';
import {
  ErroConflito,
  ErroNaoEncontrado,
  ErroRegraNegocio,
  exigirPerfil,
  gerarHashSenha,
  idParam,
  obterConfiguracaoNumero,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type Tx,
} from '../../core';
import {
  gerarBackup,
  horarioDoBackup,
  mapearBackup,
  pastaDoBackup,
  proximaExecucao,
} from './backup';
import { agendamentoAtivo } from './agendamento';

export const routerAdministracao = Router();

// RNF-ADM-01: todas as rotas são só do administrador (exigirPerfil sem perfis = só ADMIN).
routerAdministracao.use(exigirPerfil());

// ---------- RF-ADM-01: auditoria ----------

registrarRota(routerAdministracao, rotasAdministracao.auditoria, async (req, res) => {
  const q = req.query as unknown as z.infer<typeof AuditoriaQuery>;
  const where: Prisma.AuditoriaWhereInput = {
    usuarioId: q.usuarioId,
    acao: q.acao || undefined,
    entidade: q.entidade || undefined,
    criadoEm:
      q.inicio || q.fim
        ? {
            gte: q.inicio ? intervaloDoDiaNaLoja(q.inicio).inicio : undefined,
            lt: q.fim ? intervaloDoDiaNaLoja(q.fim).fim : undefined,
          }
        : undefined,
  };
  const [total, itens, acoes, entidades] = await Promise.all([
    prisma.auditoria.count({ where }),
    prisma.auditoria.findMany({
      where,
      include: { usuario: { select: { id: true, nome: true, login: true } } },
      orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
      skip: (q.pagina - 1) * q.tamanhoPagina,
      take: q.tamanhoPagina,
    }),
    prisma.auditoria.groupBy({ by: ['acao'], orderBy: { acao: 'asc' } }),
    prisma.auditoria.groupBy({ by: ['entidade'], orderBy: { entidade: 'asc' } }),
  ]);
  const resposta: PaginaAuditoria = {
    itens: itens.map((a) => ({
      id: a.id,
      criadoEm: a.criadoEm.toISOString(),
      usuario: a.usuario,
      acao: a.acao,
      entidade: a.entidade,
      entidadeId: a.entidadeId,
      dados: a.dados,
    })),
    pagina: q.pagina,
    tamanhoPagina: q.tamanhoPagina,
    total,
    totalPaginas: Math.max(1, Math.ceil(total / q.tamanhoPagina)),
    opcoes: { acoes: acoes.map((a) => a.acao), entidades: entidades.map((e) => e.entidade) },
  };
  res.json(resposta);
});

// ---------- RF-ADM-02: usuários ----------

function mapearUsuario(u: Usuario): UsuarioAdmin {
  return {
    id: u.id,
    nome: u.nome,
    login: u.login,
    perfil: u.perfil,
    ativo: u.ativo,
    criadoEm: u.criadoEm.toISOString(),
  };
}

/** Senha temporária de 10 caracteres, sem letras e números que se confundem (0/O, 1/l). */
export function gerarSenhaTemporaria(): string {
  const alfabeto = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 10 }, () => alfabeto[randomInt(alfabeto.length)]).join('');
}

async function buscarUsuario(id: number, db: Tx | typeof prisma = prisma) {
  const usuario = await db.usuario.findUnique({ where: { id } });
  if (!usuario) throw new ErroNaoEncontrado('Usuário não encontrado');
  return usuario;
}

/** RF-ADM-02: impede ficar sem nenhum administrador ativo. */
async function garantirOutroAdministrador(tx: Tx, alvo: Usuario, mensagem: string) {
  if (alvo.perfil !== 'ADMIN' || !alvo.ativo) return;
  const outros = await tx.usuario.count({
    where: { perfil: 'ADMIN', ativo: true, id: { not: alvo.id } },
  });
  if (outros === 0) throw new ErroRegraNegocio(mensagem);
}

registrarRota(routerAdministracao, rotasAdministracao.listarUsuarios, async (_req, res) => {
  const usuarios = await prisma.usuario.findMany({ orderBy: [{ ativo: 'desc' }, { nome: 'asc' }] });
  res.json(usuarios.map(mapearUsuario));
});

registrarRota(routerAdministracao, rotasAdministracao.criarUsuario, async (req, res) => {
  const { nome, login, perfil } = req.body as z.output<typeof UsuarioEntrada>;
  const admin = usuarioDe(req);
  if (await prisma.usuario.findUnique({ where: { login } })) {
    throw new ErroConflito(`Já existe um usuário com o login "${login}"`);
  }
  const senhaTemporaria = gerarSenhaTemporaria();
  // Senha com hash, como no login; a temporária é devolvida uma única vez.
  const senhaHash = await gerarHashSenha(senhaTemporaria);
  const usuario = await prisma.$transaction(async (tx) => {
    const criado = await tx.usuario.create({ data: { nome, login, perfil, senhaHash } });
    await registrarAuditoria(
      {
        usuarioId: admin.id,
        acao: 'usuario.criar',
        entidade: 'Usuario',
        entidadeId: criado.id,
        dados: { login, perfil },
      },
      tx,
    );
    return criado;
  });
  const resposta: SenhaTemporaria = { usuario: mapearUsuario(usuario), senhaTemporaria };
  res.status(201).json(resposta);
});

registrarRota(routerAdministracao, rotasAdministracao.atualizarUsuario, async (req, res) => {
  const dados = req.body as z.output<typeof UsuarioAtualizacao>;
  const admin = usuarioDe(req);
  const id = idParam(req);
  const usuario = await prisma.$transaction(async (tx) => {
    const atual = await buscarUsuario(id, tx);
    if (dados.perfil && dados.perfil !== 'ADMIN') {
      await garantirOutroAdministrador(
        tx,
        atual,
        'Não é possível tirar o perfil de administrador do último administrador ativo',
      );
    }
    const atualizado = await tx.usuario.update({
      where: { id },
      data: { nome: dados.nome, perfil: dados.perfil },
    });
    await registrarAuditoria(
      {
        usuarioId: admin.id,
        acao: 'usuario.atualizar',
        entidade: 'Usuario',
        entidadeId: id,
        dados: {
          antes: { nome: atual.nome, perfil: atual.perfil },
          depois: { nome: atualizado.nome, perfil: atualizado.perfil },
        },
      },
      tx,
    );
    return atualizado;
  });
  res.json(mapearUsuario(usuario));
});

registrarRota(routerAdministracao, rotasAdministracao.desativarUsuario, async (req, res) => {
  const admin = usuarioDe(req);
  const id = idParam(req);
  // RF-ADM-02: ninguém desativa a si mesmo.
  if (id === admin.id) throw new ErroRegraNegocio('Você não pode desativar o seu próprio usuário');
  const usuario = await prisma.$transaction(async (tx) => {
    const alvo = await buscarUsuario(id, tx);
    if (!alvo.ativo) throw new ErroRegraNegocio('Este usuário já está desativado');
    await garantirOutroAdministrador(
      tx,
      alvo,
      'Não é possível desativar o último administrador ativo',
    );
    const desativado = await tx.usuario.update({ where: { id }, data: { ativo: false } });
    await registrarAuditoria(
      {
        usuarioId: admin.id,
        acao: 'usuario.desativar',
        entidade: 'Usuario',
        entidadeId: id,
        dados: { login: alvo.login },
      },
      tx,
    );
    return desativado;
  });
  res.json(mapearUsuario(usuario));
});

registrarRota(routerAdministracao, rotasAdministracao.reativarUsuario, async (req, res) => {
  const admin = usuarioDe(req);
  const id = idParam(req);
  const usuario = await prisma.$transaction(async (tx) => {
    const alvo = await buscarUsuario(id, tx);
    if (alvo.ativo) throw new ErroRegraNegocio('Este usuário já está ativo');
    const reativado = await tx.usuario.update({ where: { id }, data: { ativo: true } });
    await registrarAuditoria(
      {
        usuarioId: admin.id,
        acao: 'usuario.reativar',
        entidade: 'Usuario',
        entidadeId: id,
        dados: { login: alvo.login },
      },
      tx,
    );
    return reativado;
  });
  res.json(mapearUsuario(usuario));
});

registrarRota(routerAdministracao, rotasAdministracao.redefinirSenha, async (req, res) => {
  const admin = usuarioDe(req);
  const id = idParam(req);
  const senhaTemporaria = gerarSenhaTemporaria();
  const senhaHash = await gerarHashSenha(senhaTemporaria);
  const usuario = await prisma.$transaction(async (tx) => {
    const alvo = await buscarUsuario(id, tx);
    const atualizado = await tx.usuario.update({ where: { id }, data: { senhaHash } });
    await registrarAuditoria(
      {
        usuarioId: admin.id,
        acao: 'usuario.redefinir-senha',
        entidade: 'Usuario',
        entidadeId: id,
        dados: { login: alvo.login },
      },
      tx,
    );
    return atualizado;
  });
  const resposta: SenhaTemporaria = { usuario: mapearUsuario(usuario), senhaTemporaria };
  res.json(resposta);
});

// ---------- RF-ADM-03, RF-ADM-04: backups ----------

registrarRota(routerAdministracao, rotasAdministracao.listarBackups, async (_req, res) => {
  const [horario, pasta, mantidos, backups] = await Promise.all([
    horarioDoBackup(),
    pastaDoBackup(),
    obterConfiguracaoNumero(CHAVES_CONFIGURACAO.backupsMantidos),
    prisma.backup.findMany({
      include: { usuario: { select: { nome: true } } },
      orderBy: [{ iniciadoEm: 'desc' }, { id: 'desc' }],
      take: 50,
    }),
  ]);
  const ativo = agendamentoAtivo();
  const resposta: ListaBackups = {
    configuracao: {
      horario,
      pasta,
      mantidos,
      agendamentoAtivo: ativo,
      proximaExecucao: ativo ? proximaExecucao(horario).toISOString() : null,
    },
    backups: backups.map(mapearBackup),
  };
  res.json(resposta);
});

registrarRota(routerAdministracao, rotasAdministracao.gerarBackup, async (req, res) => {
  const backup = await gerarBackup('MANUAL', usuarioDe(req).id);
  res.status(201).json(mapearBackup(backup));
});
