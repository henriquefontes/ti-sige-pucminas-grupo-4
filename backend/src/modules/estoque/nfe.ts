import { Router } from 'express';
import { XMLParser } from 'fast-xml-parser';
import type { Prisma } from '@prisma/client';
import {
  dataParaISO,
  isoParaData,
  reaisParaCentavos,
  rotasEstoque,
  somenteDigitos,
  type NotaEntrada,
} from '@vitalis/shared';
import {
  ErroConflito,
  ErroRegraNegocio,
  ErroValidacao,
  emTransacao,
  eventos,
  exigirPerfil,
  prisma,
  registrarAuditoria,
  registrarRota,
  usuarioDe,
} from '../../core';
import { escriturar } from './livro';

export const routerNfe = Router();

// ---------- Leitura do XML ----------

export interface ItemNfeLido {
  ean: string;
  descricao: string;
  quantidade: number;
  custoUnitarioCentavos: number;
  lotes: { numero: string; quantidade: number; validade: string }[];
}

export interface NfeLida {
  chave: string;
  numero: string;
  serie: string;
  emissao: Date;
  emitente: { cnpj: string; nome: string };
  valorTotalCentavos: number;
  itens: ItemNfeLido[];
  duplicatas: { numero: string; vencimento: string; valorCentavos: number }[];
}

