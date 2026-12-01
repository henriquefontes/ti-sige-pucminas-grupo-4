import type { MapaEventos } from '@vitalis/shared';
import type { Tx } from '../../core';
import { escriturar, tipoReceitaDoProduto } from './livro';

/**
 * RF-EST-07: saídas de controlados e antimicrobianos geradas pelas vendas, escrituradas
 * dentro da transação da venda (se falhar, a venda inteira é desfeita).
 */
export async function aoFinalizarVenda({ vendaId }: MapaEventos['venda.finalizada'], tx: Tx) {
  const venda = await tx.venda.findUnique({
    where: { id: vendaId },
    include: { itens: { include: { produto: true, lote: true } }, receitas: true },
  });
  if (!venda) return;
  for (const item of venda.itens) {
    if (item.cancelado || item.produto.tipoControle === 'NENHUM') continue;
    const tipo = tipoReceitaDoProduto(item.produto);
    const receita = venda.receitas.find((r) => r.tipo === tipo) ?? venda.receitas[0] ?? null;
    await escriturar(tx, {
      produto: item.produto,
      lote: item.lote,
      tipo: 'SAIDA',
      quantidade: item.quantidade,
      origemTipo: 'VENDA',
      origemId: venda.id,
      receita,
      usuarioId: venda.operadorId,
    });
  }
}

/** RF-EST-07: a devolução ao lote (cancelamento) é registrada como ENTRADA no livro. */
export async function aoCancelarVenda(
  { vendaId, itensCanceladosIds }: MapaEventos['venda.cancelada'],
  tx: Tx,
) {
  const itens = await tx.itemVenda.findMany({
    where: { vendaId, id: { in: itensCanceladosIds } },
    include: { produto: true, lote: true, venda: { select: { canceladaPorId: true } } },
  });
  for (const item of itens) {
    await escriturar(tx, {
      produto: item.produto,
      lote: item.lote,
      tipo: 'ENTRADA',
      quantidade: item.quantidade,
      origemTipo: 'CANCELAMENTO_VENDA',
      origemId: vendaId,
      usuarioId: item.canceladoPorId ?? item.venda.canceladaPorId,
      observacao: item.motivoCancelamento ?? undefined,
    });
  }
}
