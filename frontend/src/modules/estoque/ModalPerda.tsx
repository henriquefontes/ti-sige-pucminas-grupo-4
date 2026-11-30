import { useEffect, useState, type FormEvent } from 'react';
import {
  MOTIVOS_PERDA,
  ROTULOS_MOTIVO_PERDA,
  rotasEstoque,
  type LoteEstoque,
  type MotivoPerda,
  type ProdutoEstoque,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarMesAno } from '../../core/formatos';
import { Botao, CampoTexto, Modal, Selecao, useAviso } from '../../core/ui';

interface Props {
  alvo: { produto: ProdutoEstoque; lote: LoteEstoque } | null;
  aoFechar: () => void;
  aoSalvar: () => void;
}

/** RF-EST-05: perda com motivo; o responsável é o usuário logado. */
export function ModalPerda({ alvo, aoFechar, aoSalvar }: Props) {
  const { avisar } = useAviso();
  const [quantidade, setQuantidade] = useState('1');
  const [motivo, setMotivo] = useState<MotivoPerda | ''>('');
  const [observacao, setObservacao] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setQuantidade('1');
    setMotivo(alvo?.lote.situacao === 'VENCIDO' ? 'VENCIMENTO' : '');
    setObservacao('');
    setErro(null);
  }, [alvo]);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!alvo) return;
    const qtd = Number(quantidade);
    if (!motivo) return setErro('Informe o motivo da perda');
    if (!Number.isInteger(qtd) || qtd <= 0) return setErro('Quantidade inválida');
    if (qtd > alvo.lote.quantidade) return setErro(`O lote tem ${alvo.lote.quantidade} unidade(s)`);
    setSalvando(true);
    try {
      await chamar(rotasEstoque.registrarPerda, {
        corpo: {
          loteId: alvo.lote.id,
          quantidade: qtd,
          motivo,
          observacao: observacao || undefined,
        },
      });
      avisar('Perda registrada e lote baixado');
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
      titulo="Registrar perda"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao variante="perigo" type="submit" form="form-perda" carregando={salvando}>
            Registrar perda
          </Botao>
        </>
      }
    >
      {alvo && (
        <form id="form-perda" onSubmit={salvar} className="est-resumo">
          <p>
            <strong>{alvo.produto.nome}</strong>
            <span className="est-sub">
              Lote <span className="mono">{alvo.lote.numero}</span> · validade{' '}
              {formatarMesAno(alvo.lote.validade)} · saldo {alvo.lote.quantidade}
            </span>
          </p>
          <div className="est-grade-2">
            <CampoTexto
              rotulo="Quantidade"
              type="number"
              min={1}
              max={alvo.lote.quantidade}
              value={quantidade}
              onChange={(e) => setQuantidade(e.target.value)}
            />
            <Selecao
              rotulo="Motivo"
              vazio="Selecione"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value as MotivoPerda)}
              opcoes={MOTIVOS_PERDA.map((m) => ({ valor: m, rotulo: ROTULOS_MOTIVO_PERDA[m] }))}
            />
          </div>
          <CampoTexto
            rotulo="Observação"
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
          />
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
