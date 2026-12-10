import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import {
  dataParaISO,
  hojeNaLoja,
  isoParaData,
  rotasReposicao,
  somarDias,
  type GerarPedidosEntrada,
  type MapaEventos,
  type PedidoCompra,
  type PedidoCompraDetalhe,
  type StatusPedidoCompra,
} from '@vitalis/shared';
import type { z } from 'zod';
import {
  emTransacao,
  ErroNaoEncontrado,
  ErroRegraNegocio,
  ErroValidacao,
  exigirPerfil,
  idParam,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type ClienteBanco,
  type Tx,
} from '../../core';
import { calcularSugestoes, ultimaEntradaPorProduto } from './calculo';

export const routerReposicao = Router();
const somenteFarmaceutico = exigirPerfil('FARMACEUTICO');

const INCLUIR_PEDIDO = {
  fornecedor: true,
  usuario: { select: { nome: true } },
  itens: { include: { produto: { select: { nome: true } } }, orderBy: { id: 'asc' } },
  contasPagar: { where: { origemTipo: 'PEDIDO_COMPRA' }, orderBy: { id: 'desc' } },
} satisfies Prisma.PedidoCompraInclude;

type PedidoCompleto = Prisma.PedidoCompraGetPayload<{ include: typeof INCLUIR_PEDIDO }>;

function mapearPedido(p: PedidoCompleto): PedidoCompra {
  const previsao = p.contasPagar[0];
  return {
    id: p.id,
    numero: p.numero,
    fornecedor: {
      id: p.fornecedor.id,
      nome: p.fornecedor.nome,
      prazoEntregaDias: p.fornecedor.prazoEntregaDias,
    },
    status: p.status,
    valorEstimadoCentavos: p.valorEstimadoCentavos,
    quantidadeItens: p.itens.length,
    quantidadeUnidades: p.itens.reduce((s, i) => s + i.quantidadePedida, 0),
    usuarioNome: p.usuario.nome,
    criadoEm: p.criadoEm.toISOString(),
    entregaPrevista: dataParaISO(p.entregaPrevista),
    recebidoEm: p.recebidoEm?.toISOString() ?? null,
    notaEntradaId: p.notaEntradaId,
    canceladoEm: p.canceladoEm?.toISOString() ?? null,
    motivoCancelamento: p.motivoCancelamento,
    previsao: previsao
      ? {
          contaPagarId: previsao.id,
          status: previsao.status,
          vencimento: dataParaISO(previsao.vencimento),
          valorCentavos: previsao.valorCentavos,
        }
      : null,
  };
}

function mapearDetalhe(p: PedidoCompleto): PedidoCompraDetalhe {
  return {
    ...mapearPedido(p),
    itens: p.itens.map((i) => ({
      produtoId: i.produtoId,
      produtoNome: i.produto.nome,
      quantidadeSugerida: i.quantidadeSugerida,
      quantidadePedida: i.quantidadePedida,
      custoEstimadoCentavos: i.custoEstimadoCentavos,
      subtotalCentavos: i.quantidadePedida * i.custoEstimadoCentavos,
    })),
  };
}

async function buscarPedido(id: number, db: ClienteBanco = prisma) {
  const pedido = await db.pedidoCompra.findUnique({ where: { id }, include: INCLUIR_PEDIDO });
  if (!pedido) throw new ErroNaoEncontrado('Pedido de compra não encontrado');
  return pedido;
}

/**
 * RF-REP-06, RNF-REP-01: a previsão não é apagada; é estornada (mesma regra do financeiro).
 * Só a previsão ainda aberta é estornada; se o financeiro já a baixou ou estornou, fica como está.
 */
async function estornarPrevisao(tx: Tx, pedidoId: number, motivo: string) {
  await tx.contaPagar.updateMany({
    where: { pedidoCompraId: pedidoId, origemTipo: 'PEDIDO_COMPRA', status: 'ABERTA' },
    data: { status: 'ESTORNADA', motivoEstorno: motivo },
  });
}

