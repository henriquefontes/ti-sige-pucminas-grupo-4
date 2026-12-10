import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  hojeNaLoja,
  intervaloDoDiaNaLoja,
  somarDias,
  type CurvaAbc,
  type Dre,
  type Perfil,
  type VendasPorCategoria,
} from '@vitalis/shared';
import { bancoDeTeste, carregarSeed, criarAppDeTeste, loginComo } from '../../../test/helpers';
import { classeAbc } from './calculos';
import { gerarCsv, reais } from './csv';

const db = bancoDeTeste();

async function preparar(perfil: Perfil = 'FINANCEIRO', historico = false) {
  await carregarSeed({ historico });
  const app = await criarAppDeTeste();
  const { autorizacao } = await loginComo(perfil);
  return { app, autorizacao };
}

/** Venda direta no banco: `itens` = [nome do produto, quantidade, preço unitário, cancelado?]. */
async function venda(
  itens: [string, number, number, boolean?][],
  opcoes: { dia?: string; status?: 'FINALIZADA' | 'CANCELADA'; desconto?: number } = {},
) {
  const operador = await db.usuario.findFirstOrThrow({ where: { perfil: 'ATENDENTE' } });
  const linhas = [];
  for (const [nome, quantidade, preco, cancelado] of itens) {
    const lote = await db.lote.findFirstOrThrow({
      where: { produto: { nome: { startsWith: nome } } },
    });
    linhas.push({
      produtoId: lote.produtoId,
      loteId: lote.id,
      quantidade,
      precoUnitarioCentavos: preco,
      subtotalCentavos: quantidade * preco,
      cancelado: cancelado ?? false,
    });
  }
  const subtotal = linhas.filter((l) => !l.cancelado).reduce((s, l) => s + l.subtotalCentavos, 0);
  const desconto = opcoes.desconto ?? 0;
  return db.venda.create({
    data: {
      operadorId: operador.id,
      status: opcoes.status ?? 'FINALIZADA',
      subtotalCentavos: subtotal,
      descontoCentavos: desconto,
      totalCentavos: subtotal - desconto,
      formaPagamento: 'PIX',
      criadoEm: new Date(
        intervaloDoDiaNaLoja(opcoes.dia ?? hojeNaLoja()).inicio.getTime() + 10 * 3_600_000,
      ),
      itens: { create: linhas },
    },
  });
}

const periodo = () => `inicio=${somarDias(hojeNaLoja(), -1)}&fim=${hojeNaLoja()}`;

describe('relatórios — vendas por categoria (RF-REL-01)', () => {
  it('soma faturamento, custo e margem por categoria, sem itens e vendas cancelados', async () => {
    const { app, autorizacao } = await preparar();
    await venda([
      ['Dipirona', 2, 690], // custo do lote 210
      ['Losartana', 1, 1840, true], // item cancelado
    ]);
    await venda([['Losartana', 3, 1840]]); // custo 700
    await venda([['Dipirona', 10, 690]], { status: 'CANCELADA' });
    await venda([['Dipirona', 5, 690]], { dia: somarDias(hojeNaLoja(), -10) }); // fora do período

    const res = await request(app)
      .get(`/api/relatorios/vendas-por-categoria?${periodo()}`)
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    const r = res.body as VendasPorCategoria;
    expect(r.faturamentoCentavos).toBe(2 * 690 + 3 * 1840);
    expect(r.linhas).toEqual([
      {
        categoria: 'USO_CONTINUO',
        rotulo: 'Uso contínuo',
        quantidade: 3,
        faturamentoCentavos: 5520,
        custoCentavos: 2100,
        margemCentavos: 3420,
        margemPercentual: 62,
        participacaoPercentual: 80,
      },
      {
        categoria: 'ANALGESICOS',
        rotulo: 'Analgésicos e anti-inflamatórios',
        quantidade: 2,
        faturamentoCentavos: 1380,
        custoCentavos: 420,
        margemCentavos: 960,
        margemPercentual: 69.6,
        participacaoPercentual: 20,
      },
    ]);
  });

  it('usa o mês atual quando o período não é informado e recusa período invertido', async () => {
    const { app, autorizacao } = await preparar('ATENDENTE');
    const res = await request(app)
      .get('/api/relatorios/vendas-por-categoria')
      .set('Authorization', autorizacao);
    expect(res.body).toMatchObject({ inicio: `${hojeNaLoja().slice(0, 8)}01`, fim: hojeNaLoja() });
    const invertido = await request(app)
      .get(`/api/relatorios/vendas-por-categoria?inicio=${hojeNaLoja()}&fim=2020-01-01`)
      .set('Authorization', autorizacao);
    expect(invertido.status).toBe(400);
  });
});

