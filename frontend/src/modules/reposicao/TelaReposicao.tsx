import { useMemo, useState } from 'react';
import { rotasReposicao, type SugestaoReposicao } from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarMoeda } from '../../core/formatos';
import {
  Abas,
  Botao,
  CampoTexto,
  Carregando,
  Cartao,
  Etiqueta,
  Modal,
  Tabela,
  useAviso,
  type ColunaTabela,
} from '../../core/ui';
import { decimal, useCarregar } from './comum';
import { PainelPedidos } from './PainelPedidos';

type Aba = 'sugestoes' | 'pedidos';

/** Reposição: RF-REP-01 a 07. Sugestões editáveis e pedidos por fornecedor. */
export function TelaReposicao() {
  const [aba, setAba] = useState<Aba>('sugestoes');
  const [versaoPedidos, setVersaoPedidos] = useState(0);
  return (
    <>
      <div className="rep-barra">
        <Abas
          abas={[
            { id: 'sugestoes', rotulo: 'Sugestões' },
            { id: 'pedidos', rotulo: 'Pedidos' },
          ]}
          ativa={aba}
          aoMudar={setAba}
          rotuloAcessivel="Reposição"
        />
      </div>
      {aba === 'sugestoes' ? (
        <Sugestoes
          aoGerar={() => {
            setVersaoPedidos((v) => v + 1);
            setAba('pedidos');
          }}
        />
      ) : (
        <PainelPedidos versao={versaoPedidos} />
      )}
    </>
  );
}

interface Linha extends SugestaoReposicao {
  selecionado: boolean;
  quantidade: number;
}