// RF-REP-01 a 04
registrarRota(routerReposicao, rotasReposicao.sugestoes, somenteFarmaceutico, async (req, res) => {
  const { busca, somenteNecessarios } = req.query as {
    busca?: string;
    somenteNecessarios?: boolean;
  };
  res.json(await calcularSugestoes({ busca, somenteNecessarios: somenteNecessarios ?? true }));
});

// RF-REP-05, RF-REP-06: um pedido por fornecedor e a previsão em contas a pagar, numa transação.
registrarRota(
  routerReposicao,
  rotasReposicao.gerarPedidos,
  somenteFarmaceutico,
  async (req, res) => {
    const { itens } = req.body as z.output<typeof GerarPedidosEntrada>;
    const usuario = usuarioDe(req);
    const ids = itens.map((i) => i.produtoId);
    if (new Set(ids).size !== ids.length) {
      throw new ErroValidacao('Cada produto só pode aparecer uma vez no pedido');
    }
    const [produtos, fornecedores, entradas] = await Promise.all([
      prisma.produto.findMany({ where: { id: { in: ids }, ativo: true } }),
      prisma.fornecedor.findMany({ where: { id: { in: itens.map((i) => i.fornecedorId) } } }),
      ultimaEntradaPorProduto(),
    ]);
    const faltando = ids.filter((id) => !produtos.some((p) => p.id === id));
    if (faltando.length > 0)
      throw new ErroNaoEncontrado(`Produto não encontrado: ${faltando.join(', ')}`);

    const porFornecedor = new Map<number, typeof itens>();
    for (const item of itens) {
      if (!fornecedores.some((f) => f.id === item.fornecedorId)) {
        throw new ErroNaoEncontrado(`Fornecedor não encontrado: ${item.fornecedorId}`);
      }
      porFornecedor.set(item.fornecedorId, [...(porFornecedor.get(item.fornecedorId) ?? []), item]);
    }

    // Custo estimado: última entrada do produto; sem entrada, o lote mais recente.
    const ultimosLotes = await prisma.lote.findMany({
      where: { produtoId: { in: ids } },
      orderBy: { criadoEm: 'desc' },
      distinct: ['produtoId'],
    });
    const custoDe = (produtoId: number) =>
      entradas.get(produtoId)?.custo ??
      ultimosLotes.find((l) => l.produtoId === produtoId)?.custoUnitarioCentavos ??
      0;

    const hoje = hojeNaLoja();
    const criados = await emTransacao(async (tx) => {
      const pedidos: PedidoCompleto[] = [];
      for (const [fornecedorId, grupo] of porFornecedor) {
        const fornecedor = fornecedores.find((f) => f.id === fornecedorId)!;
        const linhas = grupo.map((i) => ({ ...i, custo: custoDe(i.produtoId) }));
        const valor = linhas.reduce((s, l) => s + l.quantidade * l.custo, 0);
        const entregaPrevista = isoParaData(somarDias(hoje, fornecedor.prazoEntregaDias));
        const pedido = await tx.pedidoCompra.create({
          data: {
            fornecedorId,
            valorEstimadoCentavos: valor,
            usuarioId: usuario.id,
            entregaPrevista,
            itens: {
              create: linhas.map((l) => ({
                produtoId: l.produtoId,
                quantidadeSugerida: l.quantidadeSugerida,
                quantidadePedida: l.quantidade,
                custoEstimadoCentavos: l.custo,
              })),
            },
          },
        });
        // RF-REP-06: previsão em contas a pagar, com vencimento na entrega prevista.
        await tx.contaPagar.create({
          data: {
            credor: fornecedor.nome,
            fornecedorId,
            origemTipo: 'PEDIDO_COMPRA',
            origemId: pedido.id,
            pedidoCompraId: pedido.id,
            descricao: `Previsão · pedido de compra ${pedido.numero}`,
            vencimento: entregaPrevista,
            valorCentavos: valor,
            formaPagamento: 'BOLETO',
            criadoPorId: usuario.id,
          },
        });
        await registrarAuditoria(
          {
            usuarioId: usuario.id,
            acao: 'pedido-compra.gerar',
            entidade: 'PedidoCompra',
            entidadeId: pedido.id,
            dados: { fornecedorId, valorEstimadoCentavos: valor, itens: linhas.length },
          },
          tx,
        );
        pedidos.push(await buscarPedido(pedido.id, tx));
      }
      return pedidos;
    });
    res.status(201).json(criados.map(mapearPedido));
  },
);

