import { useState } from 'react';
import { rotasAdministracao, type RegistroAuditoria } from '@vitalis/shared';
import { chamar } from '../../core/api';
import { formatarDataHora } from '../../core/formatos';
import {
  Botao,
  CampoTexto,
  Carregando,
  Cartao,
  Modal,
  Selecao,
  Tabela,
  type ColunaTabela,
} from '../../core/ui';
import { useCarregar } from './comum';

interface Filtros {
  usuarioId: string;
  inicio: string;
  fim: string;
  acao: string;
  entidade: string;
}

const SEM_FILTRO: Filtros = { usuarioId: '', inicio: '', fim: '', acao: '', entidade: '' };

/** Auditoria: RF-ADM-01. Tabela paginada, filtros e detalhe dos dados registrados. */
export function TelaAuditoria() {
  const [rascunho, setRascunho] = useState<Filtros>(SEM_FILTRO);
  const [filtros, setFiltros] = useState<Filtros>(SEM_FILTRO);
  const [pagina, setPagina] = useState(1);
  const [detalhe, setDetalhe] = useState<RegistroAuditoria | null>(null);

  const usuarios = useCarregar(() => chamar(rotasAdministracao.listarUsuarios));
  const registros = useCarregar(
    () =>
      chamar(rotasAdministracao.auditoria, {
        query: {
          usuarioId: filtros.usuarioId ? Number(filtros.usuarioId) : undefined,
          inicio: filtros.inicio || undefined,
          fim: filtros.fim || undefined,
          acao: filtros.acao || undefined,
          entidade: filtros.entidade || undefined,
          pagina,
        },
      }),
    [filtros, pagina],
  );

  const aplicar = () => {
    setFiltros(rascunho);
    setPagina(1);
  };
  const limpar = () => {
    setRascunho(SEM_FILTRO);
    setFiltros(SEM_FILTRO);
    setPagina(1);
  };
  const campo = (nome: keyof Filtros) => ({
    value: rascunho[nome],
    onChange: (e: { target: { value: string } }) =>
      setRascunho((f) => ({ ...f, [nome]: e.target.value })),
  });

  const opcoes = registros.dados?.opcoes;
  const colunas: ColunaTabela<RegistroAuditoria>[] = [
    {
      chave: 'quando',
      titulo: 'Data e hora',
      render: (r) => <span className="mono">{formatarDataHora(r.criadoEm)}</span>,
    },
    {
      chave: 'usuario',
      titulo: 'Usuário',
      render: (r) =>
        r.usuario ? (
          <>
            {r.usuario.nome}
            <span className="adm-sub">{r.usuario.login}</span>
          </>
        ) : (
          <span className="texto-suave">Sistema</span>
        ),
    },
    { chave: 'acao', titulo: 'Ação', render: (r) => <span className="mono">{r.acao}</span> },
    { chave: 'entidade', titulo: 'Entidade', render: (r) => r.entidade },
    {
      chave: 'registro',
      titulo: 'Registro',
      alinhar: 'direita',
      render: (r) => <span className="mono">{r.entidadeId ?? '—'}</span>,
    },
  ];

  return (
    <>
      <Cartao comPadding className="adm-filtros">
        <form
          className="adm-filtros__campos"
          aria-label="Filtros da auditoria"
          onSubmit={(e) => {
            e.preventDefault();
            aplicar();
          }}
        >
          <Selecao
            rotulo="Usuário"
            vazio="Todos"
            opcoes={(usuarios.dados ?? []).map((u) => ({
              valor: String(u.id),
              rotulo: `${u.nome} (${u.login})`,
            }))}
            {...campo('usuarioId')}
          />
          <CampoTexto rotulo="De" type="date" {...campo('inicio')} />
          <CampoTexto rotulo="Até" type="date" {...campo('fim')} />
          <Selecao
            rotulo="Ação"
            vazio="Todas"
            opcoes={(opcoes?.acoes ?? []).map((a) => ({ valor: a, rotulo: a }))}
            {...campo('acao')}
          />
          <Selecao
            rotulo="Entidade"
            vazio="Todas"
            opcoes={(opcoes?.entidades ?? []).map((a) => ({ valor: a, rotulo: a }))}
            {...campo('entidade')}
          />
          <div className="adm-filtros__botoes">
            <Botao variante="primario" type="submit">
              Filtrar
            </Botao>
            <Botao variante="fantasma" onClick={limpar}>
              Limpar
            </Botao>
          </div>
        </form>
      </Cartao>

      <Cartao className="adm-espaco">
        {registros.erro && <p className="tom-critico adm-erro">{registros.erro}</p>}
        {registros.dados ? (
          <>
            <Tabela
              legenda="Registro de auditoria"
              colunas={colunas}
              linhas={registros.dados.itens}
              chaveLinha={(r) => r.id}
              aoClicarLinha={setDetalhe}
              vazio="Nenhum registro encontrado com esses filtros"
            />
            <div className="adm-paginacao">
              <span className="texto-suave">
                Página {registros.dados.pagina} de {registros.dados.totalPaginas} ·{' '}
                {registros.dados.total} registros
              </span>
              <div className="adm-acoes">
                <Botao
                  tamanho="pequeno"
                  variante="secundario"
                  disabled={pagina <= 1}
                  onClick={() => setPagina((p) => p - 1)}
                >
                  Anterior
                </Botao>
                <Botao
                  tamanho="pequeno"
                  variante="secundario"
                  disabled={pagina >= registros.dados.totalPaginas}
                  onClick={() => setPagina((p) => p + 1)}
                >
                  Próxima
                </Botao>
              </div>
            </div>
          </>
        ) : (
          !registros.erro && <Carregando />
        )}
      </Cartao>

      <Modal
        aberto={detalhe !== null}
        titulo="Detalhe do registro"
        aoFechar={() => setDetalhe(null)}
        rodape={
          <Botao variante="primario" onClick={() => setDetalhe(null)}>
            Fechar
          </Botao>
        }
      >
        {detalhe && (
          <dl className="adm-detalhe">
            <dt>Quando</dt>
            <dd>{formatarDataHora(detalhe.criadoEm)}</dd>
            <dt>Usuário</dt>
            <dd>
              {detalhe.usuario ? `${detalhe.usuario.nome} (${detalhe.usuario.login})` : 'Sistema'}
            </dd>
            <dt>Ação</dt>
            <dd className="mono">{detalhe.acao}</dd>
            <dt>Entidade</dt>
            <dd>
              {detalhe.entidade}
              {detalhe.entidadeId ? ` #${detalhe.entidadeId}` : ''}
            </dd>
            <dt>Dados registrados</dt>
            <dd>
              {detalhe.dados == null ? (
                <span className="texto-suave">Nenhum dado adicional</span>
              ) : (
                <pre className="adm-json">{JSON.stringify(detalhe.dados, null, 2)}</pre>
              )}
            </dd>
          </dl>
        )}
      </Modal>
    </>
  );
}
