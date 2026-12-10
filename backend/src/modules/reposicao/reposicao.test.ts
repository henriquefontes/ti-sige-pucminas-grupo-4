import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  hojeNaLoja,
  intervaloDoDiaNaLoja,
  isoParaData,
  somarDias,
  type PedidoCompra,
  type SugestaoReposicao,
} from '@vitalis/shared';
import { bancoDeTeste, carregarSeed, criarAppDeTeste, loginComo } from '../../../test/helpers';
import { emTransacao, eventos } from '../../core';
import { calcularSugestao, saldoUtil } from './calculo';

const db = bancoDeTeste();
const hoje = () => hojeNaLoja();

async function preparar() {
  await carregarSeed();
  const app = await criarAppDeTeste();
  const { autorizacao, usuario } = await loginComo('FARMACEUTICO');
  return { app, autorizacao, usuario };
}

const produto = (nome: string) =>
  db.produto.findFirstOrThrow({ where: { nome: { startsWith: nome } }, include: { lotes: true } });

/** Registra `unidades` vendidas do produto, espalhadas nos últimos 30 dias. */
async function vender(produtoId: number, unidades: number, diasAtras = 3) {
  const operador = await db.usuario.findFirstOrThrow({ where: { perfil: 'ATENDENTE' } });
  const lote = await db.lote.findFirstOrThrow({ where: { produtoId } });
  const dia = somarDias(hoje(), -diasAtras);
  await db.venda.create({
    data: {
      operadorId: operador.id,
      subtotalCentavos: unidades * 100,
      totalCentavos: unidades * 100,
      formaPagamento: 'PIX',
      criadoEm: new Date(intervaloDoDiaNaLoja(dia).inicio.getTime() + 12 * 3_600_000),
      itens: {
        create: {
          produtoId,
          loteId: lote.id,
          quantidade: unidades,
          precoUnitarioCentavos: 100,
          subtotalCentavos: unidades * 100,
        },
      },
    },
  });
}

/** Grava uma NF-e de entrada do fornecedor com os produtos (sem passar pelo estoque). */
async function notaDe(
  fornecedorId: number,
  itens: { produtoId: number; custo: number }[],
  numero = '9001',
) {
  const lotes = await Promise.all(
    itens.map((i) => db.lote.findFirstOrThrow({ where: { produtoId: i.produtoId } })),
  );
  return db.notaEntrada.create({
    data: {
      fornecedorId,
      numero,
      serie: '1',
      chave: numero.padStart(44, '3'),
      emissao: new Date(),
      valorTotalCentavos: itens.reduce((s, i) => s + i.custo * 10, 0),
      xmlOriginal: '<nfe/>',
      itens: {
        create: itens.map((i, k) => ({
          produtoId: i.produtoId,
          loteId: lotes[k].id,
          quantidade: 10,
          custoUnitarioCentavos: i.custo,
        })),
      },
    },
  });
}

describe('reposição — cálculo (RF-REP-01 a 03)', () => {
  it('não conta as unidades que vencerão antes de serem vendidas', () => {
    // Giro 2/dia: o lote que vence em 4 dias só vende 10 unidades (hoje + 4 dias).
    expect(saldoUtil([{ quantidade: 30, diasParaVencer: 4 }], 2)).toBe(10);
    // O segundo lote começa a ser vendido depois do primeiro e tem prazo de sobra.
    expect(
      saldoUtil(
        [
          { quantidade: 100, diasParaVencer: 200 },
          { quantidade: 30, diasParaVencer: 4 },
        ],
        2,
      ),
    ).toBe(110);
    // Lote vencido nunca conta.
    expect(saldoUtil([{ quantidade: 50, diasParaVencer: -1 }], 2)).toBe(0);
  });

  it('sugere giro × (prazo + segurança) − saldo útil, arredondado para cima e nunca negativo', () => {
    // 45 vendidos em 30 dias → giro 1,5; prazo 3 + segurança 7 = 10 dias → 15 − 4 = 11.
    expect(calcularSugestao(45, [{ quantidade: 4, diasParaVencer: 100 }], 3, 7)).toEqual({
      giroDiario: 1.5,
      saldoTotal: 4,
      saldoUtil: 4,
      diasCobertura: 2,
      quantidadeSugerida: 11,
    });
    // 31 vendidos → giro 1,0333...; 10,333 − 0 → 11 (para cima).
    expect(calcularSugestao(31, [], 3, 7).quantidadeSugerida).toBe(11);
    // Estoque de sobra: nunca negativo.
    expect(
      calcularSugestao(30, [{ quantidade: 500, diasParaVencer: 400 }], 3, 7).quantidadeSugerida,
    ).toBe(0);
  });

  it('produto sem venda no período não recebe sugestão', () => {
    expect(calcularSugestao(0, [{ quantidade: 2, diasParaVencer: 30 }], 3, 7)).toEqual({
      giroDiario: 0,
      saldoTotal: 2,
      saldoUtil: 2,
      diasCobertura: null,
      quantidadeSugerida: 0,
    });
  });
});