// RF-REP-07
registrarRota(
  routerReposicao,
  rotasReposicao.listarPedidos,
  somenteFarmaceutico,
  async (req, res) => {
    const { status } = req.query as { status?: StatusPedidoCompra };
    const pedidos = await prisma.pedidoCompra.findMany({
      where: { status },
      include: INCLUIR_PEDIDO,
      orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
    });
    res.json(pedidos.map(mapearPedido));
  },
);

registrarRota(
  routerReposicao,
  rotasReposicao.obterPedido,
  somenteFarmaceutico,
  async (req, res) => {
    res.json(mapearDetalhe(await buscarPedido(idParam(req))));
  },
);

// RF-REP-06, RNF-REP-01: cancela sem apagar nada; a previsão é estornada.
registrarRota(
  routerReposicao,
  rotasReposicao.cancelarPedido,
  somenteFarmaceutico,
  async (req, res) => {
    const id = idParam(req);
    const { motivo } = req.body as { motivo: string };
    const usuario = usuarioDe(req);
    const pedido = await emTransacao(async (tx) => {
      const atual = await buscarPedido(id, tx);
      if (atual.status !== 'ABERTO') {
        throw new ErroRegraNegocio('Só um pedido aberto pode ser cancelado');
      }
      await tx.pedidoCompra.update({
        where: { id },
        data: { status: 'CANCELADO', canceladoEm: new Date(), motivoCancelamento: motivo },
      });
      await estornarPrevisao(tx, id, `Pedido de compra ${atual.numero} cancelado: ${motivo}`);
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'pedido-compra.cancelar',
          entidade: 'PedidoCompra',
          entidadeId: id,
          dados: { motivo },
        },
        tx,
      );
      return buscarPedido(id, tx);
    });
    res.json(mapearDetalhe(pedido));
  },
);

/**
 * RF-REP-06: ao registrar a NF-e, o pedido aberto mais antigo do mesmo fornecedor cujos produtos
 * estão todos na nota passa a RECEBIDO, e a sua previsão é estornada (a conta real vem da NF-e).
 * Roda na mesma transação da importação.
 */
export async function aoRegistrarNota(
  { notaId, fornecedorId, produtoIds }: MapaEventos['nota.entrada.registrada'],
  tx: Tx,
) {
  const abertos = await tx.pedidoCompra.findMany({
    where: { fornecedorId, status: 'ABERTO' },
    include: { itens: { select: { produtoId: true } } },
    orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
  });
  const naNota = new Set(produtoIds);
  const pedido = abertos.find((p) => p.itens.every((i) => naNota.has(i.produtoId)));
  if (!pedido) return;

  const nota = await tx.notaEntrada.findUnique({ where: { id: notaId } });
  await tx.pedidoCompra.update({
    where: { id: pedido.id },
    data: { status: 'RECEBIDO', recebidoEm: new Date(), notaEntradaId: notaId },
  });
  await estornarPrevisao(
    tx,
    pedido.id,
    `Pedido de compra ${pedido.numero} recebido pela NF-e ${nota?.numero ?? notaId}`,
  );
  await registrarAuditoria(
    {
      usuarioId: nota?.usuarioId ?? null,
      acao: 'pedido-compra.receber',
      entidade: 'PedidoCompra',
      entidadeId: pedido.id,
      dados: { notaId },
    },
    tx,
  );
}
