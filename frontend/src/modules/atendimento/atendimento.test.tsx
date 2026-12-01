import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ClienteDetalhe, ClienteResumo, Convenio, ItemDisponibilidade } from '@vitalis/shared';
import { renderizarComUsuario } from '../../testes/utilitarios';
import { TelaClientes } from './TelaClientes';
import { TelaDisponibilidade } from './TelaDisponibilidade';

const CONVENIOS: Convenio[] = [
  {
    id: 1,
    nome: 'Convênio Saúde Mais',
    cnpj: '45678901000175',
    percentualDescontoBp: 1000,
    diaFechamento: 25,
    diasParaPagamento: 10,
    ativo: true,
  },
];

const CLIENTES: ClienteResumo[] = [
  {
    id: 1,
    nome: 'João Pereira',
    cpf: '***.412.886-**',
    telefone: '31988887701',
    convenio: { id: 1, nome: 'Convênio Saúde Mais', percentualDescontoBp: 1000, ativo: true },
    matriculaConvenio: 'SM-00123',
    anonimizado: false,
  },
];

const criado: ClienteDetalhe = {
  id: 2,
  nome: 'Helena Duarte',
  cpf: '***.533.447-**',
  telefone: null,
  convenio: null,
  matriculaConvenio: null,
  anonimizado: false,
  consentimentoEm: '2026-11-25T12:00:00.000Z',
  criadoEm: '2026-11-25T12:00:00.000Z',
};

describe('clientes (RF-ATD-01, RF-ATD-02)', () => {
  it('lista os clientes com o CPF mascarado pela API', async () => {
    renderizarComUsuario(<TelaClientes />, {
      perfil: 'ATENDENTE',
      api: {
        'GET /api/atendimento/clientes': CLIENTES,
        'GET /api/atendimento/convenios': CONVENIOS,
      },
    });
    const tabela = await screen.findByRole('table', { name: 'Clientes' });
    const linha = within(tabela).getByText('João Pereira').closest('tr')!;
    expect(within(linha).getByText('***.412.886-**')).toBeInTheDocument();
    expect(within(linha).getByText(/Convênio Saúde Mais · 10%/)).toBeInTheDocument();
  });

  it('o formulário de cliente não envia sem consentimento', async () => {
    const { chamadas } = renderizarComUsuario(<TelaClientes />, {
      perfil: 'ATENDENTE',
      api: {
        'GET /api/atendimento/clientes': CLIENTES,
        'GET /api/atendimento/convenios': CONVENIOS,
        'POST /api/atendimento/clientes': criado,
        'GET /api/atendimento/clientes/2': criado,
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Novo cliente' }));
    const dialogo = screen.getByRole('dialog', { name: 'Novo cliente' });
    await userEvent.type(within(dialogo).getByLabelText('Nome completo'), 'Helena Duarte');
    await userEvent.type(within(dialogo).getByLabelText('CPF'), '390.533.447-05');

    const cadastrar = screen.getByRole('button', { name: 'Cadastrar' });
    expect(cadastrar).toBeDisabled();
    // Enter no formulário também não envia sem o consentimento.
    await userEvent.type(within(dialogo).getByLabelText('CPF'), '{enter}');
    expect(chamadas.some((c) => c.metodo === 'POST')).toBe(false);

    await userEvent.click(within(dialogo).getByRole('checkbox'));
    expect(cadastrar).toBeEnabled();
    await userEvent.click(cadastrar);
    const envio = chamadas.find((c) => c.metodo === 'POST');
    expect(envio?.corpo).toMatchObject({ nome: 'Helena Duarte', consentimento: true });
  });

  it('valida o CPF antes de enviar', async () => {
    const { chamadas } = renderizarComUsuario(<TelaClientes />, {
      perfil: 'ATENDENTE',
      api: { 'GET /api/atendimento/clientes': [], 'GET /api/atendimento/convenios': CONVENIOS },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Novo cliente' }));
    const dialogo = screen.getByRole('dialog', { name: 'Novo cliente' });
    await userEvent.type(within(dialogo).getByLabelText('Nome completo'), 'Pessoa Teste');
    await userEvent.type(within(dialogo).getByLabelText('CPF'), '123.456.789-00');
    await userEvent.click(within(dialogo).getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
    expect(within(dialogo).getByText('CPF inválido')).toBeInTheDocument();
    expect(chamadas.some((c) => c.metodo === 'POST')).toBe(false);
  });
});

describe('disponibilidade (RF-ATD-06)', () => {
  it('mostra saldo por lote e alternativas', async () => {
    const resultado: ItemDisponibilidade[] = [
      {
        produto: {
          id: 1,
          nome: 'Losartana 50mg (referência)',
          principioAtivo: 'Losartana potássica',
          classe: 'REFERENCIA',
          precoVendaCentavos: 4590,
        },
        saldoTotal: 0,
        lotes: [],
        alternativas: [
          {
            id: 2,
            nome: 'Losartana 50mg (genérico)',
            classe: 'GENERICO',
            precoVendaCentavos: 1290,
            saldoTotal: 60,
          },
        ],
      },
    ];
    renderizarComUsuario(<TelaDisponibilidade />, {
      perfil: 'ATENDENTE',
      api: { 'GET /api/atendimento/disponibilidade': resultado },
    });
    await userEvent.type(await screen.findByLabelText('Buscar produto'), 'losartana');
    expect(await screen.findByText('Sem estoque')).toBeInTheDocument();
    expect(screen.getByText('Losartana 50mg (genérico)')).toBeInTheDocument();
  });
});
