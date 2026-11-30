import { Router } from 'express';
import {
  aplicarPercentualBp,
  rotasAtendimento,
  type ConvenioAtualizacao,
  type ConvenioEntrada,
} from '@vitalis/shared';
import {
  ErroConflito,
  ErroNaoEncontrado,
  exigirPerfil,
  idParam,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type ContextoDesconto,
  type ResultadoDesconto,
} from '../../core';
import { mapearConvenio } from './comum';

export const routerConvenios = Router();
const gestaoConvenios = exigirPerfil('FARMACEUTICO', 'FINANCEIRO');

// RF-ATD-04: convênios com regra de desconto e forma de cobrança (fechamento e prazo).
registrarRota(routerConvenios, rotasAtendimento.listarConvenios, async (_req, res) => {
  const convenios = await prisma.convenio.findMany({ orderBy: { nome: 'asc' } });
  res.json(convenios.map(mapearConvenio));
});

registrarRota(
  routerConvenios,
  rotasAtendimento.criarConvenio,
  gestaoConvenios,
  async (req, res) => {
    const dados = req.body as Required<ConvenioEntrada>;
    if (await prisma.convenio.findUnique({ where: { cnpj: dados.cnpj } })) {
      throw new ErroConflito('Já existe um convênio com este CNPJ');
    }
    const convenio = await prisma.convenio.create({ data: dados });
    await registrarAuditoria({
      usuarioId: usuarioDe(req).id,
      acao: 'convenio.cadastrar',
      entidade: 'Convenio',
      entidadeId: convenio.id,
      dados: { ...dados },
    });
    res.status(201).json(mapearConvenio(convenio));
  },
);

registrarRota(
  routerConvenios,
  rotasAtendimento.atualizarConvenio,
  gestaoConvenios,
  async (req, res) => {
    const id = idParam(req);
    const dados = req.body as ConvenioAtualizacao;
    if (!(await prisma.convenio.findUnique({ where: { id } }))) {
      throw new ErroNaoEncontrado('Convênio não encontrado');
    }
    if (dados.cnpj) {
      const outro = await prisma.convenio.findUnique({ where: { cnpj: dados.cnpj } });
      if (outro && outro.id !== id) throw new ErroConflito('Já existe um convênio com este CNPJ');
    }
    const convenio = await prisma.convenio.update({ where: { id }, data: dados });
    await registrarAuditoria({
      usuarioId: usuarioDe(req).id,
      acao: 'convenio.atualizar',
      entidade: 'Convenio',
      entidadeId: id,
      dados: { ...dados },
    });
    res.json(mapearConvenio(convenio));
  },
);

/**
 * RF-ATD-05: gancho `descontoVenda`. Cliente conveniado com convênio ativo recebe o percentual
 * do convênio sobre o subtotal, arredondado para o centavo mais próximo.
 */
export async function descontoDoConvenio(ctx: ContextoDesconto): Promise<ResultadoDesconto> {
  const semDesconto = { descontoCentavos: 0, convenioId: null, descricao: null };
  if (!ctx.clienteId) return semDesconto;
  const cliente = await ctx.db.cliente.findUnique({
    where: { id: ctx.clienteId },
    include: { convenio: true },
  });
  const convenio = cliente?.convenio;
  if (!cliente || cliente.anonimizado || !convenio || !convenio.ativo) return semDesconto;
  const percentual = (convenio.percentualDescontoBp / 100).toLocaleString('pt-BR', {
    maximumFractionDigits: 2,
  });
  return {
    descontoCentavos: aplicarPercentualBp(ctx.subtotalCentavos, convenio.percentualDescontoBp),
    convenioId: convenio.id,
    descricao: `${convenio.nome} (${percentual}%)`,
  };
}
