import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hojeNaLoja } from '@vitalis/shared';
import { bancoDeTeste, carregarSeed, criarAppDeTeste, loginComo } from '../../../test/helpers';
import { ganchos } from '../../core';

const db = bancoDeTeste();

async function preparar(perfil: 'ATENDENTE' | 'FARMACEUTICO' = 'ATENDENTE') {
  await carregarSeed();
  const app = await criarAppDeTeste();
  const { autorizacao, usuario } = await loginComo(perfil);
  return { app, autorizacao, usuario };
}

const novoCliente = {
  nome: 'Helena Duarte',
  cpf: '390.533.447-05',
  telefone: '(31) 99876-5432',
  consentimento: true,
};

describe('clientes (RF-ATD-01, RF-ATD-02)', () => {
  it('cadastra com CPF válido e consentimento, guardando só os dígitos', async () => {
    const { app, autorizacao } = await preparar();
    const res = await request(app)
      .post('/api/atendimento/clientes')
      .set('Authorization', autorizacao)
      .send(novoCliente);
    expect(res.status).toBe(201);
    expect(res.body.consentimentoEm).toBeTruthy();
    const gravado = await db.cliente.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(gravado.cpf).toBe('39053344705');
    expect(gravado.telefone).toBe('31998765432');
  });

  it('recusa CPF inválido, cliente sem consentimento e CPF repetido', async () => {
    const { app, autorizacao } = await preparar();
    const invalido = await request(app)
      .post('/api/atendimento/clientes')
      .set('Authorization', autorizacao)
      .send({ ...novoCliente, cpf: '123.456.789-00' });
    expect(invalido.status).toBe(400);
    expect(invalido.body.erro.mensagem).toBe('CPF inválido');

    const semConsentimento = await request(app)
      .post('/api/atendimento/clientes')
      .set('Authorization', autorizacao)
      .send({ ...novoCliente, consentimento: false });
    expect(semConsentimento.status).toBe(400);
    expect(semConsentimento.body.erro.mensagem).toContain('consentimento');

    const repetido = await request(app)
      .post('/api/atendimento/clientes')
      .set('Authorization', autorizacao)
      .send({ ...novoCliente, cpf: '153.412.886-70' });
    expect(repetido.status).toBe(409);
  });

  it('busca por nome ou CPF rapidamente (RNF-ATD-02)', async () => {
    const { app, autorizacao } = await preparar();
    const inicio = performance.now();
    const porNome = await request(app)
      .get('/api/atendimento/clientes?busca=pereira')
      .set('Authorization', autorizacao);
    const porCpf = await request(app)
      .get('/api/atendimento/clientes?busca=153.412.886-70')
      .set('Authorization', autorizacao);
    expect(performance.now() - inicio).toBeLessThan(2000);
    expect(porNome.body.map((c: { nome: string }) => c.nome)).toContain('João Pereira');
    expect(porCpf.body).toHaveLength(1);
    expect(porCpf.body[0].convenio.nome).toBe('Convênio Saúde Mais');
  });
});

describe('máscara do CPF por perfil (RNF-ATD-01)', () => {
  it('mostra o CPF completo só para farmacêutico e administrador', async () => {
    const { app } = await preparar();
    const cliente = await db.cliente.findFirstOrThrow({ where: { cpf: '15341288670' } });
    const ver = async (perfil: 'ATENDENTE' | 'FARMACEUTICO' | 'ADMIN') => {
      const { autorizacao } = await loginComo(perfil);
      const res = await request(app)
        .get(`/api/atendimento/clientes/${cliente.id}`)
        .set('Authorization', autorizacao);
      return res.body.cpf;
    };
    expect(await ver('ATENDENTE')).toBe('***.412.886-**');
    expect(await ver('FARMACEUTICO')).toBe('153.412.886-70');
    expect(await ver('ADMIN')).toBe('153.412.886-70');
  });
});

