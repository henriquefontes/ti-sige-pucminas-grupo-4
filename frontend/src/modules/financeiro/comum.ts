import { useCallback, useEffect, useState } from 'react';
import type { SituacaoPrazo } from '@vitalis/shared';
import { mensagemDeErro } from '../../core/api';
import type { SituacaoEtiqueta } from '../../core/ui';

/** Carrega dados da API e expõe estado de carregamento, erro e recarga. */
export function useCarregar<T>(carregar: () => Promise<T>, dependencias: unknown[] = []) {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const executar = useCallback(carregar, dependencias);

  const recarregar = useCallback(async () => {
    setCarregando(true);
    try {
      setDados(await executar());
      setErro(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregando(false);
    }
  }, [executar]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  return { dados, erro, carregando, recarregar };
}

/** RF-FIN-06: etiqueta da conta conforme o status e o prazo. */
export function etiquetaConta(
  status: string,
  situacaoPrazo: SituacaoPrazo | null,
): { texto: string; tom: SituacaoEtiqueta } {
  if (status === 'PAGA') return { texto: 'Pago', tom: 'ok' };
  if (status === 'RECEBIDA') return { texto: 'Recebido', tom: 'ok' };
  if (status === 'ESTORNADA') return { texto: 'Estornada', tom: 'neutro' };
  if (situacaoPrazo === 'VENCIDA') return { texto: 'Atrasado', tom: 'critico' };
  if (situacaoPrazo === 'VENCE_EM_BREVE') return { texto: 'Vence em breve', tom: 'atencao' };
  return { texto: 'Em aberto', tom: 'neutro' };
}

/** "R$ 25,4k" para os rótulos do gráfico. */
export function formatarMilhar(centavos: number): string {
  const reais = centavos / 100;
  if (Math.abs(reais) >= 1000) {
    return `R$ ${(reais / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`;
  }
  return `R$ ${reais.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
}
