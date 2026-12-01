import { useEffect, useState } from 'react';
import {
  ROTULOS_FORMA_PAGAMENTO,
  ROTULOS_TIPO_SOLICITACAO,
  TIPOS_SOLICITACAO_TITULAR,
  rotasAtendimento,
  type ClienteDetalhe,
  type Convenio,
  type SolicitacaoTitular,
  type TipoSolicitacaoTitular,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { useUsuario } from '../../core/auth';
import { formatarDataHora, formatarMoeda } from '../../core/formatos';
import { perfilPode } from '../../core/modulo';
import {
  Abas,
  Botao,
  CampoTexto,
  Carregando,
  Etiqueta,
  Modal,
  Selecao,
  Tabela,
  useAviso,
} from '../../core/ui';
import { formatarTelefone, useCarregar } from './comum';

type Aba = 'dados' | 'historico' | 'privacidade';

interface Props {
  clienteId: number | null;
  convenios: Convenio[];
  aoFechar: () => void;
  aoAlterar: () => void;
}

/** Ficha do cliente: dados, histórico de compras (RF-ATD-03) e privacidade (RF-ATD-08). */
export function FichaCliente({ clienteId, convenios, aoFechar, aoAlterar }: Props) {
  const [aba, setAba] = useState<Aba>('dados');
  const cliente = useCarregar(
    () =>
      clienteId
        ? chamar(rotasAtendimento.obterCliente, { params: { id: clienteId } })
        : Promise.resolve(null),
    [clienteId],
  );

  useEffect(() => setAba('dados'), [clienteId]);

  return (
    <Modal
      aberto={clienteId !== null}
      titulo={cliente.dados?.nome ?? 'Cliente'}
      aoFechar={aoFechar}
      largo
    >
      {!cliente.dados ? (
        <Carregando />
      ) : (
        <div className="atd-form">
          <Abas<Aba>
            rotuloAcessivel="Ficha do cliente"
            ativa={aba}
            aoMudar={setAba}
            abas={[
              { id: 'dados', rotulo: 'Dados' },
              { id: 'historico', rotulo: 'Histórico de compras' },
              { id: 'privacidade', rotulo: 'Privacidade (LGPD)' },
            ]}
          />
          {aba === 'dados' && (
            <DadosCliente
              cliente={cliente.dados}
              convenios={convenios}
              aoSalvar={() => {
                void cliente.recarregar();
                aoAlterar();
              }}
            />
          )}
          {aba === 'historico' && <HistoricoCompras clienteId={cliente.dados.id} />}
          {aba === 'privacidade' && (
            <Privacidade
              cliente={cliente.dados}
              aoAtender={() => {
                void cliente.recarregar();
                aoAlterar();
              }}
            />
          )}
        </div>
      )}
    </Modal>
  );
}

function DadosCliente({
  cliente,
  convenios,
  aoSalvar,
}: {
  cliente: ClienteDetalhe;
  convenios: Convenio[];
  aoSalvar: () => void;
}) {
  const { avisar } = useAviso();
  const [telefone, setTelefone] = useState(cliente.telefone ?? '');
  const [convenioId, setConvenioId] = useState(cliente.convenio ? String(cliente.convenio.id) : '');
  const [matricula, setMatricula] = useState(cliente.matriculaConvenio ?? '');
  const [salvando, setSalvando] = useState(false);

  const salvar = async () => {
    setSalvando(true);
    try {
      await chamar(rotasAtendimento.atualizarCliente, {
        params: { id: cliente.id },
        corpo: {
          telefone: telefone || null,
          convenioId: convenioId ? Number(convenioId) : null,
          matriculaConvenio: matricula || null,
        },
      });
      avisar('Dados atualizados');
      aoSalvar();
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setSalvando(false);
    }
  };

  if (cliente.anonimizado) {
    return (
      <p className="texto-suave">Os dados deste cliente foram anonimizados a pedido do titular.</p>
    );
  }
  return (
    <div className="atd-form">
      <div className="atd-grade-2">
        <CampoTexto rotulo="CPF" value={cliente.cpf} readOnly />
        <CampoTexto
          rotulo="Consentimento registrado em"
          value={formatarDataHora(cliente.consentimentoEm)}
          readOnly
        />
        <CampoTexto
          rotulo="Telefone"
          value={telefone}
          onChange={(e) => setTelefone(e.target.value)}
        />
        <Selecao
          rotulo="Convênio"
          vazio="Sem convênio"
          value={convenioId}
          onChange={(e) => setConvenioId(e.target.value)}
          opcoes={convenios
            .filter((c) => c.ativo || String(c.id) === convenioId)
            .map((c) => ({ valor: String(c.id), rotulo: c.nome }))}
        />
        {convenioId && (
          <CampoTexto
            rotulo="Matrícula"
            value={matricula}
            onChange={(e) => setMatricula(e.target.value)}
          />
        )}
      </div>
      <div className="atd-acoes">
        <Botao variante="primario" onClick={salvar} carregando={salvando}>
          Salvar alterações
        </Botao>
      </div>
    </div>
  );
}

function HistoricoCompras({ clienteId }: { clienteId: number }) {
  const historico = useCarregar(
    () => chamar(rotasAtendimento.historicoCliente, { params: { id: clienteId } }),
    [clienteId],
  );
  if (!historico.dados) return <Carregando />;
  return (
    <Tabela
      legenda="Histórico de compras"
      linhas={historico.dados.vendas}
      chaveLinha={(v) => v.id}
      vazio="Nenhuma compra registrada para este cliente."
      colunas={[
        { chave: 'numero', titulo: 'Venda', render: (v) => `#${v.numero}` },
        { chave: 'criadoEm', titulo: 'Data', render: (v) => formatarDataHora(v.criadoEm) },
        {
          chave: 'itens',
          titulo: 'Itens',
          render: (v) =>
            v.itens
              .map((i) => `${i.quantidade}× ${i.produtoNome}${i.cancelado ? ' (cancelado)' : ''}`)
              .join(', '),
        },
        {
          chave: 'forma',
          titulo: 'Pagamento',
          render: (v) => ROTULOS_FORMA_PAGAMENTO[v.formaPagamento],
        },
        {
          chave: 'total',
          titulo: 'Total',
          alinhar: 'direita',
          render: (v) =>
            v.status === 'CANCELADA' ? (
              <Etiqueta situacao="critico">Cancelada</Etiqueta>
            ) : (
              formatarMoeda(v.totalCentavos)
            ),
        },
      ]}
    />
  );
}

function Privacidade({ cliente, aoAtender }: { cliente: ClienteDetalhe; aoAtender: () => void }) {
  const { avisar } = useAviso();
  const usuario = useUsuario();
  // RNF-GER-02: só o farmacêutico (e o administrador) atende as solicitações.
  const podeAtender = perfilPode(usuario.perfil, ['FARMACEUTICO']);
  const solicitacoes = useCarregar(
    () => chamar(rotasAtendimento.listarSolicitacoesLgpd, { query: { clienteId: cliente.id } }),
    [cliente.id],
  );
  const [tipo, setTipo] = useState<TipoSolicitacaoTitular | ''>('');
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [observacao, setObservacao] = useState('');
  const [resultado, setResultado] = useState<unknown>(null);
  const [ocupado, setOcupado] = useState(false);

  const registrar = async () => {
    if (!tipo) return avisar('Escolha o tipo de solicitação', 'atencao');
    setOcupado(true);
    try {
      await chamar(rotasAtendimento.criarSolicitacaoLgpd, {
        params: { id: cliente.id },
        corpo: {
          tipo,
          detalhes: {
            ...(tipo === 'CORRECAO' && nome ? { nome } : {}),
            ...(tipo === 'CORRECAO' && telefone ? { telefone } : {}),
            ...(observacao ? { observacao } : {}),
          },
        },
      });
      avisar('Solicitação registrada');
      setTipo('');
      setNome('');
      setTelefone('');
      setObservacao('');
      await solicitacoes.recarregar();
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setOcupado(false);
    }
  };

  const atender = async (s: SolicitacaoTitular) => {
    setOcupado(true);
    try {
      const r = await chamar(rotasAtendimento.atenderSolicitacaoLgpd, {
        params: { id: s.id },
        corpo: {},
      });
      setResultado(r.resultado);
      avisar(
        s.tipo === 'EXCLUSAO'
          ? 'Dados anonimizados; as vendas foram mantidas'
          : 'Solicitação atendida',
      );
      await solicitacoes.recarregar();
      aoAtender();
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="atd-form">
      {!cliente.anonimizado && (
        <div className="atd-grade-3">
          <Selecao
            rotulo="Tipo de solicitação"
            vazio="Selecione"
            value={tipo}
            onChange={(e) => setTipo(e.target.value as TipoSolicitacaoTitular)}
            opcoes={TIPOS_SOLICITACAO_TITULAR.map((t) => ({
              valor: t,
              rotulo: ROTULOS_TIPO_SOLICITACAO[t],
            }))}
          />
          {tipo === 'CORRECAO' && (
            <>
              <CampoTexto
                rotulo="Nome correto"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
              />
              <CampoTexto
                rotulo="Telefone correto"
                value={telefone}
                onChange={(e) => setTelefone(e.target.value)}
              />
            </>
          )}
          <CampoTexto
            rotulo="Observação"
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
          />
          <div className="atd-acoes" style={{ alignItems: 'flex-end' }}>
            <Botao onClick={registrar} carregando={ocupado}>
              Registrar solicitação
            </Botao>
          </div>
        </div>
      )}
      <Tabela
        legenda="Solicitações do titular"
        linhas={solicitacoes.dados ?? []}
        chaveLinha={(s) => s.id}
        vazio="Nenhuma solicitação registrada."
        colunas={[
          { chave: 'tipo', titulo: 'Tipo', render: (s) => ROTULOS_TIPO_SOLICITACAO[s.tipo] },
          {
            chave: 'criadoEm',
            titulo: 'Registrada em',
            render: (s) => formatarDataHora(s.criadoEm),
          },
          { chave: 'usuarioNome', titulo: 'Registrada por' },
          {
            chave: 'status',
            titulo: 'Situação',
            render: (s) =>
              s.status === 'ATENDIDA' ? (
                <Etiqueta situacao="ok">Atendida {formatarDataHora(s.atendidaEm)}</Etiqueta>
              ) : (
                <Etiqueta situacao="atencao">Pendente</Etiqueta>
              ),
          },
          {
            chave: 'acoes',
            titulo: <span className="somente-leitor">Ações</span>,
            alinhar: 'direita',
            render: (s) =>
              s.status === 'PENDENTE' && podeAtender ? (
                <Botao
                  tamanho="pequeno"
                  variante={s.tipo === 'EXCLUSAO' ? 'perigo' : 'secundario'}
                  onClick={() => atender(s)}
                  disabled={ocupado}
                >
                  Atender
                </Botao>
              ) : null,
          },
        ]}
      />
      {!podeAtender && (
        <p className="texto-suave">O atendimento das solicitações é feito pelo farmacêutico.</p>
      )}
      {resultado !== null && (
        <div>
          <span className="atd-sub">Resultado da solicitação</span>
          <pre className="atd-json">{JSON.stringify(resultado, null, 2)}</pre>
        </div>
      )}
      <p className="texto-suave">Telefone atual: {formatarTelefone(cliente.telefone)}</p>
    </div>
  );
}
