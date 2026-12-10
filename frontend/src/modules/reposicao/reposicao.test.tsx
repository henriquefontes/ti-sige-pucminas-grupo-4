import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type {
  PedidoCompra,
  PedidoCompraDetalhe,
  SugestaoReposicao,
  SugestoesReposicao,
} from '@vitalis/shared';
import { renderizarComUsuario } from '../../testes/utilitarios';
import { TelaReposicao } from './TelaReposicao';

const VALE_VERDE = { id: 1, nome: 'Distribuidora Vale Verde Ltda', prazoEntregaDias: 2 };
const MEDFARMA = { id: 2, nome: 'Medfarma Distribuidora S.A.', prazoEntregaDias: 3 };

const sugestao = (dados: Partial<SugestaoReposicao>): SugestaoReposicao => ({
  produtoId: 1,
  produtoNome: 'Losartana 50mg · 30 comp.',
  estoqueMinimo: 40,
  vendidos30Dias: 126,
  giroDiario: 4.2,
  saldoTotal: 12,
  saldoUtil: 12,
  diasCobertura: 2,
  prazoEntregaDias: 2,
  diasSeguranca: 7,
  quantidadeSugerida: 26,
  fornecedor: VALE_VERDE,
  custoUnitarioCentavos: 700,
  emPedidoAberto: false,
  ...dados,
});

const SUGESTOES: SugestoesReposicao = {
  janelaDias: 30,
  diasSeguranca: 7,
  itens: [
    sugestao({}),
    sugestao({
      produtoId: 2,
      produtoNome: 'Omeprazol 20mg · 28 cáps.',
      giroDiario: 5.6,
      saldoTotal: 96,
      saldoUtil: 60,
      diasCobertura: 10,
      quantidadeSugerida: 4,
      fornecedor: MEDFARMA,
      custoUnitarioCentavos: 820,
    }),
    sugestao({
      produtoId: 3,
      produtoNome: 'Dipirona 500mg · 10 comp.',
      quantidadeSugerida: 10,
      fornecedor: null,
    }),
  ],
};

const pedido = (dados: Partial<PedidoCompra>): PedidoCompra => ({
  id: 7,
  numero: 7,
  fornecedor: VALE_VERDE,
  status: 'ABERTO',
  valorEstimadoCentavos: 21_000,
  quantidadeItens: 1,
  quantidadeUnidades: 30,
  usuarioNome: 'Marina Souza',
  criadoEm: '2026-12-10T15:00:00.000Z',
  entregaPrevista: '2026-12-12',
  recebidoEm: null,
  notaEntradaId: null,
  canceladoEm: null,
  motivoCancelamento: null,
  previsao: { contaPagarId: 40, status: 'ABERTA', vencimento: '2026-12-12', valorCentavos: 21_000 },
  ...dados,
});

const DETALHE: PedidoCompraDetalhe = {
  ...pedido({}),
  itens: [
    {
      produtoId: 1,
      produtoNome: 'Losartana 50mg · 30 comp.',
      quantidadeSugerida: 26,
      quantidadePedida: 30,
      custoEstimadoCentavos: 700,
      subtotalCentavos: 21_000,
    },
  ],
};

describe('reposição — sugestões (RF-REP-01 a 04)', () => {
  it('mostra giro, cobertura, sugestão e fornecedor, com o resumo do pedido', async () => {
    renderizarComUsuario(<TelaReposicao />, {
      perfil: 'FARMACEUTICO',
      api: { 'GET /api/reposicao/sugestoes': SUGESTOES },
    });
    const tabela = await screen.findByRole('table', { name: 'Sugestões de reposição' });
    const losartana = within(tabela).getByText('Losartana 50mg · 30 comp.').closest('tr')!;
    expect(within(losartana).getByText('4,2')).toBeInTheDocument();
    expect(within(losartana).getByText('2 dias')).toHaveClass('tom-critico');
    expect(within(losartana).getByLabelText(/Quantidade de Losartana/)).toHaveValue(26);
    expect(within(losartana).getByText(VALE_VERDE.nome)).toBeInTheDocument();

    const omeprazol = within(tabela).getByText('Omeprazol 20mg · 28 cáps.').closest('tr')!;
    expect(within(omeprazol).getByText('60 úteis')).toBeInTheDocument();
    // Sem fornecedor: não pode ser selecionado.
    const dipirona = within(tabela).getByText('Dipirona 500mg · 10 comp.').closest('tr')!;
    expect(within(dipirona).getByRole('checkbox')).toBeDisabled();

    const resumo = screen.getByLabelText('Pedido de compra');
    expect(within(resumo).getByText('30')).toBeInTheDocument(); // 26 + 4 unidades
    expect(within(resumo).getByText('R$ 214,80')).toBeInTheDocument(); // 26×7 + 4×8,20
  });

  it('busca e mostra produtos sem necessidade de compra', async () => {
    const { chamadas } = renderizarComUsuario(<TelaReposicao />, {
      perfil: 'FARMACEUTICO',
      api: { 'GET /api/reposicao/sugestoes': SUGESTOES },
    });
    await screen.findByRole('table', { name: 'Sugestões de reposição' });
    await userEvent.click(screen.getByLabelText(/produtos sem necessidade de compra/));
    await userEvent.type(screen.getByLabelText('Buscar produto'), 'lo');
    const ultima = chamadas.filter((c) => c.url.pathname === '/api/reposicao/sugestoes').at(-1)!;
    expect(Object.fromEntries(ultima.url.searchParams)).toEqual({
      busca: 'lo',
      somenteNecessarios: 'false',
    });
  });
});

