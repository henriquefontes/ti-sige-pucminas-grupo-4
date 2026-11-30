import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import {
  rotasAtendimento,
  somenteDigitos,
  type ClienteAtualizacao,
  type ClienteEntrada,
  type HistoricoCliente,
} from '@vitalis/shared';
import {
  ErroConflito,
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
} from '../../core';
import { mapearClienteDetalhe, mapearClienteResumo } from './comum';

export const routerClientes = Router();
export const perfisAtendimento = exigirPerfil('ATENDENTE', 'FARMACEUTICO');

export async function carregarCliente(db: ClienteBanco, id: number) {
  const cliente = await db.cliente.findUnique({ where: { id }, include: { convenio: true } });
  if (!cliente) throw new ErroNaoEncontrado('Cliente não encontrado');
  return cliente;
}

async function validarConvenio(db: ClienteBanco, convenioId: number | null | undefined) {
  if (convenioId == null) return;
  const convenio = await db.convenio.findUnique({ where: { id: convenioId } });
  if (!convenio) throw new ErroValidacao('Convênio não encontrado');
  if (!convenio.ativo) throw new ErroRegraNegocio('O convênio informado está inativo');
}

/** RF-ATD-03: histórico de compras do cliente. */
export async function historicoDoCliente(
  db: ClienteBanco,
  clienteId: number,
): Promise<HistoricoCliente> {
  const vendas = await db.venda.findMany({
    where: { clienteId },
    include: { itens: { include: { produto: { select: { nome: true } } } } },
    orderBy: { criadoEm: 'desc' },
  });
  return {
    clienteId,
    vendas: vendas.map((v) => ({
      id: v.id,
      numero: v.numero,
      criadoEm: v.criadoEm.toISOString(),
      status: v.status,
      formaPagamento: v.formaPagamento,
      totalCentavos: v.totalCentavos,
      itens: v.itens.map((i) => ({
        produtoNome: i.produto.nome,
        quantidade: i.quantidade,
        subtotalCentavos: i.subtotalCentavos,
        cancelado: i.cancelado,
      })),
    })),
  };
}

// RF-ATD-02, RNF-ATD-02: busca por nome (parcial, sem diferenciar maiúsculas) ou CPF.
// Usa os índices de Cliente(nome) e Cliente(cpf) e limita o resultado para responder rápido.
registrarRota(
  routerClientes,
  rotasAtendimento.listarClientes,
  perfisAtendimento,
  async (req, res) => {
    const { busca } = req.query as { busca?: string };
    const digitos = busca ? somenteDigitos(busca) : '';
    const where: Prisma.ClienteWhereInput = busca
      ? {
          anonimizado: false,
          OR: [
            { nome: { contains: busca, mode: 'insensitive' } },
            ...(digitos.length >= 3 ? [{ cpf: { startsWith: digitos } }] : []),
          ],
        }
      : {};
    const clientes = await prisma.cliente.findMany({
      where,
      include: { convenio: true },
      orderBy: { nome: 'asc' },
      take: 50,
    });
    const usuario = usuarioDe(req);
    res.json(clientes.map((c) => mapearClienteResumo(c, usuario)));
  },
);

// RF-ATD-01: cadastro com nome, CPF válido, telefone e consentimento obrigatório.
registrarRota(
  routerClientes,
  rotasAtendimento.criarCliente,
  perfisAtendimento,
  async (req, res) => {
    const dados = req.body as ClienteEntrada & { cpf: string; telefone?: string };
    const usuario = usuarioDe(req);
    if (await prisma.cliente.findUnique({ where: { cpf: dados.cpf } })) {
      throw new ErroConflito('Já existe um cliente cadastrado com este CPF');
    }
    await validarConvenio(prisma, dados.convenioId);
    const cliente = await prisma.cliente.create({
      data: {
        nome: dados.nome,
        cpf: dados.cpf,
        telefone: dados.telefone || null,
        // O consentimento é obrigatório no contrato; aqui registramos quando foi dado.
        consentimentoEm: new Date(),
        convenioId: dados.convenioId ?? null,
        matriculaConvenio: dados.convenioId ? dados.matriculaConvenio || null : null,
      },
      include: { convenio: true },
    });
    // RNF-GER-03 (sem gravar o CPF na auditoria)
    await registrarAuditoria({
      usuarioId: usuario.id,
      acao: 'cliente.cadastrar',
      entidade: 'Cliente',
      entidadeId: cliente.id,
      dados: { consentimento: true, convenioId: cliente.convenioId },
    });
    res.status(201).json(mapearClienteDetalhe(cliente, usuario));
  },
);

registrarRota(
  routerClientes,
  rotasAtendimento.obterCliente,
  perfisAtendimento,
  async (req, res) => {
    const cliente = await carregarCliente(prisma, idParam(req));
    res.json(mapearClienteDetalhe(cliente, usuarioDe(req)));
  },
);

registrarRota(
  routerClientes,
  rotasAtendimento.atualizarCliente,
  perfisAtendimento,
  async (req, res) => {
    const id = idParam(req);
    const dados = req.body as ClienteAtualizacao & { telefone?: string | null };
    const usuario = usuarioDe(req);
    const atual = await carregarCliente(prisma, id);
    if (atual.anonimizado) throw new ErroRegraNegocio('Cliente anonimizado não pode ser alterado');
    await validarConvenio(prisma, dados.convenioId);
    const convenioId = dados.convenioId === undefined ? atual.convenioId : dados.convenioId;
    const cliente = await prisma.cliente.update({
      where: { id },
      data: {
        nome: dados.nome,
        telefone: dados.telefone === undefined ? undefined : dados.telefone || null,
        convenioId,
        matriculaConvenio: convenioId
          ? dados.matriculaConvenio === undefined
            ? undefined
            : dados.matriculaConvenio || null
          : null,
      },
      include: { convenio: true },
    });
    await registrarAuditoria({
      usuarioId: usuario.id,
      acao: 'cliente.atualizar',
      entidade: 'Cliente',
      entidadeId: id,
      dados: { campos: Object.keys(dados) },
    });
    res.json(mapearClienteDetalhe(cliente, usuario));
  },
);

registrarRota(
  routerClientes,
  rotasAtendimento.historicoCliente,
  perfisAtendimento,
  async (req, res) => {
    const id = idParam(req);
    await carregarCliente(prisma, id);
    res.json(await historicoDoCliente(prisma, id));
  },
);
