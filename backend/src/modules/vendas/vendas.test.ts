import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hojeNaLoja, somarDias, type ReceitaEntrada } from '@vitalis/shared';
import { bancoDeTeste, carregarSeed, criarAppDeTeste, loginComo } from '../../../test/helpers';
import { eventos, ganchos } from '../../core';

const db = bancoDeTeste();

async function preparar() {
  await carregarSeed();
  const app = await criarAppDeTeste();
  const { autorizacao, usuario } = await loginComo('ATENDENTE');
  const farmaceutico = await loginComo('FARMACEUTICO');
  return { app, autorizacao, usuario, autorizacaoFarmaceutico: farmaceutico.autorizacao };
}

const hojeUtc = () => new Date(`${hojeNaLoja()}T00:00:00Z`);

/**
 * Produto cujo lote sugerido (FEFO) tem pelo menos 3 unidades:
 * todos os lotes válidos com saldo têm 3 ou mais.
 */
function comLoteFefoFolgado(tipoControle: 'NENHUM' | 'ANTIMICROBIANO', excluirId?: number) {
  return db.produto.findFirstOrThrow({
    where: {
      tipoControle,
      ...(excluirId ? { id: { not: excluirId } } : {}),
      lotes: {
        some: { quantidade: { gte: 3 }, validade: { gte: hojeUtc() } },
        every: {
          OR: [{ quantidade: { gte: 3 } }, { quantidade: 0 }, { validade: { lt: hojeUtc() } }],
        },
      },
    },
    include: { lotes: true },
    orderBy: { id: 'asc' },
  });
}

const produtoLivre = (excluirId?: number) => comLoteFefoFolgado('NENHUM', excluirId);
const antimicrobiano = () => comLoteFefoFolgado('ANTIMICROBIANO');

const receita = (dataEmissao = hojeNaLoja()): ReceitaEntrada => ({
  tipo: 'ANTIMICROBIANO',
  numero: 'RX-2201',
  prescritorNome: 'Dra. Paula Reis',
  crm: '45678',
  uf: 'MG',
  dataEmissao,
  pacienteNome: 'Fernanda Oliveira',
  pacienteIdade: 34,
  pacienteSexo: 'F',
});

describe('busca de produtos (RF-VEN-01 a 03)', () => {
  it('busca por nome, princípio ativo e código, sugerindo o lote FEFO não vencido', async () => {
    const { app, autorizacao } = await preparar();
    const produto = await produtoLivre();

    for (const termo of [produto.nome.slice(0, 6), produto.principioAtivo, produto.codigoBarras]) {
      const res = await request(app)
        .get(`/api/vendas/produtos?busca=${encodeURIComponent(termo)}`)
        .set('Authorization', autorizacao);
      expect(res.status).toBe(200);
      expect(res.body.map((p: { id: number }) => p.id)).toContain(produto.id);
    }

    const comVencido = await db.lote.findFirstOrThrow({
      where: { validade: { lt: hojeUtc() }, quantidade: { gt: 0 } },
    });
    const res = await request(app)
      .get(
        `/api/vendas/produtos/codigo/${(await db.produto.findUniqueOrThrow({ where: { id: comVencido.produtoId } })).codigoBarras}`,
      )
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    const vencido = res.body.lotes.find((l: { id: number }) => l.id === comVencido.id);
    expect(vencido.vencido).toBe(true);
    expect(res.body.loteSugerido?.id).not.toBe(comVencido.id);
  });

  it('devolve 404 para código de barras desconhecido', async () => {
    const { app, autorizacao } = await preparar();
    const res = await request(app)
      .get('/api/vendas/produtos/codigo/7890000000000')
      .set('Authorization', autorizacao);
    expect(res.status).toBe(404);
  });
});

