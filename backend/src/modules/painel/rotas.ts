import { Router } from 'express';
import {
  formatarBRL,
  hojeNaLoja,
  isoParaData,
  rotasPainel,
  somarDias,
  type PendenciaPainel,
  type ResumoPainel,
  type SerieVendasPainel,
} from '@vitalis/shared';
import { prisma, registrarRota, usuarioDe } from '../../core';
import {
  listarNomes,
  lotesVencendo,
  plural,
  produtosAbaixoDoMinimo,
  serieVendas,
  vendasDoDia,
  visibilidade,
} from './comum';

export const routerPainel = Router();

// RF-PAI-01, RF-PAI-04: indicadores do dia; o bloco que o perfil não pode ver volta null.
registrarRota(routerPainel, rotasPainel.resumo, async (req, res) => {
  const { perfil } = usuarioDe(req);
  const hoje = hojeNaLoja();

  const vendas = async (): Promise<ResumoPainel['vendas']> => {
    const [dia, semanaAnterior] = await Promise.all([
      vendasDoDia(hoje),
      vendasDoDia(somarDias(hoje, -7)),
    ]);
    const anterior = semanaAnterior.totalCentavos;
    return {
      totalCentavos: dia.totalCentavos,
      quantidadeVendas: dia.quantidade,
      ticketMedioCentavos: dia.quantidade ? Math.round(dia.totalCentavos / dia.quantidade) : 0,
      totalSemanaAnteriorCentavos: anterior,
      variacaoPercentual:
        anterior > 0 ? Math.round(((dia.totalCentavos - anterior) / anterior) * 1000) / 10 : null,
    };
  };

  const lotes = async (): Promise<ResumoPainel['lotesVencendo']> => {
    if (!visibilidade.lotes(perfil)) return null;
    const { dias, lotes } = await lotesVencendo(hoje);
    return {
      quantidadeLotes: lotes.length,
      custoCentavos: lotes.reduce((s, l) => s + l.quantidade * l.custoUnitarioCentavos, 0),
      dias,
    };
  };

  const contas = async (): Promise<ResumoPainel['contasPagarSemana']> => {
    if (!visibilidade.contas(perfil)) return null;
    const [semana, atrasadas] = await Promise.all([
      prisma.contaPagar.aggregate({
        where: {
          status: 'ABERTA',
          vencimento: { gte: isoParaData(hoje), lte: isoParaData(somarDias(hoje, 7)) },
        },
        _sum: { valorCentavos: true },
        _count: true,
      }),
      prisma.contaPagar.count({
        where: { status: 'ABERTA', vencimento: { lt: isoParaData(hoje) } },
      }),
    ]);
    return {
      totalCentavos: semana._sum.valorCentavos ?? 0,
      quantidade: semana._count,
      atrasadas,
    };
  };

  const [v, l, c] = await Promise.all([vendas(), lotes(), contas()]);
  const resposta: ResumoPainel = { data: hoje, vendas: v, lotesVencendo: l, contasPagarSemana: c };
  res.json(resposta);
});

// RF-PAI-02: série diária dos últimos 7 ou 30 dias (todos os perfis).
registrarRota(routerPainel, rotasPainel.vendas, async (req, res) => {
  const { dias } = req.query as unknown as { dias: number };
  const pontos = await serieVendas(dias);
  const resposta: SerieVendasPainel = {
    dias,
    totalCentavos: pontos.reduce((s, p) => s + p.totalCentavos, 0),
    pontos,
  };
  res.json(resposta);
});

// RF-PAI-03, RF-PAI-04: pendências com link para a tela que as resolve, filtradas pelo perfil.
registrarRota(routerPainel, rotasPainel.pendencias, async (req, res) => {
  const { perfil } = usuarioDe(req);
  const hoje = hojeNaLoja();
  const pendencias: PendenciaPainel[] = [];

  if (visibilidade.sngpc(perfil)) {
    // Movimentos inconsistentes ainda sem correção (mesmo critério do cabeçalho do SNGPC).
    const quantidade = await prisma.movimentoControlado.count({
      where: { status: 'INCONSISTENTE', correcoes: { none: {} } },
    });
    if (quantidade > 0) {
      pendencias.push({
        tipo: 'SNGPC_INCONSISTENTE',
        titulo: `${plural(quantidade, 'inconsistência', 'inconsistências')} no SNGPC`,
        detalhe: 'Corrigir antes da transmissão',
        quantidade,
        caminho: '/controlados',
        gravidade: 'ALTA',
      });
    }
  }

  if (visibilidade.contas(perfil)) {
    const atrasadas = await prisma.contaPagar.findMany({
      where: { status: 'ABERTA', vencimento: { lt: isoParaData(hoje) } },
      orderBy: { vencimento: 'asc' },
      select: { credor: true, valorCentavos: true },
    });
    if (atrasadas.length > 0) {
      const total = atrasadas.reduce((s, c) => s + c.valorCentavos, 0);
      pendencias.push({
        tipo: 'CONTAS_ATRASADAS',
        titulo: `${plural(atrasadas.length, 'conta a pagar vencida', 'contas a pagar vencidas')}`,
        detalhe: `${listarNomes(
          atrasadas.map((c) => c.credor),
          2,
          false,
        )} · ${formatarBRL(total)}`,
        quantidade: atrasadas.length,
        caminho: '/financeiro',
        gravidade: 'ALTA',
      });
    }
  }

  if (visibilidade.reposicao(perfil)) {
    const abaixo = await produtosAbaixoDoMinimo(hoje);
    if (abaixo.length > 0) {
      pendencias.push({
        tipo: 'ABAIXO_MINIMO',
        titulo: `${plural(abaixo.length, 'produto abaixo do mínimo', 'produtos abaixo do mínimo')}`,
        detalhe: `${listarNomes(abaixo.map((p) => p.nome))} · ver sugestões de reposição`,
        quantidade: abaixo.length,
        caminho: '/reposicao',
        gravidade: 'MEDIA',
      });
    }
  }

  if (visibilidade.lotes(perfil)) {
    const { dias, lotes } = await lotesVencendo(hoje);
    if (lotes.length > 0) {
      pendencias.push({
        tipo: 'LOTES_VENCENDO',
        titulo: `${plural(lotes.length, 'lote vence', 'lotes vencem')} em até ${dias} dias`,
        detalhe: listarNomes(lotes.map((l) => l.produto.nome)),
        quantidade: lotes.length,
        caminho: '/estoque',
        gravidade: 'MEDIA',
      });
    }
  }

  res.json(pendencias);
});
