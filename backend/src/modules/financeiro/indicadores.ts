import { Router } from 'express';
import {
  isoParaData,
  rotasFinanceiro,
  somarDias,
  type AlertasFinanceiro,
  type FluxoCaixa,
  type ResumoFinanceiro,
} from '@vitalis/shared';
import { prisma, registrarRota, type ClienteBanco } from '../../core';
import {
  INCLUIR_CONTA_PAGAR,
  INCLUIR_CONTA_RECEBER,
  contextoPrazo,
  mapearContaPagar,
  mapearContasReceber,
  somenteFinanceiro,
} from './comum';

export const routerIndicadores = Router();

/** RF-FIN-05: o saldo em caixa é sempre a soma dos movimentos (inteiros em centavos). */
export async function saldoEmCaixa(db: ClienteBanco = prisma): Promise<number> {
  const grupos = await db.movimentoCaixa.groupBy({ by: ['tipo'], _sum: { valorCentavos: true } });
  const total = (tipo: 'ENTRADA' | 'SAIDA') =>
    grupos.find((g) => g.tipo === tipo)?._sum.valorCentavos ?? 0;
  return total('ENTRADA') - total('SAIDA');
}

// RNF-FIN-03: os indicadores são calculados na hora, refletindo cada lançamento.
registrarRota(routerIndicadores, rotasFinanceiro.resumo, somenteFinanceiro, async (_req, res) => {
  const { hoje } = await contextoPrazo();
  const em30 = isoParaData(somarDias(hoje, 30));
  const [saldoCaixaCentavos, receber, pagar, atraso] = await Promise.all([
    saldoEmCaixa(),
    prisma.contaReceber.aggregate({
      where: { status: 'ABERTA', vencimento: { lte: em30 } },
      _sum: { valorCentavos: true },
    }),
    prisma.contaPagar.aggregate({
      where: { status: 'ABERTA', vencimento: { lte: em30 } },
      _sum: { valorCentavos: true },
    }),
    prisma.contaPagar.aggregate({
      where: { status: 'ABERTA', vencimento: { lt: isoParaData(hoje) } },
      _sum: { valorCentavos: true },
    }),
  ]);
  const resposta: ResumoFinanceiro = {
    saldoCaixaCentavos,
    aReceber30DiasCentavos: receber._sum.valorCentavos ?? 0,
    aPagar30DiasCentavos: pagar._sum.valorCentavos ?? 0,
    emAtrasoCentavos: atraso._sum.valorCentavos ?? 0,
  };
  res.json(resposta);
});

// RF-FIN-06: contas vencidas e que vencem nos próximos dias (padrão 7).
registrarRota(routerIndicadores, rotasFinanceiro.alertas, somenteFinanceiro, async (_req, res) => {
  const ctx = await contextoPrazo();
  const hoje = isoParaData(ctx.hoje);
  const limite = isoParaData(ctx.limite);
  const [pagarVencidas, pagarEmBreve, receberVencidas, receberEmBreve] = await Promise.all([
    prisma.contaPagar.findMany({
      where: { status: 'ABERTA', vencimento: { lt: hoje } },
      include: INCLUIR_CONTA_PAGAR,
      orderBy: { vencimento: 'asc' },
    }),
    prisma.contaPagar.findMany({
      where: { status: 'ABERTA', vencimento: { gte: hoje, lte: limite } },
      include: INCLUIR_CONTA_PAGAR,
      orderBy: { vencimento: 'asc' },
    }),
    prisma.contaReceber.findMany({
      where: { status: 'ABERTA', vencimento: { lt: hoje } },
      include: INCLUIR_CONTA_RECEBER,
      orderBy: { vencimento: 'asc' },
    }),
    prisma.contaReceber.findMany({
      where: { status: 'ABERTA', vencimento: { gte: hoje, lte: limite } },
      include: INCLUIR_CONTA_RECEBER,
      orderBy: { vencimento: 'asc' },
    }),
  ]);
  const resposta: AlertasFinanceiro = {
    vencidas: {
      pagar: pagarVencidas.map((c) => mapearContaPagar(c, ctx)),
      receber: await mapearContasReceber(receberVencidas, ctx, prisma),
    },
    vencemEm7Dias: {
      pagar: pagarEmBreve.map((c) => mapearContaPagar(c, ctx)),
      receber: await mapearContasReceber(receberEmBreve, ctx, prisma),
    },
  };
  res.json(resposta);
});

/**
 * RF-FIN-07: fluxo de caixa projetado por semana a partir de hoje.
 * Entradas = contas a receber abertas; saídas = contas a pagar abertas, pelo vencimento.
 * Contas já vencidas e ainda abertas entram na primeira semana.
 */
registrarRota(
  routerIndicadores,
  rotasFinanceiro.fluxoCaixa,
  somenteFinanceiro,
  async (req, res) => {
    const { semanas } = req.query as unknown as { semanas: number };
    const { hoje } = await contextoPrazo();
    const fimPeriodo = isoParaData(somarDias(hoje, semanas * 7 - 1));
    const [saldoInicialCentavos, receber, pagar] = await Promise.all([
      saldoEmCaixa(),
      prisma.contaReceber.findMany({
        where: { status: 'ABERTA', vencimento: { lte: fimPeriodo } },
        select: { vencimento: true, valorCentavos: true },
      }),
      prisma.contaPagar.findMany({
        where: { status: 'ABERTA', vencimento: { lte: fimPeriodo } },
        select: { vencimento: true, valorCentavos: true },
      }),
    ]);
    const indiceSemana = (vencimento: Date) => {
      const dias = Math.floor((vencimento.getTime() - isoParaData(hoje).getTime()) / 86_400_000);
      return Math.max(0, Math.floor(dias / 7));
    };
    const entradas = new Array<number>(semanas).fill(0);
    const saidas = new Array<number>(semanas).fill(0);
    for (const c of receber) entradas[indiceSemana(c.vencimento)] += c.valorCentavos;
    for (const c of pagar) saidas[indiceSemana(c.vencimento)] += c.valorCentavos;

    let saldo = saldoInicialCentavos;
    const resposta: FluxoCaixa = {
      saldoInicialCentavos,
      semanas: entradas.map((entradasCentavos, i) => {
        saldo += entradasCentavos - saidas[i];
        return {
          inicio: somarDias(hoje, i * 7),
          fim: somarDias(hoje, i * 7 + 6),
          entradasCentavos,
          saidasCentavos: saidas[i],
          saldoProjetadoCentavos: saldo,
        };
      }),
    };
    res.json(resposta);
  },
);
