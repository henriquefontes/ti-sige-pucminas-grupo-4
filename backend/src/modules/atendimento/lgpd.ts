import { createHash } from 'node:crypto';
import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import {
  formatarCpf,
  rotasAtendimento,
  type SolicitacaoTitular,
  type SolicitacaoTitularEntrada,
} from '@vitalis/shared';
import {
  ErroNaoEncontrado,
  ErroRegraNegocio,
  emTransacao,
  exigirPerfil,
  idParam,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
} from '../../core';
import { carregarCliente, historicoDoCliente, perfisAtendimento } from './clientes';
import { mapearClienteDetalhe } from './comum';

export const routerLgpd = Router();
// RNF-GER-02: o atendimento das solicitações (acesso aos dados completos e exclusão) é restrito.
const somenteFarmaceutico = exigirPerfil('FARMACEUTICO');

const INCLUIR = {
  cliente: { select: { nome: true } },
  usuario: { select: { nome: true } },
} satisfies Prisma.SolicitacaoTitularInclude;

function mapear(
  s: Prisma.SolicitacaoTitularGetPayload<{ include: typeof INCLUIR }>,
): SolicitacaoTitular {
  return {
    id: s.id,
    clienteId: s.clienteId,
    clienteNome: s.cliente.nome,
    tipo: s.tipo,
    status: s.status,
    detalhes: (s.detalhes as Record<string, unknown> | null) ?? null,
    criadoEm: s.criadoEm.toISOString(),
    atendidaEm: s.atendidaEm?.toISOString() ?? null,
    usuarioNome: s.usuario.nome,
  };
}

/** Hash usado no lugar do CPF após a anonimização (mantém a coluna única). */
export function hashCpf(cpf: string, clienteId: number): string {
  return createHash('sha256').update(`vitalis:${clienteId}:${cpf}`).digest('hex');
}

// RF-ATD-08: registra o pedido do titular (acesso, correção ou exclusão).
registrarRota(
  routerLgpd,
  rotasAtendimento.criarSolicitacaoLgpd,
  perfisAtendimento,
  async (req, res) => {
    const clienteId = idParam(req);
    const entrada = req.body as SolicitacaoTitularEntrada;
    const usuario = usuarioDe(req);
    const cliente = await carregarCliente(prisma, clienteId);
    if (cliente.anonimizado)
      throw new ErroRegraNegocio('Os dados deste cliente já foram anonimizados');
    const solicitacao = await prisma.solicitacaoTitular.create({
      data: {
        clienteId,
        tipo: entrada.tipo,
        detalhes: (entrada.detalhes ?? {}) as Prisma.InputJsonValue,
        usuarioId: usuario.id,
      },
      include: INCLUIR,
    });
    await registrarAuditoria({
      usuarioId: usuario.id,
      acao: 'lgpd.registrar',
      entidade: 'SolicitacaoTitular',
      entidadeId: solicitacao.id,
      dados: { clienteId, tipo: entrada.tipo },
    });
    res.status(201).json(mapear(solicitacao));
  },
);

registrarRota(
  routerLgpd,
  rotasAtendimento.listarSolicitacoesLgpd,
  perfisAtendimento,
  async (req, res) => {
    const q = req.query as { status?: 'PENDENTE' | 'ATENDIDA'; clienteId?: number };
    const lista = await prisma.solicitacaoTitular.findMany({
      where: { status: q.status, clienteId: q.clienteId },
      include: INCLUIR,
      orderBy: { id: 'desc' },
    });
    res.json(lista.map(mapear));
  },
);

/**
 * RF-ATD-08 e RNF-GER-02: atende a solicitação.
 * - ACESSO: devolve em JSON os dados do cliente e o histórico.
 * - CORRECAO: atualiza os campos informados (nome, telefone).
 * - EXCLUSAO: anonimiza o cliente (nome e telefone apagados, CPF trocado por hash). As vendas
 *   ficam, porque os registros fiscais e sanitários precisam ser guardados.
 */
registrarRota(
  routerLgpd,
  rotasAtendimento.atenderSolicitacaoLgpd,
  somenteFarmaceutico,
  async (req, res) => {
    const id = idParam(req);
    const { observacao } = req.body as { observacao?: string };
    const usuario = usuarioDe(req);

    const { solicitacao, resultado } = await emTransacao(async (tx) => {
      const atual = await tx.solicitacaoTitular.findUnique({ where: { id } });
      if (!atual) throw new ErroNaoEncontrado('Solicitação não encontrada');
      if (atual.status === 'ATENDIDA')
        throw new ErroRegraNegocio('Esta solicitação já foi atendida');
      const cliente = await carregarCliente(tx, atual.clienteId);
      const detalhes = (atual.detalhes ?? {}) as { nome?: string; telefone?: string };

      let resultado: unknown;
      if (atual.tipo === 'ACESSO') {
        resultado = {
          cliente: {
            ...mapearClienteDetalhe(cliente, usuario),
            cpf: cliente.anonimizado ? null : formatarCpf(cliente.cpf),
          },
          historico: await historicoDoCliente(tx, cliente.id),
        };
      } else {
        if (cliente.anonimizado)
          throw new ErroRegraNegocio('Os dados deste cliente já foram anonimizados');
        const dados: Prisma.ClienteUpdateInput =
          atual.tipo === 'CORRECAO'
            ? {
                nome: detalhes.nome ?? undefined,
                telefone: detalhes.telefone === undefined ? undefined : detalhes.telefone || null,
              }
            : {
                nome: 'Titular anonimizado',
                telefone: null,
                cpf: hashCpf(cliente.cpf, cliente.id),
                convenio: { disconnect: true },
                matriculaConvenio: null,
                anonimizado: true,
                anonimizadoEm: new Date(),
              };
        const atualizado = await tx.cliente.update({
          where: { id: cliente.id },
          data: dados,
          include: { convenio: true },
        });
        resultado = mapearClienteDetalhe(atualizado, usuario);
      }

      const solicitacao = await tx.solicitacaoTitular.update({
        where: { id },
        data: {
          status: 'ATENDIDA',
          atendidaPorId: usuario.id,
          atendidaEm: new Date(),
          resposta: { observacao: observacao ?? null } as Prisma.InputJsonValue,
        },
        include: INCLUIR,
      });
      // RNF-GER-03: todas as ações ficam na auditoria.
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: `lgpd.atender.${atual.tipo.toLowerCase()}`,
          entidade: 'Cliente',
          entidadeId: cliente.id,
          dados: { solicitacaoId: id, observacao: observacao ?? null },
        },
        tx,
      );
      return { solicitacao, resultado };
    });
    res.json({ solicitacao: mapear(solicitacao), resultado });
  },
);
