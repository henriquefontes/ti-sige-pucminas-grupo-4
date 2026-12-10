import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  hojeNaLoja,
  rotasRelatorios,
  somarDias,
  type CurvaAbc,
  type Dre,
  type PerdasVencimento,
  type VendasPorCategoria,
} from '@vitalis/shared';
import { baixarArquivo } from '../../core/arquivo';
import { chamar, mensagemDeErro } from '../../core/api';
import { useUsuario } from '../../core/auth';
import { formatarData, formatarMoeda } from '../../core/formatos';
import {
  Botao,
  CampoTexto,
  Carregando,
  Cartao,
  Etiqueta,
  Selecao,
  Tabela,
  useAviso,
  type ColunaTabela,
} from '../../core/ui';

type Visao = 'categorias' | 'abc' | 'perdas' | 'dre';

const VISOES: { id: Visao; titulo: string; texto: string }[] = [
  {
    id: 'categorias',
    titulo: 'Vendas por categoria',
    texto: 'Faturamento e margem por linha de produto.',
  },
  { id: 'abc', titulo: 'Curva ABC de produtos', texto: 'Itens que concentram o faturamento.' },
  { id: 'perdas', titulo: 'Perdas por vencimento', texto: 'Valor de custo descartado por mês.' },
  { id: 'dre', titulo: 'DRE simplificado', texto: 'Receita, custos e resultado do período.' },
];

const NOMES_MES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];
export const nomeMes = (aaaamm: string) =>
  `${NOMES_MES[Number(aaaamm.slice(5, 7)) - 1]}/${aaaamm.slice(0, 4)}`;
const pct = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

/** Relatórios gerenciais: RF-REL-01 a 05; o DRE só para financeiro e administrador (RNF-REL-02). */
export function TelaRelatorios() {
  const { perfil } = useUsuario();
  const veDre = perfil === 'FINANCEIRO' || perfil === 'ADMIN';
  const visoes = VISOES.filter((v) => v.id !== 'dre' || veDre);
  const [visao, setVisao] = useState<Visao>(veDre ? 'dre' : 'categorias');
  const hoje = hojeNaLoja();
  const [periodo, setPeriodo] = useState({ inicio: `${hoje.slice(0, 8)}01`, fim: hoje });
  const [meses, setMeses] = useState(12);

  return (
    <>
      <div className="rel-visoes" role="tablist" aria-label="Relatórios">
        {visoes.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={visao === v.id}
            className={`rel-visao ${visao === v.id ? 'rel-visao--ativa' : ''}`}
            onClick={() => setVisao(v.id)}
          >
            <strong>{v.titulo}</strong>
            <span>{v.texto}</span>
          </button>
        ))}
      </div>
      <Relatorio
        key={visao}
        visao={visao}
        periodo={periodo}
        aoMudarPeriodo={setPeriodo}
        meses={meses}
        aoMudarMeses={setMeses}
      />
    </>
  );
}

interface PropsRelatorio {
  visao: Visao;
  periodo: { inicio: string; fim: string };
  aoMudarPeriodo: (p: { inicio: string; fim: string }) => void;
  meses: number;
  aoMudarMeses: (m: number) => void;
}

type Dados = VendasPorCategoria | CurvaAbc | PerdasVencimento | Dre;