function Sugestoes({ aoGerar }: { aoGerar: () => void }) {
  const { avisar } = useAviso();
  const [busca, setBusca] = useState('');
  const [todos, setTodos] = useState(false);
  const sugestoes = useCarregar(
    () =>
      chamar(rotasReposicao.sugestoes, {
        query: { busca: busca || undefined, somenteNecessarios: todos ? 'false' : 'true' },
      }),
    [busca, todos],
  );
  // Só as alterações do usuário ficam em estado; as linhas derivam dos dados (sem piscar vazias).
  const [edicoes, setEdicoes] = useState<
    Record<number, Partial<Pick<Linha, 'quantidade' | 'selecionado'>>>
  >({});
  const [resumoAberto, setResumoAberto] = useState(false);
  const [gerando, setGerando] = useState(false);

  // RF-REP-05: começam selecionados os itens com sugestão, fornecedor e sem pedido aberto.
  const linhas: Linha[] = useMemo(
    () =>
      (sugestoes.dados?.itens ?? []).map((s) => ({
        ...s,
        quantidade: s.quantidadeSugerida,
        selecionado: s.quantidadeSugerida > 0 && s.fornecedor !== null && !s.emPedidoAberto,
        ...edicoes[s.produtoId],
      })),
    [sugestoes.dados, edicoes],
  );

  const alterar = (
    produtoId: number,
    mudanca: Partial<Pick<Linha, 'quantidade' | 'selecionado'>>,
  ) => setEdicoes((e) => ({ ...e, [produtoId]: { ...e[produtoId], ...mudanca } }));

  const selecionados = linhas.filter((l) => l.selecionado && l.quantidade > 0 && l.fornecedor);
  const porFornecedor = useMemo(() => {
    const grupos = new Map<
      number,
      { nome: string; itens: number; unidades: number; valor: number }
    >();
    for (const l of selecionados) {
      const g = grupos.get(l.fornecedor!.id) ?? {
        nome: l.fornecedor!.nome,
        itens: 0,
        unidades: 0,
        valor: 0,
      };
      g.itens += 1;
      g.unidades += l.quantidade;
      g.valor += l.quantidade * l.custoUnitarioCentavos;
      grupos.set(l.fornecedor!.id, g);
    }
    return [...grupos.values()];
  }, [selecionados]);
  const unidades = selecionados.reduce((s, l) => s + l.quantidade, 0);
  const custo = selecionados.reduce((s, l) => s + l.quantidade * l.custoUnitarioCentavos, 0);

  const gerar = async () => {
    setGerando(true);
    try {
      const pedidos = await chamar(rotasReposicao.gerarPedidos, {
        corpo: {
          itens: selecionados.map((l) => ({
            produtoId: l.produtoId,
            fornecedorId: l.fornecedor!.id,
            quantidade: l.quantidade,
            quantidadeSugerida: l.quantidadeSugerida,
          })),
        },
      });
      avisar(
        `${pedidos.length} ${pedidos.length === 1 ? 'pedido gerado' : 'pedidos gerados'} e lançados como previsão`,
      );
      setResumoAberto(false);
      aoGerar();
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setGerando(false);
    }
  };

  const colunas: ColunaTabela<Linha>[] = [
    {
      chave: 'selecao',
      titulo: '',
      largura: '44px',
      render: (l) => (
        <input
          type="checkbox"
          className="rep-check"
          aria-label={`Selecionar ${l.produtoNome}`}
          checked={l.selecionado}
          disabled={!l.fornecedor || (l.quantidadeSugerida === 0 && l.quantidade === 0)}
          onChange={(e) => alterar(l.produtoId, { selecionado: e.target.checked })}
        />
      ),
    },
    {
      chave: 'produto',
      titulo: 'Produto',
      valorOrdenacao: (l) => l.produtoNome,
      render: (l) => (
        <>
          <span className="rep-produto">{l.produtoNome}</span>
          {l.emPedidoAberto && <Etiqueta situacao="atencao">Em pedido aberto</Etiqueta>}
        </>
      ),
    },
    {
      chave: 'giro',
      titulo: 'Giro/dia',
      alinhar: 'direita',
      valorOrdenacao: (l) => l.giroDiario,
      render: (l) => decimal(l.giroDiario),
    },
    {
      chave: 'estoque',
      titulo: 'Estoque',
      alinhar: 'direita',
      valorOrdenacao: (l) => l.saldoTotal,
      render: (l) => (
        <>
          {l.saldoTotal}
          {l.saldoUtil < l.saldoTotal && (
            <span className="rep-sub" title="Unidades que serão vendidas antes de vencer">
              {l.saldoUtil} úteis
            </span>
          )}
        </>
      ),
    },
    {
      chave: 'cobertura',
      titulo: 'Cobertura',
      alinhar: 'direita',
      valorOrdenacao: (l) => l.diasCobertura ?? Number.MAX_SAFE_INTEGER,
      render: (l) =>
        l.diasCobertura == null ? (
          <span className="texto-suave">sem giro</span>
        ) : (
          // Acaba antes da entrega do fornecedor: em vermelho.
          <span className={l.diasCobertura <= l.prazoEntregaDias ? 'tom-critico' : ''}>
            {l.diasCobertura} {l.diasCobertura === 1 ? 'dia' : 'dias'}
          </span>
        ),
    },
    {
      chave: 'sugerido',
      titulo: 'Sugerido',
      alinhar: 'direita',
      render: (l) => (
        <input
          type="number"
          min={0}
          className="rep-qtd"
          aria-label={`Quantidade de ${l.produtoNome}`}
          value={l.quantidade}
          onChange={(e) => {
            const quantidade = Math.max(0, Math.floor(Number(e.target.value) || 0));
            alterar(l.produtoId, {
              quantidade,
              selecionado: quantidade > 0 && Boolean(l.fornecedor),
            });
          }}
        />
      ),
    },
    {
      chave: 'fornecedor',
      titulo: 'Fornecedor',
      render: (l) =>
        l.fornecedor ? (
          <>
            {l.fornecedor.nome}
            <span className="rep-sub">entrega em {l.fornecedor.prazoEntregaDias} dias</span>
          </>
        ) : (
          <span className="texto-suave">Sem compra registrada</span>
        ),
    },
  ];

  return (
    <div className="rep-grade">
      <Cartao
        titulo="Sugestões de reposição"
        extra={
          sugestoes.dados && (
            <span className="rep-nota">
              Giro médio dos últimos {sugestoes.dados.janelaDias} dias · prazo do fornecedor +{' '}
              {sugestoes.dados.diasSeguranca} dias de segurança
            </span>
          )
        }
      >
        <div className="rep-filtros">
          <CampoTexto
            placeholder="Buscar produto ou princípio ativo"
            aria-label="Buscar produto"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
          <label className="rep-todos">
            <input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} />
            Mostrar também produtos sem necessidade de compra
          </label>
        </div>
        {sugestoes.erro && <p className="tom-critico rep-erro">{sugestoes.erro}</p>}
        {sugestoes.dados ? (
          <Tabela
            legenda="Sugestões de reposição"
            colunas={colunas}
            linhas={linhas}
            chaveLinha={(l) => l.produtoId}
            vazio="Nenhum produto precisa de reposição agora"
          />
        ) : (
          !sugestoes.erro && <Carregando />
        )}
      </Cartao>

      <Cartao comPadding className="rep-resumo" aria-label="Pedido de compra">
        <h2 className="rep-resumo__titulo">Pedido de compra</h2>
        <dl className="rep-resumo__linhas">
          <dt>Itens selecionados</dt>
          <dd>{selecionados.length}</dd>
          <dt>Unidades</dt>
          <dd>{unidades}</dd>
          <dt>Fornecedores</dt>
          <dd>{porFornecedor.length}</dd>
        </dl>
        <div className="rep-resumo__custo">
          <span>Custo estimado</span>
          <strong>{formatarMoeda(custo)}</strong>
        </div>
        <Botao
          variante="primario"
          bloco
          tamanho="grande"
          disabled={selecionados.length === 0}
          onClick={() => setResumoAberto(true)}
        >
          Gerar pedidos por fornecedor
        </Botao>
        <p className="rep-nota">O valor é lançado como previsão em contas a pagar.</p>
      </Cartao>

      <Modal
        aberto={resumoAberto}
        titulo="Confirmar pedidos de compra"
        aoFechar={() => setResumoAberto(false)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setResumoAberto(false)}>
              Voltar
            </Botao>
            <Botao variante="primario" carregando={gerando} onClick={gerar}>
              Gerar {porFornecedor.length} {porFornecedor.length === 1 ? 'pedido' : 'pedidos'}
            </Botao>
          </>
        }
      >
        <p>Será gerado um pedido para cada fornecedor:</p>
        <table className="rep-tabela-resumo" aria-label="Resumo por fornecedor">
          <thead>
            <tr>
              <th>Fornecedor</th>
              <th>Itens</th>
              <th>Unidades</th>
              <th>Valor estimado</th>
            </tr>
          </thead>
          <tbody>
            {porFornecedor.map((g) => (
              <tr key={g.nome}>
                <td>{g.nome}</td>
                <td>{g.itens}</td>
                <td>{g.unidades}</td>
                <td>{formatarMoeda(g.valor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Modal>
    </div>
  );
}