describe('relatórios — curva ABC (RF-REL-02)', () => {
  it('classifica A até 80% do acumulado, B até 95% e C no restante', async () => {
    const { app, autorizacao } = await preparar();
    // Total 1.000,00: 70% + 10% | 10% + 6% | 4%
    await venda([
      ['Omeprazol', 1, 70_000],
      ['Losartana', 1, 10_000],
      ['Dipirona', 1, 10_000],
      ['Paracetamol', 1, 6_000],
      ['Atenolol', 1, 4_000],
    ]);
    const res = await request(app)
      .get(`/api/relatorios/curva-abc?${periodo()}`)
      .set('Authorization', autorizacao);
    const r = res.body as CurvaAbc;
    expect(
      r.linhas.map((l) => [l.produtoNome.split(' ')[0], l.acumuladoPercentual, l.classe]),
    ).toEqual([
      ['Omeprazol', 70, 'A'],
      ['Dipirona', 80, 'A'], // cruza os 80%: ainda A (empate: ordem alfabética)
      ['Losartana', 90, 'B'], // acumulado anterior = 80%: B
      ['Paracetamol', 96, 'B'], // acumulado anterior = 90%: B
      ['Atenolol', 100, 'C'], // acumulado anterior = 96%: C
    ]);
    expect(r.resumo).toEqual([
      { classe: 'A', produtos: 2, faturamentoCentavos: 80_000, participacaoPercentual: 80 },
      { classe: 'B', produtos: 2, faturamentoCentavos: 16_000, participacaoPercentual: 16 },
      { classe: 'C', produtos: 1, faturamentoCentavos: 4_000, participacaoPercentual: 4 },
    ]);
  });

  it('aplica os limites exatos', () => {
    expect(classeAbc(79_99, 100_00)).toBe('A');
    expect(classeAbc(80_00, 100_00)).toBe('B');
    expect(classeAbc(94_99, 100_00)).toBe('B');
    expect(classeAbc(95_00, 100_00)).toBe('C');
  });
});

describe('relatórios — perdas por vencimento (RF-REL-03)', () => {
  it('agrupa por mês pelo valor de custo, com os meses sem perda zerados', async () => {
    const { app, autorizacao } = await preparar('FARMACEUTICO');
    const farmaceutico = await db.usuario.findFirstOrThrow({ where: { perfil: 'FARMACEUTICO' } });
    const lote = await db.lote.findFirstOrThrow({ where: { numero: 'SV8712' } }); // custo 540
    const hoje = hojeNaLoja();
    const mesPassado = new Date(`${hoje.slice(0, 8)}01T12:00:00-03:00`);
    mesPassado.setUTCDate(mesPassado.getUTCDate() - 5);
    await db.perda.createMany({
      data: [
        { loteId: lote.id, quantidade: 2, motivo: 'VENCIMENTO', usuarioId: farmaceutico.id },
        { loteId: lote.id, quantidade: 1, motivo: 'AVARIA', usuarioId: farmaceutico.id },
        {
          loteId: lote.id,
          quantidade: 3,
          motivo: 'VENCIMENTO',
          usuarioId: farmaceutico.id,
          criadoEm: mesPassado,
        },
      ],
    });
    const res = await request(app)
      .get('/api/relatorios/perdas-vencimento?meses=3')
      .set('Authorization', autorizacao);
    expect(res.body.linhas).toHaveLength(3);
    expect(res.body.linhas[0]).toEqual({
      mes: hoje.slice(0, 7),
      quantidade: 2,
      custoCentavos: 1080,
    });
    expect(res.body.linhas[1]).toMatchObject({ quantidade: 3, custoCentavos: 1620 });
    expect(res.body.linhas[2]).toMatchObject({ quantidade: 0, custoCentavos: 0 });
    expect(res.body.custoTotalCentavos).toBe(2700);
  });
});

