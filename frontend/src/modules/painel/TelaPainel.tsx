import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  rotasPainel,
  type PendenciaPainel,
  type ResumoPainel,
  type SerieVendasPainel,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarMoeda } from '../../core/formatos';
import { Abas, Carregando, Cartao, CartaoIndicador, GradeIndicadores } from '../../core/ui';

/** Carrega dados da API com estado de carregamento e erro. */
function useCarregar<T>(carregar: () => Promise<T>, chave: unknown = null) {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const executar = useCallback(carregar, [chave]);
  useEffect(() => {
    let ativo = true;
    executar()
      .then((d) => ativo && (setDados(d), setErro(null)))
      .catch((e) => ativo && setErro(mensagemDeErro(e)));
    return () => {
      ativo = false;
    };
  }, [executar]);
  return { dados, erro };
}

const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const NOMES_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaDaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

/** "5,9k" para os rótulos das barras. */
export function formatarCurto(centavos: number): string {
  const reais = centavos / 100;
  if (reais >= 1000) {
    return `${(reais / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`;
  }
  return reais.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
}

/** Painel inicial: RF-PAI-01 a 04. Cada perfil recebe só os blocos que pode ver. */
export function TelaPainel() {
  const [dias, setDias] = useState<'7' | '30'>('7');
  const resumo = useCarregar(() => chamar(rotasPainel.resumo));
  const serie = useCarregar(
    () => chamar(rotasPainel.vendas, { query: { dias: Number(dias) } }),
    dias,
  );
  const pendencias = useCarregar(() => chamar(rotasPainel.pendencias));

  return (
    <div className="pai-tela">
      {resumo.erro && <p className="tom-critico">{resumo.erro}</p>}
      {resumo.dados ? <Indicadores resumo={resumo.dados} /> : !resumo.erro && <Carregando />}

      <div className="pai-linha">
        <Cartao
          comPadding
          titulo={`Vendas · últimos ${dias} dias`}
          extra={
            <div className="pai-grafico__extra">
              {serie.dados && (
                <span className="mono pai-total">{formatarMoeda(serie.dados.totalCentavos)}</span>
              )}
              <Abas
                abas={[
                  { id: '7', rotulo: '7 dias' },
                  { id: '30', rotulo: '30 dias' },
                ]}
                ativa={dias}
                aoMudar={setDias}
                rotuloAcessivel="Período do gráfico"
              />
            </div>
          }
        >
          {serie.erro && <p className="tom-critico">{serie.erro}</p>}
          {serie.dados ? <GraficoVendas serie={serie.dados} /> : !serie.erro && <Carregando />}
        </Cartao>

        <Cartao comPadding titulo="Pendências">
          {pendencias.erro && <p className="tom-critico">{pendencias.erro}</p>}
          {pendencias.dados ? (
            <ListaPendencias pendencias={pendencias.dados} />
          ) : (
            !pendencias.erro && <Carregando />
          )}
        </Cartao>
      </div>
    </div>
  );
}

// RF-PAI-01: indicadores do dia; blocos nulos não aparecem (RF-PAI-04).
function Indicadores({ resumo }: { resumo: ResumoPainel }) {
  const { vendas, lotesVencendo, contasPagarSemana } = resumo;
  const variacao = vendas?.variacaoPercentual;
  const diaAnterior = NOMES_DIA[diaDaSemana(resumo.data)];
  return (
    <GradeIndicadores>
      {vendas && (
        <CartaoIndicador
          rotulo="Vendas hoje"
          valor={formatarMoeda(vendas.totalCentavos)}
          nota={
            variacao == null
              ? `Sem vendas na ${diaAnterior} anterior`
              : `${variacao > 0 ? '+' : ''}${variacao.toLocaleString('pt-BR')}% vs. ${diaAnterior} anterior`
          }
          tomNota={variacao == null ? 'normal' : variacao >= 0 ? 'ok' : 'critico'}
        />
      )}
      {vendas && (
        <CartaoIndicador
          rotulo="Ticket médio"
          valor={formatarMoeda(vendas.ticketMedioCentavos)}
          nota={`${vendas.quantidadeVendas} ${vendas.quantidadeVendas === 1 ? 'atendimento' : 'atendimentos'}`}
        />
      )}
      {lotesVencendo && (
        <CartaoIndicador
          rotulo={`Lotes a vencer (${lotesVencendo.dias} dias)`}
          valor={lotesVencendo.quantidadeLotes}
          nota={`${formatarMoeda(lotesVencendo.custoCentavos)} em custo`}
          tomNota={lotesVencendo.quantidadeLotes > 0 ? 'atencao' : 'normal'}
        />
      )}
      {contasPagarSemana && (
        <CartaoIndicador
          rotulo="A pagar nos próximos 7 dias"
          valor={formatarMoeda(contasPagarSemana.totalCentavos)}
          nota={
            contasPagarSemana.atrasadas > 0
              ? `${contasPagarSemana.atrasadas} ${contasPagarSemana.atrasadas === 1 ? 'conta atrasada' : 'contas atrasadas'}`
              : 'Nenhuma conta atrasada'
          }
          tomNota={contasPagarSemana.atrasadas > 0 ? 'critico' : 'ok'}
        />
      )}
    </GradeIndicadores>
  );
}

// RF-PAI-02: uma barra por dia; o dia de hoje em destaque.
export function GraficoVendas({ serie }: { serie: SerieVendasPainel }) {
  const maximo = Math.max(1, ...serie.pontos.map((p) => p.totalCentavos));
  const curto = serie.pontos.length <= 7;
  return (
    <div
      className={`pai-barras ${curto ? '' : 'pai-barras--denso'}`}
      role="list"
      aria-label={`Vendas por dia nos últimos ${serie.dias} dias`}
    >
      {serie.pontos.map((p, i) => {
        const hoje = i === serie.pontos.length - 1;
        const rotulo = curto ? DIAS_SEMANA[diaDaSemana(p.data)] : p.data.slice(8, 10);
        return (
          <div
            key={p.data}
            className="pai-dia"
            role="listitem"
            aria-label={`${p.data.split('-').reverse().join('/')}: ${formatarMoeda(p.totalCentavos)} em ${p.quantidadeVendas} vendas`}
          >
            {curto && <span className="pai-dia__valor mono">{formatarCurto(p.totalCentavos)}</span>}
            <div
              className={`pai-dia__barra ${hoje ? 'pai-dia__barra--hoje' : ''}`}
              style={{ height: `${Math.round((p.totalCentavos / maximo) * 100)}%` }}
            />
            <span className="pai-dia__rotulo">{curto || i % 5 === 4 || hoje ? rotulo : ''}</span>
          </div>
        );
      })}
    </div>
  );
}

// RF-PAI-03: cada pendência leva à tela que a resolve.
export function ListaPendencias({ pendencias }: { pendencias: PendenciaPainel[] }) {
  if (pendencias.length === 0) {
    return (
      <div className="estado-vazio" role="status">
        <span className="estado-vazio__titulo">Nenhuma pendência</span>
        <span className="estado-vazio__texto">Tudo em dia por aqui.</span>
      </div>
    );
  }
  return (
    <ul className="pai-pendencias" aria-label="Pendências">
      {pendencias.map((p) => (
        <li key={p.tipo} className="pai-pendencia">
          <span className={`pai-ponto pai-ponto--${p.gravidade === 'ALTA' ? 'alta' : 'media'}`} />
          <div>
            <Link to={p.caminho} className="pai-pendencia__titulo">
              {p.titulo}
            </Link>
            <span className="pai-pendencia__detalhe">{p.detalhe}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