function Relatorio({ visao, periodo, aoMudarPeriodo, meses, aoMudarMeses }: PropsRelatorio) {
  const { avisar } = useAviso();
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [exportando, setExportando] = useState(false);

  // RF-REL-05: todos os relatórios filtram por período (perdas: últimos N meses).
  const consulta = useCallback(
    (formato: 'json' | 'csv') =>
      visao === 'perdas'
        ? { meses, formato }
        : { inicio: periodo.inicio, fim: periodo.fim, formato },
    [visao, periodo, meses],
  );

  useEffect(() => {
    let ativo = true;
    setErro(null);
    const pedido: Promise<Dados> =
      visao === 'categorias'
        ? chamar(rotasRelatorios.vendasPorCategoria, { query: consulta('json') })
        : visao === 'abc'
          ? chamar(rotasRelatorios.curvaAbc, { query: consulta('json') })
          : visao === 'perdas'
            ? chamar(rotasRelatorios.perdasVencimento, { query: { meses } })
            : chamar(rotasRelatorios.dre, { query: consulta('json') });
    pedido.then((d) => ativo && setDados(d)).catch((e) => ativo && setErro(mensagemDeErro(e)));
    return () => {
      ativo = false;
    };
  }, [visao, consulta, meses]);

  const exportar = async () => {
    setExportando(true);
    try {
      const rota = {
        categorias: rotasRelatorios.vendasPorCategoriaCsv,
        abc: rotasRelatorios.curvaAbcCsv,
        perdas: rotasRelatorios.perdasVencimentoCsv,
        dre: rotasRelatorios.dreCsv,
      }[visao];
      const csv = await chamar(rota, { query: consulta('csv') as never });
      const sufixo = visao === 'perdas' ? `${meses}-meses` : `${periodo.inicio}-a-${periodo.fim}`;
      const nome = {
        categorias: 'vendas-por-categoria',
        abc: 'curva-abc',
        perdas: 'perdas-por-vencimento',
        dre: 'demonstrativo-de-resultado',
      }[visao];
      // O navegador descarta o BOM ao ler o texto; ele é reposto para o Excel reconhecer o UTF-8.
      baixarArquivo(
        csv.startsWith('\uFEFF') ? csv : `\uFEFF${csv}`,
        `${nome}-${sufixo}.csv`,
        'text/csv;charset=utf-8',
      );
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setExportando(false);
    }
  };

  const titulo = VISOES.find((v) => v.id === visao)!.titulo;
  const filtros: ReactNode =
    visao === 'perdas' ? (
      <Selecao
        aria-label="Meses"
        opcoes={[6, 12, 24].map((m) => ({ valor: String(m), rotulo: `Últimos ${m} meses` }))}
        value={String(meses)}
        onChange={(e) => aoMudarMeses(Number(e.target.value))}
      />
    ) : (
      <FiltroPeriodo periodo={periodo} aoMudar={aoMudarPeriodo} />
    );

  return (
    <Cartao comPadding>
      <div className="rel-relatorio">
        <div className="rel-cabecalho">
          <h2>{titulo}</h2>
          <div className="rel-cabecalho__acoes">
            {filtros}
            <Botao variante="secundario" carregando={exportando} onClick={exportar}>
              Exportar CSV
            </Botao>
          </div>
        </div>
        {erro && <p className="tom-critico">{erro}</p>}
        {!dados && !erro && <Carregando />}
        {dados && !erro && visao === 'categorias' && <Categorias r={dados as VendasPorCategoria} />}
        {dados && !erro && visao === 'abc' && <Abc r={dados as CurvaAbc} />}
        {dados && !erro && visao === 'perdas' && <Perdas r={dados as PerdasVencimento} />}
        {dados && !erro && visao === 'dre' && <Demonstrativo r={dados as Dre} />}
      </div>
    </Cartao>
  );
}

function FiltroPeriodo({
  periodo,
  aoMudar,
}: {
  periodo: { inicio: string; fim: string };
  aoMudar: (p: { inicio: string; fim: string }) => void;
}) {
  const hoje = hojeNaLoja();
  const [rascunho, setRascunho] = useState(periodo);
  const atalho = (inicio: string) => {
    const p = { inicio, fim: hoje };
    setRascunho(p);
    aoMudar(p);
  };
  return (
    <form
      className="rel-periodo"
      aria-label="Período"
      onSubmit={(e) => {
        e.preventDefault();
        if (rascunho.inicio && rascunho.fim && rascunho.inicio <= rascunho.fim) aoMudar(rascunho);
      }}
    >
      <CampoTexto
        rotulo="De"
        type="date"
        value={rascunho.inicio}
        max={rascunho.fim}
        onChange={(e) => setRascunho((p) => ({ ...p, inicio: e.target.value }))}
      />
      <CampoTexto
        rotulo="Até"
        type="date"
        value={rascunho.fim}
        min={rascunho.inicio}
        onChange={(e) => setRascunho((p) => ({ ...p, fim: e.target.value }))}
      />
      <Botao type="submit" variante="secundario">
        Aplicar
      </Botao>
      <Botao variante="fantasma" onClick={() => atalho(`${hoje.slice(0, 8)}01`)}>
        Este mês
      </Botao>
      <Botao variante="fantasma" onClick={() => atalho(somarDias(hoje, -29))}>
        30 dias
      </Botao>
    </form>
  );
}

