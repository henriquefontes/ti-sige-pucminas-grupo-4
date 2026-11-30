import { Router } from 'express';
import { rotasVendas, type CancelamentoEntrada } from '@vitalis/shared';
import {
  ErroNaoEncontrado,
  ErroRegraNegocio,
  emTransacao,
  eventos,
  exigirPerfil,
  idParam,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type Tx,
} from '../../core';
import { mapearDetalhe } from './comum';
import { carregarVenda } from './vendas';

export const routerCancelamento = Router();
// RF-VEN-09: cancelamento só para FARMACEUTICO e ADMIN.
const somenteFarmaceutico = exigirPerfil('FARMACEUTICO');

/**
 * RF-VEN-09: cancela itens devolvendo a quantidade ao lote de origem e registrando o motivo e o
 * responsável. Nada é apagado.
 *
 * - Cancelamento de item: os totais da venda passam a refletir só os itens válidos (o desconto
 *   é recalculado na mesma proporção). O financeiro estorna a diferença.
 * - Cancelamento da venda inteira (ou do último item): a venda fica CANCELADA e mantém os totais
 *   originais como histórico. O financeiro estorna tudo o que foi lançado.
 */
async function cancelarItens(
  tx: Tx,
  vendaId: number,
  itemIds: number[] | 'todos',
  motivo: string,
  usuarioId: number,
) {
  const venda = await tx.venda.findUnique({ where: { id: vendaId }, include: { itens: true } });
  if (!venda) throw new ErroNaoEncontrado('Venda não encontrada');
  if (venda.status === 'CANCELADA') throw new ErroRegraNegocio('Esta venda já foi cancelada');

  const ativos = venda.itens.filter((i) => !i.cancelado);
  const alvo = itemIds === 'todos' ? ativos : ativos.filter((i) => itemIds.includes(i.id));
  if (itemIds !== 'todos') {
    const item = venda.itens.find((i) => itemIds.includes(i.id));
    if (!item) throw new ErroNaoEncontrado('Item não encontrado nesta venda');
    if (item.cancelado) throw new ErroRegraNegocio('Este item já foi cancelado');
  }

  const agora = new Date();
  for (const item of alvo) {
    await tx.itemVenda.update({
      where: { id: item.id },
      data: {
        cancelado: true,
        motivoCancelamento: motivo,
        canceladoEm: agora,
        canceladoPorId: usuarioId,
      },
    });
    // Devolve ao lote de origem (RNF-EST-03: saldo atualizado na hora).
    await tx.lote.update({
      where: { id: item.loteId },
      data: { quantidade: { increment: item.quantidade } },
    });
  }

  const restantes = ativos.filter((i) => !alvo.includes(i));
  const vendaInteira = restantes.length === 0;
  if (vendaInteira) {
    await tx.venda.update({
      where: { id: vendaId },
      data: {
        status: 'CANCELADA',
        canceladaEm: agora,
        motivoCancelamento: motivo,
        canceladaPorId: usuarioId,
      },
    });
  } else {
    const subtotal = restantes.reduce((s, i) => s + i.subtotalCentavos, 0);
    const desconto =
      venda.subtotalCentavos === 0
        ? 0
        : Math.round((venda.descontoCentavos * subtotal) / venda.subtotalCentavos);
    await tx.venda.update({
      where: { id: vendaId },
      data: {
        subtotalCentavos: subtotal,
        descontoCentavos: desconto,
        totalCentavos: subtotal - desconto,
      },
    });
  }

  const itensCanceladosIds = alvo.map((i) => i.id);
  await eventos.emitir('venda.cancelada', { vendaId, itensCanceladosIds, vendaInteira }, tx);
  // RNF-GER-03
  await registrarAuditoria(
    {
      usuarioId,
      acao: vendaInteira ? 'venda.cancelar' : 'venda.cancelar-item',
      entidade: 'Venda',
      entidadeId: vendaId,
      dados: { motivo, itensCanceladosIds, vendaInteira },
    },
    tx,
  );
}

registrarRota(routerCancelamento, rotasVendas.cancelar, somenteFarmaceutico, async (req, res) => {
  const id = idParam(req);
  const { motivo } = req.body as CancelamentoEntrada;
  const usuario = usuarioDe(req);
  await emTransacao((tx) => cancelarItens(tx, id, 'todos', motivo, usuario.id));
  res.json(mapearDetalhe(await carregarVenda(prisma, id), usuario));
});

registrarRota(
  routerCancelamento,
  rotasVendas.cancelarItem,
  somenteFarmaceutico,
  async (req, res) => {
    const id = idParam(req);
    const itemId = idParam(req, 'itemId');
    const { motivo } = req.body as CancelamentoEntrada;
    const usuario = usuarioDe(req);
    await emTransacao((tx) => cancelarItens(tx, id, [itemId], motivo, usuario.id));
    res.json(mapearDetalhe(await carregarVenda(prisma, id), usuario));
  },
);