describe('prévia e finalização (RF-VEN-02 a 07, RF-VEN-10)', () => {
  it('indica que antimicrobiano exige receita e calcula os totais', async () => {
    const { app, autorizacao } = await preparar();
    const p = await antimicrobiano();
    const res = await request(app)
      .post('/api/vendas/previa')
      .set('Authorization', autorizacao)
      .send({ itens: [{ produtoId: p.id, quantidade: 2 }] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      exigeReceita: true,
      tiposReceita: ['ANTIMICROBIANO'],
      subtotalCentavos: p.precoVendaCentavos * 2,
    });
    expect(res.body.totalCentavos).toBe(res.body.subtotalCentavos - res.body.descontoCentavos);
  });

  it('usa o desconto do gancho descontoVenda (RF-ATD-05)', async () => {
    const { app, autorizacao } = await preparar();
    // Sem o módulo de atendimento, registra um desconto de teste.
    if (!ganchos.registrado('descontoVenda')) {
      ganchos.registrar('descontoVenda', async (ctx) => ({
        descontoCentavos: ctx.clienteId ? 100 : 0,
        convenioId: null,
        descricao: 'Desconto de teste',
      }));
    }
    const cliente = await db.cliente.findFirstOrThrow({ where: { convenioId: { not: null } } });
    const p = await produtoLivre();
    const esperado = await ganchos.descontoVenda({
      clienteId: cliente.id,
      subtotalCentavos: p.precoVendaCentavos,
      itens: [],
      db,
    });
    const res = await request(app)
      .post('/api/vendas/previa')
      .set('Authorization', autorizacao)
      .send({ itens: [{ produtoId: p.id, quantidade: 1 }], clienteId: cliente.id });
    expect(res.body.descontoCentavos).toBe(esperado.descontoCentavos);
    expect(res.body.descontoCentavos).toBeGreaterThan(0);
  });

  it('recusa finalizar sem receita ou com receita de antimicrobiano vencida', async () => {
    const { app, autorizacao } = await preparar();
    const p = await antimicrobiano();
    const base = { itens: [{ produtoId: p.id, quantidade: 1 }], formaPagamento: 'DINHEIRO' };

    const semReceita = await request(app)
      .post('/api/vendas')
      .set('Authorization', autorizacao)
      .send(base);
    expect(semReceita.status).toBe(422);
    expect(semReceita.body.erro.mensagem).toContain('receita');

    const incompleta = await request(app)
      .post('/api/vendas')
      .set('Authorization', autorizacao)
      .send({ ...base, receitas: [{ ...receita(), pacienteNome: '' }] });
    expect(incompleta.status).toBe(400);

    const antiga = await request(app)
      .post('/api/vendas')
      .set('Authorization', autorizacao)
      .send({ ...base, receitas: [receita(somarDias(hojeNaLoja(), -11))] });
    expect(antiga.status).toBe(422);
    expect(antiga.body.erro.mensagem).toContain('10 dias');
    expect(await db.venda.count()).toBe(0);
  });

  it('finaliza em menos de 3 segundos, baixa o lote e registra operador, chave e auditoria', async () => {
    const { app, autorizacao, usuario } = await preparar();
    const p = await antimicrobiano();
    const capturados: number[] = [];
    eventos.ouvir('venda.finalizada', ({ vendaId }) => {
      capturados.push(vendaId);
    });

    const inicio = performance.now();
    const res = await request(app)
      .post('/api/vendas')
      .set('Authorization', autorizacao)
      .send({
        itens: [{ produtoId: p.id, quantidade: 1 }],
        formaPagamento: 'PIX',
        receitas: [receita(somarDias(hojeNaLoja(), -10))],
      });
    const duracao = performance.now() - inicio;
    expect(res.status).toBe(201);
    expect(duracao).toBeLessThan(3000); // RNF-VEN-01

    const item = res.body.itens[0];
    const lote = await db.lote.findUniqueOrThrow({ where: { id: item.loteId } });
    const antes = p.lotes.find((l) => l.id === item.loteId)!;
    expect(lote.quantidade).toBe(antes.quantidade - 1);
    expect(res.body.operadorNome).toBe(usuario.nome);
    expect(res.body.chaveDocumentoFiscal).toMatch(/^\d{44}$/);
    expect(res.body.receitas).toHaveLength(1);
    expect(capturados).toEqual([res.body.id]);
    expect(await db.auditoria.count({ where: { acao: 'venda.finalizar' } })).toBe(1);
  });

  it('recusa lote vencido escolhido manualmente', async () => {
    const { app, autorizacao } = await preparar();
    const vencido = await db.lote.findFirstOrThrow({
      where: { validade: { lt: hojeUtc() }, quantidade: { gt: 0 } },
      include: { produto: true },
    });
    const res = await request(app)
      .post('/api/vendas/previa')
      .set('Authorization', autorizacao)
      .send({ itens: [{ produtoId: vencido.produtoId, loteId: vencido.id, quantidade: 1 }] });
    expect(res.status).toBe(422);
    expect(res.body.erro.mensagem).toContain('vencido');
  });

  it('recusa a venda se o saldo acabou entre a prévia e a finalização', async () => {
    const { app, autorizacao } = await preparar();
    const p = await produtoLivre();
    const previa = await request(app)
      .post('/api/vendas/previa')
      .set('Authorization', autorizacao)
      .send({ itens: [{ produtoId: p.id, quantidade: 2 }] });
    const loteId = previa.body.itens[0].loteId;
    await db.lote.update({ where: { id: loteId }, data: { quantidade: 1 } });

    const res = await request(app)
      .post('/api/vendas')
      .set('Authorization', autorizacao)
      .send({ itens: [{ produtoId: p.id, loteId, quantidade: 2 }], formaPagamento: 'DINHEIRO' });
    expect(res.status).toBe(422);
    expect(res.body.erro.mensagem).toContain('Saldo insuficiente');
    expect((await db.lote.findUniqueOrThrow({ where: { id: loteId } })).quantidade).toBe(1);
    expect(await db.venda.count()).toBe(0);
  });
});

