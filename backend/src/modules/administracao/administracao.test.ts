import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { hojeNaLoja, somarDias, type Perfil } from '@vitalis/shared';
import { bancoDeTeste, carregarSeed, criarAppDeTeste, loginComo } from '../../../test/helpers';
import { registrarAuditoria } from '../../core';
import { agendamentoAtivo } from './agendamento';
import { definirFuncaoDump, executarSeForHorario, horaNaLoja, proximaExecucao } from './backup';

const db = bancoDeTeste();
let pasta = '';

beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'vitalis-backup-'));
  process.env.BACKUP_DIR = pasta;
});
afterAll(() => {
  delete process.env.BACKUP_DIR;
  rmSync(pasta, { recursive: true, force: true });
});
afterEach(() => definirFuncaoDump(null));

/** pg_dump falso: grava um arquivo pequeno no destino. */
const definirConfiguracao = (chave: string, valor: string) =>
  db.configuracao.upsert({ where: { chave }, update: { valor }, create: { chave, valor } });

const dumpFalso = async (destino: string) => writeFileSync(destino, 'PGDMP-teste');

async function preparar(perfil: Perfil = 'ADMIN') {
  await carregarSeed();
  const app = await criarAppDeTeste();
  const sessao = await loginComo(perfil);
  return { app, ...sessao };
}

describe('administração — acesso (RNF-ADM-01)', () => {
  it.each(['FARMACEUTICO', 'ATENDENTE', 'FINANCEIRO'] as const)(
    'recusa o perfil %s em todas as rotas',
    async (perfil) => {
      const { app, autorizacao } = await preparar(perfil);
      for (const [metodo, rota] of [
        ['get', '/api/administracao/auditoria'],
        ['get', '/api/administracao/usuarios'],
        ['post', '/api/administracao/usuarios'],
        ['get', '/api/administracao/backups'],
        ['post', '/api/administracao/backups'],
      ] as const) {
        const res = await request(app)[metodo](rota).set('Authorization', autorizacao);
        expect(res.status, `${metodo} ${rota}`).toBe(403);
      }
    },
  );
});

describe('administração — auditoria (RF-ADM-01)', () => {
  it('filtra por usuário, ação, entidade e período, com paginação', async () => {
    const { app, autorizacao, usuario } = await preparar();
    const farmaceutico = await db.usuario.findFirstOrThrow({ where: { perfil: 'FARMACEUTICO' } });
    for (let i = 0; i < 25; i++) {
      await registrarAuditoria({
        usuarioId: farmaceutico.id,
        acao: 'venda.finalizar',
        entidade: 'Venda',
        entidadeId: i + 1,
        dados: { totalCentavos: 1000 + i },
      });
    }
    await registrarAuditoria({ usuarioId: usuario.id, acao: 'perda.registrar', entidade: 'Perda' });
    const antigo = await db.auditoria.create({
      data: {
        usuarioId: farmaceutico.id,
        acao: 'venda.finalizar',
        entidade: 'Venda',
        criadoEm: new Date(`${somarDias(hojeNaLoja(), -10)}T15:00:00Z`),
      },
    });

    const pagina1 = await request(app)
      .get(`/api/administracao/auditoria?usuarioId=${farmaceutico.id}&acao=venda.finalizar`)
      .set('Authorization', autorizacao);
    expect(pagina1.status).toBe(200);
    expect(pagina1.body).toMatchObject({
      total: 26,
      pagina: 1,
      tamanhoPagina: 20,
      totalPaginas: 2,
    });
    expect(pagina1.body.itens).toHaveLength(20);
    expect(pagina1.body.itens[0]).toMatchObject({
      acao: 'venda.finalizar',
      entidade: 'Venda',
      entidadeId: '25',
      usuario: { id: farmaceutico.id, login: 'farmaceutico' },
      dados: { totalCentavos: 1024 },
    });
    expect(pagina1.body.opcoes.acoes).toEqual(['perda.registrar', 'venda.finalizar']);

    const pagina2 = await request(app)
      .get(`/api/administracao/auditoria?usuarioId=${farmaceutico.id}&pagina=2`)
      .set('Authorization', autorizacao);
    expect(pagina2.body.itens).toHaveLength(6);
    expect(pagina2.body.itens.at(-1).id).toBe(antigo.id);

    const hoje = hojeNaLoja();
    const doDia = await request(app)
      .get(`/api/administracao/auditoria?entidade=Venda&inicio=${hoje}&fim=${hoje}`)
      .set('Authorization', autorizacao);
    expect(doDia.body.total).toBe(25);
  });
});

