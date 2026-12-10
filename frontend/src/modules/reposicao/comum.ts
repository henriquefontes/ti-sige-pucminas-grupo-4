import { useCallback, useEffect, useState } from 'react';
import type { SituacaoEtiqueta } from '../../core/ui';
import { mensagemDeErro } from '../../core/api';
import type { StatusContaPagar, StatusPedidoCompra } from '@vitalis/shared';

/** Carrega dados da API e expõe estado de carregamento, erro e recarga. */
export function useCarregar<T>(carregar: () => Promise<T>, dependencias: unknown[] = []) {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const executar = useCallback(carregar, dependencias);

  const recarregar = useCallback(async () => {
    try {
      setDados(await executar());
      setErro(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }, [executar]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  return { dados, erro, recarregar };
}

export const ETIQUETA_PEDIDO: Record<StatusPedidoCompra, { texto: string; tom: SituacaoEtiqueta }> =
  {
    ABERTO: { texto: 'Aberto', tom: 'atencao' },
    RECEBIDO: { texto: 'Recebido', tom: 'ok' },
    CANCELADO: { texto: 'Cancelado', tom: 'neutro' },
  };

export const TEXTO_PREVISAO: Record<StatusContaPagar, string> = {
  ABERTA: 'Previsão em aberto',
  PAGA: 'Previsão paga',
  ESTORNADA: 'Previsão estornada',
};

/** 4.2 → "4,2". */
export const decimal = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
