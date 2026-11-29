import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { rotasEstoque, type LoteEstoque, type ProdutoEstoque } from '@vitalis/shared';
import { chamar } from '../../core/api';
import { useUsuario } from '../../core/auth';
import { formatarMesAno, formatarNumero } from '../../core/formatos';
import { perfilPode } from '../../core/modulo';
import {
  Abas,
  Botao,
  CabecalhoPagina,
  CampoTexto,
  Carregando,
  Cartao,
  Etiqueta,
  Tabela,
  type ColunaTabela,
} from '../../core/ui';
import { rotuloClassificacao, situacaoDaLinha, useCarregar } from './comum';
import { ModalEntradaNfe } from './ModalEntradaNfe';
import { ModalPerda } from './ModalPerda';
import { ModalProduto } from './ModalProduto';

type Filtro = 'todos' | 'vencendo' | 'abaixo-minimo' | 'controlados';

interface Linha {
  chave: string;
  produto: ProdutoEstoque;
  lote: LoteEstoque | null;
}

const FILTROS: Record<Filtro, (p: ProdutoEstoque) => boolean> = {
  todos: () => true,
  // RF-EST-04
  vencendo: (p) => p.lotes.some((l) => l.situacao !== 'OK'),
  'abaixo-minimo': (p) => p.abaixoMinimo,
  controlados: (p) => p.tipoControle !== 'NENHUM',
};

/** RF-EST-01 a 05: produtos com saldo por lote, filtros, entrada por NF-e, classificação e perdas. */
export function TelaProdutos() {
  const usuario = useUsuario();
  const navegar = useNavigate();
  const farmaceutico = perfilPode(usuario.perfil, ['FARMACEUTICO']);
  const { dados, erro, carregando, recarregar } = useCarregar(() =>
    chamar(rotasEstoque.listarProdutos),
  );
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [busca, setBusca] = useState('');
  const [entradaAberta, setEntradaAberta] = useState(false);
  const [editando, setEditando] = useState<ProdutoEstoque | null>(null);
  const [perda, setPerda] = useState<{ produto: ProdutoEstoque; lote: LoteEstoque } | null>(null);

  const produtos = useMemo(() => dados ?? [], [dados]);
  const contagem = (f: Filtro) => produtos.filter(FILTROS[f]).length;

  // RF-EST-02: uma linha por lote, com a validade e o saldo de cada um.
  const linhas = useMemo<Linha[]>(() => {
    const termo = busca.trim().toLowerCase();
    return produtos
      .filter(FILTROS[filtro])
      .filter(
        (p) =>
          !termo ||
          p.nome.toLowerCase().includes(termo) ||
          p.principioAtivo.toLowerCase().includes(termo) ||
          p.codigoBarras.includes(termo),
      )
      .flatMap((p): Linha[] =>
        p.lotes.length === 0
          ? [{ chave: `${p.id}-sem-lote`, produto: p, lote: null }]
          : p.lotes
              .filter((l) => filtro !== 'vencendo' || l.situacao !== 'OK')
              .map((l) => ({ chave: `${p.id}-${l.id}`, produto: p, lote: l })),
      );
  }, [produtos, filtro, busca]);

  const colunas: ColunaTabela<Linha>[] = [
    {
      chave: 'produto',
      titulo: 'Produto',
      valorOrdenacao: (l) => l.produto.nome,
      render: (l) => (
        <>
          <span className="est-produto__nome">{l.produto.nome}</span>
          <span className="est-sub">{l.produto.principioAtivo}</span>
        </>
      ),
    },
    {
      chave: 'classe',
      titulo: 'Classe',
      valorOrdenacao: (l) => rotuloClassificacao(l.produto),
      render: (l) => rotuloClassificacao(l.produto),
    },
    {
      chave: 'lote',
      titulo: 'Lote',
      render: (l) => <span className="mono">{l.lote?.numero ?? '—'}</span>,
    },
    {
      chave: 'validade',
      titulo: 'Validade',
      valorOrdenacao: (l) => l.lote?.validade,
      render: (l) => <span className="mono">{formatarMesAno(l.lote?.validade)}</span>,
    },
    {
      chave: 'quantidade',
      titulo: 'Qtd.',
      alinhar: 'direita',
      valorOrdenacao: (l) => l.lote?.quantidade ?? 0,
      render: (l) => <span className="numero">{formatarNumero(l.lote?.quantidade ?? 0)}</span>,
    },
    {
      chave: 'minimo',
      titulo: 'Mín.',
      alinhar: 'direita',
      render: (l) => <span className="texto-suave">{l.produto.estoqueMinimo}</span>,
    },
    {
      chave: 'situacao',
      titulo: 'Situação',
      render: (l) => {
        const s = situacaoDaLinha(l.produto, l.lote);
        return <Etiqueta situacao={s.tom}>{s.texto}</Etiqueta>;
      },
    },
    ...(farmaceutico
      ? [
          {
            chave: 'acoes',
            titulo: <span className="somente-leitor">Ações</span>,
            alinhar: 'direita' as const,
            render: (l: Linha) => (
              <div className="est-acoes">
                <Botao tamanho="pequeno" variante="fantasma" onClick={() => setEditando(l.produto)}>
                  Editar
                </Botao>
                {l.lote && (
                  <Botao
                    tamanho="pequeno"
                    variante="fantasma"
                    onClick={() => setPerda({ produto: l.produto, lote: l.lote! })}
                  >
                    Perda
                  </Botao>
                )}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <CabecalhoPagina trilha="Estoque" titulo="Produtos e lotes" />
      <div className="est-barra">
        <Abas<Filtro>
          rotuloAcessivel="Filtros de estoque"
          ativa={filtro}
          aoMudar={setFiltro}
          abas={[
            { id: 'todos', rotulo: 'Todos', contador: contagem('todos') },
            { id: 'vencendo', rotulo: 'A vencer', contador: contagem('vencendo') },
            {
              id: 'abaixo-minimo',
              rotulo: 'Abaixo do mínimo',
              contador: contagem('abaixo-minimo'),
            },
            { id: 'controlados', rotulo: 'Controlados', contador: contagem('controlados') },
          ]}
        />
        <CampoTexto
          className="est-barra__busca"
          aria-label="Buscar produto"
          placeholder="Buscar por nome, princípio ativo ou código"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        {farmaceutico && (
          <div className="est-acoes">
            <Botao onClick={() => navegar('/inventario')}>Inventário</Botao>
            <Botao variante="escuro" onClick={() => setEntradaAberta(true)}>
              Registrar entrada (NF-e)
            </Botao>
          </div>
        )}
      </div>

      <Cartao>
        {carregando && !dados ? (
          <Carregando />
        ) : erro ? (
          <p className="tabela__vazio">{erro}</p>
        ) : (
          <Tabela
            legenda="Produtos e lotes"
            colunas={colunas}
            linhas={linhas}
            chaveLinha={(l) => l.chave}
            vazio="Nenhum produto neste filtro."
          />
        )}
      </Cartao>

      <ModalEntradaNfe
        aberto={entradaAberta}
        aoFechar={() => setEntradaAberta(false)}
        aoImportar={() => void recarregar()}
      />
      <ModalProduto
        produto={editando}
        aoFechar={() => setEditando(null)}
        aoSalvar={() => {
          setEditando(null);
          void recarregar();
        }}
      />
      <ModalPerda
        alvo={perda}
        aoFechar={() => setPerda(null)}
        aoSalvar={() => {
          setPerda(null);
          void recarregar();
        }}
      />
    </>
  );
}
