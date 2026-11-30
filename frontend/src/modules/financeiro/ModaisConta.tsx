import { useEffect, useState, type FormEvent } from 'react';
import {
  FORMAS_PAGAMENTO_CONTA,
  ROTULOS_FORMA_PAGAMENTO_CONTA,
  hojeNaLoja,
  reaisParaCentavos,
  rotasFinanceiro,
  type FormaPagamentoConta,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarMoeda } from '../../core/formatos';
import { Botao, CampoTexto, Modal, Selecao, useAviso } from '../../core/ui';

export type TipoConta = 'pagar' | 'receber';

/** RF-FIN-01 e RF-FIN-03: nova conta manual. */
export function ModalNovaConta({
  tipo,
  aoFechar,
  aoSalvar,
}: {
  tipo: TipoConta | null;
  aoFechar: () => void;
  aoSalvar: () => void;
}) {
  const { avisar } = useAviso();
  const [pessoa, setPessoa] = useState('');
  const [descricao, setDescricao] = useState('');
  const [vencimento, setVencimento] = useState(hojeNaLoja());
  const [valor, setValor] = useState('');
  const [forma, setForma] = useState<FormaPagamentoConta | ''>('BOLETO');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setPessoa('');
    setDescricao('');
    setVencimento(hojeNaLoja());
    setValor('');
    setForma('BOLETO');
    setErro(null);
  }, [tipo]);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    let valorCentavos: number;
    try {
      // RNF-FIN-01: o valor digitado vira centavos inteiros antes de ir para a API.
      valorCentavos = reaisParaCentavos(valor);
    } catch {
      return setErro('Valor inválido');
    }
    if (valorCentavos <= 0) return setErro('O valor deve ser maior que zero');
    setSalvando(true);
    try {
      if (tipo === 'pagar') {
        if (!forma) throw new Error('Informe a forma de pagamento');
        await chamar(rotasFinanceiro.criarContaPagar, {
          corpo: { credor: pessoa, descricao, vencimento, valorCentavos, formaPagamento: forma },
        });
      } else {
        await chamar(rotasFinanceiro.criarContaReceber, {
          corpo: { pagador: pessoa, descricao, vencimento, valorCentavos },
        });
      }
      avisar('Conta registrada');
      aoSalvar();
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal
      aberto={tipo !== null}
      titulo={tipo === 'pagar' ? 'Nova conta a pagar' : 'Nova conta a receber'}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao variante="primario" type="submit" form="form-conta" carregando={salvando}>
            Registrar
          </Botao>
        </>
      }
    >
      <form id="form-conta" className="fin-form" onSubmit={salvar}>
        <CampoTexto
          rotulo={tipo === 'pagar' ? 'Credor' : 'Pagador'}
          value={pessoa}
          onChange={(e) => setPessoa(e.target.value)}
        />
        <CampoTexto
          rotulo="Descrição"
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
        />
        <div className="fin-grade-2">
          <CampoTexto
            rotulo="Vencimento"
            type="date"
            value={vencimento}
            onChange={(e) => setVencimento(e.target.value)}
          />
          <CampoTexto
            rotulo="Valor (R$)"
            inputMode="decimal"
            placeholder="0,00"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
          />
          {tipo === 'pagar' && (
            <Selecao
              rotulo="Forma de pagamento"
              value={forma}
              onChange={(e) => setForma(e.target.value as FormaPagamentoConta)}
              opcoes={FORMAS_PAGAMENTO_CONTA.map((f) => ({
                valor: f,
                rotulo: ROTULOS_FORMA_PAGAMENTO_CONTA[f],
              }))}
            />
          )}
        </div>
        {erro && (
          <p className="campo__erro" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Modal>
  );
}

export interface AlvoOperacao {
  tipo: TipoConta;
  operacao: 'baixa' | 'estorno';
  id: number;
  descricao: string;
  valorCentavos: number;
}

/** RF-FIN-05 (baixa) e RNF-FIN-02 (estorno, com motivo). */
export function ModalOperacao({
  alvo,
  aoFechar,
  aoConcluir,
}: {
  alvo: AlvoOperacao | null;
  aoFechar: () => void;
  aoConcluir: () => void;
}) {
  const { avisar } = useAviso();
  const [data, setData] = useState(hojeNaLoja());
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setData(hojeNaLoja());
    setMotivo('');
    setErro(null);
  }, [alvo]);

  const confirmar = async (e: FormEvent) => {
    e.preventDefault();
    if (!alvo) return;
    if (alvo.operacao === 'estorno' && motivo.trim().length < 3)
      return setErro('Informe o motivo do estorno');
    setSalvando(true);
    try {
      const params = { id: alvo.id };
      if (alvo.tipo === 'pagar' && alvo.operacao === 'baixa') {
        await chamar(rotasFinanceiro.baixarContaPagar, { params, corpo: { data } });
      } else if (alvo.tipo === 'pagar') {
        await chamar(rotasFinanceiro.estornarContaPagar, { params, corpo: { motivo } });
      } else if (alvo.operacao === 'baixa') {
        await chamar(rotasFinanceiro.baixarContaReceber, { params, corpo: { data } });
      } else {
        await chamar(rotasFinanceiro.estornarContaReceber, { params, corpo: { motivo } });
      }
      avisar(alvo.operacao === 'baixa' ? 'Baixa registrada no caixa' : 'Lançamento estornado');
      aoConcluir();
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setSalvando(false);
    }
  };

  const titulo =
    alvo?.operacao === 'estorno'
      ? 'Estornar lançamento'
      : alvo?.tipo === 'pagar'
        ? 'Registrar pagamento'
        : 'Registrar recebimento';

  return (
    <Modal
      aberto={alvo !== null}
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="fantasma" onClick={aoFechar}>
            Voltar
          </Botao>
          <Botao
            variante={alvo?.operacao === 'estorno' ? 'perigo' : 'primario'}
            type="submit"
            form="form-operacao"
            carregando={salvando}
          >
            Confirmar
          </Botao>
        </>
      }
    >
      {alvo && (
        <form id="form-operacao" className="fin-form" onSubmit={confirmar}>
          <p>
            <strong>{alvo.descricao}</strong>
            <span className="fin-sub">{formatarMoeda(alvo.valorCentavos)}</span>
          </p>
          {alvo.operacao === 'baixa' ? (
            <CampoTexto
              rotulo="Data"
              type="date"
              max={hojeNaLoja()}
              value={data}
              onChange={(e) => setData(e.target.value)}
            />
          ) : (
            <>
              <p className="texto-suave">
                O lançamento não é apagado: o estorno cria um movimento inverso no caixa (se já
                houve baixa) e a conta passa a constar como estornada.
              </p>
              <CampoTexto
                rotulo="Motivo"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
              />
            </>
          )}
          {erro && (
            <p className="campo__erro" role="alert">
              {erro}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}
