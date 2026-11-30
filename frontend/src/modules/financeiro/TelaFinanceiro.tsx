import { useState } from 'react';
import {
  ROTULOS_FORMA_PAGAMENTO_CONTA,
  rotasFinanceiro,
  type ContaPagar,
  type ContaReceber,
  type FluxoCaixa,
} from '@vitalis/shared';
import { chamar } from '../../core/api';
import { formatarData, formatarMoeda } from '../../core/formatos';
import {
  Abas,
  Botao,
  CabecalhoPagina,
  Carregando,
  Cartao,
  CartaoIndicador,
  Etiqueta,
  GradeIndicadores,
  Tabela,
  type ColunaTabela,
} from '../../core/ui';
import { etiquetaConta, formatarMilhar, useCarregar } from './comum';
import { ModalNovaConta, ModalOperacao, type AlvoOperacao, type TipoConta } from './ModaisConta';

type Aba = 'pagar' | 'receber' | 'fluxo';

const dataCurta = (iso: string) => formatarData(iso).slice(0, 5);

/** Contas e fluxo de caixa: RF-FIN-01, 03, 05, 06, 07 e RNF-FIN-03. */
export function TelaFinanceiro() {
  const [aba, setAba] = useState<Aba>('pagar');
  const [novaConta, setNovaConta] = useState<TipoConta | null>(null);
  const [operacao, setOperacao] = useState<AlvoOperacao | null>(null);

  // RNF-FIN-03: os indicadores são recarregados a cada lançamento.
  const resumo = useCarregar(() => chamar(rotasFinanceiro.resumo));
  const pagar = useCarregar(() => chamar(rotasFinanceiro.listarContasPagar));
  const receber = useCarregar(() => chamar(rotasFinanceiro.listarContasReceber));
  const fluxo = useCarregar(() => chamar(rotasFinanceiro.fluxoCaixa, { query: { semanas: 6 } }));

  const recarregarTudo = () => {
    void resumo.recarregar();
    void pagar.recarregar();
    void receber.recarregar();
    void fluxo.recarregar();
  };

  const acoes = (tipo: TipoConta, c: ContaPagar | ContaReceber) => {
    const descricao = tipo === 'pagar' ? (c as ContaPagar).credor : (c as ContaReceber).pagador;
    const base = {
      tipo,
      id: c.id,
      descricao: `${descricao} · ${c.descricao}`,
      valorCentavos: c.valorCentavos,
    };
    return (
      <div className="fin-acoes">
        {c.status === 'ABERTA' && (
          <Botao
            tamanho="pequeno"
            variante="fantasma"
            onClick={() => setOperacao({ ...base, operacao: 'baixa' })}
          >
            {tipo === 'pagar' ? 'Pagar' : 'Receber'}
          </Botao>
        )}
        {/* RNF-FIN-02: nenhum lançamento é excluído; só estornado. */}
        {c.status !== 'ESTORNADA' && (
          <Botao
            tamanho="pequeno"
            variante="fantasma"
            onClick={() => setOperacao({ ...base, operacao: 'estorno' })}
          >
            Estornar
          </Botao>
        )}
      </div>
    );
  };

  const colunasComuns = <T extends ContaPagar | ContaReceber>(
    tipo: TipoConta,
  ): ColunaTabela<T>[] => [
    {
      chave: 'vencimento',
      titulo: 'Vencimento',
      valorOrdenacao: (c) => c.vencimento,
      render: (c) => <span className="mono">{dataCurta(c.vencimento)}</span>,
    },
    {
      chave: 'pessoa',
      titulo: tipo === 'pagar' ? 'Fornecedor / credor' : 'Pagador',
      render: (c) => (
        <>
          <span className="fin-credor">
            {tipo === 'pagar' ? (c as ContaPagar).credor : (c as ContaReceber).pagador}
          </span>
          <span className="fin-sub">{c.descricao}</span>
        </>
      ),
    },
    {
      chave: 'origem',
      titulo: 'Origem',
      render: (c) => (
        <>
          {c.origemDescricao}
          {c.automatica && <span className="fin-sub">Lançamento automático</span>}
        </>
      ),
    },
  ];

  const colunasPagar: ColunaTabela<ContaPagar>[] = [
    ...colunasComuns<ContaPagar>('pagar'),
    {
      chave: 'forma',
      titulo: 'Forma',
      render: (c) => (c.formaPagamento ? ROTULOS_FORMA_PAGAMENTO_CONTA[c.formaPagamento] : '—'),
    },
    {
      chave: 'valor',
      titulo: 'Valor',
      alinhar: 'direita',
      valorOrdenacao: (c) => c.valorCentavos,
      render: (c) => formatarMoeda(c.valorCentavos),
    },
    {
      chave: 'situacao',
      titulo: 'Situação',
      render: (c) => {
        const e = etiquetaConta(c.status, c.situacaoPrazo);
        return <Etiqueta situacao={e.tom}>{e.texto}</Etiqueta>;
      },
    },
    {
      chave: 'acoes',
      titulo: <span className="somente-leitor">Ações</span>,
      alinhar: 'direita',
      render: (c) => acoes('pagar', c),
    },
  ];

  const colunasReceber: ColunaTabela<ContaReceber>[] = [
    ...colunasComuns<ContaReceber>('receber'),
    {
      chave: 'valor',
      titulo: 'Valor',
      alinhar: 'direita',
      valorOrdenacao: (c) => c.valorCentavos,
      render: (c) => (
        <>
          {formatarMoeda(c.valorCentavos)}
          {c.quantidadeVendasFatura !== null && (
            <span className="fin-sub">{c.quantidadeVendasFatura} venda(s)</span>
          )}
        </>
      ),
    },
    {
      chave: 'situacao',
      titulo: 'Situação',
      render: (c) => {
        const e = etiquetaConta(c.status, c.situacaoPrazo);
        return <Etiqueta situacao={e.tom}>{e.texto}</Etiqueta>;
      },
    },
    {
      chave: 'acoes',
      titulo: <span className="somente-leitor">Ações</span>,
      alinhar: 'direita',
      render: (c) => acoes('receber', c),
    },
  ];

  const r = resumo.dados;
  return (
    <>
      <CabecalhoPagina trilha="Financeiro" titulo="Contas e fluxo de caixa" />
      <GradeIndicadores>
        <CartaoIndicador
          rotulo="Saldo em caixa"
          valor={r ? formatarMoeda(r.saldoCaixaCentavos) : '—'}
        />
        <CartaoIndicador
          rotulo="A receber (30 dias)"
          tom="ok"
          valor={r ? formatarMoeda(r.aReceber30DiasCentavos) : '—'}
        />
        <CartaoIndicador
          rotulo="A pagar (30 dias)"
          valor={r ? formatarMoeda(r.aPagar30DiasCentavos) : '—'}
        />
        <CartaoIndicador
          rotulo="Em atraso"
          tom={r && r.emAtrasoCentavos > 0 ? 'critico' : 'normal'}
          valor={r ? formatarMoeda(r.emAtrasoCentavos) : '—'}
        />
      </GradeIndicadores>

      <div className="fin-barra">
        <Abas<Aba>
          rotuloAcessivel="Visões do financeiro"
          ativa={aba}
          aoMudar={setAba}
          abas={[
            { id: 'pagar', rotulo: 'Contas a pagar' },
            { id: 'receber', rotulo: 'Contas a receber' },
            { id: 'fluxo', rotulo: 'Fluxo de caixa' },
          ]}
        />
        {aba !== 'fluxo' && (
          <Botao variante="escuro" onClick={() => setNovaConta(aba)}>
            {aba === 'pagar' ? 'Nova conta a pagar' : 'Nova conta a receber'}
          </Botao>
        )}
      </div>

      {aba === 'pagar' && (
        <Cartao>
          {!pagar.dados ? (
            <Carregando />
          ) : (
            <Tabela
              legenda="Contas a pagar"
              colunas={colunasPagar}
              linhas={pagar.dados}
              chaveLinha={(c) => c.id}
              vazio="Nenhuma conta a pagar."
            />
          )}
        </Cartao>
      )}
      {aba === 'receber' && (
        <Cartao>
          {!receber.dados ? (
            <Carregando />
          ) : (
            <Tabela
              legenda="Contas a receber"
              colunas={colunasReceber}
              linhas={receber.dados}
              chaveLinha={(c) => c.id}
              vazio="Nenhuma conta a receber."
            />
          )}
        </Cartao>
      )}
      {aba === 'fluxo' && (fluxo.dados ? <GraficoFluxo fluxo={fluxo.dados} /> : <Carregando />)}

      <ModalNovaConta
        tipo={novaConta}
        aoFechar={() => setNovaConta(null)}
        aoSalvar={() => {
          setNovaConta(null);
          recarregarTudo();
        }}
      />
      <ModalOperacao
        alvo={operacao}
        aoFechar={() => setOperacao(null)}
        aoConcluir={() => {
          setOperacao(null);
          recarregarTudo();
        }}
      />
    </>
  );
}

