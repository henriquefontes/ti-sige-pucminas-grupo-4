import { useState, type FormEvent } from 'react';
import {
  FORMAS_PAGAMENTO,
  ROTULOS_FORMA_PAGAMENTO,
  reaisParaCentavos,
  rotasFinanceiro,
  type CaixaDiario,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarDataHora, formatarMoeda } from '../../core/formatos';
import {
  Botao,
  CabecalhoPagina,
  CampoTexto,
  Carregando,
  Cartao,
  Tabela,
  useAviso,
} from '../../core/ui';
import { useCarregar } from './comum';

/** RF-FIN-08: abertura com valor inicial, totais por forma de pagamento, fechamento e histórico. */
export function TelaCaixa() {
  const { avisar } = useAviso();
  const atual = useCarregar(() => chamar(rotasFinanceiro.caixaAtual));
  const historico = useCarregar(() => chamar(rotasFinanceiro.historicoCaixa));
  const [valor, setValor] = useState('');
  const [observacao, setObservacao] = useState('');
  const [salvando, setSalvando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    let centavos: number;
    try {
      centavos = reaisParaCentavos(valor || '0');
    } catch {
      return avisar('Valor inválido', 'erro');
    }
    setSalvando(true);
    try {
      if (atual.dados) {
        const fechado = await chamar(rotasFinanceiro.fecharCaixa, {
          corpo: { valorFechamentoCentavos: centavos, observacao: observacao || undefined },
        });
        const dif = fechado.diferencaCentavos ?? 0;
        avisar(
          dif === 0
            ? 'Caixa fechado sem diferença'
            : `Caixa fechado · diferença de ${formatarMoeda(dif)}`,
          dif === 0 ? 'sucesso' : 'atencao',
        );
      } else {
        await chamar(rotasFinanceiro.abrirCaixa, { corpo: { valorAberturaCentavos: centavos } });
        avisar('Caixa aberto');
      }
      setValor('');
      setObservacao('');
      await Promise.all([atual.recarregar(), historico.recarregar()]);
    } catch (falha) {
      avisar(mensagemDeErro(falha), 'erro');
    } finally {
      setSalvando(false);
    }
  };

  const caixa = atual.dados;
  return (
    <>
      <CabecalhoPagina trilha="Financeiro" titulo="Caixa diário" />
      {atual.carregando && !caixa && atual.dados === null && !atual.erro ? (
        <Carregando />
      ) : (
        <div className="fin-caixa">
          <Cartao
            titulo={caixa ? `Caixa aberto em ${formatarDataHora(caixa.abertoEm)}` : 'Caixa fechado'}
          >
            {caixa ? (
              <TotaisCaixa caixa={caixa} />
            ) : (
              <p className="fin-totais texto-suave">
                Abra o caixa com o valor inicial da gaveta para começar o dia. As vendas do seu
                usuário são somadas por forma de pagamento até o fechamento.
              </p>
            )}
          </Cartao>
          <Cartao comPadding>
            <form className="fin-form" onSubmit={enviar}>
              <CampoTexto
                rotulo={caixa ? 'Dinheiro contado na gaveta (R$)' : 'Valor de abertura (R$)'}
                inputMode="decimal"
                placeholder="0,00"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
              />
              {caixa && (
                <CampoTexto
                  rotulo="Observação"
                  value={observacao}
                  onChange={(e) => setObservacao(e.target.value)}
                />
              )}
              <Botao
                variante={caixa ? 'escuro' : 'primario'}
                type="submit"
                carregando={salvando}
                bloco
              >
                {caixa ? 'Fechar caixa' : 'Abrir caixa'}
              </Botao>
            </form>
          </Cartao>
        </div>
      )}

      <div className="fin-secao">
        <Cartao titulo="Histórico de caixas">
          <Tabela
            legenda="Histórico de caixas"
            linhas={historico.dados ?? []}
            chaveLinha={(c) => c.id}
            vazio="Nenhum caixa registrado."
            colunas={[
              { chave: 'operadorNome', titulo: 'Operador' },
              {
                chave: 'abertoEm',
                titulo: 'Abertura',
                render: (c) => formatarDataHora(c.abertoEm),
              },
              {
                chave: 'fechadoEm',
                titulo: 'Fechamento',
                render: (c) => (c.fechadoEm ? formatarDataHora(c.fechadoEm) : 'Aberto'),
              },
              {
                chave: 'vendas',
                titulo: 'Vendas',
                alinhar: 'direita',
                render: (c) => formatarMoeda(c.totalVendasCentavos),
              },
              {
                chave: 'diferenca',
                titulo: 'Diferença',
                alinhar: 'direita',
                render: (c) =>
                  c.diferencaCentavos === null ? (
                    '—'
                  ) : (
                    <span
                      className={
                        c.diferencaCentavos < 0
                          ? 'tom-critico'
                          : c.diferencaCentavos > 0
                            ? 'tom-atencao'
                            : ''
                      }
                    >
                      {formatarMoeda(c.diferencaCentavos)}
                    </span>
                  ),
              },
            ]}
          />
        </Cartao>
      </div>
    </>
  );
}

function TotaisCaixa({ caixa }: { caixa: CaixaDiario }) {
  return (
    <div className="fin-totais">
      <div className="fin-linha">
        <span>Abertura</span>
        <span>{formatarMoeda(caixa.valorAberturaCentavos)}</span>
      </div>
      {FORMAS_PAGAMENTO.map((f) => (
        <div key={f} className="fin-linha">
          <span>{ROTULOS_FORMA_PAGAMENTO[f]}</span>
          <span aria-label={`Total em ${ROTULOS_FORMA_PAGAMENTO[f]}`}>
            {formatarMoeda(caixa.totaisPorForma[f])}
          </span>
        </div>
      ))}
      <div className="fin-linha">
        <strong>Total de vendas</strong>
        <strong>{formatarMoeda(caixa.totalVendasCentavos)}</strong>
      </div>
      <div className="fin-linha">
        <span>Esperado em dinheiro na gaveta</span>
        <strong>{formatarMoeda(caixa.esperadoEmDinheiroCentavos)}</strong>
      </div>
    </div>
  );
}
