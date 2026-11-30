import { useEffect, useState } from 'react';
import {
  ROTULOS_FORMA_PAGAMENTO,
  rotasVendas,
  type DocumentoFiscalSimulado,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarDataHora, formatarMoeda } from '../../core/formatos';
import { Botao, Carregando, Etiqueta, Modal } from '../../core/ui';

/** RF-VEN-08 (simulado): cupom em tela, sem integração com a SEFAZ. */
export function ModalCupom({
  vendaId,
  aoFechar,
}: {
  vendaId: number | null;
  aoFechar: () => void;
}) {
  const [cupom, setCupom] = useState<DocumentoFiscalSimulado | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setCupom(null);
    setErro(null);
    if (vendaId === null) return;
    chamar(rotasVendas.documentoFiscal, { params: { id: vendaId } })
      .then(setCupom)
      .catch((e) => setErro(mensagemDeErro(e)));
  }, [vendaId]);

  return (
    <Modal
      aberto={vendaId !== null}
      titulo="Cupom fiscal (simulado)"
      aoFechar={aoFechar}
      rodape={
        <Botao variante="primario" onClick={aoFechar}>
          Fechar
        </Botao>
      }
    >
      {erro ? (
        <p className="ven-erro">{erro}</p>
      ) : !cupom ? (
        <Carregando />
      ) : (
        <div className="ven-cupom">
          <strong>{cupom.nomeLoja}</strong>
          <span>
            NFC-e nº {cupom.numero} · série {cupom.serie} · {formatarDataHora(cupom.emitidoEm)}
          </span>
          <span>Operador: {cupom.operadorNome}</span>
          {cupom.consumidorCpfMascarado && (
            <span>Consumidor: CPF {cupom.consumidorCpfMascarado}</span>
          )}
          {cupom.status === 'CANCELADA' && <Etiqueta situacao="critico">Venda cancelada</Etiqueta>}
          <hr />
          {cupom.itens.map((item, i) => (
            <div
              key={i}
              className={`ven-cupom__linha ${item.cancelado ? 'ven-cupom__cancelado' : ''}`}
            >
              <span>
                {item.quantidade}× {item.descricao} ({formatarMoeda(item.precoUnitarioCentavos)})
              </span>
              <span>{formatarMoeda(item.subtotalCentavos)}</span>
            </div>
          ))}
          <hr />
          <div className="ven-cupom__linha">
            <span>Subtotal</span>
            <span>{formatarMoeda(cupom.subtotalCentavos)}</span>
          </div>
          {cupom.descontoCentavos > 0 && (
            <div className="ven-cupom__linha">
              <span>Desconto</span>
              <span>− {formatarMoeda(cupom.descontoCentavos)}</span>
            </div>
          )}
          <div className="ven-cupom__linha">
            <strong>Total</strong>
            <strong>{formatarMoeda(cupom.totalCentavos)}</strong>
          </div>
          <span>Pagamento: {ROTULOS_FORMA_PAGAMENTO[cupom.formaPagamento]}</span>
          <span className="texto-suave">Chave de acesso (fictícia):</span>
          <span style={{ wordBreak: 'break-all' }}>{cupom.chave.replace(/(\d{4})/g, '$1 ')}</span>
          <span className="texto-suave">Documento simulado, sem valor fiscal.</span>
        </div>
      )}
    </Modal>
  );
}
