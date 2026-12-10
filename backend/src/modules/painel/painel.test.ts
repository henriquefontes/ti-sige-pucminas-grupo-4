import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  hojeNaLoja,
  intervaloDoDiaNaLoja,
  somarDias,
  type PendenciaPainel,
  type Perfil,
} from '@vitalis/shared';
import { bancoDeTeste, carregarSeed, criarAppDeTeste, loginComo } from '../../../test/helpers';

const db = bancoDeTeste();

async function preparar(perfil: Perfil, historico = false) {
  await carregarSeed({ historico });
  const app = await criarAppDeTeste();
  const { autorizacao } = await loginComo(perfil);
  return { app, autorizacao };
}

/** Grava uma venda direto no banco, ao meio-dia do dia informado. */
async function venda(
  dia: string,
  totalCentavos: number,
  status: 'FINALIZADA' | 'CANCELADA' = 'FINALIZADA',
) {
  const operador = await db.usuario.findFirstOrThrow({ where: { perfil: 'ATENDENTE' } });
  const lote = await db.lote.findFirstOrThrow({ where: { quantidade: { gt: 0 } } });
  return db.venda.create({
    data: {
      operadorId: operador.id,
      status,
      subtotalCentavos: totalCentavos,
      totalCentavos,
      formaPagamento: 'PIX',
      criadoEm: new Date(intervaloDoDiaNaLoja(dia).inicio.getTime() + 12 * 3_600_000),
      itens: {
        create: {
          produtoId: lote.produtoId,
          loteId: lote.id,
          quantidade: 1,
          precoUnitarioCentavos: totalCentavos,
          subtotalCentavos: totalCentavos,
        },
      },
    },
  });
}

describe('painel — resumo do dia (RF-PAI-01, RF-PAI-04)', () => {
  it('calcula total, ticket médio e variação contra o mesmo dia da semana anterior', async () => {
    const { app, autorizacao } = await preparar('ADMIN');
    const hoje = hojeNaLoja();
    await venda(hoje, 3_000);
    await venda(hoje, 5_000);
    await venda(hoje, 9_999, 'CANCELADA');
    await venda(somarDias(hoje, -7), 4_000);

    const res = await request(app).get('/api/painel/resumo').set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    expect(res.body.data).toBe(hoje);
    expect(res.body.vendas).toEqual({
      totalCentavos: 8_000,
      quantidadeVendas: 2,
      ticketMedioCentavos: 4_000,
      totalSemanaAnteriorCentavos: 4_000,
      variacaoPercentual: 100,
    });
  });

  it('soma o custo dos lotes que vencem em até 60 dias e as contas da semana', async () => {
    const { app, autorizacao } = await preparar('ADMIN');
    const hoje = hojeNaLoja();
    const lotes = await db.lote.findMany({ where: { quantidade: { gt: 0 } } });
    const vencendo = lotes.filter((l) => {
      const iso = l.validade.toISOString().slice(0, 10);
      return iso >= hoje && iso <= somarDias(hoje, 60);
    });
    const contas = await db.contaPagar.findMany({ where: { status: 'ABERTA' } });
    const semana = contas.filter((c) => {
      const iso = c.vencimento.toISOString().slice(0, 10);
      return iso >= hoje && iso <= somarDias(hoje, 7);
    });

    const res = await request(app).get('/api/painel/resumo').set('Authorization', autorizacao);
    expect(res.body.lotesVencendo).toEqual({
      quantidadeLotes: vencendo.length,
      custoCentavos: vencendo.reduce((s, l) => s + l.quantidade * l.custoUnitarioCentavos, 0),
      dias: 60,
    });
    expect(res.body.contasPagarSemana).toMatchObject({
      quantidade: semana.length,
      totalCentavos: semana.reduce((s, c) => s + c.valorCentavos, 0),
    });
    expect(res.body.contasPagarSemana.atrasadas).toBeGreaterThan(0);
  });

  it.each([
    ['ATENDENTE', { lotes: true, contas: false }],
    ['FARMACEUTICO', { lotes: true, contas: false }],
    ['FINANCEIRO', { lotes: false, contas: true }],
    ['ADMIN', { lotes: true, contas: true }],
  ] as const)('mostra ao perfil %s só os blocos que ele acessa', async (perfil, ve) => {
    const { app, autorizacao } = await preparar(perfil);
    const res = await request(app).get('/api/painel/resumo').set('Authorization', autorizacao);
    expect(res.body.vendas).not.toBeNull();
    expect(res.body.lotesVencendo !== null).toBe(ve.lotes);
    expect(res.body.contasPagarSemana !== null).toBe(ve.contas);
  });
});