describe('cancelamento e documento fiscal (RF-VEN-08, RF-VEN-09)', () => {
  async function vender(app: Awaited<ReturnType<typeof criarAppDeTeste>>, auth: string) {
    const p = await produtoLivre();
    const outro = await produtoLivre(p.id);
    const res = await request(app)
      .post('/api/vendas')
      .set('Authorization', auth)
      .send({
        itens: [
          { produtoId: p.id, quantidade: 2 },
          { produtoId: outro.id, quantidade: 1 },
        ],
        formaPagamento: 'DINHEIRO',
      });
    expect(res.status).toBe(201);
    return res.body;
  }

  it('cancela um item devolvendo ao lote, com motivo e responsável, e depois a venda inteira', async () => {
    const { app, autorizacao, autorizacaoFarmaceutico } = await preparar();
    const venda = await vender(app, autorizacao);
    const [item, segundo] = venda.itens;
    const loteAntes = await db.lote.findUniqueOrThrow({ where: { id: item.loteId } });

    const proibido = await request(app)
      .post(`/api/vendas/${venda.id}/itens/${item.id}/cancelar`)
      .set('Authorization', autorizacao)
      .send({ motivo: 'Cliente desistiu' });
    expect(proibido.status).toBe(403);

    const res = await request(app)
      .post(`/api/vendas/${venda.id}/itens/${item.id}/cancelar`)
      .set('Authorization', autorizacaoFarmaceutico)
      .send({ motivo: 'Cliente desistiu' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('FINALIZADA');
    expect(res.body.totalCentavos).toBe(segundo.subtotalCentavos);
    const cancelado = await db.itemVenda.findUniqueOrThrow({ where: { id: item.id } });
    expect(cancelado).toMatchObject({ cancelado: true, motivoCancelamento: 'Cliente desistiu' });
    expect(cancelado.canceladoPorId).not.toBeNull();
    expect((await db.lote.findUniqueOrThrow({ where: { id: item.loteId } })).quantidade).toBe(
      loteAntes.quantidade + item.quantidade,
    );

    const repetido = await request(app)
      .post(`/api/vendas/${venda.id}/itens/${item.id}/cancelar`)
      .set('Authorization', autorizacaoFarmaceutico)
      .send({ motivo: 'De novo' });
    expect(repetido.status).toBe(422);

    const inteira = await request(app)
      .post(`/api/vendas/${venda.id}/cancelar`)
      .set('Authorization', autorizacaoFarmaceutico)
      .send({ motivo: 'Erro no pagamento' });
    expect(inteira.body).toMatchObject({
      status: 'CANCELADA',
      motivoCancelamento: 'Erro no pagamento',
    });
    expect(inteira.body.canceladaPorNome).toBeTruthy();
    expect(await db.auditoria.count({ where: { acao: { startsWith: 'venda.cancelar' } } })).toBe(2);
  });

  it('lista as vendas do dia e mostra o cupom simulado', async () => {
    const { app, autorizacao } = await preparar();
    const venda = await vender(app, autorizacao);
    const lista = await request(app).get('/api/vendas').set('Authorization', autorizacao);
    expect(lista.body.map((v: { id: number }) => v.id)).toEqual([venda.id]);

    const cupom = await request(app)
      .get(`/api/vendas/${venda.id}/documento-fiscal`)
      .set('Authorization', autorizacao);
    expect(cupom.body).toMatchObject({
      simulado: true,
      numero: venda.numero,
      nomeLoja: 'Loja Savassi',
      totalCentavos: venda.totalCentavos,
    });
    expect(cupom.body.chave).toHaveLength(44);
  });
});
