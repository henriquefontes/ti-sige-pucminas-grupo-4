/**
 * RF-REL-05: CSV no formato que o Excel em português abre direto:
 * UTF-8 com BOM, separador `;`, quebra de linha CRLF e vírgula decimal.
 */
export type Celula = string | number;

const BOM = '\uFEFF';

function escapar(valor: Celula): string {
  const texto = String(valor);
  return /[;"\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

export function gerarCsv(cabecalho: string[], linhas: Celula[][]): string {
  return BOM + [cabecalho, ...linhas].map((l) => l.map(escapar).join(';')).join('\r\n') + '\r\n';
}

/** Centavos em reais com vírgula decimal e sem separador de milhar: 123456 → "1234,56". */
export function reais(centavos: number): string {
  const sinal = centavos < 0 ? '-' : '';
  const abs = Math.abs(centavos);
  return `${sinal}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/** Percentual com vírgula decimal: 12.5 → "12,5". */
export function decimal(valor: number): string {
  return String(valor).replace('.', ',');
}
