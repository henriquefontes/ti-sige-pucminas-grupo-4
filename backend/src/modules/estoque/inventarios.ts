import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import {
  dataParaISO,
  rotasEstoque,
  type ContagensEntrada,
  type InventarioDetalhe,
  type InventarioResumo,
} from '@vitalis/shared';
import {
  ErroConflito,
  ErroNaoEncontrado,
  ErroRegraNegocio,
  ErroValidacao,
  emTransacao,
  exigirPerfil,
  idParam,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type ClienteBanco,
} from '../../core';
import { escriturar } from './livro';

export const routerInventarios = Router();
const somenteFarmaceutico = exigirPerfil('FARMACEUTICO');

const INCLUIR_RESUMO = {
  abertoPor: { select: { nome: true } },
  fechadoPor: { select: { nome: true } },
} satisfies Prisma.InventarioInclude;

const INCLUIR_DETALHE = {
  ...INCLUIR_RESUMO,
  itens: {
    include: { lote: { include: { produto: true } } },
    orderBy: [{ lote: { produto: { nome: 'asc' } } }, { lote: { validade: 'asc' } }],
  },
} satisfies Prisma.InventarioInclude;

function mapearResumo(
  i: Prisma.InventarioGetPayload<{ include: typeof INCLUIR_RESUMO }>,
): InventarioResumo {
  return {
    id: i.id,
    status: i.status,
    abertoEm: i.abertoEm.toISOString(),
    abertoPorNome: i.abertoPor.nome,
    fechadoEm: i.fechadoEm?.toISOString() ?? null,
    fechadoPorNome: i.fechadoPor?.nome ?? null,
    observacao: i.observacao,
  };
}

function mapearDetalhe(
  i: Prisma.InventarioGetPayload<{ include: typeof INCLUIR_DETALHE }>,
): InventarioDetalhe {
  return {
    ...mapearResumo(i),
    itens: i.itens.map((item) => ({
      id: item.id,
      loteId: item.loteId,
      loteNumero: item.lote.numero,
      validade: dataParaISO(item.lote.validade),
      produtoId: item.lote.produtoId,
      produtoNome: item.lote.produto.nome,
      quantidadeSistema: item.quantidadeSistema,
      quantidadeContada: item.quantidadeContada,
      diferenca:
        item.quantidadeContada === null ? null : item.quantidadeContada - item.quantidadeSistema,
    })),
  };
}

async function carregar(db: ClienteBanco, id: number) {
  const inventario = await db.inventario.findUnique({ where: { id }, include: INCLUIR_DETALHE });
  if (!inventario) throw new ErroNaoEncontrado('Inventário não encontrado');
  return inventario;
}

registrarRota(
  routerInventarios,
  rotasEstoque.listarInventarios,
  somenteFarmaceutico,
  async (_req, res) => {
    const lista = await prisma.inventario.findMany({
      include: INCLUIR_RESUMO,
      orderBy: { id: 'desc' },
    });
    res.json(lista.map(mapearResumo));
  },
);

// RF-EST-06: abre o inventário com uma fotografia do saldo de cada lote.
registrarRota(
  routerInventarios,
  rotasEstoque.abrirInventario,
  somenteFarmaceutico,
  async (req, res) => {
    const { observacao } = req.body as { observacao?: string };
    const usuario = usuarioDe(req);
    const inventario = await emTransacao(async (tx) => {
      if (await tx.inventario.findFirst({ where: { status: 'ABERTO' } })) {
        throw new ErroConflito('Já existe um inventário aberto. Feche-o antes de abrir outro.');
      }
      const lotes = await tx.lote.findMany({
        where: { quantidade: { gt: 0 }, produto: { ativo: true } },
      });
      const criado = await tx.inventario.create({
        data: {
          observacao: observacao || null,
          abertoPorId: usuario.id,
          itens: {
            create: lotes.map((l) => ({ loteId: l.id, quantidadeSistema: l.quantidade })),
          },
        },
      });
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'inventario.abrir',
          entidade: 'Inventario',
          entidadeId: criado.id,
          dados: { lotes: lotes.length },
        },
        tx,
      );
      return carregar(tx, criado.id);
    });
    res.status(201).json(mapearDetalhe(inventario));
  },
);