describe('reposição — gerar pedidos (RF-REP-05, RF-REP-06)', () => {
  it('ajusta a quantidade e gera um pedido por fornecedor', async () => {
    const { chamadas } = renderizarComUsuario(<TelaReposicao />, {
      perfil: 'FARMACEUTICO',
      api: {
        'GET /api/reposicao/sugestoes': SUGESTOES,
        'POST /api/reposicao/pedidos': [pedido({}), pedido({ id: 8, fornecedor: MEDFARMA })],
        'GET /api/reposicao/pedidos': [pedido({}), pedido({ id: 8, fornecedor: MEDFARMA })],
      },
    });
    const tabela = await screen.findByRole('table', { name: 'Sugestões de reposição' });
    const campo = within(tabela).getByLabelText(/Quantidade de Losartana/);
    await userEvent.clear(campo);
    await userEvent.type(campo, '30');

    await userEvent.click(screen.getByRole('button', { name: 'Gerar pedidos por fornecedor' }));
    const dialogo = screen.getByRole('dialog', { name: 'Confirmar pedidos de compra' });
    const resumo = within(dialogo).getByRole('table', { name: 'Resumo por fornecedor' });
    expect(within(resumo).getByText('R$ 210,00')).toBeInTheDocument();
    expect(within(resumo).getByText('R$ 32,80')).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Gerar 2 pedidos' }));

    expect(chamadas.find((c) => c.metodo === 'POST')?.corpo).toEqual({
      itens: [
        { produtoId: 1, fornecedorId: 1, quantidade: 30, quantidadeSugerida: 26 },
        { produtoId: 2, fornecedorId: 2, quantidade: 4, quantidadeSugerida: 4 },
      ],
    });
    expect(
      await screen.findByText('2 pedidos gerados e lançados como previsão'),
    ).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Pedidos de compra' })).toBeInTheDocument();
  });

  it('não envia item desmarcado', async () => {
    const { chamadas } = renderizarComUsuario(<TelaReposicao />, {
      perfil: 'FARMACEUTICO',
      api: {
        'GET /api/reposicao/sugestoes': SUGESTOES,
        'POST /api/reposicao/pedidos': [pedido({ fornecedor: MEDFARMA })],
        'GET /api/reposicao/pedidos': [],
      },
    });
    await userEvent.click(await screen.findByLabelText('Selecionar Losartana 50mg · 30 comp.'));
    await userEvent.click(screen.getByRole('button', { name: 'Gerar pedidos por fornecedor' }));
    await userEvent.click(screen.getByRole('button', { name: 'Gerar 1 pedido' }));
    const corpo = chamadas.find((c) => c.metodo === 'POST')?.corpo as { itens: unknown[] };
    expect(corpo.itens).toHaveLength(1);
  });
});

describe('reposição — pedidos (RF-REP-07, RNF-REP-01)', () => {
  it('lista os pedidos, abre o detalhe e cancela com motivo', async () => {
    const { chamadas } = renderizarComUsuario(<TelaReposicao />, {
      perfil: 'FARMACEUTICO',
      api: {
        'GET /api/reposicao/sugestoes': SUGESTOES,
        'GET /api/reposicao/pedidos': [
          pedido({}),
          pedido({
            id: 3,
            numero: 3,
            status: 'RECEBIDO',
            previsao: { ...pedido({}).previsao!, status: 'ESTORNADA' },
          }),
        ],
        'GET /api/reposicao/pedidos/7': DETALHE,
        'POST /api/reposicao/pedidos/7/cancelar': {
          ...DETALHE,
          status: 'CANCELADO',
          canceladoEm: '2026-12-10T16:00:00.000Z',
          motivoCancelamento: 'Fornecedor sem estoque',
          previsao: { ...DETALHE.previsao!, status: 'ESTORNADA' },
        },
      },
    });
    await userEvent.click(await screen.findByRole('tab', { name: 'Pedidos' }));
    const tabela = await screen.findByRole('table', { name: 'Pedidos de compra' });
    const recebido = within(tabela).getByText('#3').closest('tr')!;
    expect(within(recebido).getByText('Recebido')).toBeInTheDocument();
    expect(within(recebido).getByText('Previsão estornada')).toBeInTheDocument();

    await userEvent.click(within(tabela).getByText('#7'));
    const dialogo = await screen.findByRole('dialog', { name: /Pedido #7/ });
    expect(within(dialogo).getByRole('table', { name: 'Itens do pedido' })).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar pedido' }));
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar cancelamento' }));
    expect(within(dialogo).getByText('Informe o motivo do cancelamento')).toBeInTheDocument();
    await userEvent.type(within(dialogo).getByLabelText('Motivo'), 'Fornecedor sem estoque');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar cancelamento' }));

    expect(chamadas.find((c) => c.metodo === 'POST')?.corpo).toEqual({
      motivo: 'Fornecedor sem estoque',
    });
    expect(await within(dialogo).findByText('Cancelado')).toBeInTheDocument();
    expect(
      within(dialogo).queryByRole('button', { name: 'Cancelar pedido' }),
    ).not.toBeInTheDocument();
  });
});