describe('administração — usuários (RF-ADM-02)', () => {
  it('cadastra com senha temporária, que permite o login e não fica guardada em texto', async () => {
    const { app, autorizacao } = await preparar();
    const res = await request(app)
      .post('/api/administracao/usuarios')
      .set('Authorization', autorizacao)
      .send({ nome: 'Paula Reis', login: 'Paula.Reis', perfil: 'ATENDENTE' });
    expect(res.status).toBe(201);
    expect(res.body.usuario).toMatchObject({
      login: 'paula.reis',
      perfil: 'ATENDENTE',
      ativo: true,
    });
    expect(res.body.senhaTemporaria).toMatch(/^[A-Za-z0-9]{10}$/);

    const salvo = await db.usuario.findUniqueOrThrow({ where: { login: 'paula.reis' } });
    expect(salvo.senhaHash).not.toContain(res.body.senhaTemporaria);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ login: 'paula.reis', senha: res.body.senhaTemporaria });
    expect(login.status).toBe(200);

    const repetido = await request(app)
      .post('/api/administracao/usuarios')
      .set('Authorization', autorizacao)
      .send({ nome: 'Outra Paula', login: 'paula.reis', perfil: 'FINANCEIRO' });
    expect(repetido.status).toBe(409);

    const auditoria = await db.auditoria.findFirstOrThrow({ where: { acao: 'usuario.criar' } });
    expect(JSON.stringify(auditoria.dados)).not.toContain(res.body.senhaTemporaria);
  });

  it('edita o perfil, desativa e reativa, registrando na auditoria', async () => {
    const { app, autorizacao } = await preparar();
    const atendente = await db.usuario.findFirstOrThrow({ where: { perfil: 'ATENDENTE' } });

    const editado = await request(app)
      .put(`/api/administracao/usuarios/${atendente.id}`)
      .set('Authorization', autorizacao)
      .send({ perfil: 'FARMACEUTICO' });
    expect(editado.body.perfil).toBe('FARMACEUTICO');

    const desativado = await request(app)
      .post(`/api/administracao/usuarios/${atendente.id}/desativar`)
      .set('Authorization', autorizacao);
    expect(desativado.body.ativo).toBe(false);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ login: atendente.login, senha: 'vitalis123' });
    expect(login.status).toBe(401);

    const reativado = await request(app)
      .post(`/api/administracao/usuarios/${atendente.id}/reativar`)
      .set('Authorization', autorizacao);
    expect(reativado.body.ativo).toBe(true);

    const acoes = (await db.auditoria.findMany({ where: { entidade: 'Usuario' } })).map(
      (a) => a.acao,
    );
    expect(acoes).toEqual(
      expect.arrayContaining(['usuario.atualizar', 'usuario.desativar', 'usuario.reativar']),
    );
  });

  it('recusa desativar a si mesmo e deixar o sistema sem administrador ativo', async () => {
    const { app, autorizacao, usuario } = await preparar();
    const propria = await request(app)
      .post(`/api/administracao/usuarios/${usuario.id}/desativar`)
      .set('Authorization', autorizacao);
    expect(propria.status).toBe(422);
    expect(propria.body.erro.mensagem).toMatch(/próprio usuário/);

    const rebaixar = await request(app)
      .put(`/api/administracao/usuarios/${usuario.id}`)
      .set('Authorization', autorizacao)
      .send({ perfil: 'FINANCEIRO' });
    expect(rebaixar.status).toBe(422);
    expect(rebaixar.body.erro.mensagem).toMatch(/último administrador/);

    // Com um segundo administrador, o primeiro pode ser rebaixado.
    const outro = await request(app)
      .post('/api/administracao/usuarios')
      .set('Authorization', autorizacao)
      .send({ nome: 'Segunda Administradora', login: 'admin2', perfil: 'ADMIN' });
    const ok = await request(app)
      .post(`/api/administracao/usuarios/${outro.body.usuario.id}/desativar`)
      .set('Authorization', autorizacao);
    expect(ok.status).toBe(200);
    expect(await db.usuario.count({ where: { perfil: 'ADMIN', ativo: true } })).toBe(1);
  });

  it('redefine a senha: a antiga deixa de valer e a nova é mostrada uma vez', async () => {
    const { app, autorizacao } = await preparar();
    const financeiro = await db.usuario.findFirstOrThrow({ where: { perfil: 'FINANCEIRO' } });
    const res = await request(app)
      .post(`/api/administracao/usuarios/${financeiro.id}/redefinir-senha`)
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    const antiga = await request(app)
      .post('/api/auth/login')
      .send({ login: financeiro.login, senha: 'vitalis123' });
    expect(antiga.status).toBe(401);
    const nova = await request(app)
      .post('/api/auth/login')
      .send({ login: financeiro.login, senha: res.body.senhaTemporaria });
    expect(nova.status).toBe(200);
    const lista = await request(app)
      .get('/api/administracao/usuarios')
      .set('Authorization', autorizacao);
    expect(JSON.stringify(lista.body)).not.toContain(res.body.senhaTemporaria);
  });
});

