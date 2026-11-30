import { randomInt } from 'node:crypto';
import { Router } from 'express';
import {
  CHAVES_CONFIGURACAO,
  hojeNaLoja,
  intervaloDoDiaNaLoja,
  isoParaData,
  rotasVendas,
  somenteDigitos,
  type DocumentoFiscalSimulado,
  type FinalizarVendaEntrada,
  type PreviaVendaEntrada,
  type ReceitaEntrada,
} from '@vitalis/shared';
import {
  ErroNaoEncontrado,
  ErroRegraNegocio,
  emTransacao,
  eventos,
  exigirPerfil,
  idParam,
  obterConfiguracao,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type ClienteBanco,
} from '../../core';
import { calcularVenda, validarReceitas } from './calculo';
import {
  INCLUIR_VENDA,
  cpfDoCliente,
  mapearDetalhe,
  mapearProdutoVenda,
  mapearResumo,
} from './comum';

export const routerVendas = Router();
export const perfisCaixa = exigirPerfil('ATENDENTE', 'FARMACEUTICO');

/** CNPJ fictício da loja usado na chave simulada do documento fiscal. */
const CNPJ_LOJA_FICTICIO = '67890123000116';

/** RF-VEN-08 (simulado): chave de 44 dígitos no formato da NFC-e, sem validade fiscal. */
export function gerarChaveFiscalSimulada(numero: number, data = new Date()): string {
  const aamm = data.toISOString().slice(2, 7).replace('-', '');
  const base =
    '31' +
    aamm +
    CNPJ_LOJA_FICTICIO +
    '65' +
    '001' +
    String(numero).padStart(9, '0') +
    '1' +
    String(randomInt(0, 100_000_000)).padStart(8, '0');
  // Dígito verificador (módulo 11), como na chave real.
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += Number(base[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return base + String(resto < 2 ? 0 : 11 - resto);
}

async function carregarVenda(db: ClienteBanco, id: number) {
  const venda = await db.venda.findUnique({ where: { id }, include: INCLUIR_VENDA });
  if (!venda) throw new ErroNaoEncontrado('Venda não encontrada');
  return venda;
}

// RF-VEN-01: busca por nome, princípio ativo ou código de barras.
registrarRota(routerVendas, rotasVendas.buscarProdutos, perfisCaixa, async (req, res) => {
  const { busca } = req.query as { busca?: string };
  const digitos = busca ? somenteDigitos(busca) : '';
  const produtos = await prisma.produto.findMany({
    where: {
      ativo: true,
      ...(busca
        ? {
            OR: [
              { nome: { contains: busca, mode: 'insensitive' } },
              { principioAtivo: { contains: busca, mode: 'insensitive' } },
              ...(digitos.length >= 4 ? [{ codigoBarras: { startsWith: digitos } }] : []),
            ],
          }
        : {}),
    },
    include: { lotes: true },
    orderBy: { nome: 'asc' },
    take: 30,
  });
  const hoje = hojeNaLoja();
  res.json(produtos.map((p) => mapearProdutoVenda(p, hoje)));
});

// RF-VEN-02, RNF-VEN-02: leitura do código de barras (o leitor funciona como teclado).
registrarRota(routerVendas, rotasVendas.produtoPorCodigo, perfisCaixa, async (req, res) => {
  const codigo = somenteDigitos(String(req.params.codigoBarras));
  const produto = await prisma.produto.findUnique({
    where: { codigoBarras: codigo },
    include: { lotes: true },
  });
  if (!produto || !produto.ativo) {
    throw new ErroNaoEncontrado(`Nenhum produto com o código ${codigo}`);
  }
  res.json(mapearProdutoVenda(produto));
});

// RF-VEN-04, RF-ATD-05: subtotal, desconto, total e se a venda exige receita.
registrarRota(routerVendas, rotasVendas.previa, perfisCaixa, async (req, res) => {
  const entrada = req.body as PreviaVendaEntrada;
  const calculo = await calcularVenda(prisma, entrada.itens, entrada.clienteId);
  res.json({
    ...calculo,
    itens: calculo.itens.map(({ produto: _p, lote: _l, ...item }) => item),
  });
});

/**
 * RF-VEN-02 a 07, RF-VEN-10, RNF-EST-03: finaliza a venda numa única transação.
 * Valida lote, validade e receita, grava venda, itens e receitas, baixa os lotes, gera a chave
 * fiscal simulada e emite `venda.finalizada` (estoque e financeiro reagem na mesma transação).
 */
registrarRota(routerVendas, rotasVendas.finalizar, perfisCaixa, async (req, res) => {
  const entrada = req.body as FinalizarVendaEntrada & { receitas: ReceitaEntrada[] };
  const usuario = usuarioDe(req);

  const vendaId = await emTransacao(async (tx) => {
    const calculo = await calcularVenda(tx, entrada.itens, entrada.clienteId);
    const receitas = validarReceitas(calculo.tiposReceita, entrada.receitas);

    // RF-VEN-06: convênio só para cliente conveniado (a fatura vai para a empresa).
    if (entrada.formaPagamento === 'CONVENIO' && !calculo.desconto.convenioId) {
      throw new ErroRegraNegocio('Pagamento por convênio exige um cliente conveniado identificado');
    }

    const venda = await tx.venda.create({
      data: {
        // RF-VEN-10: operador responsável.
        operadorId: usuario.id,
        clienteId: entrada.clienteId ?? null,
        convenioId: calculo.desconto.convenioId,
        subtotalCentavos: calculo.subtotalCentavos,
        descontoCentavos: calculo.descontoCentavos,
        totalCentavos: calculo.totalCentavos,
        formaPagamento: entrada.formaPagamento,
        itens: {
          create: calculo.itens.map((i) => ({
            produtoId: i.produtoId,
            loteId: i.loteId,
            quantidade: i.quantidade,
            precoUnitarioCentavos: i.precoUnitarioCentavos,
            subtotalCentavos: i.subtotalCentavos,
          })),
        },
        receitas: {
          create: receitas.map((r) => ({ ...r, dataEmissao: isoParaData(r.dataEmissao) })),
        },
      },
    });

    // RF-VEN-07, RNF-EST-03: baixa condicional; se o saldo acabou desde a prévia, recusa.
    for (const item of calculo.itens) {
      const baixa = await tx.lote.updateMany({
        where: { id: item.loteId, quantidade: { gte: item.quantidade } },
        data: { quantidade: { decrement: item.quantidade } },
      });
      if (baixa.count === 0) {
        throw new ErroRegraNegocio(
          `O saldo do lote ${item.loteNumero} de ${item.produtoNome} acabou. Atualize a venda e tente de novo.`,
        );
      }
    }

    // RF-VEN-08 (simulado)
    await tx.venda.update({
      where: { id: venda.id },
      data: { chaveDocumentoFiscal: gerarChaveFiscalSimulada(venda.numero) },
    });
    await eventos.emitir('venda.finalizada', { vendaId: venda.id }, tx);
    // RNF-GER-03
    await registrarAuditoria(
      {
        usuarioId: usuario.id,
        acao: 'venda.finalizar',
        entidade: 'Venda',
        entidadeId: venda.id,
        dados: {
          numero: venda.numero,
          totalCentavos: calculo.totalCentavos,
          formaPagamento: entrada.formaPagamento,
          itens: calculo.itens.length,
        },
      },
      tx,
    );
    return venda.id;
  });
  res.status(201).json(mapearDetalhe(await carregarVenda(prisma, vendaId), usuario));
});

registrarRota(routerVendas, rotasVendas.listar, perfisCaixa, async (req, res) => {
  const { data } = req.query as { data?: string };
  const { inicio, fim } = intervaloDoDiaNaLoja(data ?? hojeNaLoja());
  const vendas = await prisma.venda.findMany({
    where: { criadoEm: { gte: inicio, lt: fim } },
    include: { operador: { select: { nome: true } }, cliente: true, itens: true },
    orderBy: { criadoEm: 'desc' },
  });
  res.json(vendas.map(mapearResumo));
});

registrarRota(routerVendas, rotasVendas.obter, perfisCaixa, async (req, res) => {
  res.json(mapearDetalhe(await carregarVenda(prisma, idParam(req)), usuarioDe(req)));
});

// RF-VEN-08 (simulado): dados do cupom para exibir em tela.
registrarRota(routerVendas, rotasVendas.documentoFiscal, perfisCaixa, async (req, res) => {
  const venda = await carregarVenda(prisma, idParam(req));
  const usuario = usuarioDe(req);
  const documento: DocumentoFiscalSimulado = {
    simulado: true,
    chave: venda.chaveDocumentoFiscal ?? '',
    numero: venda.numero,
    serie: '001',
    emitidoEm: venda.criadoEm.toISOString(),
    nomeLoja: await obterConfiguracao(CHAVES_CONFIGURACAO.nomeLoja),
    operadorNome: venda.operador.nome,
    consumidorCpfMascarado: venda.cliente ? cpfDoCliente(venda.cliente, usuario) : null,
    itens: venda.itens.map((i) => ({
      descricao: i.produto.nome,
      quantidade: i.quantidade,
      precoUnitarioCentavos: i.precoUnitarioCentavos,
      subtotalCentavos: i.subtotalCentavos,
      cancelado: i.cancelado,
    })),
    subtotalCentavos: venda.subtotalCentavos,
    descontoCentavos: venda.descontoCentavos,
    totalCentavos: venda.totalCentavos,
    formaPagamento: venda.formaPagamento,
    status: venda.status,
  };
  res.json(documento);
});

export { carregarVenda };
