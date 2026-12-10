import { useState } from 'react';
import {
  PERFIS,
  ROTULOS_PERFIL,
  rotasAdministracao,
  type Perfil,
  type SenhaTemporaria,
  type UsuarioAdmin,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { useUsuario } from '../../core/auth';
import { formatarData } from '../../core/formatos';
import {
  Botao,
  CampoTexto,
  Carregando,
  Cartao,
  Etiqueta,
  Modal,
  Selecao,
  Tabela,
  useAviso,
  type ColunaTabela,
} from '../../core/ui';
import { useCarregar } from './comum';

const OPCOES_PERFIL = PERFIS.map((p) => ({ valor: p, rotulo: ROTULOS_PERFIL[p] }));

type Confirmacao = { tipo: 'desativar' | 'reativar' | 'senha'; usuario: UsuarioAdmin };

/** Usuários: RF-ADM-02. Cadastro, perfil, desativação e senha temporária. */
export function TelaUsuarios() {
  const eu = useUsuario();
  const { avisar } = useAviso();
  const usuarios = useCarregar(() => chamar(rotasAdministracao.listarUsuarios));
  const [formulario, setFormulario] = useState<UsuarioAdmin | 'novo' | null>(null);
  const [confirmacao, setConfirmacao] = useState<Confirmacao | null>(null);
  const [senha, setSenha] = useState<SenhaTemporaria | null>(null);
  const [enviando, setEnviando] = useState(false);

  const confirmar = async () => {
    if (!confirmacao) return;
    const { tipo, usuario } = confirmacao;
    setEnviando(true);
    try {
      if (tipo === 'senha') {
        setSenha(await chamar(rotasAdministracao.redefinirSenha, { params: { id: usuario.id } }));
      } else {
        const rota =
          tipo === 'desativar'
            ? rotasAdministracao.desativarUsuario
            : rotasAdministracao.reativarUsuario;
        await chamar(rota, { params: { id: usuario.id } });
        avisar(tipo === 'desativar' ? 'Usuário desativado' : 'Usuário reativado');
      }
      setConfirmacao(null);
      void usuarios.recarregar();
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setEnviando(false);
    }
  };

  const colunas: ColunaTabela<UsuarioAdmin>[] = [
    {
      chave: 'nome',
      titulo: 'Nome',
      valorOrdenacao: (u) => u.nome,
      render: (u) => (
        <>
          <span className="adm-nome">{u.nome}</span>
          <span className="adm-sub">desde {formatarData(u.criadoEm.slice(0, 10))}</span>
        </>
      ),
    },
    { chave: 'login', titulo: 'Login', render: (u) => <span className="mono">{u.login}</span> },
    {
      chave: 'perfil',
      titulo: 'Perfil',
      valorOrdenacao: (u) => ROTULOS_PERFIL[u.perfil],
      render: (u) => ROTULOS_PERFIL[u.perfil],
    },
    {
      chave: 'situacao',
      titulo: 'Situação',
      render: (u) =>
        u.ativo ? <Etiqueta situacao="ok">Ativo</Etiqueta> : <Etiqueta>Desativado</Etiqueta>,
    },
    {
      chave: 'acoes',
      titulo: '',
      alinhar: 'direita',
      render: (u) => (
        <div className="adm-acoes">
          <Botao tamanho="pequeno" variante="fantasma" onClick={() => setFormulario(u)}>
            Editar
          </Botao>
          <Botao
            tamanho="pequeno"
            variante="fantasma"
            onClick={() => setConfirmacao({ tipo: 'senha', usuario: u })}
          >
            Redefinir senha
          </Botao>
          {u.ativo ? (
            <Botao
              tamanho="pequeno"
              variante="fantasma"
              disabled={u.id === eu.id}
              title={u.id === eu.id ? 'Você não pode desativar o seu próprio usuário' : undefined}
              onClick={() => setConfirmacao({ tipo: 'desativar', usuario: u })}
            >
              Desativar
            </Botao>
          ) : (
            <Botao
              tamanho="pequeno"
              variante="fantasma"
              onClick={() => setConfirmacao({ tipo: 'reativar', usuario: u })}
            >
              Reativar
            </Botao>
          )}
        </div>
      ),
    },
  ];

  const textos = {
    desativar: {
      titulo: 'Desativar usuário',
      texto: 'O usuário não conseguirá mais entrar no sistema. O histórico dele é mantido.',
      botao: 'Desativar',
    },
    reativar: {
      titulo: 'Reativar usuário',
      texto: 'O usuário volta a entrar com a senha que já tinha.',
      botao: 'Reativar',
    },
    senha: {
      titulo: 'Redefinir senha',
      texto:
        'Uma senha temporária será gerada e mostrada uma única vez. A senha atual deixa de valer.',
      botao: 'Gerar senha temporária',
    },
  };

  return (
    <>
      <div className="adm-barra">
        <span className="texto-suave">
          {usuarios.dados ? `${usuarios.dados.filter((u) => u.ativo).length} usuários ativos` : ''}
        </span>
        <Botao variante="primario" onClick={() => setFormulario('novo')}>
          Novo usuário
        </Botao>
      </div>
      <Cartao>
        {usuarios.erro && <p className="tom-critico adm-erro">{usuarios.erro}</p>}
        {usuarios.dados ? (
          <Tabela
            legenda="Usuários"
            colunas={colunas}
            linhas={usuarios.dados}
            chaveLinha={(u) => u.id}
          />
        ) : (
          !usuarios.erro && <Carregando />
        )}
      </Cartao>

      {formulario && (
        <ModalUsuario
          usuario={formulario === 'novo' ? null : formulario}
          aoFechar={() => setFormulario(null)}
          aoSalvar={(resultado) => {
            setFormulario(null);
            if (resultado) setSenha(resultado);
            else avisar('Usuário atualizado');
            void usuarios.recarregar();
          }}
        />
      )}

      <Modal
        aberto={confirmacao !== null}
        titulo={confirmacao ? textos[confirmacao.tipo].titulo : ''}
        aoFechar={() => setConfirmacao(null)}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => setConfirmacao(null)}>
              Cancelar
            </Botao>
            <Botao
              variante={confirmacao?.tipo === 'desativar' ? 'perigo' : 'primario'}
              carregando={enviando}
              onClick={confirmar}
            >
              {confirmacao ? textos[confirmacao.tipo].botao : ''}
            </Botao>
          </>
        }
      >
        {confirmacao && (
          <p>
            <strong>
              {confirmacao.usuario.nome} ({confirmacao.usuario.login})
            </strong>
            <br />
            {textos[confirmacao.tipo].texto}
          </p>
        )}
      </Modal>

      <Modal
        aberto={senha !== null}
        titulo="Senha temporária"
        aoFechar={() => setSenha(null)}
        rodape={
          <Botao variante="primario" onClick={() => setSenha(null)}>
            Já anotei a senha
          </Botao>
        }
      >
        {senha && (
          <div className="adm-senha">
            <p>
              Entregue esta senha a <strong>{senha.usuario.nome}</strong> (login{' '}
              <span className="mono">{senha.usuario.login}</span>). Ela não será mostrada de novo.
            </p>
            <output className="adm-senha__valor mono" aria-label="Senha temporária">
              {senha.senhaTemporaria}
            </output>
          </div>
        )}
      </Modal>
    </>
  );
}

