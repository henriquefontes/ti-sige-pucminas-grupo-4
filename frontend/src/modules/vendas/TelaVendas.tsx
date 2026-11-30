import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ROTULOS_TIPO_RECEITA,
  hojeNaLoja,
  rotasAtendimento,
  rotasVendas,
  type ClienteResumo,
  type FormaPagamento,
  type PreviaVendaResposta,
  type ProdutoVenda,
  type TipoReceita,
} from '@vitalis/shared';
import { chamar, ErroApi, mensagemDeErro } from '../../core/api';
import { formatarMesAno, formatarMoeda } from '../../core/formatos';
import {
  Botao,
  CabecalhoPagina,
  CampoTexto,
  Cartao,
  Etiqueta,
  Selecao,
  Tabela,
  useAviso,
  type ColunaTabela,
} from '../../core/ui';
import { ModalCupom } from './ModalCupom';
import { RECEITA_VAZIA, paraEntrada, problemaNaReceita, type ReceitaDigitada } from './receita';

interface ItemCarrinho {
  produto: ProdutoVenda;
  loteId: number;
  quantidade: number;
}

const PAGAMENTOS: { forma: FormaPagamento; rotulo: string }[] = [
  { forma: 'PIX', rotulo: 'Pix' },
  { forma: 'DINHEIRO', rotulo: 'Dinheiro' },
  { forma: 'CARTAO_DEBITO', rotulo: 'Débito' },
  { forma: 'CARTAO_CREDITO', rotulo: 'Crédito' },
  { forma: 'CONVENIO', rotulo: 'Convênio' },
];

/** Leitor de código de barras: só dígitos, 8 a 14 caracteres (EAN-8 a GTIN-14). */
const ehCodigoBarras = (texto: string) => /^\d{8,14}$/.test(texto.trim());

const rotuloControle = (p: ProdutoVenda) =>
  p.tipoControle === 'ANTIMICROBIANO'
    ? 'Antimicrobiano'
    : p.tipoControle === 'CONTROLADO'
      ? `Controlado ${p.listaPortaria344 ?? ''}`.trim()
      : null;

/**
 * Tela de vendas: busca sempre em foco (leitor de código de barras funciona como teclado),
 * carrinho com lote FEFO, retenção de receita, identificação do cliente e pagamento.
 * RF-VEN-01 a 08, RNF-VEN-02, RF-ATD-02 e RF-ATD-05 (consome).
 */
