import { useState, type FormEvent } from 'react';
import { cpfValido, rotasAtendimento, type ClienteDetalhe, type Convenio } from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { Botao, CampoTexto, Modal, Selecao, useAviso } from '../../core/ui';

interface Props {
  aberto: boolean;
  convenios: Convenio[];
  aoFechar: () => void;
  aoSalvar: (cliente: ClienteDetalhe) => void;
}

/**
 * RF-ATD-01: cadastro com nome, CPF e telefone. A caixa de consentimento é obrigatória:
 * sem ela o formulário não é enviado (LGPD).
 */
export function FormCliente({ aberto, convenios, aoFechar, aoSalvar }: Props) {
  const { avisar } = useAviso();
  const [nome, setNome] = useState('');
  const [cpf, setCpf] = useState('');
  const [telefone, setTelefone] = useState('');
  const [convenioId, setConvenioId] = useState('');
  const [matricula, setMatricula] = useState('');
  const [consentimento, setConsentimento] = useState(false);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  const limpar = () => {
    setNome('');
    setCpf('');
    setTelefone('');
    setConvenioId('');
    setMatricula('');
    setConsentimento(false);
    setErros({});
  };

  const fechar = () => {
    limpar();
    aoFechar();
  };

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const novos: Record<string, string> = {};
    if (nome.trim().length < 3) novos.nome = 'Informe o nome completo';
    if (!cpfValido(cpf)) novos.cpf = 'CPF inválido';
    if (!consentimento) novos.consentimento = 'É obrigatório registrar o consentimento do cliente';
    setErros(novos);
    if (Object.keys(novos).length > 0) return;

    setSalvando(true);
    try {
      const cliente = await chamar(rotasAtendimento.criarCliente, {
        corpo: {
          nome: nome.trim(),
          cpf,
          telefone: telefone || undefined,
          consentimento: true,
          convenioId: convenioId ? Number(convenioId) : null,
          matriculaConvenio: convenioId ? matricula || null : null,
        },
      });
      avisar('Cliente cadastrado');
      limpar();
      aoSalvar(cliente);
    } catch (falha) {
      setErros({ geral: mensagemDeErro(falha) });
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal
      aberto={aberto}
      titulo="Novo cliente"
      aoFechar={fechar}
      rodape={
        <>
          <Botao variante="fantasma" onClick={fechar}>
            Cancelar
          </Botao>
          <Botao
            variante="primario"
            type="submit"
            form="form-cliente"
            carregando={salvando}
            disabled={!consentimento}
          >
            Cadastrar
          </Botao>
        </>
      }
    >
      <form id="form-cliente" onSubmit={enviar} className="atd-form" noValidate>
        <CampoTexto
          rotulo="Nome completo"
          value={nome}
          erro={erros.nome}
          onChange={(e) => setNome(e.target.value)}
        />
        <div className="atd-grade-2">
          <CampoTexto
            rotulo="CPF"
            inputMode="numeric"
            placeholder="000.000.000-00"
            value={cpf}
            erro={erros.cpf}
            onChange={(e) => setCpf(e.target.value)}
          />
          <CampoTexto
            rotulo="Telefone"
            inputMode="tel"
            placeholder="(31) 99999-9999"
            value={telefone}
            onChange={(e) => setTelefone(e.target.value)}
          />
          <Selecao
            rotulo="Convênio"
            vazio="Sem convênio"
            value={convenioId}
            onChange={(e) => setConvenioId(e.target.value)}
            opcoes={convenios
              .filter((c) => c.ativo)
              .map((c) => ({ valor: String(c.id), rotulo: c.nome }))}
          />
          {convenioId && (
            <CampoTexto
              rotulo="Matrícula no convênio"
              value={matricula}
              onChange={(e) => setMatricula(e.target.value)}
            />
          )}
        </div>
        <label className="atd-consentimento">
          <input
            type="checkbox"
            checked={consentimento}
            onChange={(e) => setConsentimento(e.target.checked)}
          />
          <span>
            O cliente autoriza o uso dos seus dados (nome, CPF e telefone) para cadastro, histórico
            de compras e aplicação de convênio, conforme a LGPD.
          </span>
        </label>
        {erros.consentimento && <span className="campo__erro">{erros.consentimento}</span>}
        {erros.geral && (
          <p className="campo__erro" role="alert">
            {erros.geral}
          </p>
        )}
      </form>
    </Modal>
  );
}
