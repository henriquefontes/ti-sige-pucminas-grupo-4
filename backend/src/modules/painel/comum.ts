import {
  CHAVES_CONFIGURACAO,
  dataNoFusoLoja,
  hojeNaLoja,
  intervaloDoDiaNaLoja,
  isoParaData,
  somarDias,
  type Perfil,
} from '@vitalis/shared';
import { obterConfiguracaoNumero, prisma } from '../../core';

/*
 * RF-PAI-04: o que cada perfil vê no painel. ADMIN vê tudo.
 * Os mesmos critérios dos menus: lotes para quem acessa o estoque, contas para o financeiro.
 */
const pode = (perfil: Perfil, permitidos: Perfil[]) =>
  perfil === 'ADMIN' || permitidos.includes(perfil);

export const visibilidade = {
  vendas: (_perfil: Perfil) => true,
  lotes: (perfil: Perfil) => pode(perfil, ['FARMACEUTICO', 'ATENDENTE']),
  contas: (perfil: Perfil) => pode(perfil, ['FINANCEIRO']),
  sngpc: (perfil: Perfil) => pode(perfil, ['FARMACEUTICO']),
  reposicao: (perfil: Perfil) => pode(perfil, ['FARMACEUTICO']),
};

/** "1 lote" / "3 lotes". */
export function plural(n: number, singular: string, varios: string): string {
  return `${n} ${n === 1 ? singular : varios}`;
}

/** "Losartana, Metformina e mais 3". Com `curto`, usa só a primeira palavra de cada nome. */
export function listarNomes(nomes: string[], maximo = 3, curto = true): string {
  const curtos = [...new Set(nomes.map((n) => (curto ? n.split(' ')[0] : n)))];
  if (curtos.length <= maximo) {
    return curtos.length <= 1
      ? (curtos[0] ?? '')
      : `${curtos.slice(0, -1).join(', ')} e ${curtos[curtos.length - 1]}`;
  }
  return `${curtos.slice(0, maximo).join(', ')} e mais ${curtos.length - maximo}`;
}

/** Vendas finalizadas de um dia (fuso da loja): total e quantidade. */
export async function vendasDoDia(dia: string) {
  const { inicio, fim } = intervaloDoDiaNaLoja(dia);
  const r = await prisma.venda.aggregate({
    where: { status: 'FINALIZADA', criadoEm: { gte: inicio, lt: fim } },
    _sum: { totalCentavos: true },
    _count: true,
  });
  return { totalCentavos: r._sum.totalCentavos ?? 0, quantidade: r._count };
}

/** Série diária das vendas finalizadas dos últimos `dias` dias, incluindo hoje. */
export async function serieVendas(dias: number, hoje = hojeNaLoja()) {
  const primeiro = somarDias(hoje, -(dias - 1));
  const vendas = await prisma.venda.findMany({
    where: {
      status: 'FINALIZADA',
      criadoEm: {
        gte: intervaloDoDiaNaLoja(primeiro).inicio,
        lt: intervaloDoDiaNaLoja(hoje).fim,
      },
    },
    select: { criadoEm: true, totalCentavos: true },
  });
  const porDia = new Map<string, { totalCentavos: number; quantidadeVendas: number }>();
  for (let i = 0; i < dias; i++) {
    porDia.set(somarDias(primeiro, i), { totalCentavos: 0, quantidadeVendas: 0 });
  }
  for (const v of vendas) {
    const ponto = porDia.get(dataNoFusoLoja(v.criadoEm));
    if (!ponto) continue;
    ponto.totalCentavos += v.totalCentavos;
    ponto.quantidadeVendas += 1;
  }
  return [...porDia].map(([data, p]) => ({ data, ...p }));
}

/** Lotes com saldo que vencem de hoje até o limite de alerta (mesmo critério do estoque). */
export async function lotesVencendo(hoje = hojeNaLoja()) {
  const dias = await obterConfiguracaoNumero(CHAVES_CONFIGURACAO.diasAlertaValidade);
  const lotes = await prisma.lote.findMany({
    where: {
      quantidade: { gt: 0 },
      produto: { ativo: true },
      validade: { gte: isoParaData(hoje), lte: isoParaData(somarDias(hoje, dias)) },
    },
    include: { produto: { select: { nome: true } } },
    orderBy: { validade: 'asc' },
  });
  return { dias, lotes };
}

/** Produtos ativos com saldo vendável (lotes não vencidos) abaixo do mínimo (RF-EST-04). */
export async function produtosAbaixoDoMinimo(hoje = hojeNaLoja()) {
  const produtos = await prisma.produto.findMany({
    where: { ativo: true, estoqueMinimo: { gt: 0 } },
    select: {
      nome: true,
      estoqueMinimo: true,
      lotes: {
        where: { quantidade: { gt: 0 }, validade: { gte: isoParaData(hoje) } },
        select: { quantidade: true },
      },
    },
    orderBy: { nome: 'asc' },
  });
  return produtos.filter((p) => p.lotes.reduce((s, l) => s + l.quantidade, 0) < p.estoqueMinimo);
}
