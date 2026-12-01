import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { rotasEstoque, somenteDigitos, type AlertasEstoque } from '@vitalis/shared';
import {
  ErroNaoEncontrado,
  ErroValidacao,
  exigirPerfil,
  idParam,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
} from '../../core';
import { contextoValidade, mapearProduto } from './comum';

export const routerProdutos = Router();

/** Filtro de busca por nome, princípio ativo ou código de barras. */
function filtroBusca(busca?: string): Prisma.ProdutoWhereInput {
  if (!busca) return {};
  const digitos = somenteDigitos(busca);
  return {
    OR: [
      { nome: { contains: busca, mode: 'insensitive' } },
      { principioAtivo: { contains: busca, mode: 'insensitive' } },
      ...(digitos.length >= 4 ? [{ codigoBarras: { contains: digitos } }] : []),
    ],
  };
}

// RF-EST-02, RF-EST-03: produtos com saldo por lote e classificação.
registrarRota(routerProdutos, rotasEstoque.listarProdutos, async (req, res) => {
  const { filtro, busca } = req.query as { filtro?: string; busca?: string };
  const ctx = await contextoValidade();
  const produtos = await prisma.produto.findMany({
    where: {
      ativo: true,
      ...filtroBusca(busca),
      ...(filtro === 'controlados' ? { tipoControle: { not: 'NENHUM' } } : {}),
    },
    include: { lotes: true },
    orderBy: { nome: 'asc' },
  });
  let lista = produtos.map((p) => mapearProduto(p, ctx));
  // RF-EST-04: filtros de alerta.
  if (filtro === 'vencendo') {
    lista = lista.filter((p) => p.lotes.some((l) => l.situacao !== 'OK'));
  } else if (filtro === 'abaixo-minimo') {
    lista = lista.filter((p) => p.abaixoMinimo);
  }
  res.json(lista);
});

registrarRota(routerProdutos, rotasEstoque.obterProduto, async (req, res) => {
  const produto = await prisma.produto.findUnique({
    where: { id: idParam(req) },
    include: { lotes: true },
  });
  if (!produto) throw new ErroNaoEncontrado('Produto não encontrado');
  res.json(mapearProduto(produto, await contextoValidade()));
});

// RF-EST-03: classificação (classe, controle, lista da Portaria 344) e estoque mínimo.
registrarRota(
  routerProdutos,
  rotasEstoque.atualizarProduto,
  exigirPerfil('FARMACEUTICO'),
  async (req, res) => {
    const id = idParam(req);
    const dados = req.body as Prisma.ProdutoUpdateInput & {
      tipoControle?: 'NENHUM' | 'ANTIMICROBIANO' | 'CONTROLADO';
      listaPortaria344?: string | null;
    };
    const atual = await prisma.produto.findUnique({ where: { id } });
    if (!atual) throw new ErroNaoEncontrado('Produto não encontrado');

    const tipoControle = dados.tipoControle ?? atual.tipoControle;
    let listaPortaria344 =
      dados.listaPortaria344 === undefined ? atual.listaPortaria344 : dados.listaPortaria344;
    if (tipoControle === 'CONTROLADO' && !listaPortaria344) {
      throw new ErroValidacao('Produto controlado precisa da lista da Portaria 344');
    }
    // Produto que deixa de ser controlado não mantém a lista da Portaria 344.
    if (tipoControle !== 'CONTROLADO') listaPortaria344 = null;

    const produto = await prisma.produto.update({
      where: { id },
      data: { ...dados, tipoControle, listaPortaria344 },
      include: { lotes: true },
    });
    // RNF-GER-03
    await registrarAuditoria({
      usuarioId: usuarioDe(req).id,
      acao: 'produto.classificar',
      entidade: 'Produto',
      entidadeId: id,
      dados: {
        antes: {
          classe: atual.classe,
          tipoControle: atual.tipoControle,
          listaPortaria344: atual.listaPortaria344,
          estoqueMinimo: atual.estoqueMinimo,
          precoVendaCentavos: atual.precoVendaCentavos,
        },
        depois: req.body,
      },
    });
    res.json(mapearProduto(produto, await contextoValidade()));
  },
);

// RF-EST-04: lotes que vencem no prazo de alerta, lotes vencidos e produtos abaixo do mínimo.
registrarRota(routerProdutos, rotasEstoque.alertas, async (_req, res) => {
  const ctx = await contextoValidade();
  const produtos = await prisma.produto.findMany({
    where: { ativo: true },
    include: { lotes: true },
    orderBy: { nome: 'asc' },
  });
  const resposta: AlertasEstoque = { lotesVencendo: [], lotesVencidos: [], abaixoMinimo: [] };
  for (const p of produtos) {
    const produto = mapearProduto(p, ctx);
    for (const lote of produto.lotes) {
      const alerta = {
        loteId: lote.id,
        produtoId: produto.id,
        produtoNome: produto.nome,
        numero: lote.numero,
        validade: lote.validade,
        quantidade: lote.quantidade,
        diasParaVencer: lote.diasParaVencer,
      };
      if (lote.situacao === 'VENCIDO') resposta.lotesVencidos.push(alerta);
      else if (lote.situacao === 'VENCENDO') resposta.lotesVencendo.push(alerta);
    }
    if (produto.abaixoMinimo) {
      resposta.abaixoMinimo.push({
        produtoId: produto.id,
        produtoNome: produto.nome,
        saldoTotal: produto.saldoTotal,
        estoqueMinimo: produto.estoqueMinimo,
      });
    }
  }
  resposta.lotesVencendo.sort((a, b) => a.diasParaVencer - b.diasParaVencer);
  resposta.lotesVencidos.sort((a, b) => a.diasParaVencer - b.diasParaVencer);
  res.json(resposta);
});