/** RF-FIN-07: barras semanais de entradas e saídas previstas, com o saldo projetado. */
export function GraficoFluxo({ fluxo }: { fluxo: FluxoCaixa }) {
  const maximo = Math.max(
    1,
    ...fluxo.semanas.flatMap((s) => [s.entradasCentavos, s.saidasCentavos]),
  );
  const altura = (v: number) => `${Math.round((v / maximo) * 100)}%`;
  return (
    <Cartao className="fin-grafico">
      <div className="fin-grafico__cabecalho">
        <strong>Fluxo de caixa projetado · próximas {fluxo.semanas.length} semanas</strong>
        <div className="fin-legenda">
          <span>
            <span className="fin-legenda__marca fin-entrada" />
            Entradas
          </span>
          <span>
            <span className="fin-legenda__marca fin-saida" />
            Saídas
          </span>
        </div>
      </div>
      <div className="fin-semanas" role="list" aria-label="Fluxo de caixa por semana">
        {fluxo.semanas.map((s, i) => (
          <div
            key={s.inicio}
            className="fin-semana"
            role="listitem"
            aria-label={`Semana ${i + 1}: entradas ${formatarMoeda(s.entradasCentavos)}, saídas ${formatarMoeda(s.saidasCentavos)}, saldo projetado ${formatarMoeda(s.saldoProjetadoCentavos)}`}
            title={`${formatarData(s.inicio)} a ${formatarData(s.fim)}`}
          >
            <div className="fin-barras">
              <div
                className="fin-barra-valor fin-entrada"
                style={{ height: altura(s.entradasCentavos) }}
              />
              <div
                className="fin-barra-valor fin-saida"
                style={{ height: altura(s.saidasCentavos) }}
              />
            </div>
            <span className="fin-semana__rotulo">Sem {i + 1}</span>
            <span
              className={`fin-semana__saldo ${s.saldoProjetadoCentavos < 0 ? 'tom-critico' : ''}`}
            >
              {formatarMilhar(s.saldoProjetadoCentavos)}
            </span>
          </div>
        ))}
      </div>
    </Cartao>
  );
}