type No = Record<string, unknown>;
const texto = (v: unknown): string => (v == null ? '' : String(v).trim());
const lista = <T>(v: T | T[] | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

/**
 * RF-EST-01: lê `infNFe/ide`, `infNFe/emit`, `det/prod` (com `cEAN`, `xProd`, `qCom`, `vUnCom`
 * e o grupo `rastro` de lote) e `cobr/dup`.
 */
export function lerNfe(xml: string): NfeLida {
  let documento: No;
  try {
    documento = new XMLParser({
      ignoreAttributes: false,
      removeNSPrefix: true,
      // Mantém os valores como texto (EAN com zeros à esquerda, valores decimais exatos).
      parseTagValue: false,
    }).parse(xml) as No;
  } catch {
    throw new ErroValidacao('O arquivo não é um XML válido');
  }
  const nfe = ((documento.nfeProc as No | undefined)?.NFe ?? documento.NFe) as No | undefined;
  const inf = nfe?.infNFe as No | undefined;
  if (!inf) throw new ErroValidacao('O arquivo não é uma NF-e (grupo infNFe não encontrado)');

  const ide = (inf.ide ?? {}) as No;
  const emit = (inf.emit ?? {}) as No;
  const protocolo = ((documento.nfeProc as No | undefined)?.protNFe as No | undefined)?.infProt as
    No | undefined;
  const chave = somenteDigitos(texto(protocolo?.chNFe) || texto(inf['@_Id']));
  if (chave.length !== 44) throw new ErroValidacao('Chave de acesso da NF-e não encontrada');

  const itens = lista(inf.det as No | No[]).map((det, i): ItemNfeLido => {
    const prod = (det.prod ?? {}) as No;
    const descricao = texto(prod.xProd);
    const lotes = lista(prod.rastro as No | No[]).map((r) => ({
      numero: texto(r.nLote),
      quantidade: Math.round(Number(texto(r.qLote))),
      validade: texto(r.dVal),
    }));
    if (
      lotes.length === 0 ||
      lotes.some((l) => !l.numero || !/^\d{4}-\d{2}-\d{2}$/.test(l.validade))
    ) {
      throw new ErroValidacao(`Item ${i + 1} (${descricao}) sem lote e validade no grupo rastro`);
    }
    return {
      ean: somenteDigitos(texto(prod.cEAN)),
      descricao,
      quantidade: Math.round(Number(texto(prod.qCom))),
      custoUnitarioCentavos: reaisParaCentavos(texto(prod.vUnCom)),
      lotes,
    };
  });
  if (itens.length === 0) throw new ErroValidacao('A NF-e não tem itens');

  const cobr = (inf.cobr ?? {}) as No;
  const duplicatas = lista(cobr.dup as No | No[]).map((d) => ({
    numero: texto(d.nDup),
    vencimento: texto(d.dVenc),
    valorCentavos: reaisParaCentavos(texto(d.vDup)),
  }));

  const total = ((inf.total as No | undefined)?.ICMSTot ?? {}) as No;
  return {
    chave,
    numero: texto(ide.nNF),
    serie: texto(ide.serie),
    emissao: new Date(texto(ide.dhEmi)),
    emitente: { cnpj: somenteDigitos(texto(emit.CNPJ)), nome: texto(emit.xNome) },
    valorTotalCentavos: reaisParaCentavos(texto(total.vNF) || '0'),
    itens,
    duplicatas,
  };
}

// ---------- Consulta ----------

const INCLUIR_NOTA = {
  fornecedor: true,
  itens: { include: { produto: true, lote: true }, orderBy: { id: 'asc' } },
  duplicatas: { orderBy: { numero: 'asc' } },
} satisfies Prisma.NotaEntradaInclude;

type NotaCompleta = Prisma.NotaEntradaGetPayload<{ include: typeof INCLUIR_NOTA }>;

function mapearNota(n: NotaCompleta): NotaEntrada {
  return {
    id: n.id,
    numero: n.numero,
    serie: n.serie,
    chave: n.chave,
    emissao: n.emissao.toISOString(),
    fornecedor: { id: n.fornecedor.id, nome: n.fornecedor.nome, cnpj: n.fornecedor.cnpj },
    valorTotalCentavos: n.valorTotalCentavos,
    itens: n.itens.map((i) => ({
      produtoId: i.produtoId,
      produtoNome: i.produto.nome,
      loteId: i.loteId,
      loteNumero: i.lote.numero,
      validade: dataParaISO(i.lote.validade),
      quantidade: i.quantidade,
      custoUnitarioCentavos: i.custoUnitarioCentavos,
    })),
    duplicatas: n.duplicatas.map((d) => ({
      numero: d.numero,
      vencimento: dataParaISO(d.vencimento),
      valorCentavos: d.valorCentavos,
    })),
    criadoEm: n.criadoEm.toISOString(),
  };
}

registrarRota(routerNfe, rotasEstoque.listarEntradasNfe, async (_req, res) => {
  const notas = await prisma.notaEntrada.findMany({
    include: INCLUIR_NOTA,
    orderBy: { id: 'desc' },
  });
  res.json(notas.map(mapearNota));
});

// ---------- Importação ----------

// RF-EST-01: entrada de mercadorias pelo XML da NF-e, com lote, validade e quantidade.
registrarRota(
  routerNfe,
  rotasEstoque.registrarEntradaNfe,
  exigirPerfil('FARMACEUTICO'),
  async (req, res) => {
    const arquivo = req.file;
    if (!arquivo) throw new ErroValidacao('Envie o arquivo XML da NF-e no campo "arquivo"');
    const xml = arquivo.buffer.toString('utf-8');
    const nfe = lerNfe(xml);
    const usuario = usuarioDe(req);

    const nota = await emTransacao(async (tx) => {
      if (await tx.notaEntrada.findUnique({ where: { chave: nfe.chave } })) {
        throw new ErroConflito(`Esta NF-e já foi importada (chave ${nfe.chave})`);
      }

      // Produto não cadastrado é recusado: o cadastro define a classificação (RF-EST-03).
      const produtos = await tx.produto.findMany({
        where: { codigoBarras: { in: nfe.itens.map((i) => i.ean) } },
      });
      const porEan = new Map(produtos.map((p) => [p.codigoBarras, p]));
      const faltando = nfe.itens.filter((i) => !porEan.has(i.ean));
      if (faltando.length > 0) {
        throw new ErroRegraNegocio(
          `Produto não cadastrado: ${faltando.map((i) => `${i.descricao} (EAN ${i.ean || 'sem código'})`).join('; ')}. Cadastre antes de importar a nota.`,
          { itens: faltando.map((i) => ({ ean: i.ean, descricao: i.descricao })) },
        );
      }

      const fornecedor = await tx.fornecedor.upsert({
        where: { cnpj: nfe.emitente.cnpj },
        update: {},
        create: { cnpj: nfe.emitente.cnpj, nome: nfe.emitente.nome },
      });
      const criada = await tx.notaEntrada.create({
        data: {
          fornecedorId: fornecedor.id,
          numero: nfe.numero,
          serie: nfe.serie,
          chave: nfe.chave,
          emissao: nfe.emissao,
          valorTotalCentavos: nfe.valorTotalCentavos,
          xmlOriginal: xml,
          usuarioId: usuario.id,
        },
      });

      for (const item of nfe.itens) {
        const produto = porEan.get(item.ean)!;
        for (const l of item.lotes) {
          // RF-EST-02: saldo por lote. Lote já existente do mesmo produto recebe a quantidade.
          const existente = await tx.lote.findUnique({
            where: { produtoId_numero: { produtoId: produto.id, numero: l.numero } },
          });
          if (existente && dataParaISO(existente.validade) !== l.validade) {
            throw new ErroRegraNegocio(
              `O lote ${l.numero} de ${produto.nome} já existe com outra validade (${dataParaISO(existente.validade)})`,
            );
          }
          const lote = existente
            ? await tx.lote.update({
                where: { id: existente.id },
                data: { quantidade: { increment: l.quantidade } },
              })
            : await tx.lote.create({
                data: {
                  produtoId: produto.id,
                  numero: l.numero,
                  validade: isoParaData(l.validade),
                  quantidade: l.quantidade,
                  custoUnitarioCentavos: item.custoUnitarioCentavos,
                  notaEntradaId: criada.id,
                },
              });
          await tx.itemNotaEntrada.create({
            data: {
              notaId: criada.id,
              produtoId: produto.id,
              loteId: lote.id,
              quantidade: l.quantidade,
              custoUnitarioCentavos: item.custoUnitarioCentavos,
            },
          });
          // RF-EST-07: ENTRADA de controlados no livro.
          await escriturar(tx, {
            produto,
            lote,
            tipo: 'ENTRADA',
            quantidade: l.quantidade,
            origemTipo: 'NOTA_ENTRADA',
            origemId: criada.id,
            usuarioId: usuario.id,
          });
        }
      }

      for (const d of nfe.duplicatas) {
        await tx.duplicataNota.create({
          data: {
            notaId: criada.id,
            numero: d.numero,
            vencimento: isoParaData(d.vencimento),
            valorCentavos: d.valorCentavos,
          },
        });
      }

      // RF-FIN-02 é atendido pelo financeiro, que ouve este evento na mesma transação.
      // A reposição também ouve este evento para reconhecer o pedido recebido (RF-REP-06).
      await eventos.emitir(
        'nota.entrada.registrada',
        {
          notaId: criada.id,
          fornecedorId: criada.fornecedorId,
          produtoIds: [...new Set(nfe.itens.map((i) => porEan.get(i.ean)!.id))],
        },
        tx,
      );
      await registrarAuditoria(
        {
          usuarioId: usuario.id,
          acao: 'nfe.importar',
          entidade: 'NotaEntrada',
          entidadeId: criada.id,
          dados: { chave: nfe.chave, numero: nfe.numero, itens: nfe.itens.length },
        },
        tx,
      );
      return tx.notaEntrada.findUniqueOrThrow({ where: { id: criada.id }, include: INCLUIR_NOTA });
    });
    res.status(201).json(mapearNota(nota));
  },
);