describe('convênios e desconto (RF-ATD-04, RF-ATD-05)', () => {
  it('cadastra convênio e aplica o percentual com arredondamento em centavos', async () => {
    const { app } = await preparar();
    const { autorizacao } = await loginComo('FINANCEIRO');
    const criado = await request(app)
      .post('/api/atendimento/convenios')
      .set('Authorization', autorizacao)
      .send({
        nome: 'Convênio Metalúrgicos',
        cnpj: '11.222.333/0001-81',
        percentualDescontoBp: 1250,
        diaFechamento: 10,
        diasParaPagamento: 20,
      });
    expect(criado.status).toBe(201);

    const cliente = await db.cliente.findFirstOrThrow({ where: { cpf: '52998224725' } });
    await db.cliente.update({ where: { id: cliente.id }, data: { convenioId: criado.body.id } });

    // 12,5% de R$ 10,01 = R$ 1,25125 -> R$ 1,25
    const desconto = await ganchos.descontoVenda({
      clienteId: cliente.id,
      subtotalCentavos: 1001,
      itens: [],
      db,
    });
    expect(desconto).toEqual({
      descontoCentavos: 125,
      convenioId: criado.body.id,
      descricao: 'Convênio Metalúrgicos (12,5%)',
    });

    // Convênio inativo não dá desconto.
    await request(app)
      .put(`/api/atendimento/convenios/${criado.body.id}`)
      .set('Authorization', autorizacao)
      .send({ ativo: false });
    const semDesconto = await ganchos.descontoVenda({
      clienteId: cliente.id,
      subtotalCentavos: 1001,
      itens: [],
      db,
    });
    expect(semDesconto.descontoCentavos).toBe(0);
  });

  it('não dá desconto a cliente sem convênio', async () => {
    await preparar();
    const cliente = await db.cliente.findFirstOrThrow({ where: { convenioId: null } });
    const r = await ganchos.descontoVenda({
      clienteId: cliente.id,
      subtotalCentavos: 5000,
      itens: [],
      db,
    });
    expect(r.descontoCentavos).toBe(0);
  });
});

describe('disponibilidade e Farmácia Popular (RF-ATD-06, RF-ATD-07)', () => {
  it('mostra saldo e alternativas com o mesmo princípio ativo', async () => {
    const { app, autorizacao } = await preparar();
    const produto = await db.produto.findFirstOrThrow({ where: { classe: 'REFERENCIA' } });
    const res = await request(app)
      .get(`/api/atendimento/disponibilidade?busca=${encodeURIComponent(produto.nome)}`)
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    const item = res.body.find((i: { produto: { id: number } }) => i.produto.id === produto.id);
    expect(item).toBeTruthy();
    for (const alt of item.alternativas) expect(alt.saldoTotal).toBeGreaterThan(0);
    const outros = await db.produto.count({
      where: { principioAtivo: produto.principioAtivo, id: { not: produto.id } },
    });
    if (outros > 0) expect(item.alternativas.length).toBeGreaterThan(0);
  });

  it('registra dispensação com autorização simulada e exige dados da receita', async () => {
    const { app, autorizacao } = await preparar();
    const cliente = await db.cliente.findFirstOrThrow();
    const produto = await db.produto.findFirstOrThrow();
    const semReceita = await request(app)
      .post('/api/atendimento/farmacia-popular/dispensacoes')
      .set('Authorization', autorizacao)
      .send({ clienteId: cliente.id, itens: [{ produtoId: produto.id, quantidade: 1 }] });
    expect(semReceita.status).toBe(400);

    const res = await request(app)
      .post('/api/atendimento/farmacia-popular/dispensacoes')
      .set('Authorization', autorizacao)
      .send({
        clienteId: cliente.id,
        numeroReceita: 'FP-778',
        dataReceita: hojeNaLoja(),
        crmPrescritor: '33221',
        ufCrm: 'mg',
        itens: [{ produtoId: produto.id, quantidade: 2 }],
      });
    expect(res.status).toBe(201);
    expect(res.body.autorizacao).toMatch(/^FP\d{14}$/);
    expect(res.body.ufCrm).toBe('MG');
    expect(res.body.cliente.cpf).toMatch(/^\*\*\*\./);
  });
});

