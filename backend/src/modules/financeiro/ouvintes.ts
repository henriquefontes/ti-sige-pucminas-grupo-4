import type { Convenio, Venda } from '@prisma/client';
import {
  CHAVES_CONFIGURACAO,
  dataNoFusoLoja,
  isoParaData,
  somarDias,
  type MapaEventos,
} from '@vitalis/shared';
import { ErroRegraNegocio, obterConfiguracaoNumero, type Tx } from '../../core';

/** RF-FIN-02: uma conta a pagar por duplicata, com o vencimento informado na nota. */
export async function aoRegistrarNota({ notaId }: MapaEventos['nota.entrada.registrada'], tx: Tx) {
  const nota = await tx.notaEntrada.findUnique({
    where: { id: notaId },
    include: { fornecedor: true, duplicatas: { orderBy: { numero: 'asc' } } },
  });
  if (!nota) return;
  if (nota.duplicatas.length === 0) {
    // Nota sem cobrança: uma única conta, com vencimento na data de emissão.
    await tx.contaPagar.create({
      data: {
        credor: nota.fornecedor.nome,
        fornecedorId: nota.fornecedorId,
        origemTipo: 'NOTA_ENTRADA',
        origemId: nota.id,
        descricao: `NF-e ${nota.numero} · à vista`,
        vencimento: isoParaData(dataNoFusoLoja(nota.emissao)),
        valorCentavos: nota.valorTotalCentavos,
        formaPagamento: 'BOLETO',
        criadoPorId: nota.usuarioId,
      },
    });
    return;
  }
  for (const dup of nota.duplicatas) {
    await tx.contaPagar.create({
      data: {
        credor: nota.fornecedor.nome,
        fornecedorId: nota.fornecedorId,
        origemTipo: 'NOTA_ENTRADA',
        origemId: nota.id,
        duplicataId: dup.id,
        descricao: `NF-e ${nota.numero} · parcela ${dup.numero}`,
        vencimento: dup.vencimento,
        valorCentavos: dup.valorCentavos,
        formaPagamento: 'BOLETO',
        criadoPorId: nota.usuarioId,
      },
    });
  }
}

/**
 * Período de competência da fatura do convênio que contém a data:
 * do dia seguinte ao fechamento anterior até o próximo dia de fechamento.
 */
export function periodoFatura(dataISO: string, diaFechamento: number) {
  const [ano, mes, dia] = dataISO.split('-').map(Number);
  const iso = (a: number, m: number, d: number) => {
    const data = new Date(Date.UTC(a, m - 1, d));
    return data.toISOString().slice(0, 10);
  };
  const fim =
    dia <= diaFechamento ? iso(ano, mes, diaFechamento) : iso(ano, mes + 1, diaFechamento);
  const [af, mf] = fim.split('-').map(Number);
  const inicio = somarDias(iso(af, mf - 1, diaFechamento), 1);
  return { inicio, fim };
}

/** RF-FIN-04: adiciona a venda à fatura aberta do convênio no período (cria a fatura se preciso). */
async function lancarNaFatura(tx: Tx, venda: Venda, convenio: Convenio) {
  const { inicio, fim } = periodoFatura(dataNoFusoLoja(venda.criadoEm), convenio.diaFechamento);
  let fatura = await tx.contaReceber.findFirst({
    where: {
      origemTipo: 'FATURA_CONVENIO',
      convenioId: convenio.id,
      periodoInicio: isoParaData(inicio),
      periodoFim: isoParaData(fim),
      status: 'ABERTA',
    },
  });
  if (!fatura) {
    fatura = await tx.contaReceber.create({
      data: {
        pagador: convenio.nome,
        origemTipo: 'FATURA_CONVENIO',
        convenioId: convenio.id,
        periodoInicio: isoParaData(inicio),
        periodoFim: isoParaData(fim),
        descricao: `Fatura ${convenio.nome} · ${inicio} a ${fim}`,
        vencimento: isoParaData(somarDias(fim, convenio.diasParaPagamento)),
        valorCentavos: 0,
      },
    });
  }
  await tx.itemFaturaConvenio.create({
    data: { contaReceberId: fatura.id, vendaId: venda.id, valorCentavos: venda.totalCentavos },
  });
  await tx.contaReceber.update({
    where: { id: fatura.id },
    data: { valorCentavos: { increment: venda.totalCentavos } },
  });
}

/**
 * RF-FIN-04 e caixa: cartão gera conta a receber com o prazo da operadora; convênio entra na
 * fatura do período; dinheiro e Pix lançam entrada no caixa.
 */
