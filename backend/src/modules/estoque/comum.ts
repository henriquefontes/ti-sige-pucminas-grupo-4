import type { Lote, Produto } from '@prisma/client';
import {
  CHAVES_CONFIGURACAO,
  dataParaISO,
  diasEntre,
  hojeNaLoja,
  type LoteEstoque,
  type ProdutoEstoque,
  type SituacaoLote,
} from '@vitalis/shared';
import { obterConfiguracaoNumero, type ClienteBanco } from '../../core';

/** Contexto de datas usado para classificar os lotes. */
export interface ContextoValidade {
  hoje: string;
  diasAlerta: number;
}

export async function contextoValidade(db?: ClienteBanco): Promise<ContextoValidade> {
  return {
    hoje: hojeNaLoja(),
    // RF-EST-04: limite de alerta configurável (padrão 60 dias).
    diasAlerta: await obterConfiguracaoNumero(CHAVES_CONFIGURACAO.diasAlertaValidade, db),
  };
}

// RF-EST-04: situação do lote pela validade.
export function situacaoLote(
  validade: Date,
  ctx: ContextoValidade,
): {
  situacao: SituacaoLote;
  diasParaVencer: number;
} {
  const diasParaVencer = diasEntre(ctx.hoje, dataParaISO(validade));
  const situacao: SituacaoLote =
    diasParaVencer < 0 ? 'VENCIDO' : diasParaVencer <= ctx.diasAlerta ? 'VENCENDO' : 'OK';
  return { situacao, diasParaVencer };
}

export function mapearLote(lote: Lote, ctx: ContextoValidade): LoteEstoque {
  return {
    id: lote.id,
    numero: lote.numero,
    validade: dataParaISO(lote.validade),
    quantidade: lote.quantidade,
    custoUnitarioCentavos: lote.custoUnitarioCentavos,
    ...situacaoLote(lote.validade, ctx),
  };
}

/**
 * RF-EST-02: saldo do produto separado por lote.
 * `saldoTotal` soma todos os lotes; `abaixoMinimo` considera só o saldo que ainda pode ser vendido
 * (lotes não vencidos), porque lote vencido não repõe a prateleira.
 */
export function mapearProduto(
  produto: Produto & { lotes: Lote[] },
  ctx: ContextoValidade,
): ProdutoEstoque {
  const lotes = [...produto.lotes]
    .filter((l) => l.quantidade > 0)
    .sort((a, b) => a.validade.getTime() - b.validade.getTime())
    .map((l) => mapearLote(l, ctx));
  const saldoTotal = lotes.reduce((s, l) => s + l.quantidade, 0);
  const saldoVendavel = lotes
    .filter((l) => l.situacao !== 'VENCIDO')
    .reduce((s, l) => s + l.quantidade, 0);
  return {
    id: produto.id,
    nome: produto.nome,
    principioAtivo: produto.principioAtivo,
    codigoBarras: produto.codigoBarras,
    classe: produto.classe,
    tipoControle: produto.tipoControle,
    listaPortaria344: produto.listaPortaria344,
    precoVendaCentavos: produto.precoVendaCentavos,
    estoqueMinimo: produto.estoqueMinimo,
    saldoTotal,
    abaixoMinimo: saldoVendavel < produto.estoqueMinimo,
    lotes,
  };
}

/** Produto sujeito ao livro de controlados (RF-EST-07): antimicrobiano ou controlado. */
export function ehControlado(produto: Pick<Produto, 'tipoControle'>): boolean {
  return produto.tipoControle !== 'NENHUM';
}
