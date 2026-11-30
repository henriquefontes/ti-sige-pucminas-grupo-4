import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CaixaDiario, ContaPagar, FluxoCaixa } from '@vitalis/shared';
import { renderizarComUsuario } from '../../testes/utilitarios';
import { TelaCaixa } from './TelaCaixa';
import { GraficoFluxo, TelaFinanceiro } from './TelaFinanceiro';

const conta = (dados: Partial<ContaPagar>): ContaPagar => ({
  id: 1,
  credor: 'Distribuidora Vale Verde Ltda',
  fornecedorId: 1,
  origemTipo: 'NOTA_ENTRADA',
  origemId: 7,
  origemDescricao: 'NF-e 118442 · dup. 001',
  descricao: 'NF-e 118442 · parcela 001',
  vencimento: '2026-12-24',
  valorCentavos: 45_550,
  formaPagamento: 'BOLETO',
  status: 'ABERTA',
  pagaEm: null,
  estornoDeId: null,
  automatica: true,
  situacaoPrazo: 'NO_PRAZO',
  criadoEm: '2026-11-25T12:00:00.000Z',
  ...dados,
});

const FLUXO: FluxoCaixa = {
  saldoInicialCentavos: 1_841_260,
  semanas: [
    {
      inicio: '2026-11-25',
      fim: '2026-12-01',
      entradasCentavos: 500_000,
      saidasCentavos: 200_000,
      saldoProjetadoCentavos: 2_141_260,
    },
    {
      inicio: '2026-12-02',
      fim: '2026-12-08',
      entradasCentavos: 0,
      saidasCentavos: 2_500_000,
      saldoProjetadoCentavos: -358_740,
    },
  ],
};

const API = {
  'GET /api/financeiro/resumo': {
    saldoCaixaCentavos: 1_841_260,
    aReceber30DiasCentavos: 2_751_430,
    aPagar30DiasCentavos: 2_014_534,
    emAtrasoCentavos: 289_244,
  },
  'GET /api/financeiro/contas-pagar': [
    conta({}),
    conta({
      id: 2,
      credor: 'Companhia de Energia',
      origemTipo: 'MANUAL',
      origemId: null,
      origemDescricao: 'Lançamento manual',
      descricao: 'Conta de energia',
      automatica: false,
      situacaoPrazo: 'VENCIDA',
      valorCentavos: 91_244,
    }),
  ],
  'GET /api/financeiro/contas-receber': [],
  'GET /api/financeiro/fluxo-caixa': FLUXO,
};