describe('reposição — sugestões (RF-REP-01 a 04)', () => {
  it('calcula a partir das vendas dos últimos 30 dias e sugere o último fornecedor das NF-e', async () => {
    const { app, autorizacao } = await preparar();
    const losartana = await produto('Losartana'); // 12 unidades, lote longe de vencer
    await vender(losartana.id, 40, 2);
    await vender(losartana.id, 20, 29);
    await vender(losartana.id, 500, 31); // fora da janela
    const [valeVerde, medfarma] = await db.fornecedor.findMany({ orderBy: { id: 'asc' } });
    const antiga = await notaDe(valeVerde.id, [{ produtoId: losartana.id, custo: 690 }], '8001');
    await db.notaEntrada.update({
      where: { id: antiga.id },
      data: { emissao: isoParaData(somarDias(hoje(), -40)) },
    });
    await notaDe(medfarma.id, [{ produtoId: losartana.id, custo: 710 }], '8002');

    const res = await request(app)
      .get('/api/reposicao/sugestoes?busca=losartana')
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    const item = (res.body.itens as SugestaoReposicao[])[0];
    // Giro 60/30 = 2; prazo da Medfarma 3 + segurança 7 → 2 × 10 − 12 = 8.
    expect(item).toMatchObject({
      produtoNome: 'Losartana 50mg · 30 comp.',
      vendidos30Dias: 60,
      giroDiario: 2,
      saldoTotal: 12,
      saldoUtil: 12,
      diasCobertura: 6,
      prazoEntregaDias: 3,
      diasSeguranca: 7,
      quantidadeSugerida: 8,
      fornecedor: { id: medfarma.id, nome: medfarma.nome, prazoEntregaDias: 3 },
      custoUnitarioCentavos: 710,
      emPedidoAberto: false,
    });
  });

  it('desconta os lotes que vencem antes de serem vendidos', async () => {
    const { app, autorizacao } = await preparar();
    const loratadina = await produto('Loratadina'); // lote de 30 unidades
    await db.lote.update({
      where: { id: loratadina.lotes[0].id },
      data: { validade: isoParaData(somarDias(hoje(), 4)) },
    });
    await vender(loratadina.id, 60); // giro 2

    const res = await request(app)
      .get('/api/reposicao/sugestoes?busca=loratadina')
      .set('Authorization', autorizacao);
    const item = (res.body.itens as SugestaoReposicao[])[0];
    expect(item.saldoTotal).toBe(30);
    expect(item.saldoUtil).toBe(10);
    // Sem NF-e: prazo padrão 7 + 7 de segurança → 2 × 14 − 10 = 18.
    expect(item.quantidadeSugerida).toBe(18);
  });

  it('só lista produtos sem giro quando somenteNecessarios=false', async () => {
    const { app, autorizacao } = await preparar();
    const necessarios = await request(app)
      .get('/api/reposicao/sugestoes')
      .set('Authorization', autorizacao);
    expect(necessarios.body.itens).toEqual([]); // seed sem vendas: ninguém tem giro
    const todos = await request(app)
      .get('/api/reposicao/sugestoes?somenteNecessarios=false')
      .set('Authorization', autorizacao);
    expect(todos.body.itens.length).toBeGreaterThan(20);
    expect(todos.body.itens.every((i: SugestaoReposicao) => i.diasCobertura === null)).toBe(true);
  });

  it('é restrita ao farmacêutico e ao administrador', async () => {
    const { app } = await preparar();
    for (const perfil of ['ATENDENTE', 'FINANCEIRO'] as const) {
      const { autorizacao } = await loginComo(perfil);
      const res = await request(app)
        .get('/api/reposicao/sugestoes')
        .set('Authorization', autorizacao);
      expect(res.status).toBe(403);
    }
  });
});

