import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ROTULOS_FORMA_PAGAMENTO,
  hojeNaLoja,
  rotasVendas,
  type ItemVendaDetalhe,
  type VendaDetalhe,
  type VendaResumo,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { useUsuario } from '../../core/auth';
import { formatarHora, formatarMesAno, formatarMoeda } from '../../core/formatos';
import { perfilPode } from '../../core/modulo';
import {
  Botao,
  CabecalhoPagina,
  CampoTexto,
  Carregando,
  Cartao,
  Etiqueta,
  Modal,
  Tabela,
  useAviso,
} from '../../core/ui';
import { ModalCupom } from './ModalCupom';

type AlvoCancelamento = { venda: VendaDetalhe; item: ItemVendaDetalhe | null };

/** "Vendas do dia" com detalhe e cancelamento da venda ou de um item (RF-VEN-09). */
export function TelaHistorico() {
  const { avisar } = useAviso();
  const usuario = useUsuario();
  // RF-VEN-09: cancelamento só para FARMACEUTICO e ADMIN.
  const podeCancelar = perfilPode(usuario.perfil, ['FARMACEUTICO']);
  const [data, setData] = useState(hojeNaLoja());
  const [vendas, setVendas] = useState<VendaResumo[] | null>(null);
  const [detalhe, setDetalhe] = useState<VendaDetalhe | null>(null);
  const [cancelando, setCancelando] = useState<AlvoCancelamento | null>(null);
  const [cupom, setCupom] = useState<number | null>(null);

  const carregar = useCallback(async () => {
    try {
      setVendas(await chamar(rotasVendas.listar, { query: { data } }));
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
      setVendas([]);
    }
  }, [data, avisar]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const abrir = async (id: number) => {
    try {
      setDetalhe(await chamar(rotasVendas.obter, { params: { id } }));
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    }
  };

  const total = (vendas ?? [])
    .filter((v) => v.status === 'FINALIZADA')
    .reduce((s, v) => s + v.totalCentavos, 0);

  return (
    <>
      <CabecalhoPagina
        trilha="Comercial"
        titulo="Vendas do dia"
        acoes={<Link to="/vendas">Nova venda</Link>}
      />
      <div className="ven-barra">
        <CampoTexto
          rotulo="Dia"
          type="date"
          max={hojeNaLoja()}
          value={data}
          onChange={(e) => setData(e.target.value)}
        />
        <span className="texto-suave">
          {(vendas ?? []).length} venda(s) · {formatarMoeda(total)} finalizados
        </span>
      </div>
      <Cartao>
        {!vendas ? (
          <Carregando />
        ) : (
          <Tabela
            legenda="Vendas do dia"
            linhas={vendas}
            chaveLinha={(v) => v.id}
            aoClicarLinha={(v) => void abrir(v.id)}
            vazio="Nenhuma venda neste dia."
            colunas={[
              {
                chave: 'numero',
                titulo: 'Nº',
                render: (v) => <span className="mono">#{v.numero}</span>,
              },
              {
                chave: 'hora',
                titulo: 'Hora',
                valorOrdenacao: (v) => v.criadoEm,
                render: (v) => formatarHora(v.criadoEm),
              },
              { chave: 'operadorNome', titulo: 'Operador' },
              { chave: 'clienteNome', titulo: 'Cliente', render: (v) => v.clienteNome ?? '—' },
              {
                chave: 'forma',
                titulo: 'Pagamento',
                render: (v) => ROTULOS_FORMA_PAGAMENTO[v.formaPagamento],
              },
              { chave: 'quantidadeItens', titulo: 'Itens', alinhar: 'direita' },
              {
                chave: 'total',
                titulo: 'Total',
                alinhar: 'direita',
                valorOrdenacao: (v) => v.totalCentavos,
                render: (v) => formatarMoeda(v.totalCentavos),
              },
              {
                chave: 'status',
                titulo: 'Situação',
                render: (v) =>
                  v.status === 'CANCELADA' ? (
                    <Etiqueta situacao="critico">Cancelada</Etiqueta>
                  ) : (
                    <Etiqueta situacao="ok">Finalizada</Etiqueta>
                  ),
              },
            ]}
          />
        )}
      </Cartao>

      <Modal
        aberto={detalhe !== null}
        titulo={detalhe ? `Venda nº ${detalhe.numero}` : ''}
        aoFechar={() => setDetalhe(null)}
        largo
        rodape={
          detalhe && (
            <>
              <Botao variante="fantasma" onClick={() => setCupom(detalhe.id)}>
                Ver cupom
              </Botao>
              {podeCancelar && detalhe.status === 'FINALIZADA' && (
                <Botao
                  variante="perigo"
                  onClick={() => setCancelando({ venda: detalhe, item: null })}
                >
                  Cancelar venda
                </Botao>
              )}
            </>
          )
        }
      >
        {detalhe && (
          <div className="ven-coluna">
            <span className="texto-suave">
              {detalhe.operadorNome} · {ROTULOS_FORMA_PAGAMENTO[detalhe.formaPagamento]}
              {detalhe.cliente
                ? ` · ${detalhe.cliente.nome} (CPF ${detalhe.cliente.cpfMascarado})`
                : ''}
            </span>
            {detalhe.status === 'CANCELADA' && (
              <Etiqueta situacao="critico">
                Cancelada por {detalhe.canceladaPorNome}: {detalhe.motivoCancelamento}
              </Etiqueta>
            )}
            <Tabela
              legenda="Itens da venda"
              linhas={detalhe.itens}
              chaveLinha={(i) => i.id}
              colunas={[
                {
                  chave: 'produto',
                  titulo: 'Produto',
                  render: (i) => (
                    <span className={i.cancelado ? 'ven-cupom__cancelado' : undefined}>
                      {i.produtoNome}
                    </span>
                  ),
                },
                {
                  chave: 'lote',
                  titulo: 'Lote',
                  render: (i) => (
                    <span className="mono">
                      {i.loteNumero} · {formatarMesAno(i.validade)}
                    </span>
                  ),
                },
                { chave: 'quantidade', titulo: 'Qtd.', alinhar: 'direita' },
                {
                  chave: 'subtotal',
                  titulo: 'Subtotal',
                  alinhar: 'direita',
                  render: (i) => formatarMoeda(i.subtotalCentavos),
                },
                {
                  chave: 'acoes',
                  titulo: <span className="somente-leitor">Ações</span>,
                  alinhar: 'direita',
                  render: (i) =>
                    i.cancelado ? (
                      <Etiqueta situacao="neutro">Cancelado: {i.motivoCancelamento}</Etiqueta>
                    ) : podeCancelar && detalhe.status === 'FINALIZADA' ? (
                      <Botao
                        tamanho="pequeno"
                        variante="fantasma"
                        onClick={() => setCancelando({ venda: detalhe, item: i })}
                      >
                        Cancelar item
                      </Botao>
                    ) : null,
                },
              ]}
            />
            <div className="ven-linha">
              <span>Subtotal</span>
              <span>{formatarMoeda(detalhe.subtotalCentavos)}</span>
            </div>
            {detalhe.descontoCentavos > 0 && (
              <div className="ven-linha">
                <span>Desconto</span>
                <span>− {formatarMoeda(detalhe.descontoCentavos)}</span>
              </div>
            )}
            <div className="ven-linha">
              <strong>Total</strong>
              <strong>{formatarMoeda(detalhe.totalCentavos)}</strong>
            </div>
          </div>
        )}
      </Modal>

      <ModalCancelamento
        alvo={cancelando}
        aoFechar={() => setCancelando(null)}
        aoCancelar={(venda) => {
          setCancelando(null);
          setDetalhe(venda);
          void carregar();
        }}
      />
      <ModalCupom vendaId={cupom} aoFechar={() => setCupom(null)} />
    </>
  );
}

/** RF-VEN-09: pede o motivo; o responsável é o usuário logado. */
function ModalCancelamento({
  alvo,
  aoFechar,
  aoCancelar,
}: {
  alvo: AlvoCancelamento | null;
  aoFechar: () => void;
  aoCancelar: (venda: VendaDetalhe) => void;
}) {
  const { avisar } = useAviso();
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setMotivo('');
    setErro(null);
  }, [alvo]);

  const confirmar = async (e: FormEvent) => {
    e.preventDefault();
    if (!alvo) return;
    if (motivo.trim().length < 3) return setErro('Informe o motivo do cancelamento');
    setSalvando(true);
    try {
      const venda = alvo.item
        ? await chamar(rotasVendas.cancelarItem, {
            params: { id: alvo.venda.id, itemId: alvo.item.id },
            corpo: { motivo: motivo.trim() },
          })
        : await chamar(rotasVendas.cancelar, {
            params: { id: alvo.venda.id },
            corpo: { motivo: motivo.trim() },
          });
      avisar(
        alvo.item
          ? 'Item cancelado e devolvido ao lote'
          : 'Venda cancelada e itens devolvidos aos lotes',
      );
      aoCancelar(venda);
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal
      aberto={alvo !== null}
      titulo={
        alvo?.item
          ? `Cancelar item · ${alvo.item.produtoNome}`
          : `Cancelar venda nº ${alvo?.venda.numero ?? ''}`
      }
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="fantasma" onClick={aoFechar}>
            Voltar
          </Botao>
          <Botao variante="perigo" type="submit" form="form-cancelamento" carregando={salvando}>
            Confirmar cancelamento
          </Botao>
        </>
      }
    >
      <form id="form-cancelamento" onSubmit={confirmar} className="ven-coluna">
        <p className="texto-suave">
          A quantidade volta ao lote de origem. Lançamentos financeiros e o livro de controlados
          recebem o estorno automaticamente.
        </p>
        <CampoTexto
          rotulo="Motivo"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          erro={erro}
        />
      </form>
    </Modal>
  );
}
