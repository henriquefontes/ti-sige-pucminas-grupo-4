import { diasEntre, hojeNaLoja, type ReceitaEntrada, type TipoReceita } from '@vitalis/shared';

/** Campos da receita como digitados na tela (tudo texto). */
export interface ReceitaDigitada {
  numero: string;
  prescritorNome: string;
  crm: string;
  uf: string;
  dataEmissao: string;
  pacienteNome: string;
  pacienteIdade: string;
  pacienteSexo: string;
}

export const RECEITA_VAZIA: ReceitaDigitada = {
  numero: '',
  prescritorNome: '',
  crm: '',
  uf: '',
  dataEmissao: '',
  pacienteNome: '',
  pacienteIdade: '',
  pacienteSexo: '',
};

/**
 * RF-VEN-04 e RF-VEN-05: devolve o motivo que impede a venda ou null se a receita estiver
 * completa. A receita de antimicrobiano vale por 10 dias a partir da emissão.
 */
export function problemaNaReceita(tipo: TipoReceita, r: ReceitaDigitada): string | null {
  const obrigatorios: [keyof ReceitaDigitada, string][] = [
    ['numero', 'número'],
    ['prescritorNome', 'prescritor'],
    ['crm', 'CRM'],
    ['uf', 'UF'],
    ['dataEmissao', 'data da prescrição'],
    ['pacienteNome', 'paciente'],
    ['pacienteIdade', 'idade'],
    ['pacienteSexo', 'sexo'],
  ];
  const faltando = obrigatorios.filter(([campo]) => !r[campo].trim()).map(([, nome]) => nome);
  if (faltando.length > 0) return `Preencha: ${faltando.join(', ')}`;
  if (r.uf.trim().length !== 2) return 'A UF do CRM deve ter 2 letras';
  const idade = Number(r.pacienteIdade);
  if (!Number.isInteger(idade) || idade < 0 || idade > 130) return 'Idade do paciente inválida';
  const hoje = hojeNaLoja();
  if (r.dataEmissao > hoje) return 'A data da prescrição não pode estar no futuro';
  const dias = diasEntre(r.dataEmissao, hoje);
  if (tipo === 'ANTIMICROBIANO' && dias > 10) {
    return `Receita de antimicrobiano emitida há ${dias} dias: o limite é 10 dias`;
  }
  return null;
}

export function paraEntrada(tipo: TipoReceita, r: ReceitaDigitada): ReceitaEntrada {
  return {
    tipo,
    numero: r.numero.trim(),
    prescritorNome: r.prescritorNome.trim(),
    crm: r.crm.trim(),
    uf: r.uf.trim().toUpperCase(),
    dataEmissao: r.dataEmissao,
    pacienteNome: r.pacienteNome.trim(),
    pacienteIdade: Number(r.pacienteIdade),
    pacienteSexo: r.pacienteSexo as ReceitaEntrada['pacienteSexo'],
  };
}