export async function aoFinalizarVenda({ vendaId }: MapaEventos['venda.finalizada'], tx: Tx) {
  const venda = await tx.venda.findUnique({ where: { id: vendaId }, include: { convenio: true } });
  if (!venda || venda.totalCentavos <= 0) return;

  switch (venda.formaPagamento) {
    case 'CARTAO_DEBITO':
    case 'CARTAO_CREDITO': {
      const credito = venda.formaPagamento === 'CARTAO_CREDITO';
      const prazo = await obterConfiguracaoNumero(
        credito
          ? CHAVES_CONFIGURACAO.prazoCartaoCreditoDias
          : CHAVES_CONFIGURACAO.prazoCartaoDebitoDias,
        tx,
      );
      await tx.contaReceber.create({
        data: {
          pagador: `Operadora de cartão (${credito ? 'crédito' : 'débito'})`,
          origemTipo: 'VENDA_CARTAO',
          origemId: venda.id,
          descricao: `Venda ${venda.numero} · cartão de ${credito ? 'crédito' : 'débito'}`,
          vencimento: isoParaData(somarDias(dataNoFusoLoja(venda.criadoEm), prazo)),
          valorCentavos: venda.totalCentavos,
        },
      });
      return;
    }
    case 'CONVENIO': {
      if (!venda.convenio) {
        throw new ErroRegraNegocio('Venda por convênio sem convênio identificado');
      }
      await lancarNaFatura(tx, venda, venda.convenio);
      return;
    }
    case 'DINHEIRO':
    case 'PIX': {
      const caixa = await tx.caixaDiario.findFirst({
        where: { operadorId: venda.operadorId, fechadoEm: null },
      });
      await tx.movimentoCaixa.create({
        data: {
          tipo: 'ENTRADA',
          origemTipo: 'VENDA',
          origemId: venda.id,
          valorCentavos: venda.totalCentavos,
          formaPagamento: venda.formaPagamento,
          data: venda.criadoEm,
          descricao: `Venda ${venda.numero}`,
          caixaId: caixa?.id ?? null,
          usuarioId: venda.operadorId,
        },
      });
    }
  }
}

/**
 * RNF-FIN-02: estorna o que foi lançado para a venda cancelada.
 * Venda inteira cancelada: estorna tudo. Item cancelado: estorna a diferença entre o que foi
 * lançado e o novo total da venda (o módulo de vendas recalcula o total).
 */
export async function aoCancelarVenda(
  { vendaId, vendaInteira }: MapaEventos['venda.cancelada'],
  tx: Tx,
) {
  const venda = await tx.venda.findUnique({ where: { id: vendaId } });
  if (!venda) return;
  const devido = vendaInteira || venda.status === 'CANCELADA' ? 0 : venda.totalCentavos;
  const motivo = vendaInteira
    ? `Cancelamento da venda ${venda.numero}`
    : `Cancelamento de item da venda ${venda.numero}`;

  const devolverNoCaixa = async (valor: number, estornoDeId: number | null) => {
    if (valor <= 0) return;
    const caixa = await tx.caixaDiario.findFirst({
      where: { operadorId: venda.operadorId, fechadoEm: null },
    });
    await tx.movimentoCaixa.create({
      data: {
        tipo: 'SAIDA',
        origemTipo: 'CANCELAMENTO_VENDA',
        origemId: venda.id,
        valorCentavos: valor,
        formaPagamento: venda.formaPagamento,
        descricao: motivo,
        estornoDeId,
        caixaId: caixa?.id ?? null,
        usuarioId: venda.canceladaPorId,
      },
    });
  };

  if (venda.formaPagamento === 'DINHEIRO' || venda.formaPagamento === 'PIX') {
    const movimentos = await tx.movimentoCaixa.findMany({
      where: { origemId: venda.id, origemTipo: { in: ['VENDA', 'CANCELAMENTO_VENDA'] } },
      orderBy: { id: 'asc' },
    });
    const lancado = movimentos.reduce(
      (s, m) => s + (m.tipo === 'ENTRADA' ? m.valorCentavos : -m.valorCentavos),
      0,
    );
    const original = movimentos.find((m) => m.origemTipo === 'VENDA');
    await devolverNoCaixa(lancado - devido, original?.id ?? null);
    return;
  }

  if (venda.formaPagamento === 'CONVENIO') {
    const item = await tx.itemFaturaConvenio.findFirst({
      where: { vendaId: venda.id, estornadoEm: null },
      include: { contaReceber: true },
    });
    if (!item) return;
    const diferenca = item.valorCentavos - devido;
    if (diferenca <= 0) return;
    if (item.contaReceber.status !== 'ABERTA') {
      // Fatura já recebida: o valor volta ao cliente pelo caixa.
      await devolverNoCaixa(diferenca, null);
      return;
    }
    // O item não é apagado: é marcado como estornado e, se sobrar valor, um novo item o substitui.
    await tx.itemFaturaConvenio.update({
      where: { id: item.id },
      data: { estornadoEm: new Date() },
    });
    if (devido > 0) {
      await tx.itemFaturaConvenio.create({
        data: { contaReceberId: item.contaReceberId, vendaId: venda.id, valorCentavos: devido },
      });
    }
    await tx.contaReceber.update({
      where: { id: item.contaReceberId },
      data: { valorCentavos: { decrement: diferenca } },
    });
    return;
  }

  // Cartão
  const conta = await tx.contaReceber.findFirst({
    where: { origemTipo: 'VENDA_CARTAO', origemId: venda.id, status: { not: 'ESTORNADA' } },
    orderBy: { id: 'desc' },
  });
  if (!conta) return;
  const diferenca = conta.valorCentavos - devido;
  if (diferenca <= 0) return;
  if (conta.status === 'RECEBIDA') {
    await devolverNoCaixa(diferenca, null);
    return;
  }
  await tx.contaReceber.update({
    where: { id: conta.id },
    data: { status: 'ESTORNADA', motivoEstorno: motivo },
  });
  if (devido > 0) {
    // Nova conta com o valor restante; estornoDeId aponta para a conta estornada que ela substitui.
    await tx.contaReceber.create({
      data: {
        pagador: conta.pagador,
        origemTipo: 'VENDA_CARTAO',
        origemId: venda.id,
        descricao: conta.descricao,
        vencimento: conta.vencimento,
        valorCentavos: devido,
        estornoDeId: conta.id,
      },
    });
  }
}