/** Barras horizontais proporcionais ao maior valor. */
export function BarrasHorizontais({
  itens,
  tom = 'primaria',
  rotulo,
}: {
  itens: { rotulo: string; valor: number; texto: string }[];
  tom?: 'primaria' | 'critico';
  rotulo: string;
}) {
  const maximo = Math.max(1, ...itens.map((i) => Math.abs(i.valor)));
  return (
    <ul className="rel-barras" aria-label={rotulo}>
      {itens.map((i) => (
        <li key={i.rotulo} className="rel-barra" aria-label={`${i.rotulo}: ${i.texto}`}>
          <span className="rel-barra__rotulo">{i.rotulo}</span>
          <span className="rel-barra__trilha">
            <span
              className={`rel-barra__valor rel-barra__valor--${i.valor < 0 ? 'critico' : tom}`}
              style={{ width: `${Math.round((Math.abs(i.valor) / maximo) * 100)}%` }}
            />
          </span>
          <span className="rel-barra__texto">{i.texto}</span>
        </li>
      ))}
    </ul>
  );
}

const periodoTexto = (r: { inicio: string; fim: string }) =>
  `${formatarData(r.inicio)} a ${formatarData(r.fim)}`;

// RF-REL-01
function Categorias({ r }: { r: VendasPorCategoria }) {
  type Linha = VendasPorCategoria['linhas'][number];
  const colunas: ColunaTabela<Linha>[] = [
    { chave: 'categoria', titulo: 'Categoria', render: (l) => l.rotulo },
    { chave: 'qtd', titulo: 'Unidades', alinhar: 'direita', render: (l) => l.quantidade },
    {
      chave: 'faturamento',
      titulo: 'Faturamento',
      alinhar: 'direita',
      render: (l) => formatarMoeda(l.faturamentoCentavos),
    },
    {
      chave: 'custo',
      titulo: 'Custo',
      alinhar: 'direita',
      render: (l) => formatarMoeda(l.custoCentavos),
    },
    {
      chave: 'margem',
      titulo: 'Margem',
      alinhar: 'direita',
      render: (l) => `${formatarMoeda(l.margemCentavos)} (${pct(l.margemPercentual)})`,
    },
    {
      chave: 'part',
      titulo: 'Participação',
      alinhar: 'direita',
      render: (l) => pct(l.participacaoPercentual),
    },
  ];
  return (
    <>
      <BarrasHorizontais
        rotulo="Faturamento por categoria"
        itens={r.linhas.map((l) => ({
          rotulo: l.rotulo,
          valor: l.faturamentoCentavos,
          texto: formatarMoeda(l.faturamentoCentavos),
        }))}
      />
      <p className="rel-nota">
        {periodoTexto(r)} · faturamento total de {formatarMoeda(r.faturamentoCentavos)}
      </p>
      <Tabela
        legenda="Vendas por categoria"
        colunas={colunas}
        linhas={r.linhas}
        chaveLinha={(l) => l.categoria}
        vazio="Nenhuma venda no período"
      />
    </>
  );
}

// RF-REL-02
function Abc({ r }: { r: CurvaAbc }) {
  type Linha = CurvaAbc['linhas'][number];
  const tom = { A: 'ok', B: 'atencao', C: 'neutro' } as const;
  const colunas: ColunaTabela<Linha>[] = [
    { chave: 'pos', titulo: '#', render: (l) => <span className="mono">{l.posicao}</span> },
    { chave: 'produto', titulo: 'Produto', render: (l) => l.produtoNome },
    { chave: 'qtd', titulo: 'Unidades', alinhar: 'direita', render: (l) => l.quantidade },
    {
      chave: 'fat',
      titulo: 'Faturamento',
      alinhar: 'direita',
      render: (l) => formatarMoeda(l.faturamentoCentavos),
    },
    {
      chave: 'part',
      titulo: 'Part.',
      alinhar: 'direita',
      render: (l) => pct(l.participacaoPercentual),
    },
    {
      chave: 'acum',
      titulo: 'Acumulado',
      alinhar: 'direita',
      render: (l) => pct(l.acumuladoPercentual),
    },
    {
      chave: 'classe',
      titulo: 'Classe',
      alinhar: 'centro',
      render: (l) => <Etiqueta situacao={tom[l.classe]}>{l.classe}</Etiqueta>,
    },
  ];
  return (
    <>
      <BarrasHorizontais
        rotulo="Faturamento por classe"
        itens={r.resumo.map((c) => ({
          rotulo: `Classe ${c.classe} · ${c.produtos} ${c.produtos === 1 ? 'produto' : 'produtos'}`,
          valor: c.faturamentoCentavos,
          texto: `${formatarMoeda(c.faturamentoCentavos)} (${pct(c.participacaoPercentual)})`,
        }))}
      />
      <p className="rel-nota">
        {periodoTexto(r)} · A: até 80% do faturamento acumulado; B: até 95%; C: o restante.
      </p>
      <Tabela
        legenda="Curva ABC"
        colunas={colunas}
        linhas={r.linhas}
        chaveLinha={(l) => l.produtoId}
        vazio="Nenhuma venda no período"
      />
    </>
  );
}

