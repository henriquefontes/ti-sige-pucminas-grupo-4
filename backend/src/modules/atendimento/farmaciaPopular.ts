import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import {
  cpfValido,
  dataParaISO,
  hojeNaLoja,
  isoParaData,
  rotasAtendimento,
  type Dispensacao,
  type DispensacaoEntrada,
} from '@vitalis/shared';
import {
  ErroRegraNegocio,
  ErroValidacao,
  emTransacao,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
  type UsuarioMascara,
} from '../../core';
import { carregarCliente, perfisAtendimento } from './clientes';
import { cpfParaResposta } from './comum';

export const routerFarmaciaPopular = Router();

const INCLUIR = {
  cliente: true,
  usuario: { select: { nome: true } },
} satisfies Prisma.DispensacaoFarmaciaPopularInclude;

type ItemGravado = { produtoId: number; produtoNome: string; quantidade: number };

function mapear(
  d: Prisma.DispensacaoFarmaciaPopularGetPayload<{ include: typeof INCLUIR }>,
  usuario: UsuarioMascara,
): Dispensacao {
  return {
    id: d.id,
    cliente: { id: d.cliente.id, nome: d.cliente.nome, cpf: cpfParaResposta(d.cliente, usuario) },
    vendaId: d.vendaId,
    numeroReceita: d.numeroReceita,
    dataReceita: dataParaISO(d.dataReceita),
    crmPrescritor: d.crmPrescritor,
    ufCrm: d.ufCrm,
    autorizacao: d.autorizacao,
    itens: d.itens as unknown as ItemGravado[],
    usuarioNome: d.usuario.nome,
    criadoEm: d.criadoEm.toISOString(),
  };
}

registrarRota(
  routerFarmaciaPopular,
  rotasAtendimento.listarDispensacoes,
  perfisAtendimento,
  async (req, res) => {
    const lista = await prisma.dispensacaoFarmaciaPopular.findMany({
      include: INCLUIR,
      orderBy: { id: 'desc' },
      take: 200,
    });
    const usuario = usuarioDe(req);
    res.json(lista.map((d) => mapear(d, usuario)));
  },
);

// RF-ATD-07 (simulado): exige o CPF do cliente e os dados da receita; gera uma autorização fictícia.
registrarRota(
  routerFarmaciaPopular,
  rotasAtendimento.criarDispensacao,
  perfisAtendimento,
  async (req, res) => {
    const entrada = req.body as DispensacaoEntrada & { clienteId: number; ufCrm: string };
    const usuario = usuarioDe(req);

    const dispensacao = await emTransacao(async (tx) => {
      const cliente = await carregarCliente(tx, entrada.clienteId);
      if (cliente.anonimizado || !cpfValido(cliente.cpf)) {
        throw new ErroRegraNegocio('O Farmácia Popular exige um cliente com CPF válido');
      }
      if (entrada.dataReceita > hojeNaLoja()) {
        throw new ErroValidacao('A data da receita não pode estar no futuro');
      }
      if (entrada.vendaId && !(await tx.venda.findUnique({ where: { id: entrada.vendaId } }))) {
        throw new ErroValidacao('Venda informada não encontrada');
      }
      const produtos = await tx.produto.findMany({
        where: { id: { in: entrada.itens.map((i) => i.produtoId as number) } },
      });
      const nomes = new Map(produtos.map((p) => [p.id, p.nome]));
      const itens: ItemGravado[] = entrada.itens.map((i) => {
        const nome = nomes.get(i.produtoId as number);
        if (!nome) throw new ErroValidacao(`Produto ${i.produtoId} não encontrado`);
        return { produtoId: i.produtoId as number, produtoNome: nome, quantidade: i.quantidade };
      });

      const criada = await tx.dispensacaoFarmaciaPopular.create({
        data: {
          clienteId: cliente.id,
          vendaId: entrada.vendaId ?? null,
          numeroReceita: entrada.numeroReceita,
          dataReceita: isoParaData(entrada.dataReceita),
          crmPrescritor: entrada.crmPrescritor,
          ufCrm: entrada.ufCrm,
          itens,
          autorizacao: 'PENDENTE',
          usuarioId: usuario.id,
        },
      });
      // Número de autorização simulado (sem integração com o Ministério da Saúde).
      const autorizacao = `FP${hojeNaLoja().replace(/-/g, '')}${String(criada.id).padStart(6, '0')}`;
      const final = await tx.dispensacaoFarmaciaPopular.update({
        where: { id: criada.id },
        data: { autorizacao },
        include: INCLUIR,
      });
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'farmacia-popular.dispensar',
          entidade: 'DispensacaoFarmaciaPopular',
          entidadeId: criada.id,
          dados: { clienteId: cliente.id, autorizacao, itens: itens.length },
        },
        tx,
      );
      return final;
    });
    res.status(201).json(mapear(dispensacao, usuario));
  },
);
