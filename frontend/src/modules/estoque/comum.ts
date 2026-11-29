import { useCallback, useEffect, useState } from 'react';
import {
  ROTULOS_CLASSE_PRODUTO,
  type LoteEstoque,
  type ProdutoEstoque,
  type StatusMovimentoControlado,
  type TipoMovimentoControlado,
} from '@vitalis/shared';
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

  return { dados, erro, carregando, recarregar, setDados };
}

/** RF-EST-03: "Antimicrobiano", "Controlado B1" ou a classe (Genérico, Referência...). */
export function rotuloClassificacao(
  p: Pick<ProdutoEstoque, 'classe' | 'tipoControle' | 'listaPortaria344'>,
): string {
  if (p.tipoControle === 'ANTIMICROBIANO') return 'Antimicrobiano';
  if (p.tipoControle === 'CONTROLADO') return `Controlado ${p.listaPortaria344 ?? ''}`.trim();
  return ROTULOS_CLASSE_PRODUTO[p.classe];
}

/** RF-EST-04: situação exibida na linha do lote. */
export function situacaoDaLinha(
  produto: ProdutoEstoque,
  lote: LoteEstoque | null,
): { texto: string; tom: SituacaoEtiqueta } {
  if (lote?.situacao === 'VENCIDO') return { texto: 'Vencido', tom: 'critico' };
  if (lote?.situacao === 'VENCENDO') return { texto: 'Vence em < 60 dias', tom: 'atencao' };
  if (produto.abaixoMinimo) return { texto: 'Abaixo do mínimo', tom: 'critico' };
  return { texto: 'Regular', tom: 'ok' };
}

export const ROTULO_TIPO_MOVIMENTO: Record<TipoMovimentoControlado, string> = {
  ENTRADA: 'Entrada',
  SAIDA: 'Saída',
  PERDA: 'Perda',
  AJUSTE: 'Ajuste',
};

export const ETIQUETA_STATUS_MOVIMENTO: Record<
  StatusMovimentoControlado,
  { texto: string; tom: SituacaoEtiqueta }
> = {
  OK: { texto: 'Escriturado', tom: 'ok' },
  INCONSISTENTE: { texto: 'Inconsistente', tom: 'critico' },
  TRANSMITIDO: { texto: 'Transmitido', tom: 'neutro' },
};

/** Baixa um texto como arquivo (usado no XML do SNGPC). */
export function baixarArquivo(conteudo: string, nome: string, tipo = 'application/xml') {
  if (typeof URL.createObjectURL !== 'function') return;
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  link.click();
  URL.revokeObjectURL(url);
}