describe('reposição — pedidos (RF-REP-05 a 07, RNF-REP-01)', () => {
  async function gerarDoisFornecedores() {
    const ctx = await preparar();
    const [valeVerde, medfarma] = await db.fornecedor.findMany({ orderBy: { id: 'asc' } });
    const losartana = await produto('Losartana');
    const metformina = await produto('Metformina');
    const omeprazol = await produto('Omeprazol');
    await notaDe(
      valeVerde.id,
      [
        { produtoId: losartana.id, custo: 700 },
        { produtoId: metformina.id, custo: 480 },
      ],
      '7001',
    );
    await notaDe(medfarma.id, [{ produtoId: omeprazol.id, custo: 820 }], '7002');
    const res = await request(ctx.app)
      .post('/api/reposicao/pedidos')
      .set('Authorization', ctx.autorizacao)
      .send({
        itens: [
          {
            produtoId: losartana.id,
            fornecedorId: valeVerde.id,
            quantidade: 76,
            quantidadeSugerida: 70,
          },
          {
            produtoId: metformina.id,
            fornecedorId: valeVerde.id,
            quantidade: 43,
            quantidadeSugerida: 43,
          },
          {
            produtoId: omeprazol.id,
            fornecedorId: medfarma.id,
            quantidade: 22,
            quantidadeSugerida: 22,
          },
        ],
      });
    return { ...ctx, res, valeVerde, medfarma, losartana, metformina, omeprazol };
  }

  it('gera um pedido por fornecedor e lança cada previsão em contas a pagar', async () => {
    const { res, valeVerde, medfarma } = await gerarDoisFornecedores();
    expect(res.status).toBe(201);
    const pedidos = res.body as PedidoCompra[];
    expect(pedidos).toHaveLength(2);
    const vv = pedidos.find((p) => p.fornecedor.id === valeVerde.id)!;
    expect(vv).toMatchObject({
      status: 'ABERTO',
      quantidadeItens: 2,
      quantidadeUnidades: 119,
      valorEstimadoCentavos: 76 * 700 + 43 * 480,
      entregaPrevista: somarDias(hoje(), 2),
      previsao: {
        status: 'ABERTA',
        valorCentavos: 76 * 700 + 43 * 480,
        vencimento: somarDias(hoje(), 2),
      },
    });
    const md = pedidos.find((p) => p.fornecedor.id === medfarma.id)!;
    expect(md.valorEstimadoCentavos).toBe(22 * 820);

    const previsoes = await db.contaPagar.findMany({ where: { origemTipo: 'PEDIDO_COMPRA' } });
    expect(previsoes).toHaveLength(2);
    expect(previsoes.every((c) => c.status === 'ABERTA' && c.pedidoCompraId)).toBe(true);
    expect(await db.auditoria.count({ where: { acao: 'pedido-compra.gerar' } })).toBe(2);
  });

  it('lista e detalha os pedidos com itens e situação', async () => {
    const { app, autorizacao, res } = await gerarDoisFornecedores();
    const lista = await request(app)
      .get('/api/reposicao/pedidos?status=ABERTO')
      .set('Authorization', autorizacao);
    expect(lista.body).toHaveLength(2);
    const detalhe = await request(app)
      .get(`/api/reposicao/pedidos/${res.body[0].id}`)
      .set('Authorization', autorizacao);
    expect(detalhe.body.itens[0]).toMatchObject({ quantidadeSugerida: 70, quantidadePedida: 76 });
    const recebidos = await request(app)
      .get('/api/reposicao/pedidos?status=RECEBIDO')
      .set('Authorization', autorizacao);
    expect(recebidos.body).toEqual([]);
  });

  it('marca o pedido como recebido e estorna a previsão quando a NF-e chega', async () => {
    const { res, valeVerde, losartana, metformina } = await gerarDoisFornecedores();
    const vv = (res.body as PedidoCompra[]).find((p) => p.fornecedor.id === valeVerde.id)!;
    const nota = await notaDe(
      valeVerde.id,
      [
        { produtoId: losartana.id, custo: 705 },
        { produtoId: metformina.id, custo: 480 },
      ],
      '7100',
    );
    await emTransacao((tx) =>
      eventos.emitir(
        'nota.entrada.registrada',
        { notaId: nota.id, fornecedorId: valeVerde.id, produtoIds: [losartana.id, metformina.id] },
        tx,
      ),
    );

    const pedido = await db.pedidoCompra.findUniqueOrThrow({ where: { id: vv.id } });
    expect(pedido).toMatchObject({ status: 'RECEBIDO', notaEntradaId: nota.id });
    const previsao = await db.contaPagar.findFirstOrThrow({ where: { pedidoCompraId: vv.id } });
    expect(previsao.status).toBe('ESTORNADA');
    expect(previsao.motivoEstorno).toMatch(/NF-e 7100/);
    // O pedido do outro fornecedor continua aberto.
    expect(await db.pedidoCompra.count({ where: { status: 'ABERTO' } })).toBe(1);
  });

  it('não reconhece a nota de outro fornecedor nem a que não traz todos os produtos', async () => {
    const { valeVerde, medfarma, losartana } = await gerarDoisFornecedores();
    await emTransacao((tx) =>
      eventos.emitir(
        'nota.entrada.registrada',
        { notaId: 1, fornecedorId: medfarma.id, produtoIds: [losartana.id] },
        tx,
      ),
    );
    await emTransacao((tx) =>
      eventos.emitir(
        'nota.entrada.registrada',
        { notaId: 1, fornecedorId: valeVerde.id, produtoIds: [losartana.id] },
        tx,
      ),
    );
    expect(await db.pedidoCompra.count({ where: { status: 'ABERTO' } })).toBe(2);
  });

  it('cancela sem apagar nada: o pedido fica cancelado e a previsão estornada', async () => {
    const { app, autorizacao, res } = await gerarDoisFornecedores();
    const id = res.body[0].id;
    const contasAntes = await db.contaPagar.count();
    const cancelado = await request(app)
      .post(`/api/reposicao/pedidos/${id}/cancelar`)
      .set('Authorization', autorizacao)
      .send({ motivo: 'Fornecedor sem estoque' });
    expect(cancelado.status).toBe(200);
    expect(cancelado.body).toMatchObject({
      status: 'CANCELADO',
      motivoCancelamento: 'Fornecedor sem estoque',
      previsao: { status: 'ESTORNADA' },
    });
    expect(cancelado.body.itens.length).toBeGreaterThan(0);
    expect(await db.contaPagar.count()).toBe(contasAntes);
    expect(await db.pedidoCompra.count()).toBe(2);

    const deNovo = await request(app)
      .post(`/api/reposicao/pedidos/${id}/cancelar`)
      .set('Authorization', autorizacao)
      .send({ motivo: 'Outra vez' });
    expect(deNovo.status).toBe(422);
  });

  it('recusa produto repetido e lista vazia', async () => {
    const { app, autorizacao } = await preparar();
    const vazio = await request(app)
      .post('/api/reposicao/pedidos')
      .set('Authorization', autorizacao)
      .send({ itens: [] });
    expect(vazio.status).toBe(400);
    const losartana = await produto('Losartana');
    const fornecedor = await db.fornecedor.findFirstOrThrow();
    const item = {
      produtoId: losartana.id,
      fornecedorId: fornecedor.id,
      quantidade: 1,
      quantidadeSugerida: 1,
    };
    const repetido = await request(app)
      .post('/api/reposicao/pedidos')
      .set('Authorization', autorizacao)
      .send({ itens: [item, item] });
    expect(repetido.status).toBe(400);
  });
});