describe('relatórios — demonstrativo de resultado (RF-REL-04, RNF-REL-02)', () => {
  it('confere receita, descontos, CMV, despesas e resultado contra a soma do seed', async () => {
    const { app, autorizacao } = await preparar('FINANCEIRO', true);
    const inicio = somarDias(hojeNaLoja(), -59);
    const fim = hojeNaLoja();
    const intervalo = {
      gte: intervaloDoDiaNaLoja(inicio).inicio,
      lt: intervaloDoDiaNaLoja(fim).fim,
    };

    // Soma manual, direto das tabelas.
    const itens = await db.itemVenda.findMany({
      where: { cancelado: false, venda: { status: 'FINALIZADA', criadoEm: intervalo } },
      include: { lote: true },
    });
    const receita = itens.reduce((s, i) => s + i.subtotalCentavos, 0);
    const cmv = itens.reduce((s, i) => s + i.quantidade * i.lote.custoUnitarioCentavos, 0);
    const contas = await db.contaPagar.findMany({ where: { status: 'PAGA', pagaEm: intervalo } });
    const despesas = contas
      .filter((c) => c.origemTipo === 'MANUAL' && c.fornecedorId === null)
      .reduce((s, c) => s + c.valorCentavos, 0);
    const compras = contas.filter((c) => c.origemTipo === 'NOTA_ENTRADA');
    expect(compras.length).toBeGreaterThan(0); // existem compras pagas, e ficam fora

    const res = await request(app)
      .get(`/api/relatorios/dre?inicio=${inicio}&fim=${fim}`)
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    const r = res.body as Dre;
    expect(r).toMatchObject({
      receitaBrutaCentavos: receita,
      descontosCentavos: 0,
      receitaLiquidaCentavos: receita,
      cmvCentavos: cmv,
      lucroBrutoCentavos: receita - cmv,
      despesasCentavos: despesas,
      resultadoCentavos: receita - cmv - despesas,
    });
    expect(r.despesas.map((d) => d.credor)).toContain('Imobiliária Central');
    expect(r.despesas.map((d) => d.credor)).not.toContain('Distribuidora Vale Verde Ltda');
    expect(receita).toBeGreaterThan(0);
  });

  it('desconta os descontos das vendas', async () => {
    const { app, autorizacao } = await preparar('ADMIN');
    await venda([['Dipirona', 10, 690]], { desconto: 690 });
    const res = await request(app)
      .get(`/api/relatorios/dre?${periodo()}`)
      .set('Authorization', autorizacao);
    expect(res.body).toMatchObject({
      receitaBrutaCentavos: 6900,
      descontosCentavos: 690,
      receitaLiquidaCentavos: 6210,
      cmvCentavos: 2100,
      lucroBrutoCentavos: 4110,
    });
  });

  it.each(['FARMACEUTICO', 'ATENDENTE'] as const)('recusa o perfil %s', async (perfil) => {
    const { app, autorizacao } = await preparar(perfil);
    const res = await request(app).get('/api/relatorios/dre').set('Authorization', autorizacao);
    expect(res.status).toBe(403);
  });
});

describe('relatórios — CSV (RF-REL-05)', () => {
  it('exporta com BOM, cabeçalho, separador ; e vírgula decimal', async () => {
    const { app, autorizacao } = await preparar();
    await venda([['Dipirona', 2, 690]]);
    const res = await request(app)
      .get(`/api/relatorios/vendas-por-categoria?${periodo()}&formato=csv`)
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="?vendas-por-categoria-/,
    );
    const linhas = res.text.split('\r\n');
    expect(linhas[0]).toBe(
      '\uFEFFCategoria;Quantidade;Faturamento (R$);Custo (R$);Margem (R$);Margem (%);Participação (%)',
    );
    expect(linhas[1]).toBe('Analgésicos e anti-inflamatórios;2;13,80;4,20;9,60;69,6;100');

    for (const rota of ['curva-abc', 'perdas-vencimento', 'dre']) {
      const csv = await request(app)
        .get(`/api/relatorios/${rota}?formato=csv`)
        .set('Authorization', autorizacao);
      expect(csv.status, rota).toBe(200);
      expect(csv.text.startsWith('\uFEFF'), rota).toBe(true);
      expect(csv.text.split('\r\n')[0], rota).toContain(';');
    }
  });

  it('protege campos com separador ou aspas e formata centavos', () => {
    expect(gerarCsv(['a', 'b'], [['x;y', 'diz "oi"']])).toBe('\uFEFFa;b\r\n"x;y";"diz ""oi"""\r\n');
    expect(reais(123456)).toBe('1234,56');
    expect(reais(-5)).toBe('-0,05');
  });
});

describe('relatórios — desempenho (RNF-REL-01)', () => {
  it('gera cada relatório em menos de 5 segundos com o histórico de exemplo', async () => {
    const { app, autorizacao } = await preparar('ADMIN', true);
    const inicio = somarDias(hojeNaLoja(), -60);
    for (const rota of [
      `vendas-por-categoria?inicio=${inicio}`,
      `curva-abc?inicio=${inicio}`,
      'perdas-vencimento?meses=12',
      `dre?inicio=${inicio}`,
      `curva-abc?inicio=${inicio}&formato=csv`,
    ]) {
      const antes = performance.now();
      const res = await request(app)
        .get(`/api/relatorios/${rota}`)
        .set('Authorization', autorizacao);
      expect(res.status, rota).toBe(200);
      expect(performance.now() - antes, rota).toBeLessThan(5_000);
    }
  });
});