describe('contas e fluxo de caixa (RF-FIN-01, 05, 06, RNF-FIN-02, 03)', () => {
  it('mostra os indicadores e destaca as contas atrasadas', async () => {
    renderizarComUsuario(<TelaFinanceiro />, { perfil: 'FINANCEIRO', api: API });
    expect(await screen.findByText('R$ 18.412,60')).toBeInTheDocument();
    const tabela = await screen.findByRole('table', { name: 'Contas a pagar' });
    const energia = within(tabela).getByText('Companhia de Energia').closest('tr')!;
    expect(within(energia).getByText('Atrasado')).toBeInTheDocument();
    const nota = within(tabela).getByText('NF-e 118442 · dup. 001').closest('tr')!;
    expect(within(nota).getByText('Lançamento automático')).toBeInTheDocument();
    // RNF-FIN-02: não existe botão de excluir; só estornar.
    expect(within(tabela).queryByRole('button', { name: /excluir/i })).not.toBeInTheDocument();
    expect(within(nota).getByRole('button', { name: 'Estornar' })).toBeInTheDocument();
  });

  it('estorna com motivo e recarrega os indicadores', async () => {
    const { chamadas } = renderizarComUsuario(<TelaFinanceiro />, {
      perfil: 'FINANCEIRO',
      api: {
        ...API,
        'POST /api/financeiro/contas-pagar/1/estorno': conta({ status: 'ESTORNADA' }),
      },
    });
    const tabela = await screen.findByRole('table', { name: 'Contas a pagar' });
    const nota = within(tabela).getByText('NF-e 118442 · dup. 001').closest('tr')!;
    await userEvent.click(within(nota).getByRole('button', { name: 'Estornar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Estornar lançamento' });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar' }));
    expect(within(dialogo).getByText('Informe o motivo do estorno')).toBeInTheDocument();

    await userEvent.type(within(dialogo).getByLabelText('Motivo'), 'Nota devolvida ao fornecedor');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar' }));
    const estorno = chamadas.find((c) => c.metodo === 'POST');
    expect(estorno?.corpo).toEqual({ motivo: 'Nota devolvida ao fornecedor' });
    expect(
      chamadas.filter((c) => c.url.pathname === '/api/financeiro/resumo').length,
    ).toBeGreaterThan(1);
  });

  it('converte o valor digitado em centavos sem erro de arredondamento', async () => {
    const { chamadas } = renderizarComUsuario(<TelaFinanceiro />, {
      perfil: 'FINANCEIRO',
      api: { ...API, 'POST /api/financeiro/contas-pagar': conta({ id: 9 }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Nova conta a pagar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Nova conta a pagar' });
    await userEvent.type(within(dialogo).getByLabelText('Credor'), 'Gráfica Central');
    await userEvent.type(within(dialogo).getByLabelText('Descrição'), 'Sacolas');
    await userEvent.type(within(dialogo).getByLabelText('Valor (R$)'), '1.234,57');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Registrar' }));
    const envio = chamadas.find((c) => c.metodo === 'POST');
    expect((envio?.corpo as { valorCentavos: number }).valorCentavos).toBe(123_457);
  });
});

describe('fluxo de caixa semanal (RF-FIN-07)', () => {
  it('desenha uma barra por semana com o saldo projetado', () => {
    render(<GraficoFluxo fluxo={FLUXO} />);
    const semanas = screen.getAllByRole('listitem');
    expect(semanas).toHaveLength(2);
    expect(semanas[0]).toHaveAccessibleName(
      /Semana 1: entradas R\$ 5\.000,00, saídas R\$ 2\.000,00/,
    );
    expect(within(semanas[1]).getByText('R$ -3,6k')).toHaveClass('tom-critico');
  });
});

describe('caixa diário (RF-FIN-08)', () => {
  it('mostra os totais por forma de pagamento do caixa aberto', async () => {
    const caixa: CaixaDiario = {
      id: 1,
      operadorId: 3,
      operadorNome: 'Caio Ribeiro',
      abertoEm: '2026-11-25T11:00:00.000Z',
      valorAberturaCentavos: 20_000,
      fechadoEm: null,
      valorFechamentoCentavos: null,
      totaisPorForma: {
        DINHEIRO: 3_500,
        CARTAO_DEBITO: 4_300,
        CARTAO_CREDITO: 0,
        PIX: 1_200,
        CONVENIO: 0,
      },
      totalVendasCentavos: 9_000,
      esperadoEmDinheiroCentavos: 23_500,
      diferencaCentavos: null,
      observacao: null,
    };
    renderizarComUsuario(<TelaCaixa />, {
      perfil: 'ATENDENTE',
      api: {
        'GET /api/financeiro/caixa/atual': caixa,
        'GET /api/financeiro/caixa/historico': [caixa],
      },
    });
    expect(await screen.findByLabelText('Total em Pix')).toHaveTextContent('R$ 12,00');
    expect(screen.getByText('R$ 235,00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fechar caixa' })).toBeInTheDocument();
  });

  it('abre o caixa quando não há caixa aberto', async () => {
    const { chamadas } = renderizarComUsuario(<TelaCaixa />, {
      perfil: 'ATENDENTE',
      api: {
        'GET /api/financeiro/caixa/atual': null,
        'GET /api/financeiro/caixa/historico': [],
        'POST /api/financeiro/caixa/abrir': {},
      },
    });
    await userEvent.type(await screen.findByLabelText('Valor de abertura (R$)'), '200,00');
    await userEvent.click(screen.getByRole('button', { name: 'Abrir caixa' }));
    expect(chamadas.find((c) => c.metodo === 'POST')?.corpo).toEqual({
      valorAberturaCentavos: 20_000,
    });
  });
});