/** Cadastro (com senha temporária) e edição de nome e perfil. */
function ModalUsuario({
  usuario,
  aoFechar,
  aoSalvar,
}: {
  usuario: UsuarioAdmin | null;
  aoFechar: () => void;
  aoSalvar: (resultado: SenhaTemporaria | null) => void;
}) {
  const [nome, setNome] = useState(usuario?.nome ?? '');
  const [login, setLogin] = useState(usuario?.login ?? '');
  const [perfil, setPerfil] = useState<Perfil>(usuario?.perfil ?? 'ATENDENTE');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const salvar = async () => {
    if (nome.trim().length < 3) return setErro('Informe o nome');
    if (!usuario && !/^[a-z0-9._-]{3,30}$/.test(login.trim().toLowerCase())) {
      return setErro('Login com 3 a 30 letras minúsculas, números, ponto, hífen ou _');
    }
    setEnviando(true);
    try {
      if (usuario) {
        await chamar(rotasAdministracao.atualizarUsuario, {
          params: { id: usuario.id },
          corpo: { nome, perfil },
        });
        aoSalvar(null);
      } else {
        aoSalvar(await chamar(rotasAdministracao.criarUsuario, { corpo: { nome, login, perfil } }));
      }
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal
      aberto
      titulo={usuario ? 'Editar usuário' : 'Novo usuário'}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao variante="primario" carregando={enviando} onClick={salvar}>
            {usuario ? 'Salvar' : 'Cadastrar'}
          </Botao>
        </>
      }
    >
      <form
        className="adm-form"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <CampoTexto rotulo="Nome" value={nome} onChange={(e) => setNome(e.target.value)} />
        <CampoTexto
          rotulo="Login"
          value={login}
          disabled={Boolean(usuario)}
          ajuda={usuario ? 'O login não muda depois do cadastro.' : undefined}
          onChange={(e) => setLogin(e.target.value)}
        />
        <Selecao
          rotulo="Perfil"
          opcoes={OPCOES_PERFIL}
          value={perfil}
          onChange={(e) => setPerfil(e.target.value as Perfil)}
        />
        {erro && (
          <p className="tom-critico" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Modal>
  );
}