registrarRota(
  routerInventarios,
  rotasEstoque.obterInventario,
  somenteFarmaceutico,
  async (req, res) => {
    res.json(mapearDetalhe(await carregar(prisma, idParam(req))));
  },
);

registrarRota(
  routerInventarios,
  rotasEstoque.registrarContagens,
  somenteFarmaceutico,
  async (req, res) => {
    const id = idParam(req);
    const { contagens } = req.body as ContagensEntrada & {
      contagens: { loteId: number; quantidadeContada: number }[];
    };
    const inventario = await emTransacao(async (tx) => {
      const atual = await carregar(tx, id);
      if (atual.status !== 'ABERTO') throw new ErroRegraNegocio('O inventário já foi fechado');
      const itemPorLote = new Map(atual.itens.map((i) => [i.loteId, i]));
      for (const c of contagens) {
        const item = itemPorLote.get(c.loteId);
        if (!item) throw new ErroValidacao(`O lote ${c.loteId} não faz parte deste inventário`);
        await tx.itemInventario.update({
          where: { id: item.id },
          data: { quantidadeContada: c.quantidadeContada },
        });
      }
      return carregar(tx, id);
    });
    res.json(mapearDetalhe(inventario));
  },
);

// RF-EST-06: o fechamento ajusta as diferenças e registra o responsável.
registrarRota(
  routerInventarios,
  rotasEstoque.fecharInventario,
  somenteFarmaceutico,
  async (req, res) => {
    const id = idParam(req);
    const usuario = usuarioDe(req);
    const inventario = await emTransacao(async (tx) => {
      const atual = await carregar(tx, id);
      if (atual.status !== 'ABERTO') throw new ErroRegraNegocio('O inventário já foi fechado');
      const semContagem = atual.itens.filter((i) => i.quantidadeContada === null);
      if (semContagem.length > 0) {
        throw new ErroRegraNegocio(
          `Faltam ${semContagem.length} lote(s) sem contagem. Informe todas as contagens antes de fechar.`,
        );
      }

      const ajustes: { loteId: number; diferenca: number }[] = [];
      for (const item of atual.itens) {
        const diferenca = (item.quantidadeContada as number) - item.quantidadeSistema;
        if (diferenca === 0) continue;
        // A diferença é somada ao saldo atual, preservando vendas feitas durante a contagem.
        // Se o resultado ficasse negativo, a restrição CHECK do banco recusa a operação.
        const lote = await tx.lote.update({
          where: { id: item.loteId },
          data: { quantidade: { increment: diferenca } },
        });
        ajustes.push({ loteId: item.loteId, diferenca });
        // RF-EST-07: ajustes de controlados entram no livro (quantidade com sinal).
        await escriturar(tx, {
          produto: item.lote.produto,
          lote,
          tipo: 'AJUSTE',
          quantidade: diferenca,
          origemTipo: 'INVENTARIO',
          origemId: atual.id,
          usuarioId: usuario.id,
          observacao: `Ajuste de inventário: sistema ${item.quantidadeSistema}, contado ${item.quantidadeContada}`,
        });
      }

      await tx.inventario.update({
        where: { id },
        data: { status: 'FECHADO', fechadoPorId: usuario.id, fechadoEm: new Date() },
      });
      // RNF-GER-03
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'inventario.fechar',
          entidade: 'Inventario',
          entidadeId: id,
          dados: { ajustes },
        },
        tx,
      );
      return carregar(tx, id);
    });
    res.json(mapearDetalhe(inventario));
  },
);
