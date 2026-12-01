import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { rotasEstoque, type Perda, type PerdaEntrada } from '@vitalis/shared';
import {
  ErroNaoEncontrado,
  ErroRegraNegocio,
  emTransacao,
  exigirPerfil,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
} from '../../core';
import { escriturar } from './livro';

export const routerPerdas = Router();
const somenteFarmaceutico = exigirPerfil('FARMACEUTICO');

const INCLUIR_PERDA = {
  lote: { include: { produto: true } },
  usuario: { select: { nome: true } },
} satisfies Prisma.PerdaInclude;

function mapearPerda(p: Prisma.PerdaGetPayload<{ include: typeof INCLUIR_PERDA }>): Perda {
  return {
    id: p.id,
    loteId: p.loteId,
    loteNumero: p.lote.numero,
    produtoId: p.lote.produtoId,
    produtoNome: p.lote.produto.nome,
    quantidade: p.quantidade,
    motivo: p.motivo,
    observacao: p.observacao,
    usuarioNome: p.usuario.nome,
    criadoEm: p.criadoEm.toISOString(),
  };
}

registrarRota(routerPerdas, rotasEstoque.listarPerdas, somenteFarmaceutico, async (_req, res) => {
  const perdas = await prisma.perda.findMany({ include: INCLUIR_PERDA, orderBy: { id: 'desc' } });
  res.json(perdas.map(mapearPerda));
});

// RF-EST-05: perda com motivo e responsável, baixando a quantidade do lote.
registrarRota(routerPerdas, rotasEstoque.registrarPerda, somenteFarmaceutico, async (req, res) => {
  const entrada = req.body as PerdaEntrada & { loteId: number };
  const usuario = usuarioDe(req);

  const perda = await emTransacao(async (tx) => {
    const lote = await tx.lote.findUnique({
      where: { id: entrada.loteId },
      include: { produto: true },
    });
    if (!lote) throw new ErroNaoEncontrado('Lote não encontrado');

    // RNF-EST-03: baixa condicional; o saldo nunca fica negativo.
    const baixa = await tx.lote.updateMany({
      where: { id: lote.id, quantidade: { gte: entrada.quantidade } },
      data: { quantidade: { decrement: entrada.quantidade } },
    });
    if (baixa.count === 0) {
      throw new ErroRegraNegocio(
        `Saldo insuficiente no lote ${lote.numero}: há ${lote.quantidade} unidade(s)`,
      );
    }

    const criada = await tx.perda.create({
      data: {
        loteId: lote.id,
        quantidade: entrada.quantidade,
        motivo: entrada.motivo,
        observacao: entrada.observacao || null,
        usuarioId: usuario.id,
      },
      include: INCLUIR_PERDA,
    });
    // RF-EST-07: perdas de controlados entram no livro.
    await escriturar(tx, {
      produto: lote.produto,
      lote,
      tipo: 'PERDA',
      quantidade: entrada.quantidade,
      origemTipo: 'PERDA',
      origemId: criada.id,
      usuarioId: usuario.id,
      observacao: entrada.observacao,
    });
    // RNF-GER-03
    await registrarAuditoria(
      {
        usuarioId: usuario.id,
        acao: 'perda.registrar',
        entidade: 'Perda',
        entidadeId: criada.id,
        dados: { loteId: lote.id, quantidade: entrada.quantidade, motivo: entrada.motivo },
      },
      tx,
    );
    return criada;
  });
  res.status(201).json(mapearPerda(perda));
});