describe('solicitações da LGPD (RF-ATD-08, RNF-GER-02)', () => {
  it('atende acesso com dados e histórico em JSON', async () => {
    const { app, autorizacao } = await preparar();
    const cliente = await db.cliente.findFirstOrThrow({ where: { cpf: '15341288670' } });
    const pedido = await request(app)
      .post(`/api/atendimento/clientes/${cliente.id}/solicitacoes-lgpd`)
      .set('Authorization', autorizacao)
      .send({ tipo: 'ACESSO' });
    expect(pedido.status).toBe(201);

    // Atendente registra, mas só o farmacêutico atende.
    const proibido = await request(app)
      .post(`/api/atendimento/solicitacoes-lgpd/${pedido.body.id}/atender`)
      .set('Authorization', autorizacao)
      .send({});
    expect(proibido.status).toBe(403);

    const farmaceutico = await loginComo('FARMACEUTICO');
    const res = await request(app)
      .post(`/api/atendimento/solicitacoes-lgpd/${pedido.body.id}/atender`)
      .set('Authorization', farmaceutico.autorizacao)
      .send({ observacao: 'Entregue por e-mail' });
    expect(res.status).toBe(200);
    expect(res.body.solicitacao.status).toBe('ATENDIDA');
    expect(res.body.resultado.cliente.cpf).toBe('153.412.886-70');
    expect(res.body.resultado.historico.vendas).toEqual([]);
  });

  it('corrige os campos informados', async () => {
    const { app, autorizacao } = await preparar('FARMACEUTICO');
    const cliente = await db.cliente.findFirstOrThrow();
    const pedido = await request(app)
      .post(`/api/atendimento/clientes/${cliente.id}/solicitacoes-lgpd`)
      .set('Authorization', autorizacao)
      .send({ tipo: 'CORRECAO', detalhes: { nome: 'Nome Corrigido da Silva' } });
    await request(app)
      .post(`/api/atendimento/solicitacoes-lgpd/${pedido.body.id}/atender`)
      .set('Authorization', autorizacao)
      .send({});
    expect((await db.cliente.findUniqueOrThrow({ where: { id: cliente.id } })).nome).toBe(
      'Nome Corrigido da Silva',
    );
  });

  it('anonimiza o cliente na exclusão e mantém as vendas', async () => {
    const { app, autorizacao, usuario } = await preparar('FARMACEUTICO');
    const cliente = await db.cliente.findFirstOrThrow({ where: { cpf: '15341288670' } });
    const venda = await db.venda.create({
      data: {
        operadorId: usuario.id,
        clienteId: cliente.id,
        subtotalCentavos: 1000,
        totalCentavos: 1000,
        formaPagamento: 'PIX',
      },
    });
    const pedido = await request(app)
      .post(`/api/atendimento/clientes/${cliente.id}/solicitacoes-lgpd`)
      .set('Authorization', autorizacao)
      .send({ tipo: 'EXCLUSAO' });
    const res = await request(app)
      .post(`/api/atendimento/solicitacoes-lgpd/${pedido.body.id}/atender`)
      .set('Authorization', autorizacao)
      .send({});
    expect(res.status).toBe(200);

    const anonimo = await db.cliente.findUniqueOrThrow({ where: { id: cliente.id } });
    expect(anonimo).toMatchObject({ anonimizado: true, telefone: null, convenioId: null });
    expect(anonimo.nome).not.toContain('Pereira');
    expect(anonimo.cpf).toMatch(/^[0-9a-f]{64}$/);
    expect(await db.venda.findUnique({ where: { id: venda.id } })).not.toBeNull();
    expect(res.body.resultado.cpf).toBe('Anonimizado');

    const auditoria = await db.auditoria.findFirst({ where: { acao: 'lgpd.atender.exclusao' } });
    expect(auditoria?.entidadeId).toBe(String(cliente.id));

    // O cliente anonimizado não aparece nas buscas.
    const busca = await request(app)
      .get('/api/atendimento/clientes?busca=153412')
      .set('Authorization', autorizacao);
    expect(busca.body).toHaveLength(0);
  });
});
