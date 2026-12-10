import { useState } from 'react';
import { rotasReposicao, type PedidoCompra, type PedidoCompraDetalhe } from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarData, formatarDataHora, formatarMoeda } from '../../core/formatos';
import {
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
import { ETIQUETA_PEDIDO, TEXTO_PREVISAO, useCarregar } from './comum';

/** RF-REP-07: pedidos gerados, com situação, itens e cancelamento (RNF-REP-01). */
export function PainelPedidos({ versao = 0 }: { versao?: number }) {
  const pedidos = useCarregar(() => chamar(rotasReposicao.listarPedidos), [versao]);
  const [aberto, setAberto] = useState<number | null>(null);

  const colunas: ColunaTabela<PedidoCompra>[] = [
    {
      chave: 'numero',
      titulo: 'Pedido',
      valorOrdenacao: (p) => p.numero,
      render: (p) => <span className="mono">#{p.numero}</span>,
    },
    {
      chave: 'fornecedor',
      titulo: 'Fornecedor',
      render: (p) => (
        <>
          {p.fornecedor.nome}
          <span className="rep-sub">
            {p.quantidadeItens} {p.quantidadeItens === 1 ? 'item' : 'itens'} ·{' '}
            {p.quantidadeUnidades} unidades
          </span>
        </>
      ),
    },
    {
      chave: 'criado',
      titulo: 'Gerado em',
      valorOrdenacao: (p) => p.criadoEm,
      render: (p) => (
        <>
          <span className="mono">{formatarDataHora(p.criadoEm)}</span>
          <span className="rep-sub">por {p.usuarioNome}</span>
        </>
      ),
    },
    {
      chave: 'entrega',
      titulo: 'Entrega prevista',
      render: (p) => <span className="mono">{formatarData(p.entregaPrevista)}</span>,
    },
    {
      chave: 'valor',
      titulo: 'Valor estimado',
      alinhar: 'direita',
      valorOrdenacao: (p) => p.valorEstimadoCentavos,
      render: (p) => formatarMoeda(p.valorEstimadoCentavos),
    },
    {
      chave: 'situacao',
      titulo: 'Situação',
      render: (p) => (
        <>
          <Etiqueta situacao={ETIQUETA_PEDIDO[p.status].tom}>
            {ETIQUETA_PEDIDO[p.status].texto}
          </Etiqueta>
          {p.previsao && <span className="rep-sub">{TEXTO_PREVISAO[p.previsao.status]}</span>}
        </>
      ),
    },
  ];

  return (
    <Cartao>
      {pedidos.erro && <p className="tom-critico rep-erro">{pedidos.erro}</p>}
      {pedidos.dados ? (
        <Tabela
          legenda="Pedidos de compra"
          colunas={colunas}
          linhas={pedidos.dados}
          chaveLinha={(p) => p.id}
          aoClicarLinha={(p) => setAberto(p.id)}
          vazio="Nenhum pedido gerado ainda"
        />
      ) : (
        !pedidos.erro && <Carregando />
      )}
      {aberto !== null && (
        <ModalPedido
          id={aberto}
          aoFechar={() => setAberto(null)}
          aoCancelar={() => void pedidos.recarregar()}
        />
      )}
    </Cartao>
  );
}

function ModalPedido({
  id,
  aoFechar,
  aoCancelar,
}: {
  id: number;
  aoFechar: () => void;
  aoCancelar: () => void;
}) {
  const { avisar } = useAviso();
  const pedido = useCarregar(() => chamar(rotasReposicao.obterPedido, { params: { id } }), [id]);
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [atual, setAtual] = useState<PedidoCompraDetalhe | null>(null);
  const p = atual ?? pedido.dados;

  const cancelar = async () => {
    if (motivo.trim().length < 3) return setErro('Informe o motivo do cancelamento');
    setEnviando(true);
    try {
      setAtual(await chamar(rotasReposicao.cancelarPedido, { params: { id }, corpo: { motivo } }));
      avisar('Pedido cancelado e previsão estornada');
      setCancelando(false);
      aoCancelar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  };

  const colunas: ColunaTabela<PedidoCompraDetalhe['itens'][number]>[] = [
    { chave: 'produto', titulo: 'Produto', render: (i) => i.produtoNome },
    {
      chave: 'sugerido',
      titulo: 'Sugerido',
      alinhar: 'direita',
      render: (i) => i.quantidadeSugerida,
    },
    { chave: 'pedido', titulo: 'Pedido', alinhar: 'direita', render: (i) => i.quantidadePedida },
    {
      chave: 'custo',
      titulo: 'Custo unit.',
      alinhar: 'direita',
      render: (i) => formatarMoeda(i.custoEstimadoCentavos),
    },
    {
      chave: 'subtotal',
      titulo: 'Subtotal',
      alinhar: 'direita',
      render: (i) => formatarMoeda(i.subtotalCentavos),
    },
  ];

  return (
    <Modal
      aberto
      largo
      titulo={p ? `Pedido #${p.numero} · ${p.fornecedor.nome}` : 'Pedido de compra'}
      aoFechar={aoFechar}
      rodape={
        cancelando ? (
          <>
            <Botao variante="secundario" onClick={() => setCancelando(false)}>
              Voltar
            </Botao>
            <Botao variante="perigo" carregando={enviando} onClick={cancelar}>
              Confirmar cancelamento
            </Botao>
          </>
        ) : (
          <>
            {p?.status === 'ABERTO' && (
              <Botao variante="perigo" onClick={() => setCancelando(true)}>
                Cancelar pedido
              </Botao>
            )}
            <Botao variante="primario" onClick={aoFechar}>
              Fechar
            </Botao>
          </>
        )
      }
    >
      {!p ? (
        <Carregando />
      ) : (
        <div className="rep-detalhe">
          <dl className="rep-detalhe__dados">
            <dt>Situação</dt>
            <dd>
              <Etiqueta situacao={ETIQUETA_PEDIDO[p.status].tom}>
                {ETIQUETA_PEDIDO[p.status].texto}
              </Etiqueta>
            </dd>
            <dt>Entrega prevista</dt>
            <dd>{formatarData(p.entregaPrevista)}</dd>
            <dt>Valor estimado</dt>
            <dd>{formatarMoeda(p.valorEstimadoCentavos)}</dd>
            <dt>Previsão em contas a pagar</dt>
            <dd>
              {p.previsao
                ? `${TEXTO_PREVISAO[p.previsao.status]} · vence ${formatarData(p.previsao.vencimento)}`
                : '—'}
            </dd>
            {p.recebidoEm && (
              <>
                <dt>Recebido em</dt>
                <dd>{formatarDataHora(p.recebidoEm)} (NF-e de entrada)</dd>
              </>
            )}
            {p.canceladoEm && (
              <>
                <dt>Cancelado em</dt>
                <dd>
                  {formatarDataHora(p.canceladoEm)} · {p.motivoCancelamento}
                </dd>
              </>
            )}
          </dl>
          <Tabela
            legenda="Itens do pedido"
            colunas={colunas}
            linhas={p.itens}
            chaveLinha={(i) => i.produtoId}
          />
          {cancelando && (
            <div className="rep-cancelar">
              <p>O pedido não é apagado: ele fica cancelado e a previsão é estornada.</p>
              <CampoTexto
                rotulo="Motivo"
                value={motivo}
                erro={erro}
                onChange={(e) => setMotivo(e.target.value)}
              />
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