describe('painel — gráfico de vendas (RF-PAI-02)', () => {
  it('devolve um ponto por dia, com zero nos dias sem venda', async () => {
    const { app, autorizacao } = await preparar('ATENDENTE');
    const hoje = hojeNaLoja();
    await venda(hoje, 1_000);
    await venda(somarDias(hoje, -6), 2_500);
    await venda(somarDias(hoje, -7), 7_000); // fora dos 7 dias

    const res = await request(app)
      .get('/api/painel/vendas?dias=7')
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    expect(res.body.pontos).toHaveLength(7);
    expect(res.body.pontos[0]).toEqual({
      data: somarDias(hoje, -6),
      totalCentavos: 2_500,
      quantidadeVendas: 1,
    });
    expect(res.body.pontos[6].data).toBe(hoje);
    expect(
      res.body.pontos.filter((p: { totalCentavos: number }) => p.totalCentavos === 0),
    ).toHaveLength(5);
    expect(res.body.totalCentavos).toBe(3_500);

    const trinta = await request(app)
      .get('/api/painel/vendas?dias=30')
      .set('Authorization', autorizacao);
    expect(trinta.body.pontos).toHaveLength(30);
    expect(trinta.body.totalCentavos).toBe(10_500);
  });

  it('aceita só 7 ou 30 dias', async () => {
    const { app, autorizacao } = await preparar('ATENDENTE');
    const res = await request(app)
      .get('/api/painel/vendas?dias=15')
      .set('Authorization', autorizacao);
    expect(res.status).toBe(400);
  });
});

describe('painel — pendências (RF-PAI-03, RF-PAI-04)', () => {
  const tipos = (lista: PendenciaPainel[]) => lista.map((p) => p.tipo).sort();

  it('filtra as pendências pelo perfil, cada uma com o caminho da tela', async () => {
    const { app } = await preparar('ADMIN');
    const lote = await db.lote.findFirstOrThrow({
      where: { produto: { tipoControle: 'CONTROLADO' } },
    });
    await db.movimentoControlado.create({
      data: {
        produtoId: lote.produtoId,
        loteId: lote.id,
        loteNumero: 'NAO-EXISTE',
        tipo: 'SAIDA',
        quantidade: 1,
        origemTipo: 'VENDA',
        status: 'INCONSISTENTE',
        inconsistencias: ['Lote não encontrado no estoque'],
      },
    });

    const pendencias = async (perfil: Perfil) => {
      const { autorizacao } = await loginComo(perfil);
      const res = await request(app)
        .get('/api/painel/pendencias')
        .set('Authorization', autorizacao);
      expect(res.status).toBe(200);
      return res.body as PendenciaPainel[];
    };

    const admin = await pendencias('ADMIN');
    expect(tipos(admin)).toEqual([
      'ABAIXO_MINIMO',
      'CONTAS_ATRASADAS',
      'LOTES_VENCENDO',
      'SNGPC_INCONSISTENTE',
    ]);
    expect(Object.fromEntries(admin.map((p) => [p.tipo, p.caminho]))).toEqual({
      SNGPC_INCONSISTENTE: '/controlados',
      ABAIXO_MINIMO: '/reposicao',
      LOTES_VENCENDO: '/estoque',
      CONTAS_ATRASADAS: '/financeiro',
    });
    const sngpc = admin.find((p) => p.tipo === 'SNGPC_INCONSISTENTE')!;
    expect(sngpc).toMatchObject({
      quantidade: 1,
      titulo: '1 inconsistência no SNGPC',
      gravidade: 'ALTA',
    });

    expect(tipos(await pendencias('FARMACEUTICO'))).toEqual([
      'ABAIXO_MINIMO',
      'LOTES_VENCENDO',
      'SNGPC_INCONSISTENTE',
    ]);
    expect(tipos(await pendencias('ATENDENTE'))).toEqual(['LOTES_VENCENDO']);
    expect(tipos(await pendencias('FINANCEIRO'))).toEqual(['CONTAS_ATRASADAS']);
  });

  it('conta os produtos abaixo do mínimo sem considerar lotes vencidos', async () => {
    const { app, autorizacao } = await preparar('FARMACEUTICO');
    const hoje = hojeNaLoja();
    const produtos = await db.produto.findMany({
      where: { ativo: true },
      include: { lotes: true },
    });
    const esperados = produtos.filter(
      (p) =>
        p.estoqueMinimo > 0 &&
        p.lotes
          .filter((l) => l.validade.toISOString().slice(0, 10) >= hoje)
          .reduce((s, l) => s + l.quantidade, 0) < p.estoqueMinimo,
    );
    const res = await request(app).get('/api/painel/pendencias').set('Authorization', autorizacao);
    const abaixo = (res.body as PendenciaPainel[]).find((p) => p.tipo === 'ABAIXO_MINIMO');
    expect(abaixo?.quantidade).toBe(esperados.length);
  });

  it('só lê os dados: nenhuma rota grava no banco', async () => {
    const { app, autorizacao } = await preparar('ADMIN');
    const antes = await db.auditoria.count();
    for (const rota of ['/api/painel/resumo', '/api/painel/vendas', '/api/painel/pendencias']) {
      await request(app).get(rota).set('Authorization', autorizacao);
    }
    expect(await db.auditoria.count()).toBe(antes);
  });
});

describe('painel — desempenho (RNF-PAI-01)', () => {
  it('carrega as três consultas em até 3 segundos com o histórico de exemplo', async () => {
    const { app, autorizacao } = await preparar('ADMIN', true);
    const inicio = performance.now();
    const respostas = await Promise.all(
      ['/api/painel/resumo', '/api/painel/vendas?dias=30', '/api/painel/pendencias'].map((r) =>
        request(app).get(r).set('Authorization', autorizacao),
      ),
    );
    const duracao = performance.now() - inicio;
    expect(respostas.every((r) => r.status === 200)).toBe(true);
    expect(respostas[0].body.vendas.quantidadeVendas).toBeGreaterThanOrEqual(0);
    expect(respostas[1].body.totalCentavos).toBeGreaterThan(0);
    expect(duracao).toBeLessThan(3_000);
  });
});
