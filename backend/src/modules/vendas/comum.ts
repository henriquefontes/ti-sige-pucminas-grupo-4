import type { Lote, Prisma, Produto } from '@prisma/client';
import {
  dataParaISO,
  hojeNaLoja,
  type LoteVenda,
  type ProdutoVenda,
  type VendaDetalhe,
  type VendaResumo,
} from '@vitalis/shared';
import { ganchos, type UsuarioMascara } from '../../core';

export const CPF_ANONIMIZADO = 'Anonimizado';

/**
 * RF-VEN-03: lotes com saldo ordenados por validade; o sugerido é o primeiro não vencido (FEFO).
 */
export function mapearProdutoVenda(
  produto: Produto & { lotes: Lote[] },
  hoje = hojeNaLoja(),
): ProdutoVenda {
  const lotes: LoteVenda[] = produto.lotes
    .filter((l) => l.quantidade > 0)
    .sort((a, b) => a.validade.getTime() - b.validade.getTime() || a.id - b.id)
    .map((l) => ({
      id: l.id,
      numero: l.numero,
      validade: dataParaISO(l.validade),
      quantidade: l.quantidade,
      vencido: dataParaISO(l.validade) < hoje,
    }));
  const validos = lotes.filter((l) => !l.vencido);
  return {
    id: produto.id,
    nome: produto.nome,
    principioAtivo: produto.principioAtivo,
    codigoBarras: produto.codigoBarras,
    classe: produto.classe,
    tipoControle: produto.tipoControle,
    listaPortaria344: produto.listaPortaria344,
    precoVendaCentavos: produto.precoVendaCentavos,
    saldoTotal: validos.reduce((s, l) => s + l.quantidade, 0),
    loteSugerido: validos[0] ?? null,
    lotes,
  };
}

export const INCLUIR_VENDA = {
  operador: { select: { nome: true } },
  canceladaPor: { select: { nome: true } },
  cliente: true,
  itens: { include: { produto: true, lote: true }, orderBy: { id: 'asc' } },
  receitas: { orderBy: { id: 'asc' } },
} satisfies Prisma.VendaInclude;

export type VendaCompleta = Prisma.VendaGetPayload<{ include: typeof INCLUIR_VENDA }>;

/** CPF do cliente mascarado pelo gancho do atendimento (RNF-ATD-01). */
export function cpfDoCliente(
  cliente: { cpf: string; anonimizado: boolean },
  usuario: UsuarioMascara,
): string {
  return cliente.anonimizado ? CPF_ANONIMIZADO : ganchos.mascararCpf(cliente.cpf, usuario);
}

export function mapearResumo(
  v: Prisma.VendaGetPayload<{
    include: { operador: { select: { nome: true } }; cliente: true; itens: true };
  }>,
): VendaResumo {
  return {
    id: v.id,
    numero: v.numero,
    criadoEm: v.criadoEm.toISOString(),
    status: v.status,
    operadorNome: v.operador.nome,
    clienteNome: v.cliente?.nome ?? null,
    formaPagamento: v.formaPagamento,
    totalCentavos: v.totalCentavos,
    quantidadeItens: v.itens.filter((i) => !i.cancelado).length,
  };
}

export function mapearDetalhe(v: VendaCompleta, usuario: UsuarioMascara): VendaDetalhe {
  return {
    ...mapearResumo(v),
    subtotalCentavos: v.subtotalCentavos,
    descontoCentavos: v.descontoCentavos,
    convenioId: v.convenioId,
    chaveDocumentoFiscal: v.chaveDocumentoFiscal,
    canceladaEm: v.canceladaEm?.toISOString() ?? null,
    motivoCancelamento: v.motivoCancelamento,
    canceladaPorNome: v.canceladaPor?.nome ?? null,
    cliente: v.cliente
      ? { id: v.cliente.id, nome: v.cliente.nome, cpfMascarado: cpfDoCliente(v.cliente, usuario) }
      : null,
    itens: v.itens.map((i) => ({
      id: i.id,
      produtoId: i.produtoId,
      produtoNome: i.produto.nome,
      loteId: i.loteId,
      loteNumero: i.lote.numero,
      validade: dataParaISO(i.lote.validade),
      quantidade: i.quantidade,
      precoUnitarioCentavos: i.precoUnitarioCentavos,
      subtotalCentavos: i.subtotalCentavos,
      cancelado: i.cancelado,
      motivoCancelamento: i.motivoCancelamento,
    })),
    receitas: v.receitas.map((r) => ({
      id: r.id,
      tipo: r.tipo,
      numero: r.numero,
      prescritorNome: r.prescritorNome,
      crm: r.crm,
      uf: r.uf,
      dataEmissao: dataParaISO(r.dataEmissao),
      pacienteNome: r.pacienteNome,
      pacienteIdade: r.pacienteIdade ?? 0,
      pacienteSexo: r.pacienteSexo ?? 'F',
    })),
  };
}
