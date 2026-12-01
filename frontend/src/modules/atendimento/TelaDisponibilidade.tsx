import { useState } from 'react';
import {
  ROTULOS_CLASSE_PRODUTO,
  rotasAtendimento,
  type ItemDisponibilidade,
} from '@vitalis/shared';
import { chamar } from '../../core/api';
import { formatarMesAno, formatarMoeda } from '../../core/formatos';
import { CampoTexto, Carregando, Cartao, Etiqueta, Tabela } from '../../core/ui';
import { useCarregar, useValorAtrasado } from './comum';

/** RF-ATD-06: saldo do produto por lote e alternativas com o mesmo princípio ativo. */
export function TelaDisponibilidade() {
  const [busca, setBusca] = useState('');
  const termo = useValorAtrasado(busca.trim());
  const resultado = useCarregar<ItemDisponibilidade[]>(
    () =>
      termo.length >= 2
        ? chamar(rotasAtendimento.disponibilidade, { query: { busca: termo } })
        : Promise.resolve([]),
    [termo],
  );

  return (
    <>
      <div className="atd-barra">
        <CampoTexto
          className="atd-barra__busca"
          aria-label="Buscar produto"
          placeholder="Nome, princípio ativo ou código de barras"
          value={busca}
          autoFocus
          onChange={(e) => setBusca(e.target.value)}
        />
      </div>
      {resultado.carregando && termo.length >= 2 ? (
        <Carregando />
      ) : termo.length < 2 ? (
        <p className="texto-suave">Digite ao menos 2 letras para consultar o estoque.</p>
      ) : (resultado.dados ?? []).length === 0 ? (
        <p className="texto-suave">Nenhum produto encontrado.</p>
      ) : (
        <div className="atd-resultado">
          {(resultado.dados ?? []).map((item) => (
            <Cartao key={item.produto.id} className="atd-resultado__item">
              <div className="atd-resultado__cabecalho">
                <div>
                  <span className="atd-nome">{item.produto.nome}</span>
                  <span className="atd-sub">
                    {item.produto.principioAtivo} · {ROTULOS_CLASSE_PRODUTO[item.produto.classe]} ·{' '}
                    {formatarMoeda(item.produto.precoVendaCentavos)}
                  </span>
                </div>
                <Etiqueta situacao={item.saldoTotal > 0 ? 'ok' : 'critico'}>
                  {item.saldoTotal > 0 ? `${item.saldoTotal} em estoque` : 'Sem estoque'}
                </Etiqueta>
              </div>
              {item.lotes.length > 0 && (
                <Tabela
                  legenda={`Lotes de ${item.produto.nome}`}
                  linhas={item.lotes}
                  chaveLinha={(l) => l.numero}
                  colunas={[
                    {
                      chave: 'numero',
                      titulo: 'Lote',
                      render: (l) => <span className="mono">{l.numero}</span>,
                    },
                    {
                      chave: 'validade',
                      titulo: 'Validade',
                      render: (l) => formatarMesAno(l.validade),
                    },
                    { chave: 'quantidade', titulo: 'Qtd.', alinhar: 'direita' },
                  ]}
                />
              )}
              <div className="atd-secao">
                <span className="atd-sub">Alternativas com o mesmo princípio ativo</span>
                {item.alternativas.length === 0 ? (
                  <p className="texto-suave">Nenhuma alternativa com saldo.</p>
                ) : (
                  <Tabela
                    legenda={`Alternativas a ${item.produto.nome}`}
                    linhas={item.alternativas}
                    chaveLinha={(a) => a.id}
                    colunas={[
                      { chave: 'nome', titulo: 'Produto' },
                      {
                        chave: 'classe',
                        titulo: 'Classe',
                        render: (a) => ROTULOS_CLASSE_PRODUTO[a.classe],
                      },
                      {
                        chave: 'preco',
                        titulo: 'Preço',
                        alinhar: 'direita',
                        render: (a) => formatarMoeda(a.precoVendaCentavos),
                      },
                      { chave: 'saldoTotal', titulo: 'Saldo', alinhar: 'direita' },
                    ]}
                  />
                )}
              </div>
            </Cartao>
          ))}
        </div>
      )}
    </>
  );
}