describe('administração — backups (RF-ADM-03, RF-ADM-04, RNF-ADM-02)', () => {
  it('gera o backup na hora e lista com data, tamanho e situação', async () => {
    const { app, autorizacao } = await preparar();
    definirFuncaoDump(dumpFalso);
    const res = await request(app)
      .post('/api/administracao/backups')
      .set('Authorization', autorizacao);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'SUCESSO',
      origem: 'MANUAL',
      tamanhoBytes: 11,
      usuarioNome: 'Administrador do Sistema',
      removidoEm: null,
    });
    expect(res.body.arquivo.startsWith(pasta)).toBe(true);
    expect(existsSync(res.body.arquivo)).toBe(true);

    const lista = await request(app)
      .get('/api/administracao/backups')
      .set('Authorization', autorizacao);
    expect(lista.body.configuracao).toMatchObject({
      horario: '02:00',
      pasta,
      mantidos: 7,
      agendamentoAtivo: false,
      proximaExecucao: null,
    });
    expect(lista.body.backups).toHaveLength(1);
    expect(await db.auditoria.count({ where: { acao: 'backup.gerar' } })).toBe(1);
  });

  it('registra a situação de erro e a mensagem quando o pg_dump falha', async () => {
    const { app, autorizacao } = await preparar();
    definirFuncaoDump(async () => {
      throw new Error('pg_dump: conexão recusada');
    });
    const res = await request(app)
      .post('/api/administracao/backups')
      .set('Authorization', autorizacao);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'ERRO', mensagemErro: 'pg_dump: conexão recusada' });
    expect(existsSync(res.body.arquivo)).toBe(false);
  });

  it('mantém só os N mais recentes e apaga os arquivos dos mais antigos', async () => {
    const { app, autorizacao } = await preparar();
    await definirConfiguracao('backupsMantidos', '2');
    definirFuncaoDump(dumpFalso);
    const arquivos: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await request(app)
        .post('/api/administracao/backups')
        .set('Authorization', autorizacao);
      arquivos.push(res.body.arquivo);
      await new Promise((r) => setTimeout(r, 1_100)); // nomes de arquivo com segundos diferentes
    }
    const backups = await db.backup.findMany({ orderBy: { id: 'asc' } });
    expect(backups.map((b) => b.removidoEm !== null)).toEqual([true, false, false]);
    expect(arquivos.map((a) => existsSync(a))).toEqual([false, true, true]);
  });

  it('o agendamento não roda nos testes e dispara só no horário, uma vez por dia', async () => {
    await preparar();
    expect(agendamentoAtivo()).toBe(false);
    definirFuncaoDump(dumpFalso);

    const agora = new Date();
    await definirConfiguracao('horarioBackup', horaNaLoja(agora));
    expect(await executarSeForHorario(agora)).toBe(true);
    expect(await executarSeForHorario(agora)).toBe(false); // já feito hoje
    const outroHorario = new Date(agora.getTime() + 2 * 60_000);
    expect(await executarSeForHorario(outroHorario)).toBe(false);

    const agendado = await db.backup.findFirstOrThrow({ where: { origem: 'AGENDADO' } });
    expect(agendado).toMatchObject({ status: 'SUCESSO', usuarioId: null });
  });

  it('calcula a próxima execução: hoje se o horário não passou, senão amanhã', () => {
    const base = new Date('2026-12-10T13:00:00Z'); // 10:00 em São Paulo
    expect(proximaExecucao('11:30', base).toISOString()).toBe('2026-12-10T14:30:00.000Z');
    expect(proximaExecucao('02:00', base).toISOString()).toBe('2026-12-11T05:00:00.000Z');
  });
});
