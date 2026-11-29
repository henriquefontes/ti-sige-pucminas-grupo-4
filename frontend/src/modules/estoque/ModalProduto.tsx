import { useEffect, useState, type FormEvent } from 'react';
import {
  CLASSES_PRODUTO,
  LISTAS_PORTARIA_344,
  ROTULOS_CLASSE_PRODUTO,
  ROTULOS_TIPO_CONTROLE,
  TIPOS_CONTROLE,
  reaisParaCentavos,
  rotasEstoque,
  type ClasseProduto,
  type ListaPortaria344,
  type ProdutoEstoque,
  type TipoControle,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { Botao, CampoTexto, Modal, Selecao, useAviso } from '../../core/ui';

interface Props {
  produto: ProdutoEstoque | null;
  aoFechar: () => void;
  aoSalvar: () => void;
}

/** RF-EST-03: classificação do produto (classe, controle e lista da Portaria 344) e mínimo. */
export function ModalProduto({ produto, aoFechar, aoSalvar }: Props) {
  const { avisar } = useAviso();
  const [classe, setClasse] = useState<ClasseProduto>('GENERICO');
  const [tipoControle, setTipoControle] = useState<TipoControle>('NENHUM');
  const [lista, setLista] = useState<string>('');
  const [minimo, setMinimo] = useState('0');
  const [preco, setPreco] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!produto) return;
    setClasse(produto.classe);
    setTipoControle(produto.tipoControle);
    setLista(produto.listaPortaria344 ?? '');
    setMinimo(String(produto.estoqueMinimo));
    setPreco((produto.precoVendaCentavos / 100).toFixed(2).replace('.', ','));
    setErro(null);
  }, [produto]);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!produto) return;
    if (tipoControle === 'CONTROLADO' && !lista) {
      setErro('Informe a lista da Portaria 344');
      return;
    }
    setSalvando(true);
    try {
      await chamar(rotasEstoque.atualizarProduto, {
        params: { id: produto.id },
        corpo: {
          classe,
          tipoControle,
          listaPortaria344: tipoControle === 'CONTROLADO' ? (lista as ListaPortaria344) : null,
          estoqueMinimo: Number(minimo),
          precoVendaCentavos: reaisParaCentavos(preco),
        },
      });
      avisar('Produto atualizado');
      aoSalvar();
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal
      aberto={produto !== null}
      titulo={produto ? `Classificação · ${produto.nome}` : ''}
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao variante="primario" type="submit" form="form-produto" carregando={salvando}>
            Salvar
          </Botao>
        </>
      }
    >
      <form id="form-produto" onSubmit={salvar} className="est-resumo">
        <div className="est-grade-2">
          <Selecao
            rotulo="Classe"
            value={classe}
            onChange={(e) => setClasse(e.target.value as ClasseProduto)}
            opcoes={CLASSES_PRODUTO.map((c) => ({ valor: c, rotulo: ROTULOS_CLASSE_PRODUTO[c] }))}
          />
          <Selecao
            rotulo="Controle"
            value={tipoControle}
            onChange={(e) => setTipoControle(e.target.value as TipoControle)}
            opcoes={TIPOS_CONTROLE.map((t) => ({ valor: t, rotulo: ROTULOS_TIPO_CONTROLE[t] }))}
          />
          {tipoControle === 'CONTROLADO' && (
            <Selecao
              rotulo="Lista da Portaria 344"
              value={lista}
              vazio="Selecione"
              onChange={(e) => setLista(e.target.value)}
              opcoes={LISTAS_PORTARIA_344.map((l) => ({ valor: l, rotulo: l }))}
            />
          )}
          <CampoTexto
            rotulo="Estoque mínimo"
            type="number"
            min={0}
            value={minimo}
            onChange={(e) => setMinimo(e.target.value)}
          />
          <CampoTexto
            rotulo="Preço de venda (R$)"
            inputMode="decimal"
            value={preco}
            onChange={(e) => setPreco(e.target.value)}
          />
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
