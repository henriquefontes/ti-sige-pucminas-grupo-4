import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import {
  STATUS_CONTA_PAGAR,
  STATUS_CONTA_RECEBER,
  isoParaData,
  rotasFinanceiro,
  type ContaPagarEntrada,
  type ContaReceberEntrada,
} from '@vitalis/shared';
import {
  ErroNaoEncontrado,
  ErroRegraNegocio,
  ErroValidacao,
  emTransacao,
  idParam,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
} from '../../core';
import {
  INCLUIR_CONTA_PAGAR,
  INCLUIR_CONTA_RECEBER,
  contextoPrazo,
  filtroListagem,
  instanteDaBaixa,
  mapearContaPagar,
  mapearContasReceber,
  somenteFinanceiro,
} from './comum';

export const routerContas = Router();

// ---------- Contas a pagar ----------

// RF-FIN-01, RF-FIN-06
registrarRota(
  routerContas,
  rotasFinanceiro.listarContasPagar,
  somenteFinanceiro,
  async (req, res) => {
    const where = filtroListagem(
      req.query as never,
      STATUS_CONTA_PAGAR,
    ) as Prisma.ContaPagarWhereInput;
    const contas = await prisma.contaPagar.findMany({
      where,
      include: INCLUIR_CONTA_PAGAR,
      orderBy: [{ vencimento: 'asc' }, { id: 'asc' }],
    });
    const ctx = await contextoPrazo();
    res.json(contas.map((c) => mapearContaPagar(c, ctx)));
  },
);

// RF-FIN-01: credor, origem (manual), vencimento, valor e forma de pagamento.
registrarRota(
  routerContas,
  rotasFinanceiro.criarContaPagar,
  somenteFinanceiro,
  async (req, res) => {
    const dados = req.body as ContaPagarEntrada & { fornecedorId?: number | null };
    const usuario = usuarioDe(req);
    if (
      dados.fornecedorId &&
      !(await prisma.fornecedor.findUnique({ where: { id: dados.fornecedorId } }))
    ) {
      throw new ErroValidacao('Fornecedor não encontrado');
    }
    const conta = await prisma.contaPagar.create({
      data: {
        credor: dados.credor,
        fornecedorId: dados.fornecedorId ?? null,
        origemTipo: 'MANUAL',
        descricao: dados.descricao,
        vencimento: isoParaData(dados.vencimento),
        valorCentavos: dados.valorCentavos,
        formaPagamento: dados.formaPagamento,
        criadoPorId: usuario.id,
      },
      include: INCLUIR_CONTA_PAGAR,
    });
    await registrarAuditoria({
      usuarioId: usuario.id,
      acao: 'conta-pagar.criar',
      entidade: 'ContaPagar',
      entidadeId: conta.id,
      dados: { valorCentavos: conta.valorCentavos, vencimento: dados.vencimento },
    });
    res.status(201).json(mapearContaPagar(conta, await contextoPrazo()));
  },
);

// RF-FIN-05: a baixa cria um MovimentoCaixa; o saldo é sempre a soma dos movimentos.
registrarRota(
  routerContas,
  rotasFinanceiro.baixarContaPagar,
  somenteFinanceiro,
  async (req, res) => {
    const id = idParam(req);
    const { data } = req.body as { data?: string };
    const usuario = usuarioDe(req);
    const conta = await emTransacao(async (tx) => {
      const atual = await tx.contaPagar.findUnique({ where: { id } });
      if (!atual) throw new ErroNaoEncontrado('Conta a pagar não encontrada');
      if (atual.status !== 'ABERTA')
        throw new ErroRegraNegocio('Só contas abertas podem ser pagas');
      const pagaEm = instanteDaBaixa(data);
      await tx.movimentoCaixa.create({
        data: {
          tipo: 'SAIDA',
          origemTipo: 'CONTA_PAGAR',
          origemId: id,
          valorCentavos: atual.valorCentavos,
          data: pagaEm,
          descricao: `Pagamento: ${atual.descricao}`,
          usuarioId: usuario.id,
        },
      });
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'conta-pagar.baixar',
          entidade: 'ContaPagar',
          entidadeId: id,
        },
        tx,
      );
      return tx.contaPagar.update({
        where: { id },
        data: { status: 'PAGA', pagaEm },
        include: INCLUIR_CONTA_PAGAR,
      });
    });
    res.json(mapearContaPagar(conta, await contextoPrazo()));
  },
);

// RNF-FIN-02: estorno — movimento inverso (se já paga) e status ESTORNADA. Nada é apagado.
registrarRota(
  routerContas,
  rotasFinanceiro.estornarContaPagar,
  somenteFinanceiro,
  async (req, res) => {
    const id = idParam(req);
    const { motivo } = req.body as { motivo: string };
    const usuario = usuarioDe(req);
    const conta = await emTransacao(async (tx) => {
      const atual = await tx.contaPagar.findUnique({ where: { id } });
      if (!atual) throw new ErroNaoEncontrado('Conta a pagar não encontrada');
      if (atual.status === 'ESTORNADA') throw new ErroRegraNegocio('Esta conta já foi estornada');
      if (atual.status === 'PAGA') {
        const pagamento = await tx.movimentoCaixa.findFirst({
          where: { origemTipo: 'CONTA_PAGAR', origemId: id, estornos: { none: {} } },
        });
        await tx.movimentoCaixa.create({
          data: {
            tipo: 'ENTRADA',
            origemTipo: 'ESTORNO_CONTA_PAGAR',
            origemId: id,
            valorCentavos: atual.valorCentavos,
            descricao: `Estorno do pagamento: ${atual.descricao}`,
            estornoDeId: pagamento?.id ?? null,
            usuarioId: usuario.id,
          },
        });
      }
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'conta-pagar.estornar',
          entidade: 'ContaPagar',
          entidadeId: id,
          dados: { motivo, statusAnterior: atual.status },
        },
        tx,
      );
      return tx.contaPagar.update({
        where: { id },
        data: { status: 'ESTORNADA', motivoEstorno: motivo },
        include: INCLUIR_CONTA_PAGAR,
      });
    });
    res.json(mapearContaPagar(conta, await contextoPrazo()));
  },
);

