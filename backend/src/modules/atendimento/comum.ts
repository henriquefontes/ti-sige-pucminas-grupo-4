import type { Cliente, Convenio as ConvenioDb } from '@prisma/client';
import {
  formatarCpf,
  mascararCpfParcial,
  type ClienteDetalhe,
  type ClienteResumo,
  type Convenio,
} from '@vitalis/shared';
import { ganchos, type UsuarioMascara } from '../../core';

/** Texto exibido no lugar do CPF de um titular anonimizado (LGPD). */
export const CPF_ANONIMIZADO = 'Anonimizado';

// RNF-ATD-01: CPF completo só para FARMACEUTICO e ADMIN; os demais veem ***.412.886-**.
export function mascararCpf(cpf: string, usuario: UsuarioMascara): string {
  if (usuario.perfil === 'FARMACEUTICO' || usuario.perfil === 'ADMIN') return formatarCpf(cpf);
  return mascararCpfParcial(cpf);
}

/** CPF para a resposta da API, já passando pelo gancho de máscara. */
export function cpfParaResposta(
  cliente: Pick<Cliente, 'cpf' | 'anonimizado'>,
  usuario: UsuarioMascara,
) {
  return cliente.anonimizado ? CPF_ANONIMIZADO : ganchos.mascararCpf(cliente.cpf, usuario);
}

export function mapearConvenio(c: ConvenioDb): Convenio {
  return {
    id: c.id,
    nome: c.nome,
    cnpj: c.cnpj,
    percentualDescontoBp: c.percentualDescontoBp,
    diaFechamento: c.diaFechamento,
    diasParaPagamento: c.diasParaPagamento,
    ativo: c.ativo,
  };
}

export type ClienteComConvenio = Cliente & { convenio: ConvenioDb | null };

export function mapearClienteResumo(c: ClienteComConvenio, usuario: UsuarioMascara): ClienteResumo {
  return {
    id: c.id,
    nome: c.nome,
    cpf: cpfParaResposta(c, usuario),
    telefone: c.telefone,
    convenio: c.convenio
      ? {
          id: c.convenio.id,
          nome: c.convenio.nome,
          percentualDescontoBp: c.convenio.percentualDescontoBp,
          ativo: c.convenio.ativo,
        }
      : null,
    matriculaConvenio: c.matriculaConvenio,
    anonimizado: c.anonimizado,
  };
}

export function mapearClienteDetalhe(
  c: ClienteComConvenio,
  usuario: UsuarioMascara,
): ClienteDetalhe {
  return {
    ...mapearClienteResumo(c, usuario),
    consentimentoEm: c.consentimentoEm.toISOString(),
    criadoEm: c.criadoEm.toISOString(),
  };
}
