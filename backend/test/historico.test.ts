import { describe, expect, it } from 'vitest';
import { bancoDeTeste, carregarSeed } from './helpers';

describe('seed com histórico de exemplo', () => {
  it('é coerente com os lotes, o livro de controlados e as vendas', async () => {
    await carregarSeed({ historico: true });
    const db = bancoDeTeste();

    // Entrada na NF-e − vendido − perdido = saldo atual, para todo lote.
    const incoerentes = await db.$queryRaw<{ numero: string }[]>`
      SELECT l.numero FROM "Lote" l
      LEFT JOIN (SELECT "loteId", SUM(quantidade) q FROM "ItemNotaEntrada" GROUP BY 1) n
        ON n."loteId" = l.id
      LEFT JOIN (SELECT "loteId", SUM(quantidade) q FROM "ItemVenda" WHERE NOT cancelado GROUP BY 1) v
        ON v."loteId" = l.id
      LEFT JOIN (SELECT "loteId", SUM(quantidade) q FROM "Perda" GROUP BY 1) p
        ON p."loteId" = l.id
      WHERE l."notaEntradaId" IS NULL
         OR COALESCE(n.q, 0) - COALESCE(v.q, 0) - COALESCE(p.q, 0) <> l.quantidade`;
    expect(incoerentes).toEqual([]);

    // Livro de controlados fecha com o saldo de cada lote (RF-EST-07).
    const livro = await db.$queryRaw<{ numero: string }[]>`
      SELECT l.numero FROM "MovimentoControlado" m JOIN "Lote" l ON l.id = m."loteId"
      GROUP BY l.id
      HAVING SUM(CASE WHEN m.tipo = 'ENTRADA' THEN m.quantidade ELSE -m.quantidade END) <> l.quantidade`;
    expect(livro).toEqual([]);

    // Total de cada venda finalizada = soma dos itens não cancelados.
    const totais = await db.$queryRaw<{ id: number }[]>`
      SELECT v.id FROM "Venda" v
      WHERE v.status = 'FINALIZADA' AND v."totalCentavos" <>
        (SELECT COALESCE(SUM("subtotalCentavos"), 0) FROM "ItemVenda" i
         WHERE i."vendaId" = v.id AND NOT i.cancelado)`;
    expect(totais).toEqual([]);

    expect(await db.venda.count({ where: { status: 'FINALIZADA' } })).toBeGreaterThan(500);
    expect(await db.venda.count({ where: { status: 'CANCELADA' } })).toBeGreaterThan(0);
    expect(
      await db.perda.groupBy({ by: ['loteId'], where: { motivo: 'VENCIMENTO' } }),
    ).toHaveLength(7);
    expect(await db.movimentoControlado.count({ where: { status: 'INCONSISTENTE' } })).toBe(2);
    expect(await db.usuario.count({ where: { perfil: 'ADMIN', ativo: false } })).toBe(1);
    expect(
      await db.contaPagar.count({ where: { status: 'PAGA', origemTipo: 'MANUAL' } }),
    ).toBeGreaterThan(5);
    expect(
      (await db.fornecedor.findMany({ orderBy: { id: 'asc' } })).map((f) => f.prazoEntregaDias),
    ).toEqual([2, 3, 5]);
  });

  it('não entra no seed padrão dos testes', async () => {
    await carregarSeed();
    expect(await bancoDeTeste().venda.count()).toBe(0);
  });
});