// ---------- Contas a receber ----------

// RF-FIN-03, RF-FIN-06
registrarRota(
  routerContas,
  rotasFinanceiro.listarContasReceber,
  somenteFinanceiro,
  async (req, res) => {
    const where = filtroListagem(
      req.query as never,
      STATUS_CONTA_RECEBER,
    ) as Prisma.ContaReceberWhereInput;
    const contas = await prisma.contaReceber.findMany({
      where,
      include: INCLUIR_CONTA_RECEBER,
      orderBy: [{ vencimento: 'asc' }, { id: 'asc' }],
    });
    res.json(await mapearContasReceber(contas, await contextoPrazo(), prisma));
  },
);

// RF-FIN-03: pagador, origem (manual), vencimento e valor.
registrarRota(
  routerContas,
  rotasFinanceiro.criarContaReceber,
  somenteFinanceiro,
  async (req, res) => {
    const dados = req.body as ContaReceberEntrada;
    const usuario = usuarioDe(req);
    const conta = await prisma.contaReceber.create({
      data: {
        pagador: dados.pagador,
        origemTipo: 'MANUAL',
        descricao: dados.descricao,
        vencimento: isoParaData(dados.vencimento),
        valorCentavos: dados.valorCentavos,
        criadoPorId: usuario.id,
      },
      include: INCLUIR_CONTA_RECEBER,
    });
    await registrarAuditoria({
      usuarioId: usuario.id,
      acao: 'conta-receber.criar',
      entidade: 'ContaReceber',
      entidadeId: conta.id,
      dados: { valorCentavos: conta.valorCentavos, vencimento: dados.vencimento },
    });
    const [mapeada] = await mapearContasReceber([conta], await contextoPrazo(), prisma);
    res.status(201).json(mapeada);
  },
);

// RF-FIN-05
registrarRota(
  routerContas,
  rotasFinanceiro.baixarContaReceber,
  somenteFinanceiro,
  async (req, res) => {
    const id = idParam(req);
    const { data } = req.body as { data?: string };
    const usuario = usuarioDe(req);
    const conta = await emTransacao(async (tx) => {
      const atual = await tx.contaReceber.findUnique({ where: { id } });
      if (!atual) throw new ErroNaoEncontrado('Conta a receber não encontrada');
      if (atual.status !== 'ABERTA')
        throw new ErroRegraNegocio('Só contas abertas podem ser recebidas');
      if (atual.valorCentavos <= 0) throw new ErroRegraNegocio('A conta não tem valor a receber');
      const recebidaEm = instanteDaBaixa(data);
      await tx.movimentoCaixa.create({
        data: {
          tipo: 'ENTRADA',
          origemTipo: 'CONTA_RECEBER',
          origemId: id,
          valorCentavos: atual.valorCentavos,
          data: recebidaEm,
          descricao: `Recebimento: ${atual.descricao}`,
          usuarioId: usuario.id,
        },
      });
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'conta-receber.baixar',
          entidade: 'ContaReceber',
          entidadeId: id,
        },
        tx,
      );
      return tx.contaReceber.update({
        where: { id },
        data: { status: 'RECEBIDA', recebidaEm },
        include: INCLUIR_CONTA_RECEBER,
      });
    });
    const [mapeada] = await mapearContasReceber([conta], await contextoPrazo(), prisma);
    res.json(mapeada);
  },
);

// RNF-FIN-02
registrarRota(
  routerContas,
  rotasFinanceiro.estornarContaReceber,
  somenteFinanceiro,
  async (req, res) => {
    const id = idParam(req);
    const { motivo } = req.body as { motivo: string };
    const usuario = usuarioDe(req);
    const conta = await emTransacao(async (tx) => {
      const atual = await tx.contaReceber.findUnique({ where: { id } });
      if (!atual) throw new ErroNaoEncontrado('Conta a receber não encontrada');
      if (atual.status === 'ESTORNADA') throw new ErroRegraNegocio('Esta conta já foi estornada');
      if (atual.status === 'RECEBIDA') {
        const recebimento = await tx.movimentoCaixa.findFirst({
          where: { origemTipo: 'CONTA_RECEBER', origemId: id, estornos: { none: {} } },
        });
        await tx.movimentoCaixa.create({
          data: {
            tipo: 'SAIDA',
            origemTipo: 'ESTORNO_CONTA_RECEBER',
            origemId: id,
            valorCentavos: atual.valorCentavos,
            descricao: `Estorno do recebimento: ${atual.descricao}`,
            estornoDeId: recebimento?.id ?? null,
            usuarioId: usuario.id,
          },
        });
      }
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'conta-receber.estornar',
          entidade: 'ContaReceber',
          entidadeId: id,
          dados: { motivo, statusAnterior: atual.status },
        },
        tx,
      );
      return tx.contaReceber.update({
        where: { id },
        data: { status: 'ESTORNADA', motivoEstorno: motivo },
        include: INCLUIR_CONTA_RECEBER,
      });
    });
    const [mapeada] = await mapearContasReceber([conta], await contextoPrazo(), prisma);
    res.json(mapeada);
  },
);