// RF-REL-03
function Perdas({ r }: { r: PerdasVencimento }) {
  type Linha = PerdasVencimento['linhas'][number];
  const colunas: ColunaTabela<Linha>[] = [
    { chave: 'mes', titulo: 'Mês', render: (l) => nomeMes(l.mes) },
    { chave: 'qtd', titulo: 'Unidades', alinhar: 'direita', render: (l) => l.quantidade },
    {
      chave: 'custo',
      titulo: 'Custo',
      alinhar: 'direita',
      render: (l) => formatarMoeda(l.custoCentavos),
    },
  ];
  return (
    <>
      <BarrasHorizontais
        rotulo="Perdas por mês"
        tom="critico"
        itens={r.linhas.map((l) => ({
          rotulo: nomeMes(l.mes),
          valor: l.custoCentavos,
          texto: formatarMoeda(l.custoCentavos),
        }))}
      />
      <p className="rel-nota">
        Total de {formatarMoeda(r.custoTotalCentavos)} em custo nos últimos {r.meses} meses.
      </p>
      <Tabela
        legenda="Perdas por vencimento"
        colunas={colunas}
        linhas={r.linhas}
        chaveLinha={(l) => l.mes}
      />
    </>
  );
}

// RF-REL-04
function Demonstrativo({ r }: { r: Dre }) {
  const linhas: { rotulo: string; valor: number; destaque?: boolean; recuo?: boolean }[] = [
    { rotulo: 'Receita bruta', valor: r.receitaBrutaCentavos },
    { rotulo: '(−) Descontos', valor: -r.descontosCentavos },
    { rotulo: 'Receita líquida', valor: r.receitaLiquidaCentavos, destaque: true },
    { rotulo: '(−) Custo das mercadorias vendidas', valor: -r.cmvCentavos },
    { rotulo: 'Lucro bruto', valor: r.lucroBrutoCentavos, destaque: true },
    ...r.despesas.map((d) => ({ rotulo: d.credor, valor: -d.valorCentavos, recuo: true })),
    { rotulo: '(−) Despesas pagas', valor: -r.despesasCentavos },
    { rotulo: 'Resultado do período', valor: r.resultadoCentavos, destaque: true },
  ];
  return (
    <>
      <BarrasHorizontais
        rotulo="Composição do resultado"
        itens={[
          {
            rotulo: 'Receita líquida',
            valor: r.receitaLiquidaCentavos,
            texto: formatarMoeda(r.receitaLiquidaCentavos),
          },
          {
            rotulo: 'Custo das mercadorias',
            valor: -r.cmvCentavos,
            texto: formatarMoeda(r.cmvCentavos),
          },
          {
            rotulo: 'Despesas',
            valor: -r.despesasCentavos,
            texto: formatarMoeda(r.despesasCentavos),
          },
          {
            rotulo: 'Resultado',
            valor: r.resultadoCentavos,
            texto: formatarMoeda(r.resultadoCentavos),
          },
        ]}
      />
      <p className="rel-nota">
        {periodoTexto(r)} · despesas pagas no período, sem as compras de mercadoria (já estão no
        custo).
      </p>
      <table className="rel-dre" aria-label="Demonstrativo de resultado">
        <tbody>
          {linhas.map((l) => (
            <tr
              key={l.rotulo}
              className={`${l.destaque ? 'rel-dre__destaque' : ''} ${l.recuo ? 'rel-dre__recuo' : ''}`}
            >
              <th scope="row">{l.rotulo}</th>
              <td className={l.valor < 0 && l.destaque ? 'tom-critico' : ''}>
                {formatarMoeda(l.valor)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
