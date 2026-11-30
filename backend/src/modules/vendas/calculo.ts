import type { Lote, Produto } from '@prisma/client';
import {
  dataParaISO,
  hojeNaLoja,
  ROTULOS_TIPO_RECEITA,
  diasEntre,
  type ItemPrevia,
  type ItemVendaEntrada,
  type PreviaVendaResposta,
  type ReceitaEntrada,
  type TipoReceita,
} from '@vitalis/shared';
import { ErroRegraNegocio, ErroValidacao, ganchos, type ClienteBanco } from '../../core';

export interface ItemCalculado extends ItemPrevia {
  produto: Produto;
  lote: Lote;
}

export interface Calculo extends Omit<PreviaVendaResposta, 'itens'> {
  itens: ItemCalculado[];
}

/** Tipo de receita exigido por um produto (RF-VEN-04), ou null se for de venda livre. */
export function receitaExigida(produto: Pick<Produto, 'tipoControle'>): TipoReceita | null {
  if (produto.tipoControle === 'ANTIMICROBIANO') return 'ANTIMICROBIANO';
  if (produto.tipoControle === 'CONTROLADO') return 'CONTROLE_ESPECIAL';
  return null;
}

/**
 * Resolve lote, preço e subtotal de cada item e aplica o desconto do gancho `descontoVenda`.
 * Usado pela prévia e pela finalização (que chama de novo dentro da transação).
 */
export async function calcularVenda(
  db: ClienteBanco,
  itensEntrada: ItemVendaEntrada[],
  clienteId: number | null | undefined,
): Promise<Calculo> {
  const hoje = hojeNaLoja();
  if (clienteId) {
    const cliente = await db.cliente.findUnique({ where: { id: clienteId } });
    if (!cliente) throw new ErroValidacao('Cliente não encontrado');
    if (cliente.anonimizado)
      throw new ErroRegraNegocio('Cliente anonimizado não pode ser identificado');
  }

  const produtos = await db.produto.findMany({
    where: { id: { in: itensEntrada.map((i) => i.produtoId) } },
    include: { lotes: true },
  });
  const porId = new Map(produtos.map((p) => [p.id, p]));
  const usoPorLote = new Map<number, number>();

  const itens: ItemCalculado[] = itensEntrada.map((entrada) => {
    const produto = porId.get(entrada.produtoId);
    if (!produto || !produto.ativo)
      throw new ErroValidacao(`Produto ${entrada.produtoId} não encontrado`);

    let lote: Lote | undefined;
    if (entrada.loteId) {
      lote = produto.lotes.find((l) => l.id === entrada.loteId);
      if (!lote) throw new ErroValidacao(`O lote informado não pertence a ${produto.nome}`);
    } else {
      // RF-VEN-03: FEFO — validade mais próxima, ignorando vencidos e zerados.
      lote = produto.lotes
        .filter((l) => l.quantidade > 0 && dataParaISO(l.validade) >= hoje)
        .sort((a, b) => a.validade.getTime() - b.validade.getTime() || a.id - b.id)[0];
      if (!lote) throw new ErroRegraNegocio(`${produto.nome} não tem lote disponível para venda`);
    }

    // RF-VEN-03: lote vencido não pode ser vendido.
    if (dataParaISO(lote.validade) < hoje) {
      throw new ErroRegraNegocio(`O lote ${lote.numero} de ${produto.nome} está vencido`);
    }
    const usado = (usoPorLote.get(lote.id) ?? 0) + entrada.quantidade;
    usoPorLote.set(lote.id, usado);
    if (usado > lote.quantidade) {
      throw new ErroRegraNegocio(
        `Saldo insuficiente no lote ${lote.numero} de ${produto.nome}: há ${lote.quantidade} unidade(s)`,
      );
    }

    // RF-VEN-02: quantidade, preço unitário e subtotal.
    return {
      produto,
      lote,
      produtoId: produto.id,
      produtoNome: produto.nome,
      loteId: lote.id,
      loteNumero: lote.numero,
      validade: dataParaISO(lote.validade),
      quantidade: entrada.quantidade,
      precoUnitarioCentavos: produto.precoVendaCentavos,
      subtotalCentavos: produto.precoVendaCentavos * entrada.quantidade,
      tipoControle: produto.tipoControle,
    };
  });

  const subtotalCentavos = itens.reduce((s, i) => s + i.subtotalCentavos, 0);
  // RF-ATD-05 (consumido): desconto do convênio, calculado pelo atendimento.
  const desconto = await ganchos.descontoVenda({
    clienteId: clienteId ?? null,
    subtotalCentavos,
    itens: itens.map((i) => ({
      produtoId: i.produtoId,
      quantidade: i.quantidade,
      subtotalCentavos: i.subtotalCentavos,
    })),
    db,
  });
  const descontoCentavos = Math.min(Math.max(desconto.descontoCentavos, 0), subtotalCentavos);
  const tiposReceita = [
    ...new Set(itens.map((i) => receitaExigida(i.produto)).filter((t): t is TipoReceita => !!t)),
  ];

  return {
    itens,
    subtotalCentavos,
    descontoCentavos,
    totalCentavos: subtotalCentavos - descontoCentavos,
    desconto: { convenioId: desconto.convenioId, descricao: desconto.descricao },
    exigeReceita: tiposReceita.length > 0,
    tiposReceita,
  };
}

/** Prazo máximo da receita de antimicrobiano (RF-VEN-05). */
export const DIAS_VALIDADE_RECEITA_ANTIMICROBIANO = 10;

/**
 * RF-VEN-04 e RF-VEN-05: exige uma receita completa para cada tipo exigido pelos itens e recusa
 * a de antimicrobiano com mais de 10 dias de emissão. Os campos obrigatórios já são validados
 * pelo contrato (ReceitaEntrada).
 */
export function validarReceitas(tiposExigidos: TipoReceita[], receitas: ReceitaEntrada[]) {
  const hoje = hojeNaLoja();
  const usadas: ReceitaEntrada[] = [];
  for (const tipo of tiposExigidos) {
    const receita = receitas.find((r) => r.tipo === tipo);
    if (!receita) {
      throw new ErroRegraNegocio(
        `A venda exige ${ROTULOS_TIPO_RECEITA[tipo].toLowerCase()} com todos os dados`,
      );
    }
    if (receita.dataEmissao > hoje) {
      throw new ErroRegraNegocio('A data de emissão da receita não pode estar no futuro');
    }
    const dias = diasEntre(receita.dataEmissao, hoje);
    if (tipo === 'ANTIMICROBIANO' && dias > DIAS_VALIDADE_RECEITA_ANTIMICROBIANO) {
      throw new ErroRegraNegocio(
        `Receita de antimicrobiano emitida há ${dias} dias: o limite é ${DIAS_VALIDADE_RECEITA_ANTIMICROBIANO} dias`,
      );
    }
    usadas.push(receita);
  }
  return usadas;
}
