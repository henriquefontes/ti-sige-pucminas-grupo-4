import { useEffect, useState, type FormEvent } from 'react';
import { cnpjValido, rotasAtendimento, type Convenio } from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { useUsuario } from '../../core/auth';
import { formatarCnpj, formatarPercentualBp } from '../../core/formatos';
import { perfilPode } from '../../core/modulo';
import {
  Botao,
  CampoTexto,
  Carregando,
  Cartao,
  Etiqueta,
  Modal,
  Tabela,
  useAviso,
} from '../../core/ui';
import { useCarregar } from './comum';

/** RF-ATD-04: convênios com regra de desconto e forma de cobrança da empresa. */
export function TelaConvenios() {
  const usuario = useUsuario();
  const podeEditar = perfilPode(usuario.perfil, ['FARMACEUTICO', 'FINANCEIRO']);
  const convenios = useCarregar(() => chamar(rotasAtendimento.listarConvenios));
  const [editando, setEditando] = useState<Convenio | 'novo' | null>(null);

  return (
    <>
      {podeEditar && (
        <div className="atd-barra atd-barra--direita">
          <Botao variante="escuro" onClick={() => setEditando('novo')}>
            Novo convênio
          </Botao>
        </div>
      )}
      <Cartao>
        {!convenios.dados ? (
          <Carregando />
        ) : (
          <Tabela
            legenda="Convênios"
            linhas={convenios.dados}
            chaveLinha={(c) => c.id}
            vazio="Nenhum convênio cadastrado."
            colunas={[
              {
                chave: 'nome',
                titulo: 'Empresa',
                valorOrdenacao: (c) => c.nome,
                render: (c) => <span className="atd-nome">{c.nome}</span>,
              },
              {
                chave: 'cnpj',
                titulo: 'CNPJ',
                render: (c) => <span className="mono">{formatarCnpj(c.cnpj)}</span>,
              },
              {
                chave: 'desconto',
                titulo: 'Desconto',
                alinhar: 'direita',
                render: (c) => formatarPercentualBp(c.percentualDescontoBp),
              },
              {
                chave: 'cobranca',
                titulo: 'Cobrança',
                render: (c) => `Fecha dia ${c.diaFechamento} · paga em ${c.diasParaPagamento} dias`,
              },
              {
                chave: 'ativo',
                titulo: 'Situação',
                render: (c) => (
                  <Etiqueta situacao={c.ativo ? 'ok' : 'neutro'}>
                    {c.ativo ? 'Ativo' : 'Inativo'}
                  </Etiqueta>
                ),
              },
              ...(podeEditar
                ? [
                    {
                      chave: 'acoes',
                      titulo: <span className="somente-leitor">Ações</span>,
                      alinhar: 'direita' as const,
                      render: (c: Convenio) => (
                        <Botao tamanho="pequeno" variante="fantasma" onClick={() => setEditando(c)}>
                          Editar
                        </Botao>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Cartao>
      <FormConvenio
        alvo={editando}
        aoFechar={() => setEditando(null)}
        aoSalvar={() => {
          setEditando(null);
          void convenios.recarregar();
        }}
      />
    </>
  );
}

function FormConvenio({
  alvo,
  aoFechar,
  aoSalvar,
}: {
  alvo: Convenio | 'novo' | null;
  aoFechar: () => void;
  aoSalvar: () => void;
}) {
  const { avisar } = useAviso();
  const [nome, setNome] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [percentual, setPercentual] = useState('10');
  const [diaFechamento, setDiaFechamento] = useState('25');
  const [diasPagamento, setDiasPagamento] = useState('10');
  const [ativo, setAtivo] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    const c = alvo && alvo !== 'novo' ? alvo : null;
    setNome(c?.nome ?? '');
    setCnpj(c ? formatarCnpj(c.cnpj) : '');
    setPercentual(c ? String(c.percentualDescontoBp / 100).replace('.', ',') : '10');
    setDiaFechamento(String(c?.diaFechamento ?? 25));
    setDiasPagamento(String(c?.diasParaPagamento ?? 10));
    setAtivo(c?.ativo ?? true);
    setErro(null);
  }, [alvo]);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!cnpjValido(cnpj)) return setErro('CNPJ inválido');
    const percentualBp = Math.round(Number(percentual.replace(',', '.')) * 100);
    if (!Number.isFinite(percentualBp) || percentualBp < 0 || percentualBp > 10000) {
      return setErro('Percentual de desconto inválido');
    }
    const corpo = {
      nome: nome.trim(),
      cnpj,
      percentualDescontoBp: percentualBp,
      diaFechamento: Number(diaFechamento),
      diasParaPagamento: Number(diasPagamento),
      ativo,
    };
    setSalvando(true);
    try {
      if (alvo === 'novo') await chamar(rotasAtendimento.criarConvenio, { corpo });
      else if (alvo)
        await chamar(rotasAtendimento.atualizarConvenio, { params: { id: alvo.id }, corpo });
      avisar('Convênio salvo');
      aoSalvar();
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal
      aberto={alvo !== null}
      titulo={alvo === 'novo' ? 'Novo convênio' : 'Editar convênio'}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao variante="primario" type="submit" form="form-convenio" carregando={salvando}>
            Salvar
          </Botao>
        </>
      }
    >
      <form id="form-convenio" onSubmit={salvar} className="atd-form">
        <CampoTexto
          rotulo="Empresa conveniada"
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          required
        />
        <div className="atd-grade-2">
          <CampoTexto rotulo="CNPJ" value={cnpj} onChange={(e) => setCnpj(e.target.value)} />
          <CampoTexto
            rotulo="Desconto (%)"
            inputMode="decimal"
            value={percentual}
            onChange={(e) => setPercentual(e.target.value)}
          />
          <CampoTexto
            rotulo="Dia de fechamento da fatura"
            type="number"
            min={1}
            max={28}
            value={diaFechamento}
            onChange={(e) => setDiaFechamento(e.target.value)}
          />
          <CampoTexto
            rotulo="Prazo de pagamento (dias)"
            type="number"
            min={0}
            value={diasPagamento}
            onChange={(e) => setDiasPagamento(e.target.value)}
          />
        </div>
        <label className="atd-consentimento">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
          <span>Convênio ativo (aplica o desconto nas vendas)</span>
        </label>
        {erro && (
          <p className="campo__erro" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Modal>
  );
}
