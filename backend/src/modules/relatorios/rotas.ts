import { Router, type Response } from 'express';
import { rotasRelatorios } from '@vitalis/shared';
import { exigirPerfil, registrarRota } from '../../core';
import { curvaAbc, dre, perdasVencimento, resolverPeriodo, vendasPorCategoria } from './calculos';
import { decimal, gerarCsv, reais, type Celula } from './csv';

export const routerRelatorios = Router();

type Consulta = { inicio?: string; fim?: string; formato: 'json' | 'csv' };

/** RF-REL-05: mesma rota em JSON ou CSV, conforme `formato`. */
function responder(
  res: Response,
  formato: 'json' | 'csv',
  dados: unknown,
  arquivo: string,
  csv: () => { cabecalho: string[]; linhas: Celula[][] },
) {
  if (formato !== 'csv') {
    res.json(dados);
    return;
  }
  const { cabecalho, linhas } = csv();
  res
    .type('text/csv; charset=utf-8')
    .attachment(`${arquivo}.csv`)
    .send(gerarCsv(cabecalho, linhas));
}

// RF-REL-01
registrarRota(routerRelatorios, rotasRelatorios.vendasPorCategoria, async (req, res) => {
  const q = req.query as unknown as Consulta;
  const r = await vendasPorCategoria(resolverPeriodo(q));
  responder(res, q.formato, r, `vendas-por-categoria-${r.inicio}-a-${r.fim}`, () => ({
    cabecalho: [
      'Categoria',
      'Quantidade',
      'Faturamento (R$)',
      'Custo (R$)',
      'Margem (R$)',
      'Margem (%)',
      'Participação (%)',
    ],
    linhas: r.linhas.map((l) => [
      l.rotulo,
      l.quantidade,
      reais(l.faturamentoCentavos),
      reais(l.custoCentavos),
      reais(l.margemCentavos),
      decimal(l.margemPercentual),
      decimal(l.participacaoPercentual),
    ]),
  }));
});

// RF-REL-02
registrarRota(routerRelatorios, rotasRelatorios.curvaAbc, async (req, res) => {
  const q = req.query as unknown as Consulta;
  const r = await curvaAbc(resolverPeriodo(q));
  responder(res, q.formato, r, `curva-abc-${r.inicio}-a-${r.fim}`, () => ({
    cabecalho: [
      'Posição',
      'Produto',
      'Quantidade',
      'Faturamento (R$)',
      'Participação (%)',
      'Acumulado (%)',
      'Classe',
    ],
    linhas: r.linhas.map((l) => [
      l.posicao,
      l.produtoNome,
      l.quantidade,
      reais(l.faturamentoCentavos),
      decimal(l.participacaoPercentual),
      decimal(l.acumuladoPercentual),
      l.classe,
    ]),
  }));
});

// RF-REL-03
registrarRota(routerRelatorios, rotasRelatorios.perdasVencimento, async (req, res) => {
  const q = req.query as unknown as { meses: number; formato: 'json' | 'csv' };
  const r = await perdasVencimento(q.meses);
  responder(res, q.formato, r, `perdas-por-vencimento-${r.meses}-meses`, () => ({
    cabecalho: ['Mês', 'Unidades', 'Custo (R$)'],
    linhas: r.linhas.map((l) => [l.mes, l.quantidade, reais(l.custoCentavos)]),
  }));
});

// RF-REL-04, RNF-REL-02: só financeiro e administrador.
registrarRota(
  routerRelatorios,
  rotasRelatorios.dre,
  exigirPerfil('FINANCEIRO'),
  async (req, res) => {
    const q = req.query as unknown as Consulta;
    const r = await dre(resolverPeriodo(q));
    responder(res, q.formato, r, `demonstrativo-de-resultado-${r.inicio}-a-${r.fim}`, () => ({
      cabecalho: ['Linha', 'Valor (R$)'],
      linhas: [
        ['Receita bruta', reais(r.receitaBrutaCentavos)],
        ['(−) Descontos', reais(-r.descontosCentavos)],
        ['Receita líquida', reais(r.receitaLiquidaCentavos)],
        ['(−) Custo das mercadorias vendidas', reais(-r.cmvCentavos)],
        ['Lucro bruto', reais(r.lucroBrutoCentavos)],
        ...r.despesas.map((d): Celula[] => [`(−) ${d.credor}`, reais(-d.valorCentavos)]),
        ['(−) Despesas', reais(-r.despesasCentavos)],
        ['Resultado', reais(r.resultadoCentavos)],
      ],
    }));
  },
);
