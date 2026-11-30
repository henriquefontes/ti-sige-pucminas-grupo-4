import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type {
  InventarioDetalhe,
  MovimentoControlado,
  NotaEntrada,
  ProdutoEstoque,
} from '@vitalis/shared';
import { renderizarComUsuario, respostaErro } from '../../testes/utilitarios';
import { TelaControlados } from './TelaControlados';
import { TelaInventario } from './TelaInventario';
import { TelaProdutos } from './TelaProdutos';

const produto = (dados: Partial<ProdutoEstoque>): ProdutoEstoque => ({
  id: 1,
  nome: 'Amoxicilina 500mg',
  principioAtivo: 'Amoxicilina',
  codigoBarras: '7891000000024',
  classe: 'GENERICO',
  tipoControle: 'ANTIMICROBIANO',
  listaPortaria344: null,
  precoVendaCentavos: 3250,
  estoqueMinimo: 30,
  saldoTotal: 42,
  abaixoMinimo: false,
  lotes: [
    {
      id: 10,
      numero: 'AX8812',
      validade: '2026-11-30',
      quantidade: 42,
      custoUnitarioCentavos: 1290,
      situacao: 'VENCENDO',
      diasParaVencer: 20,
    },
  ],
  ...dados,
});

const PRODUTOS: ProdutoEstoque[] = [
  produto({}),
  produto({
    id: 2,
    nome: 'Losartana 50mg',
    principioAtivo: 'Losartana potássica',
    tipoControle: 'NENHUM',
    estoqueMinimo: 40,
    saldoTotal: 12,
    abaixoMinimo: true,
    lotes: [
      {
        id: 20,
        numero: 'LS1043',
        validade: '2027-07-31',
        quantidade: 12,
        custoUnitarioCentavos: 700,
        situacao: 'OK',
        diasParaVencer: 300,
      },
    ],
  }),
  produto({
    id: 3,
    nome: 'Clonazepam 2mg',
    principioAtivo: 'Clonazepam',
    tipoControle: 'CONTROLADO',
    listaPortaria344: 'B1',
    estoqueMinimo: 15,
    lotes: [
      {
        id: 30,
        numero: 'CZ0471',
        validade: '2027-02-28',
        quantidade: 26,
        custoUnitarioCentavos: 520,
        situacao: 'OK',
        diasParaVencer: 200,
      },
    ],
  }),
];

