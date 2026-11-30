import { useMemo, useState } from 'react';
import { hojeNaLoja, rotasEstoque, somarDias, type MovimentoControlado } from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarData, formatarDataHora } from '../../core/formatos';
import {
  Botao,
  CabecalhoPagina,
  CampoTexto,
  Carregando,
  Cartao,
  Etiqueta,
  Tabela,
  useAviso,
  type ColunaTabela,
} from '../../core/ui';
import {
  ETIQUETA_STATUS_MOVIMENTO,
  ROTULO_TIPO_MOVIMENTO,
  baixarArquivo,
  rotuloClassificacao,
  useCarregar,
} from './comum';
import { ModalCorrecao } from './ModalCorrecao';

function receitaOuOrigem(m: MovimentoControlado): string {
  if (m.status === 'INCONSISTENTE' && m.inconsistencias.length > 0)
    return m.inconsistencias.join(' · ');
  if (m.receita?.numero) return `Rec. ${m.receita.numero} · CRM-${m.receita.uf} ${m.receita.crm}`;
  return m.observacao ? `${m.origemDescricao} · ${m.observacao}` : m.origemDescricao;
}

/** RF-EST-07 a 09: livro de movimentações, validação, correção e transmissão ao SNGPC (simulada). */
export function TelaControlados() {
  const { avisar } = useAviso();
  const [inicio, setInicio] = useState(() => somarDias(hojeNaLoja(), -6));
  const [fim, setFim] = useState(() => hojeNaLoja());
  const [ocupado, setOcupado] = useState<'validar' | 'transmitir' | null>(null);
  const [corrigindo, setCorrigindo] = useState<MovimentoControlado | null>(null);

  const livro = useCarregar(
    () => chamar(rotasEstoque.listarMovimentos, { query: { inicio, fim } }),
    [inicio, fim],
  );
  const transmissoes = useCarregar(() => chamar(rotasEstoque.listarTransmissoes));
  const movimentos = useMemo(() => livro.dados ?? [], [livro.dados]);
  // Movimentos vigentes: os corrigidos ficam no livro, mas a versão válida é a correção.
  const vigentes = movimentos.filter((m) => m.corrigidoPorId === null);
  const inconsistentes = vigentes.filter((m) => m.status === 'INCONSISTENTE').length;
  const contar = (tipo: MovimentoControlado['tipo']) =>
    vigentes.filter((m) => m.tipo === tipo).length;
  const ultima = transmissoes.dados?.[0];

  const validar = async () => {
    setOcupado('validar');
    try {
      const r = await chamar(rotasEstoque.validarControlados, { corpo: { inicio, fim } });
      avisar(
        r.inconsistentes > 0
          ? `${r.inconsistentes} movimento(s) inconsistente(s) encontrados`
          : 'Nenhuma inconsistência no período',
        r.inconsistentes > 0 ? 'atencao' : 'sucesso',
      );
      await livro.recarregar();
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setOcupado(null);
    }
  };

  const transmitir = async () => {
    setOcupado('transmitir');
    try {
      const t = await chamar(rotasEstoque.transmitir, { corpo: { inicio, fim } });
      avisar(`Arquivo transmitido · protocolo ${t.protocolo}`);
      await Promise.all([livro.recarregar(), transmissoes.recarregar()]);
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
      await livro.recarregar();
    } finally {
      setOcupado(null);
    }
  };

  const baixar = async (id: number, nome: string) => {
    try {
      const xml = await chamar(rotasEstoque.arquivoTransmissao, { params: { id } });
      baixarArquivo(xml, nome);
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    }
  };

  const colunas: ColunaTabela<MovimentoControlado>[] = [
    {
      chave: 'data',
      titulo: 'Data',
      valorOrdenacao: (m) => m.data,
      render: (m) => <span className="mono">{formatarDataHora(m.data).slice(0, 16)}</span>,
    },
    {
      chave: 'tipo',
      titulo: 'Tipo',
      render: (m) => <span className={`est-tipo--${m.tipo}`}>{ROTULO_TIPO_MOVIMENTO[m.tipo]}</span>,
    },
    {
      chave: 'medicamento',
      titulo: 'Medicamento',
      valorOrdenacao: (m) => m.produtoNome,
      render: (m) => (
        <>
          <span className="est-produto__nome">{m.produtoNome}</span>
          <span className="est-sub">
            {m.tipoControle === 'CONTROLADO'
              ? `Lista ${m.listaPortaria344 ?? ''}`
              : rotuloClassificacao({
                  classe: 'OUTRO',
                  tipoControle: m.tipoControle,
                  listaPortaria344: m.listaPortaria344,
                })}
          </span>
        </>
      ),
    },
    { chave: 'lote', titulo: 'Lote', render: (m) => <span className="mono">{m.loteNumero}</span> },
    { chave: 'quantidade', titulo: 'Qtd.', alinhar: 'direita', render: (m) => m.quantidade },
    {
      chave: 'origem',
      titulo: 'Receita / origem',
      render: (m) => (
        <span className={m.status === 'INCONSISTENTE' ? 'est-motivos' : undefined}>
          {receitaOuOrigem(m)}
        </span>
      ),
    },
    {
      chave: 'status',
      titulo: 'Status',
      render: (m) =>
        m.corrigidoPorId ? (
          <Etiqueta situacao="neutro">Corrigido (#{m.corrigidoPorId})</Etiqueta>
        ) : (
          <Etiqueta situacao={ETIQUETA_STATUS_MOVIMENTO[m.status].tom}>
            {ETIQUETA_STATUS_MOVIMENTO[m.status].texto}
          </Etiqueta>
        ),
    },
    {
      chave: 'acoes',
      titulo: <span className="somente-leitor">Ações</span>,
      alinhar: 'direita',
      render: (m) =>
        m.corrigidoPorId === null && m.status !== 'TRANSMITIDO' ? (
          <Botao tamanho="pequeno" variante="fantasma" onClick={() => setCorrigindo(m)}>
            Corrigir
          </Botao>
        ) : null,
    },
  ];

  return (
    <>
      <CabecalhoPagina trilha="Estoque" titulo="Controlados · SNGPC" />

      <div className="est-grade-3">
        <Cartao className="est-cartao">
          <span className="est-cartao__rotulo">Período de escrituração</span>
          <div className="est-periodo">
            <CampoTexto
              rotulo="Início"
              type="date"
              value={inicio}
              max={fim}
              onChange={(e) => setInicio(e.target.value)}
            />
            <CampoTexto
              rotulo="Fim"
              type="date"
              value={fim}
              min={inicio}
              onChange={(e) => setFim(e.target.value)}
            />
          </div>
          <span className="est-cartao__nota">
            {ultima
              ? `Último envio aceito em ${formatarDataHora(ultima.criadoEm)} · protocolo ${ultima.protocolo}`
              : 'Nenhuma transmissão realizada'}
          </span>
          <div className="est-acoes" style={{ justifyContent: 'flex-start' }}>
            <Botao onClick={validar} carregando={ocupado === 'validar'} disabled={ocupado !== null}>
              Validar
            </Botao>
            <Botao
              variante="primario"
              onClick={transmitir}
              carregando={ocupado === 'transmitir'}
              disabled={ocupado !== null}
            >
              Gerar e transmitir XML
            </Botao>
          </div>
        </Cartao>
        <Cartao className="est-cartao">
          <span className="est-cartao__rotulo">Movimentações no período</span>
          <span className="est-cartao__valor">{vigentes.length}</span>
          <span className="est-cartao__nota">
            {contar('SAIDA')} saídas · {contar('ENTRADA')} entradas · {contar('PERDA')} perdas
          </span>
        </Cartao>
        <Cartao className="est-cartao">
          <span className="est-cartao__rotulo">Inconsistências</span>
          <span className={`est-cartao__valor ${inconsistentes > 0 ? 'tom-critico' : ''}`}>
            {inconsistentes}
          </span>
          <span className="est-cartao__nota">
            {inconsistentes > 0 ? 'Corrigir antes do envio' : 'Nada a corrigir'}
          </span>
        </Cartao>
      </div>

      <Cartao titulo="Livro de movimentações">
        {livro.carregando && !livro.dados ? (
          <Carregando />
        ) : livro.erro ? (
          <p className="tabela__vazio">{livro.erro}</p>
        ) : (
          <Tabela
            legenda="Livro de movimentações"
            colunas={colunas}
            linhas={movimentos}
            chaveLinha={(m) => m.id}
            vazio="Nenhuma movimentação de controlados no período."
          />
        )}
      </Cartao>

      <div className="est-secao">
        <Cartao titulo="Transmissões ao SNGPC (simuladas)">
          <Tabela
            legenda="Histórico de transmissões"
            linhas={transmissoes.dados ?? []}
            chaveLinha={(t) => t.id}
            vazio="Nenhuma transmissão realizada."
            colunas={[
              {
                chave: 'criadoEm',
                titulo: 'Enviado em',
                render: (t) => formatarDataHora(t.criadoEm),
              },
              {
                chave: 'periodo',
                titulo: 'Período',
                render: (t) => `${formatarData(t.periodoInicio)} a ${formatarData(t.periodoFim)}`,
              },
              {
                chave: 'protocolo',
                titulo: 'Protocolo',
                render: (t) => <span className="mono">{t.protocolo}</span>,
              },
              { chave: 'totalMovimentos', titulo: 'Movimentos', alinhar: 'direita' },
              { chave: 'usuarioNome', titulo: 'Responsável' },
              {
                chave: 'arquivo',
                titulo: <span className="somente-leitor">Arquivo</span>,
                alinhar: 'direita',
                render: (t) => (
                  <Botao
                    tamanho="pequeno"
                    variante="fantasma"
                    onClick={() => baixar(t.id, `sngpc-${t.periodoInicio}-a-${t.periodoFim}.xml`)}
                  >
                    Baixar XML
                  </Botao>
                ),
              },
            ]}
          />
        </Cartao>
      </div>

      <ModalCorrecao
        movimento={corrigindo}
        aoFechar={() => setCorrigindo(null)}
        aoSalvar={() => {
          setCorrigindo(null);
          void livro.recarregar();
        }}
      />
    </>
  );
}
