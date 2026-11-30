import { Router } from 'express';
import type { CaixaDiario as CaixaDb, Prisma } from '@prisma/client';
import {
  FORMAS_PAGAMENTO,
  rotasFinanceiro,
  type CaixaDiario,
  type TotaisPorForma,
} from '@vitalis/shared';
import {
  ErroConflito,
  ErroRegraNegocio,
  emTransacao,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type ClienteBanco,
} from '../../core';
import { perfisCaixa } from './comum';

export const routerCaixa = Router();

type CaixaComOperador = CaixaDb & { operador: { nome: string } };

/** RF-FIN-08: total de vendas finalizadas do operador no período do caixa, por forma. */
async function totaisDoCaixa(db: ClienteBanco, caixa: CaixaDb): Promise<TotaisPorForma> {
  const grupos = await db.venda.groupBy({
    by: ['formaPagamento'],
    where: {
      operadorId: caixa.operadorId,
      status: 'FINALIZADA',
      criadoEm: { gte: caixa.abertoEm, ...(caixa.fechadoEm ? { lte: caixa.fechadoEm } : {}) },
    },
    _sum: { totalCentavos: true },
  });
  return Object.fromEntries(
    FORMAS_PAGAMENTO.map((f) => [
      f,
      grupos.find((g) => g.formaPagamento === f)?._sum.totalCentavos ?? 0,
    ]),
  ) as TotaisPorForma;
}

async function mapearCaixa(db: ClienteBanco, caixa: CaixaComOperador): Promise<CaixaDiario> {
  // Caixa fechado usa os totais gravados no fechamento; aberto, os totais do momento.
  const totaisPorForma =
    (caixa.totaisPorForma as TotaisPorForma | null) ?? (await totaisDoCaixa(db, caixa));
  const totalVendasCentavos = FORMAS_PAGAMENTO.reduce((s, f) => s + totaisPorForma[f], 0);
  const esperadoEmDinheiroCentavos = caixa.valorAberturaCentavos + totaisPorForma.DINHEIRO;
  return {
    id: caixa.id,
    operadorId: caixa.operadorId,
    operadorNome: caixa.operador.nome,
    abertoEm: caixa.abertoEm.toISOString(),
    valorAberturaCentavos: caixa.valorAberturaCentavos,
    fechadoEm: caixa.fechadoEm?.toISOString() ?? null,
    valorFechamentoCentavos: caixa.valorFechamentoCentavos,
    totaisPorForma,
    totalVendasCentavos,
    esperadoEmDinheiroCentavos,
    diferencaCentavos:
      caixa.valorFechamentoCentavos == null
        ? null
        : caixa.valorFechamentoCentavos - esperadoEmDinheiroCentavos,
    observacao: caixa.observacao,
  };
}

const INCLUIR = { operador: { select: { nome: true } } } satisfies Prisma.CaixaDiarioInclude;

function caixaAberto(db: ClienteBanco, operadorId: number) {
  return db.caixaDiario.findFirst({
    where: { operadorId, fechadoEm: null },
    include: INCLUIR,
    orderBy: { id: 'desc' },
  });
}

// RF-FIN-08: abertura do caixa com o valor inicial da gaveta.
registrarRota(routerCaixa, rotasFinanceiro.abrirCaixa, perfisCaixa, async (req, res) => {
  const { valorAberturaCentavos } = req.body as { valorAberturaCentavos: number };
  const usuario = usuarioDe(req);
  const caixa = await emTransacao(async (tx) => {
    if (await caixaAberto(tx, usuario.id)) {
      throw new ErroConflito('Você já tem um caixa aberto. Feche-o antes de abrir outro.');
    }
    const criado = await tx.caixaDiario.create({
      data: { operadorId: usuario.id, valorAberturaCentavos },
      include: INCLUIR,
    });
    await registrarAuditoria(
      {
        usuarioId: usuario.id,
        acao: 'caixa.abrir',
        entidade: 'CaixaDiario',
        entidadeId: criado.id,
        dados: { valorAberturaCentavos },
      },
      tx,
    );
    return criado;
  });
  res.status(201).json(await mapearCaixa(prisma, caixa));
});

// RF-FIN-08: fechamento com o total por forma de pagamento.
registrarRota(routerCaixa, rotasFinanceiro.fecharCaixa, perfisCaixa, async (req, res) => {
  const { valorFechamentoCentavos, observacao } = req.body as {
    valorFechamentoCentavos: number;
    observacao?: string;
  };
  const usuario = usuarioDe(req);
  const caixa = await emTransacao(async (tx) => {
    const aberto = await caixaAberto(tx, usuario.id);
    if (!aberto) throw new ErroRegraNegocio('Não há caixa aberto para fechar');
    const fechadoEm = new Date();
    const totais = await totaisDoCaixa(tx, { ...aberto, fechadoEm });
    const fechado = await tx.caixaDiario.update({
      where: { id: aberto.id },
      data: {
        fechadoEm,
        valorFechamentoCentavos,
        totaisPorForma: totais,
        observacao: observacao || null,
      },
      include: INCLUIR,
    });
    await registrarAuditoria(
      {
        usuarioId: usuario.id,
        acao: 'caixa.fechar',
        entidade: 'CaixaDiario',
        entidadeId: aberto.id,
        dados: { valorFechamentoCentavos, totais },
      },
      tx,
    );
    return fechado;
  });
  res.json(await mapearCaixa(prisma, caixa));
});

registrarRota(routerCaixa, rotasFinanceiro.caixaAtual, perfisCaixa, async (req, res) => {
  const caixa = await caixaAberto(prisma, usuarioDe(req).id);
  res.json(caixa ? await mapearCaixa(prisma, caixa) : null);
});

// Histórico: o financeiro vê todos os caixas; o atendente, só os seus.
registrarRota(routerCaixa, rotasFinanceiro.historicoCaixa, perfisCaixa, async (req, res) => {
  const usuario = usuarioDe(req);
  const todos = usuario.perfil === 'FINANCEIRO' || usuario.perfil === 'ADMIN';
  const caixas = await prisma.caixaDiario.findMany({
    where: todos ? {} : { operadorId: usuario.id },
    include: INCLUIR,
    orderBy: { id: 'desc' },
    take: 60,
  });
  res.json(await Promise.all(caixas.map((c) => mapearCaixa(prisma, c))));
});
