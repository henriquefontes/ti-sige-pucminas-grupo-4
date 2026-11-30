import { Router } from 'express';
import type { Lote, Produto } from '@prisma/client';
import {
  dataParaISO,
  hojeNaLoja,
  isoParaData,
  rotasAtendimento,
  somenteDigitos,
  type ItemDisponibilidade,
} from '@vitalis/shared';
import { prisma, registrarRota } from '../../core';
import { perfisAtendimento } from './clientes';

export const routerDisponibilidade = Router();

/** Lotes que podem ser vendidos: com saldo e dentro da validade. */
function lotesDisponiveis(lotes: Lote[], hoje: Date): Lote[] {
  return lotes
    .filter((l) => l.quantidade > 0 && l.validade >= hoje)
    .sort((a, b) => a.validade.getTime() - b.validade.getTime());
}

const saldo = (lotes: Lote[]) => lotes.reduce((s, l) => s + l.quantidade, 0);

// RF-ATD-06: saldo do produto e alternativas com o mesmo princípio ativo e saldo.
registrarRota(
  routerDisponibilidade,
  rotasAtendimento.disponibilidade,
  perfisAtendimento,
  async (req, res) => {
    const { busca } = req.query as { busca: string };
    const hoje = isoParaData(hojeNaLoja());
    const digitos = somenteDigitos(busca);
    const encontrados = await prisma.produto.findMany({
      where: {
        ativo: true,
        OR: [
          { nome: { contains: busca, mode: 'insensitive' } },
          { principioAtivo: { contains: busca, mode: 'insensitive' } },
          ...(digitos.length >= 4 ? [{ codigoBarras: { contains: digitos } }] : []),
        ],
      },
      include: { lotes: true },
      orderBy: { nome: 'asc' },
      take: 20,
    });

    // Todos os produtos com os mesmos princípios ativos, para montar as alternativas.
    const principios = [...new Set(encontrados.map((p) => p.principioAtivo))];
    const mesmoPrincipio = await prisma.produto.findMany({
      where: {
        ativo: true,
        OR: principios.map((pa) => ({
          principioAtivo: { equals: pa, mode: 'insensitive' as const },
        })),
      },
      include: { lotes: true },
      orderBy: { precoVendaCentavos: 'asc' },
    });

    const resposta: ItemDisponibilidade[] = encontrados.map((p: Produto & { lotes: Lote[] }) => {
      const lotes = lotesDisponiveis(p.lotes, hoje);
      return {
        produto: {
          id: p.id,
          nome: p.nome,
          principioAtivo: p.principioAtivo,
          classe: p.classe,
          precoVendaCentavos: p.precoVendaCentavos,
        },
        saldoTotal: saldo(lotes),
        lotes: lotes.map((l) => ({
          numero: l.numero,
          validade: dataParaISO(l.validade),
          quantidade: l.quantidade,
        })),
        alternativas: mesmoPrincipio
          .filter(
            (a) =>
              a.id !== p.id && a.principioAtivo.toLowerCase() === p.principioAtivo.toLowerCase(),
          )
          .map((a) => ({ ...a, saldoTotal: saldo(lotesDisponiveis(a.lotes, hoje)) }))
          .filter((a) => a.saldoTotal > 0)
          .map((a) => ({
            id: a.id,
            nome: a.nome,
            classe: a.classe,
            precoVendaCentavos: a.precoVendaCentavos,
            saldoTotal: a.saldoTotal,
          })),
      };
    });
    res.json(resposta);
  },
);
