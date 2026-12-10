/**
 * Salva um texto como arquivo no computador do usuário (ex.: CSV dos relatórios, RF-REL-05).
 *
 * @example
 * const csv = await chamar(rotasRelatorios.curvaAbcCsv, { query: { inicio, fim, formato: 'csv' } });
 * baixarArquivo(csv, `curva-abc-${inicio}-a-${fim}.csv`, 'text/csv;charset=utf-8');
 */
export function baixarArquivo(conteudo: string, nome: string, tipo = 'text/plain;charset=utf-8') {
  if (typeof URL.createObjectURL !== 'function') return;
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