export function TelaVendas() {
  const { avisar } = useAviso();
  const campoBusca = useRef<HTMLInputElement>(null);
  const [busca, setBusca] = useState('');
  const [sugestoes, setSugestoes] = useState<ProdutoVenda[]>([]);
  const [carrinho, setCarrinho] = useState<ItemCarrinho[]>([]);
  const [cliente, setCliente] = useState<ClienteResumo | null>(null);
  const [previa, setPrevia] = useState<PreviaVendaResposta | null>(null);
  const [erroPrevia, setErroPrevia] = useState<string | null>(null);
  const [receitas, setReceitas] = useState<Partial<Record<TipoReceita, ReceitaDigitada>>>({});
  const [forma, setForma] = useState<FormaPagamento | null>(null);
  const [finalizando, setFinalizando] = useState(false);
  const [cupom, setCupom] = useState<number | null>(null);

  const focarBusca = () => setTimeout(() => campoBusca.current?.focus(), 0);

  // RF-VEN-01: sugestões por nome ou princípio ativo enquanto digita.
  useEffect(() => {
    const termo = busca.trim();
    if (termo.length < 3 || ehCodigoBarras(termo)) {
      setSugestoes([]);
      return;
    }
    const controle = new AbortController();
    const t = setTimeout(() => {
      chamar(rotasVendas.buscarProdutos, { query: { busca: termo }, sinal: controle.signal })
        .then(setSugestoes)
        .catch(() => undefined);
    }, 250);
    return () => {
      clearTimeout(t);
      controle.abort();
    };
  }, [busca]);

  // RF-VEN-04 e RF-ATD-05: a prévia diz o total, o desconto e se a venda exige receita.
  useEffect(() => {
    if (carrinho.length === 0) {
      setPrevia(null);
      setErroPrevia(null);
      return;
    }
    let ativo = true;
    chamar(rotasVendas.previa, {
      corpo: {
        itens: carrinho.map((i) => ({
          produtoId: i.produto.id,
          loteId: i.loteId,
          quantidade: i.quantidade,
        })),
        clienteId: cliente?.id ?? null,
      },
    })
      .then((p) => {
        if (!ativo) return;
        setPrevia(p);
        setErroPrevia(null);
      })
      .catch((e) => ativo && setErroPrevia(mensagemDeErro(e)));
    return () => {
      ativo = false;
    };
  }, [carrinho, cliente]);

  const adicionar = (produto: ProdutoVenda) => {
    // RF-VEN-03: lote sugerido por FEFO; sem lote válido, não entra no carrinho.
    if (!produto.loteSugerido) {
      avisar(`${produto.nome} não tem lote disponível para venda`, 'erro');
      return;
    }
    setCarrinho((atual) => {
      const existente = atual.find((i) => i.produto.id === produto.id);
      if (existente) {
        return atual.map((i) => (i === existente ? { ...i, quantidade: i.quantidade + 1 } : i));
      }
      return [...atual, { produto, loteId: produto.loteSugerido!.id, quantidade: 1 }];
    });
    setBusca('');
    setSugestoes([]);
    focarBusca();
  };

  // RF-VEN-02, RNF-VEN-02: Enter com um código de barras adiciona o item direto.
  const aoTeclar = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const texto = busca.trim();
    if (!texto) return;
    if (ehCodigoBarras(texto)) {
      try {
        adicionar(await chamar(rotasVendas.produtoPorCodigo, { params: { codigoBarras: texto } }));
      } catch (erro) {
        avisar(
          erro instanceof ErroApi && erro.status === 404
            ? `Código ${texto} não encontrado`
            : mensagemDeErro(erro),
          'erro',
        );
        setBusca('');
      }
    } else if (sugestoes.length === 1) {
      adicionar(sugestoes[0]);
    }
  };

  const alterarItem = (produtoId: number, mudanca: Partial<ItemCarrinho>) =>
    setCarrinho((atual) =>
      atual
        .map((i) => (i.produto.id === produtoId ? { ...i, ...mudanca } : i))
        .filter((i) => i.quantidade > 0),
    );

  const tiposExigidos = previa?.tiposReceita ?? [];
  const problemasReceita = tiposExigidos
    .map((t) => problemaNaReceita(t, receitas[t] ?? RECEITA_VAZIA))
    .filter((p): p is string => p !== null);
  const convenioDisponivel = Boolean(previa?.desconto.convenioId);
  const pronto =
    carrinho.length > 0 &&
    previa !== null &&
    !erroPrevia &&
    problemasReceita.length === 0 &&
    forma !== null &&
    (forma !== 'CONVENIO' || convenioDisponivel);

  const finalizar = async () => {
    if (!pronto || !forma) return;
    setFinalizando(true);
    try {
      const venda = await chamar(rotasVendas.finalizar, {
        corpo: {
          itens: carrinho.map((i) => ({
            produtoId: i.produto.id,
            loteId: i.loteId,
            quantidade: i.quantidade,
          })),
          clienteId: cliente?.id ?? null,
          formaPagamento: forma,
          receitas: tiposExigidos.map((t) => paraEntrada(t, receitas[t] ?? RECEITA_VAZIA)),
        },
      });
      avisar(`Venda nº ${venda.numero} finalizada · ${formatarMoeda(venda.totalCentavos)}`);
      setCupom(venda.id);
      setCarrinho([]);
      setCliente(null);
      setReceitas({});
      setForma(null);
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setFinalizando(false);
      focarBusca();
    }
  };

  const itemPrevia = (produtoId: number) => previa?.itens.find((i) => i.produtoId === produtoId);

  const colunas: ColunaTabela<ItemCarrinho>[] = [
    {
      chave: 'produto',
      titulo: 'Produto',
      render: (i) => (
        <>
          <span className="ven-nome">{i.produto.nome}</span>
          <span className="ven-sub">
            {formatarMoeda(i.produto.precoVendaCentavos)} un.{' '}
            {rotuloControle(i.produto) && (
              <Etiqueta situacao="atencao">{rotuloControle(i.produto)}</Etiqueta>
            )}
          </span>
        </>
      ),
    },
    {
      chave: 'lote',
      titulo: 'Lote (FEFO)',
      render: (i) => (
        <select
          className="campo__controle ven-lote"
          aria-label={`Lote de ${i.produto.nome}`}
          value={i.loteId}
          onChange={(e) => alterarItem(i.produto.id, { loteId: Number(e.target.value) })}
        >
          {i.produto.lotes.map((l) => (
            // RF-VEN-03: lote vencido aparece bloqueado.
            <option key={l.id} value={l.id} disabled={l.vencido}>
              {l.numero} · val. {formatarMesAno(l.validade)}
              {l.vencido ? ' · vencido' : ` · ${l.quantidade} un.`}
            </option>
          ))}
        </select>
      ),
    },
    {
      chave: 'quantidade',
      titulo: 'Qtd.',
      alinhar: 'centro',
      render: (i) => (
        <span className="ven-quantidade">
          <button
            type="button"
            aria-label={`Diminuir ${i.produto.nome}`}
            onClick={() => alterarItem(i.produto.id, { quantidade: i.quantidade - 1 })}
          >
            −
          </button>
          <span aria-label={`Quantidade de ${i.produto.nome}`}>{i.quantidade}</span>
          <button
            type="button"
            aria-label={`Aumentar ${i.produto.nome}`}
            onClick={() => alterarItem(i.produto.id, { quantidade: i.quantidade + 1 })}
          >
            +
          </button>
        </span>
      ),
    },
    {
      chave: 'subtotal',
      titulo: 'Subtotal',
      alinhar: 'direita',
      render: (i) => (
        <strong>
          {formatarMoeda(
            itemPrevia(i.produto.id)?.subtotalCentavos ??
              i.produto.precoVendaCentavos * i.quantidade,
          )}
        </strong>
      ),
    },
    {
      chave: 'remover',
      titulo: <span className="somente-leitor">Remover</span>,
      render: (i) => (
        <button
          type="button"
          className="ven-remover"
          aria-label={`Remover ${i.produto.nome}`}
          onClick={() => alterarItem(i.produto.id, { quantidade: 0 })}
        >
          ×
        </button>
      ),
    },
  ];

  return (
    <>
      <CabecalhoPagina
        trilha="Comercial"
        titulo="Nova venda"
        acoes={<Link to="/vendas/historico">Vendas do dia</Link>}
      />
      <div className="ven-layout">
        <div className="ven-coluna">
          <div className="ven-busca">
            <CampoTexto
              ref={campoBusca}
              grande
              autoFocus
              aria-label="Buscar produto"
              placeholder="Buscar por nome, princípio ativo ou código de barras"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              onKeyDown={aoTeclar}
            />
            {sugestoes.length > 0 && (
              <ul className="ven-sugestoes" role="listbox" aria-label="Produtos encontrados">
                {sugestoes.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => adicionar(p)} disabled={!p.loteSugerido}>
                      <span>
                        <span className="ven-nome">{p.nome}</span>
                        <span className="ven-sub">
                          {p.principioAtivo} ·{' '}
                          {p.saldoTotal > 0 ? `${p.saldoTotal} em estoque` : 'sem estoque'}
                        </span>
                      </span>
                      <strong>{formatarMoeda(p.precoVendaCentavos)}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <Cartao>
            <Tabela
              legenda="Itens da venda"
              colunas={colunas}
              linhas={carrinho}
              chaveLinha={(i) => i.produto.id}
              vazio="Leia o código de barras ou busque um produto para começar."
            />
          </Cartao>
          {erroPrevia && (
            <p className="ven-erro" role="alert">
              {erroPrevia}
            </p>
          )}

          {tiposExigidos.map((tipo) => (
            <BlocoReceita
              key={tipo}
              tipo={tipo}
              valor={receitas[tipo] ?? RECEITA_VAZIA}
              problema={problemaNaReceita(tipo, receitas[tipo] ?? RECEITA_VAZIA)}
              aoMudar={(r) => setReceitas((atual) => ({ ...atual, [tipo]: r }))}
            />
          ))}
        </div>

        <Cartao className="ven-painel">
          <IdentificacaoCliente
            cliente={cliente}
            aoEscolher={(c) => {
              setCliente(c);
              if (!c && forma === 'CONVENIO') setForma(null);
            }}
          />
          <div className="ven-linha">
            <span>Subtotal</span>
            <span>{formatarMoeda(previa?.subtotalCentavos ?? 0)}</span>
          </div>
          {previa && previa.descontoCentavos > 0 && (
            <div className="ven-linha">
              <span>Desconto {previa.desconto.descricao ?? ''}</span>
              <span>− {formatarMoeda(previa.descontoCentavos)}</span>
            </div>
          )}
          <div className="ven-total">
            <span>Total</span>
            <strong aria-label="Total da venda">{formatarMoeda(previa?.totalCentavos ?? 0)}</strong>
          </div>
          <span className="ven-rotulo">Pagamento</span>
          <div className="ven-pagamentos" role="group" aria-label="Forma de pagamento">
            {PAGAMENTOS.map((p) => (
              <button
                key={p.forma}
                type="button"
                className="ven-pagamento"
                aria-pressed={forma === p.forma}
                disabled={p.forma === 'CONVENIO' && !convenioDisponivel}
                title={
                  p.forma === 'CONVENIO' && !convenioDisponivel
                    ? 'Identifique um cliente conveniado'
                    : undefined
                }
                onClick={() => setForma(p.forma)}
              >
                {p.rotulo}
              </button>
            ))}
          </div>
          <Botao
            variante="primario"
            tamanho="grande"
            bloco
            disabled={!pronto}
            carregando={finalizando}
            onClick={finalizar}
          >
            Finalizar venda
          </Botao>
          {problemasReceita.length > 0 && (
            <p className="ven-erro">Retenção de receita pendente: {problemasReceita[0]}</p>
          )}
          <p className="ven-nota">
            Ao finalizar, o estoque é baixado por lote, o valor entra no caixa e as saídas
            controladas são escrituradas.
          </p>
        </Cartao>
      </div>
      <ModalCupom
        vendaId={cupom}
        aoFechar={() => {
          setCupom(null);
          focarBusca();
        }}
      />
    </>
  );
}

function BlocoReceita({
  tipo,
  valor,
  problema,
  aoMudar,
}: {
  tipo: TipoReceita;
  valor: ReceitaDigitada;
  problema: string | null;
  aoMudar: (r: ReceitaDigitada) => void;
}) {
  const campo = (nome: keyof ReceitaDigitada) => ({
    value: valor[nome],
    onChange: (e: { target: { value: string } }) => aoMudar({ ...valor, [nome]: e.target.value }),
  });
  return (
    <Cartao
      className="ven-receita"
      aria-label={`Retenção de receita · ${ROTULOS_TIPO_RECEITA[tipo]}`}
      role="group"
    >
      <div className="ven-receita__cabecalho">
        <strong>Retenção de receita · {ROTULOS_TIPO_RECEITA[tipo]}</strong>
        <span className="texto-suave">Obrigatório para escrituração no SNGPC</span>
      </div>
      <div className="ven-grade-receita">
        <CampoTexto rotulo="Nº da receita" {...campo('numero')} />
        <CampoTexto rotulo="Prescritor" {...campo('prescritorNome')} />
        <CampoTexto rotulo="CRM" {...campo('crm')} />
        <CampoTexto rotulo="UF" maxLength={2} {...campo('uf')} />
        <CampoTexto
          rotulo="Data da prescrição"
          type="date"
          max={hojeNaLoja()}
          {...campo('dataEmissao')}
        />
        <CampoTexto rotulo="Paciente" {...campo('pacienteNome')} />
        <CampoTexto rotulo="Idade" type="number" min={0} max={130} {...campo('pacienteIdade')} />
        <Selecao
          rotulo="Sexo"
          vazio="Selecione"
          opcoes={[
            { valor: 'F', rotulo: 'Feminino' },
            { valor: 'M', rotulo: 'Masculino' },
          ]}
          {...campo('pacienteSexo')}
        />
      </div>
      {problema && valor !== RECEITA_VAZIA && <p className="ven-erro">{problema}</p>}
    </Cartao>
  );
}

/** RF-ATD-02: identifica o cliente pelo CPF ou nome (API do atendimento, CPF já mascarado). */
function IdentificacaoCliente({
  cliente,
  aoEscolher,
}: {
  cliente: ClienteResumo | null;
  aoEscolher: (c: ClienteResumo | null) => void;
}) {
  const [busca, setBusca] = useState('');
  const [resultado, setResultado] = useState<ClienteResumo[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    const termo = busca.trim();
    if (termo.length < 3) {
      setResultado([]);
      return;
    }
    const t = setTimeout(() => {
      chamar(rotasAtendimento.listarClientes, { query: { busca: termo } })
        .then((r) => {
          setResultado(r);
          setErro(null);
        })
        .catch((e) => setErro(mensagemDeErro(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [busca]);

  const opcoes = useMemo(() => resultado.slice(0, 6), [resultado]);

  if (cliente) {
    return (
      <div>
        <span className="ven-rotulo">Cliente</span>
        <div className="ven-cliente">
          <div>
            <span className="ven-nome">{cliente.nome}</span>
            <span className="ven-sub">
              CPF {cliente.cpf}
              {cliente.convenio ? ` · ${cliente.convenio.nome}` : ''}
            </span>
          </div>
          <Botao tamanho="pequeno" variante="fantasma" onClick={() => aoEscolher(null)}>
            Trocar
          </Botao>
        </div>
      </div>
    );
  }
  return (
    <div className="ven-busca">
      <CampoTexto
        rotulo="Cliente"
        placeholder="CPF ou nome (opcional)"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        erro={erro}
      />
      {opcoes.length > 0 && (
        <ul className="ven-sugestoes" role="listbox" aria-label="Clientes encontrados">
          {opcoes.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => {
                  aoEscolher(c);
                  setBusca('');
                }}
              >
                <span>
                  <span className="ven-nome">{c.nome}</span>
                  <span className="ven-sub">CPF {c.cpf}</span>
                </span>
                {c.convenio && <Etiqueta situacao="ok">{c.convenio.nome}</Etiqueta>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
