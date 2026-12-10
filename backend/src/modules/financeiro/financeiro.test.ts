import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hojeNaLoja, isoParaData, somarDias, type FormaPagamento } from '@vitalis/shared';
import { bancoDeTeste, carregarSeed, criarAppDeTeste, loginComo } from '../../../test/helpers';
import { emTransacao, eventos } from '../../core';
import { periodoFatura } from './ouvintes';

const db = bancoDeTeste();
const hoje = () => hojeNaLoja();
const dataISO = (d: Date) => d.toISOString().slice(0, 10);

async function preparar(perfil: 'FINANCEIRO' | 'ATENDENTE' = 'FINANCEIRO') {
  await carregarSeed();
  const app = await criarAppDeTeste();
  const { autorizacao, usuario } = await loginComo(perfil);
  return { app, autorizacao, usuario };
}

/** Cria uma venda direto no banco e emite venda.finalizada (o módulo de vendas pode não existir). */
async function venderDireto(
  forma: FormaPagamento,
  totalCentavos: number,
  opcoes: { operadorId?: number; convenioId?: number } = {},
) {
  const operador =
    opcoes.operadorId ?? (await db.usuario.findFirstOrThrow({ where: { perfil: 'ATENDENTE' } })).id;
  const lote = await db.lote.findFirstOrThrow({
    where: { produto: { tipoControle: 'NENHUM' }, quantidade: { gt: 0 } },
  });
  const venda = await db.venda.create({
    data: {
      operadorId: operador,
      convenioId: opcoes.convenioId ?? null,
      subtotalCentavos: totalCentavos,
      totalCentavos,
      formaPagamento: forma,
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
  await emTransacao((tx) => eventos.emitir('venda.finalizada', { vendaId: venda.id }, tx));
  return venda;
}

async function cancelarDireto(vendaId: number, novoTotal: number | null) {
  if (novoTotal === null) {
    await db.venda.update({ where: { id: vendaId }, data: { status: 'CANCELADA' } });
  } else {
    await db.venda.update({
      where: { id: vendaId },
      data: { subtotalCentavos: novoTotal, totalCentavos: novoTotal },
    });
  }
  await emTransacao((tx) =>
    eventos.emitir(
      'venda.cancelada',
      { vendaId, itensCanceladosIds: [], vendaInteira: novoTotal === null },
      tx,
    ),
  );
}

describe('lançamentos automáticos (RF-FIN-02, RF-FIN-04)', () => {
  it('cria uma conta a pagar por duplicata da NF-e', async () => {
    const { app, autorizacao } = await preparar();
    const fornecedor = await db.fornecedor.findFirstOrThrow();
    const nota = await db.notaEntrada.create({
      data: {
        fornecedorId: fornecedor.id,
        numero: '5001',
        serie: '1',
        chave: '3'.repeat(44),
        emissao: new Date(),
        valorTotalCentavos: 30_001,
        xmlOriginal: '<nfe/>',
        duplicatas: {
          create: [
            {
              numero: '001',
              vencimento: isoParaData(somarDias(hoje(), 30)),
              valorCentavos: 15_000,
            },
            {
              numero: '002',
              vencimento: isoParaData(somarDias(hoje(), 60)),
              valorCentavos: 15_001,
            },
          ],
        },
      },
    });
    await emTransacao((tx) =>
      eventos.emitir(
        'nota.entrada.registrada',
        { notaId: nota.id, fornecedorId: nota.fornecedorId, produtoIds: [] },
        tx,
      ),
    );

    const res = await request(app)
      .get('/api/financeiro/contas-pagar')
      .set('Authorization', autorizacao);
    const daNota = res.body.filter(
      (c: { origemId: number | null; origemTipo: string }) =>
        c.origemTipo === 'NOTA_ENTRADA' && c.origemId === nota.id,
    );
    expect(daNota).toHaveLength(2);
    expect(daNota.map((c: { valorCentavos: number }) => c.valorCentavos)).toEqual([15_000, 15_001]);
    expect(daNota[0]).toMatchObject({
      credor: fornecedor.nome,
      vencimento: somarDias(hoje(), 30),
      automatica: true,
      origemDescricao: 'NF-e 5001 · dup. 001',
    });
  });

  it('venda no cartão vira conta a receber com o prazo da operadora', async () => {
    const { app, autorizacao } = await preparar();
    const credito = await venderDireto('CARTAO_CREDITO', 12_345);
    const debito = await venderDireto('CARTAO_DEBITO', 5_000);
    const res = await request(app)
      .get('/api/financeiro/contas-receber')
      .set('Authorization', autorizacao);
    const porVenda = (id: number) =>
      res.body.find(
        (c: { origemTipo: string; origemId: number }) =>
          c.origemTipo === 'VENDA_CARTAO' && c.origemId === id,
      );
    expect(porVenda(credito.id)).toMatchObject({
      valorCentavos: 12_345,
      vencimento: somarDias(hoje(), 30),
    });
    expect(porVenda(debito.id)).toMatchObject({
      valorCentavos: 5_000,
      vencimento: somarDias(hoje(), 1),
    });
    expect(porVenda(credito.id).origemDescricao).toBe(`Venda ${credito.numero}`);
  });

  it('venda no convênio entra na fatura aberta do período', async () => {
    const { app, autorizacao } = await preparar();
    const convenio = await db.convenio.findFirstOrThrow();
    await venderDireto('CONVENIO', 4_000, { convenioId: convenio.id });
    await venderDireto('CONVENIO', 6_000, { convenioId: convenio.id });
    const faturas = await db.contaReceber.findMany({ where: { origemTipo: 'FATURA_CONVENIO' } });
    expect(faturas).toHaveLength(1);
    expect(faturas[0].valorCentavos).toBe(10_000);
    const { fim } = periodoFatura(hoje(), convenio.diaFechamento);
    expect(dataISO(faturas[0].vencimento)).toBe(somarDias(fim, convenio.diasParaPagamento));

    const res = await request(app)
      .get('/api/financeiro/contas-receber')
      .set('Authorization', autorizacao);
    const fatura = res.body.find((c: { id: number }) => c.id === faturas[0].id);
    expect(fatura.quantidadeVendasFatura).toBe(2);
  });

  it('calcula o período da fatura pelo dia de fechamento', () => {
    expect(periodoFatura('2026-11-10', 25)).toEqual({ inicio: '2026-10-26', fim: '2026-11-25' });
    expect(periodoFatura('2026-11-26', 25)).toEqual({ inicio: '2026-11-26', fim: '2026-12-25' });
    expect(periodoFatura('2026-12-30', 20)).toEqual({ inicio: '2026-12-21', fim: '2027-01-20' });
  });

  it('dinheiro e Pix entram no caixa e o saldo reflete na hora (RNF-FIN-03)', async () => {
    const { app, autorizacao } = await preparar();
    const antes = await request(app)
      .get('/api/financeiro/resumo')
      .set('Authorization', autorizacao);
    await venderDireto('DINHEIRO', 1_990);
    await venderDireto('PIX', 2_010);
    const depois = await request(app)
      .get('/api/financeiro/resumo')
      .set('Authorization', autorizacao);
    expect(depois.body.saldoCaixaCentavos - antes.body.saldoCaixaCentavos).toBe(4_000);
  });
});

describe('estornos (RNF-FIN-02)', () => {
  it('estorna venda cancelada no dinheiro, no cartão e no convênio', async () => {
    const { app, autorizacao } = await preparar();
    const saldo = async () =>
      (await request(app).get('/api/financeiro/resumo').set('Authorization', autorizacao)).body
        .saldoCaixaCentavos;

    const inicial = await saldo();
    const dinheiro = await venderDireto('DINHEIRO', 3_000);
    await cancelarDireto(dinheiro.id, 1_000); // cancelamento de item: devolve 20,00
    expect((await saldo()) - inicial).toBe(1_000);
    await cancelarDireto(dinheiro.id, null); // venda inteira: devolve o restante
    expect(await saldo()).toBe(inicial);
    const saidas = await db.movimentoCaixa.findMany({
      where: { origemTipo: 'CANCELAMENTO_VENDA', origemId: dinheiro.id },
    });
    expect(saidas.map((m) => m.valorCentavos)).toEqual([2_000, 1_000]);

    const cartao = await venderDireto('CARTAO_CREDITO', 8_000);
    await cancelarDireto(cartao.id, 5_000);
    const contas = await db.contaReceber.findMany({
      where: { origemTipo: 'VENDA_CARTAO', origemId: cartao.id },
      orderBy: { id: 'asc' },
    });
    expect(contas.map((c) => [c.status, c.valorCentavos])).toEqual([
      ['ESTORNADA', 8_000],
      ['ABERTA', 5_000],
    ]);
    expect(contas[1].estornoDeId).toBe(contas[0].id);

    const convenio = await db.convenio.findFirstOrThrow();
    const conv = await venderDireto('CONVENIO', 9_000, { convenioId: convenio.id });
    await cancelarDireto(conv.id, null);
    const fatura = await db.contaReceber.findFirstOrThrow({
      where: { origemTipo: 'FATURA_CONVENIO' },
    });
    expect(fatura.valorCentavos).toBe(0);
    const itens = await db.itemFaturaConvenio.findMany({ where: { vendaId: conv.id } });
    expect(itens).toHaveLength(1);
    expect(itens[0].estornadoEm).not.toBeNull();
  });

  it('baixa e estorno de conta a pagar criam movimentos e nada é apagado', async () => {
    const { app, autorizacao } = await preparar();
    const saldo = async () =>
      (await request(app).get('/api/financeiro/resumo').set('Authorization', autorizacao)).body
        .saldoCaixaCentavos;
    const criada = await request(app)
      .post('/api/financeiro/contas-pagar')
      .set('Authorization', autorizacao)
      .send({
        credor: 'Gráfica Central',
        descricao: 'Sacolas personalizadas',
        vencimento: somarDias(hoje(), 3),
        valorCentavos: 45_090,
        formaPagamento: 'PIX',
      });
    expect(criada.status).toBe(201);
    expect(criada.body).toMatchObject({ automatica: false, situacaoPrazo: 'VENCE_EM_BREVE' });

    const inicial = await saldo();
    const paga = await request(app)
      .post(`/api/financeiro/contas-pagar/${criada.body.id}/baixa`)
      .set('Authorization', autorizacao)
      .send({});
    expect(paga.body.status).toBe('PAGA');
    expect(inicial - (await saldo())).toBe(45_090);

    const estorno = await request(app)
      .post(`/api/financeiro/contas-pagar/${criada.body.id}/estorno`)
      .set('Authorization', autorizacao)
      .send({ motivo: 'Pagamento em duplicidade' });
    expect(estorno.body.status).toBe('ESTORNADA');
    expect(await saldo()).toBe(inicial);
    const movimentos = await db.movimentoCaixa.findMany({ where: { origemId: criada.body.id } });
    expect(movimentos.map((m) => m.origemTipo).sort()).toEqual([
      'CONTA_PAGAR',
      'ESTORNO_CONTA_PAGAR',
    ]);

    const repetido = await request(app)
      .post(`/api/financeiro/contas-pagar/${criada.body.id}/estorno`)
      .set('Authorization', autorizacao)
      .send({ motivo: 'De novo' });
    expect(repetido.status).toBe(422);
  });

  it('recebe e estorna conta a receber manual', async () => {
    const { app, autorizacao } = await preparar();
    const criada = await request(app)
      .post('/api/financeiro/contas-receber')
      .set('Authorization', autorizacao)
      .send({
        pagador: 'Clínica Bem Viver',
        descricao: 'Venda corporativa',
        vencimento: hoje(),
        valorCentavos: 10_000,
      });
    const recebida = await request(app)
      .post(`/api/financeiro/contas-receber/${criada.body.id}/baixa`)
      .set('Authorization', autorizacao)
      .send({ data: hoje() });
    expect(recebida.body.status).toBe('RECEBIDA');
    const estornada = await request(app)
      .post(`/api/financeiro/contas-receber/${criada.body.id}/estorno`)
      .set('Authorization', autorizacao)
      .send({ motivo: 'Cheque devolvido' });
    expect(estornada.body.status).toBe('ESTORNADA');
  });
});

describe('indicadores, alertas e fluxo de caixa (RF-FIN-06, RF-FIN-07)', () => {
  it('soma em centavos sem erro de arredondamento', async () => {
    const { app, autorizacao } = await preparar();
    await db.contaPagar.deleteMany();
    for (const valor of [10, 20, 70_000_001]) {
      await request(app)
        .post('/api/financeiro/contas-pagar')
        .set('Authorization', autorizacao)
        .send({
          credor: 'Teste',
          descricao: 'Centavos',
          vencimento: somarDias(hoje(), 1),
          valorCentavos: valor,
          formaPagamento: 'PIX',
        });
    }
    const resumo = await request(app)
      .get('/api/financeiro/resumo')
      .set('Authorization', autorizacao);
    expect(resumo.body.aPagar30DiasCentavos).toBe(70_000_031);
  });

  it('destaca vencidas e as que vencem em 7 dias', async () => {
    const { app, autorizacao } = await preparar();
    const res = await request(app).get('/api/financeiro/alertas').set('Authorization', autorizacao);
    expect(res.body.vencidas.pagar.length).toBeGreaterThan(0);
    for (const c of res.body.vencidas.pagar) expect(c.situacaoPrazo).toBe('VENCIDA');
    for (const c of res.body.vencemEm7Dias.pagar) {
      expect(c.situacaoPrazo).toBe('VENCE_EM_BREVE');
      expect(c.vencimento <= somarDias(hoje(), 7)).toBe(true);
    }
  });

  it('projeta o fluxo de caixa por semana', async () => {
    const { app, autorizacao } = await preparar();
    await db.contaPagar.deleteMany();
    await db.contaReceber.deleteMany();
    const criar = (vencimento: string, valor: number, tipo: 'pagar' | 'receber') =>
      tipo === 'pagar'
        ? db.contaPagar.create({
            data: {
              credor: 'X',
              descricao: 'X',
              vencimento: isoParaData(vencimento),
              valorCentavos: valor,
            },
          })
        : db.contaReceber.create({
            data: {
              pagador: 'Y',
              descricao: 'Y',
              vencimento: isoParaData(vencimento),
              valorCentavos: valor,
            },
          });
    await criar(somarDias(hoje(), -2), 1_000, 'pagar'); // vencida: semana 1
    await criar(somarDias(hoje(), 3), 5_000, 'receber');
    await criar(somarDias(hoje(), 9), 2_000, 'pagar');
    await criar(somarDias(hoje(), 20), 7_000, 'receber');

    const res = await request(app)
      .get('/api/financeiro/fluxo-caixa?semanas=4')
      .set('Authorization', autorizacao);
    expect(res.status).toBe(200);
    const s = res.body.semanas;
    expect(s).toHaveLength(4);
    expect(s.map((w: { entradasCentavos: number }) => w.entradasCentavos)).toEqual([
      5_000, 0, 7_000, 0,
    ]);
    expect(s.map((w: { saidasCentavos: number }) => w.saidasCentavos)).toEqual([
      1_000, 2_000, 0, 0,
    ]);
    expect(s[3].saldoProjetadoCentavos).toBe(res.body.saldoInicialCentavos + 9_000);
    expect(s[0].inicio).toBe(hoje());
  });

  it('restringe as contas ao perfil financeiro', async () => {
    const { app } = await preparar();
    const atendente = await loginComo('ATENDENTE');
    const res = await request(app)
      .get('/api/financeiro/contas-pagar')
      .set('Authorization', atendente.autorizacao);
    expect(res.status).toBe(403);
  });
});

describe('caixa diário (RF-FIN-08)', () => {
  it('abre, soma as vendas por forma de pagamento e fecha com a diferença', async () => {
    const { app, autorizacao, usuario } = await preparar('ATENDENTE');
    const aberto = await request(app)
      .post('/api/financeiro/caixa/abrir')
      .set('Authorization', autorizacao)
      .send({ valorAberturaCentavos: 20_000 });
    expect(aberto.status).toBe(201);
    const duplicado = await request(app)
      .post('/api/financeiro/caixa/abrir')
      .set('Authorization', autorizacao)
      .send({ valorAberturaCentavos: 0 });
    expect(duplicado.status).toBe(409);

    await venderDireto('DINHEIRO', 3_500, { operadorId: usuario.id });
    await venderDireto('PIX', 1_200, { operadorId: usuario.id });
    await venderDireto('CARTAO_DEBITO', 4_300, { operadorId: usuario.id });

    const atual = await request(app)
      .get('/api/financeiro/caixa/atual')
      .set('Authorization', autorizacao);
    expect(atual.body.totaisPorForma).toMatchObject({
      DINHEIRO: 3_500,
      PIX: 1_200,
      CARTAO_DEBITO: 4_300,
    });
    expect(atual.body.totalVendasCentavos).toBe(9_000);
    expect(atual.body.esperadoEmDinheiroCentavos).toBe(23_500);

    const fechado = await request(app)
      .post('/api/financeiro/caixa/fechar')
      .set('Authorization', autorizacao)
      .send({ valorFechamentoCentavos: 23_400, observacao: 'Faltou troco' });
    expect(fechado.status).toBe(200);
    expect(fechado.body.diferencaCentavos).toBe(-100);

    const historico = await request(app)
      .get('/api/financeiro/caixa/historico')
      .set('Authorization', autorizacao);
    expect(historico.body).toHaveLength(1);
    expect(
      (await request(app).get('/api/financeiro/caixa/atual').set('Authorization', autorizacao))
        .body,
    ).toBeNull();
  });
});
