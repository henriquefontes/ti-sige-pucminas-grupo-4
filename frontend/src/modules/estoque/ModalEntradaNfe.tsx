import { useRef, useState, type FormEvent } from 'react';
import { rotasEstoque, type NotaEntrada } from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarData, formatarMesAno, formatarMoeda, formatarCnpj } from '../../core/formatos';
import { Botao, Modal, Tabela, useAviso } from '../../core/ui';

interface Props {
  aberto: boolean;
  aoFechar: () => void;
  aoImportar: (nota: NotaEntrada) => void;
}

/** RF-EST-01: envio do XML da NF-e e resumo do que foi importado. */
export function ModalEntradaNfe({ aberto, aoFechar, aoImportar }: Props) {
  const { avisar } = useAviso();
  const campoArquivo = useRef<HTMLInputElement>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [nota, setNota] = useState<NotaEntrada | null>(null);

  const fechar = () => {
    setArquivo(null);
    setErro(null);
    setNota(null);
    aoFechar();
  };

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!arquivo) {
      setErro('Escolha o arquivo XML da nota');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const importada = await chamar(rotasEstoque.registrarEntradaNfe, {
        arquivo,
        nomeArquivo: arquivo.name,
      });
      setNota(importada);
      avisar(`NF-e ${importada.numero} importada`);
      aoImportar(importada);
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal
      aberto={aberto}
      titulo={nota ? `NF-e ${nota.numero} importada` : 'Registrar entrada (NF-e)'}
      aoFechar={fechar}
      largo
      rodape={
        nota ? (
          <Botao variante="primario" onClick={fechar}>
            Concluir
          </Botao>
        ) : (
          <>
            <Botao variante="fantasma" onClick={fechar}>
              Cancelar
            </Botao>
            <Botao variante="primario" type="submit" form="form-nfe" carregando={enviando}>
              Importar nota
            </Botao>
          </>
        )
      }
    >
      {nota ? (
        <div className="est-resumo">
          <div className="est-grade-2">
            <div>
              <span className="est-sub">Fornecedor</span>
              <strong>{nota.fornecedor.nome}</strong>
              <span className="est-sub">CNPJ {formatarCnpj(nota.fornecedor.cnpj)}</span>
            </div>
            <div>
              <span className="est-sub">Emissão · valor total</span>
              <strong>
                {formatarData(nota.emissao)} · {formatarMoeda(nota.valorTotalCentavos)}
              </strong>
              <span className="est-sub">Série {nota.serie}</span>
            </div>
          </div>
          <Tabela
            legenda="Itens importados"
            linhas={nota.itens}
            chaveLinha={(i) => i.loteId}
            colunas={[
              { chave: 'produtoNome', titulo: 'Produto' },
              {
                chave: 'lote',
                titulo: 'Lote',
                render: (i) => <span className="mono">{i.loteNumero}</span>,
              },
              { chave: 'validade', titulo: 'Validade', render: (i) => formatarMesAno(i.validade) },
              { chave: 'quantidade', titulo: 'Qtd.', alinhar: 'direita' },
              {
                chave: 'custo',
                titulo: 'Custo un.',
                alinhar: 'direita',
                render: (i) => formatarMoeda(i.custoUnitarioCentavos),
              },
            ]}
          />
          <Tabela
            legenda="Duplicatas"
            linhas={nota.duplicatas}
            chaveLinha={(d) => d.numero}
            vazio="Nota sem duplicatas (pagamento à vista)."
            colunas={[
              { chave: 'numero', titulo: 'Duplicata' },
              {
                chave: 'vencimento',
                titulo: 'Vencimento',
                render: (d) => formatarData(d.vencimento),
              },
              {
                chave: 'valor',
                titulo: 'Valor',
                alinhar: 'direita',
                render: (d) => formatarMoeda(d.valorCentavos),
              },
            ]}
          />
        </div>
      ) : (
        <form id="form-nfe" onSubmit={enviar} className="est-resumo">
          <p className="texto-suave">
            Envie o XML da nota do fornecedor. Os lotes, validades e quantidades são lidos do grupo
            de rastreabilidade, e as duplicatas viram contas a pagar.
          </p>
          <div className="campo">
            <label htmlFor="arquivo-nfe">Arquivo XML</label>
            <input
              ref={campoArquivo}
              id="arquivo-nfe"
              type="file"
              accept=".xml,text/xml,application/xml"
              className="campo__controle"
              onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
            />
          </div>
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