describe('produtos e lotes (RF-EST-01 a 04)', () => {
  it('mostra classificação, lote e situação, com contadores nos filtros', async () => {
    renderizarComUsuario(<TelaProdutos />, {
      perfil: 'FARMACEUTICO',
      api: { 'GET /api/estoque/produtos': PRODUTOS },
    });
    const tabela = await screen.findByRole('table', { name: 'Produtos e lotes' });
    const linhaAmox = within(tabela).getByText('Amoxicilina 500mg').closest('tr')!;
    expect(within(linhaAmox).getByText('Antimicrobiano')).toBeInTheDocument();
    expect(within(linhaAmox).getByText('Vence em < 60 dias')).toBeInTheDocument();
    expect(within(tabela).getByText('Controlado B1')).toBeInTheDocument();
    expect(within(tabela).getByText('Abaixo do mínimo')).toBeInTheDocument();

    const filtros = screen.getByRole('tablist', { name: 'Filtros de estoque' });
    expect(within(filtros).getByRole('tab', { name: /Controlados\s*2/ })).toBeInTheDocument();
    await userEvent.click(within(filtros).getByRole('tab', { name: /Abaixo do mínimo/ }));
    expect(within(tabela).queryByText('Amoxicilina 500mg')).not.toBeInTheDocument();
    expect(within(tabela).getByText('Losartana 50mg')).toBeInTheDocument();
  });

  it('esconde a entrada de NF-e do atendente', async () => {
    renderizarComUsuario(<TelaProdutos />, {
      perfil: 'ATENDENTE',
      api: { 'GET /api/estoque/produtos': PRODUTOS },
    });
    await screen.findByRole('table', { name: 'Produtos e lotes' });
    expect(
      screen.queryByRole('button', { name: 'Registrar entrada (NF-e)' }),
    ).not.toBeInTheDocument();
  });

  it('envia o XML da NF-e e mostra o resumo importado', async () => {
    const nota: NotaEntrada = {
      id: 7,
      numero: '118442',
      serie: '1',
      chave: '3'.repeat(44),
      emissao: '2026-11-20T13:15:00.000Z',
      fornecedor: { id: 1, nome: 'Distribuidora Vale Verde Ltda', cnpj: '12345678000195' },
      valorTotalCentavos: 91_100,
      itens: [
        {
          produtoId: 1,
          produtoNome: 'Amoxicilina 500mg',
          loteId: 99,
          loteNumero: 'AX9310',
          validade: '2028-03-31',
          quantidade: 30,
          custoUnitarioCentavos: 1290,
        },
      ],
      duplicatas: [{ numero: '001', vencimento: '2026-12-24', valorCentavos: 45_550 }],
      criadoEm: '2026-11-25T12:00:00.000Z',
    };
    const { chamadas } = renderizarComUsuario(<TelaProdutos />, {
      perfil: 'FARMACEUTICO',
      api: { 'GET /api/estoque/produtos': PRODUTOS, 'POST /api/estoque/entradas-nfe': nota },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Registrar entrada (NF-e)' }));
    const arquivo = new File(['<nfeProc/>'], 'nota.xml', { type: 'text/xml' });
    await userEvent.upload(screen.getByLabelText('Arquivo XML'), arquivo);
    await userEvent.click(screen.getByRole('button', { name: 'Importar nota' }));

    expect(
      await screen.findByRole('heading', { name: 'NF-e 118442 importada' }),
    ).toBeInTheDocument();
    expect(screen.getByText('AX9310')).toBeInTheDocument();
    const envio = chamadas.find((c) => c.metodo === 'POST');
    expect(envio?.corpo).toBeInstanceOf(FormData);
    expect((envio?.corpo as FormData).get('arquivo')).toBeInstanceOf(File);
  });
});

const movimento = (dados: Partial<MovimentoControlado>): MovimentoControlado => ({
  id: 1,
  data: '2026-11-25T14:12:00.000Z',
  tipo: 'SAIDA',
  produtoId: 1,
  produtoNome: 'Amoxicilina 500mg',
  tipoControle: 'ANTIMICROBIANO',
  listaPortaria344: null,
  loteId: 10,
  loteNumero: 'AX8812',
  quantidade: 1,
  origemTipo: 'VENDA',
  origemId: 5,
  origemDescricao: 'Venda 5',
  receita: null,
  status: 'OK',
  inconsistencias: [],
  corrigeMovimentoId: null,
  corrigidoPorId: null,
  transmissaoId: null,
  observacao: null,
  ...dados,
});

describe('controlados (RF-EST-07 a 09)', () => {
  it('destaca as inconsistências com o motivo e mostra o erro ao transmitir', async () => {
    renderizarComUsuario(<TelaControlados />, {
      perfil: 'FARMACEUTICO',
      api: {
        'GET /api/estoque/controlados/movimentos': [
          movimento({ id: 1, status: 'INCONSISTENTE', inconsistencias: ['Saída sem receita'] }),
          movimento({
            id: 2,
            tipo: 'ENTRADA',
            origemTipo: 'NOTA_ENTRADA',
            origemDescricao: 'NF-e 118442',
          }),
        ],
        'GET /api/estoque/controlados/transmissoes': [],
        'POST /api/estoque/controlados/transmissoes': respostaErro(
          422,
          'Há 1 movimento(s) inconsistente(s) no período. Corrija antes de transmitir.',
        ),
      },
    });
    const tabela = await screen.findByRole('table', { name: 'Livro de movimentações' });
    expect(within(tabela).getByText('Saída sem receita')).toBeInTheDocument();
    expect(within(tabela).getByText('Inconsistente')).toBeInTheDocument();
    expect(within(tabela).getAllByRole('button', { name: 'Corrigir' })).toHaveLength(2);
    expect(screen.getByText('Corrigir antes do envio')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Gerar e transmitir XML' }));
    expect(await screen.findByText(/Corrija antes de transmitir/)).toBeInTheDocument();
  });
});

describe('inventário (RF-EST-06)', () => {
  it('calcula a diferença conforme a contagem digitada', async () => {
    const detalhe: InventarioDetalhe = {
      id: 3,
      status: 'ABERTO',
      abertoEm: '2026-11-25T12:00:00.000Z',
      abertoPorNome: 'Marina Souza',
      fechadoEm: null,
      fechadoPorNome: null,
      observacao: null,
      itens: [
        {
          id: 1,
          loteId: 10,
          loteNumero: 'AX8812',
          validade: '2026-11-30',
          produtoId: 1,
          produtoNome: 'Amoxicilina 500mg',
          quantidadeSistema: 42,
          quantidadeContada: null,
          diferenca: null,
        },
      ],
    };
    renderizarComUsuario(<TelaInventario />, {
      perfil: 'FARMACEUTICO',
      api: {
        'GET /api/estoque/inventarios': [detalhe],
        'GET /api/estoque/inventarios/3': detalhe,
      },
    });
    const campo = await screen.findByLabelText('Contagem do lote AX8812');
    expect(screen.getByRole('button', { name: 'Fechar inventário' })).toBeDisabled();
    await userEvent.type(campo, '40');
    await waitFor(() => expect(screen.getByText('-2')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Fechar inventário' })).toBeEnabled();
  });
});
