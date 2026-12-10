import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CurvaAbc, Dre, PerdasVencimento, VendasPorCategoria } from '@vitalis/shared';
import { renderizarComUsuario } from '../../testes/utilitarios';
import { nomeMes, TelaRelatorios } from './TelaRelatorios';

const CATEGORIAS: VendasPorCategoria = {
  inicio: '2026-12-01',
  fim: '2026-12-10',
  faturamentoCentavos: 690_000,
  linhas: [
    {
      categoria: 'USO_CONTINUO',
      rotulo: 'Uso contínuo',
      quantidade: 300,
      faturamentoCentavos: 552_000,
      custoCentavos: 210_000,
      margemCentavos: 342_000,
      margemPercentual: 62,
      participacaoPercentual: 80,
    },
    {
      categoria: 'ANALGESICOS',
      rotulo: 'Analgésicos e anti-inflamatórios',
      quantidade: 200,
      faturamentoCentavos: 138_000,
      custoCentavos: 42_000,
      margemCentavos: 96_000,
      margemPercentual: 69.6,
      participacaoPercentual: 20,
    },
  ],
};

const ABC: CurvaAbc = {
  inicio: '2026-12-01',
  fim: '2026-12-10',
  faturamentoCentavos: 100_000,
  linhas: [
    {
      posicao: 1,
      produtoId: 9,
      produtoNome: 'Omeprazol 20mg · 28 cáps.',
      quantidade: 30,
      faturamentoCentavos: 80_000,
      participacaoPercentual: 80,
      acumuladoPercentual: 80,
      classe: 'A',
    },
    {
      posicao: 2,
      produtoId: 3,
      produtoNome: 'Dipirona 500mg · 10 comp.',
      quantidade: 29,
      faturamentoCentavos: 20_000,
      participacaoPercentual: 20,
      acumuladoPercentual: 100,
      classe: 'B',
    },
  ],
  resumo: [
    { classe: 'A', produtos: 1, faturamentoCentavos: 80_000, participacaoPercentual: 80 },
    { classe: 'B', produtos: 1, faturamentoCentavos: 20_000, participacaoPercentual: 20 },
    { classe: 'C', produtos: 0, faturamentoCentavos: 0, participacaoPercentual: 0 },
  ],
};

const PERDAS: PerdasVencimento = {
  meses: 12,
  custoTotalCentavos: 3_400,
  linhas: [
    { mes: '2026-12', quantidade: 10, custoCentavos: 2_900 },
    { mes: '2026-11', quantidade: 0, custoCentavos: 0 },
    { mes: '2026-10', quantidade: 1, custoCentavos: 500 },
  ],
};

const DRE: Dre = {
  inicio: '2026-12-01',
  fim: '2026-12-10',
  receitaBrutaCentavos: 868_220,
  descontosCentavos: 0,
  receitaLiquidaCentavos: 868_220,
  cmvCentavos: 361_460,
  lucroBrutoCentavos: 506_760,
  despesasCentavos: 560_000,
  resultadoCentavos: -53_240,
  despesas: [{ credor: 'Folha de pagamento', valorCentavos: 560_000 }],
};

const API = {
  'GET /api/relatorios/vendas-por-categoria': CATEGORIAS,
  'GET /api/relatorios/curva-abc': ABC,
  'GET /api/relatorios/perdas-vencimento': PERDAS,
  'GET /api/relatorios/dre': (_c: unknown, url: URL) =>
    url.searchParams.get('formato') === 'csv' ? 'Linha;Valor (R$)\r\nResultado;-532,40\r\n' : DRE,
};

describe('relatórios — visões por perfil (RNF-REL-02)', () => {
  it('o financeiro vê as quatro visões e abre no demonstrativo de resultado', async () => {
    renderizarComUsuario(<TelaRelatorios />, { perfil: 'FINANCEIRO', api: API });
    const abas = await screen.findAllByRole('tab');
    expect(abas.map((a) => a.querySelector('strong')?.textContent)).toEqual([
      'Vendas por categoria',
      'Curva ABC de produtos',
      'Perdas por vencimento',
      'DRE simplificado',
    ]);
    const dre = await screen.findByRole('table', { name: 'Demonstrativo de resultado' });
    expect(within(dre).getAllByText('R$ 8.682,20')).toHaveLength(2); // receita bruta e líquida
    expect(within(dre).getByText('Folha de pagamento')).toBeInTheDocument();
    expect(within(dre).getByText('-R$ 532,40')).toHaveClass('tom-critico');
  });

  it.each(['ATENDENTE', 'FARMACEUTICO'] as const)('o perfil %s não vê o DRE', async (perfil) => {
    const { chamadas } = renderizarComUsuario(<TelaRelatorios />, { perfil, api: API });
    expect(await screen.findByRole('table', { name: 'Vendas por categoria' })).toBeInTheDocument();
    expect(screen.queryByText('DRE simplificado')).not.toBeInTheDocument();
    expect(chamadas.some((c) => c.url.pathname === '/api/relatorios/dre')).toBe(false);
  });
});

describe('relatórios — conteúdo (RF-REL-01 a 03)', () => {
  it('mostra vendas por categoria com gráfico e tabela', async () => {
    renderizarComUsuario(<TelaRelatorios />, { perfil: 'ATENDENTE', api: API });
    const barras = await screen.findByRole('list', { name: 'Faturamento por categoria' });
    const itens = within(barras).getAllByRole('listitem');
    expect(itens[0]).toHaveAccessibleName('Uso contínuo: R$ 5.520,00');
    expect((itens[1].querySelector('.rel-barra__valor') as HTMLElement).style.width).toBe('25%');
    const tabela = screen.getByRole('table', { name: 'Vendas por categoria' });
    expect(within(tabela).getByText('R$ 960,00 (69,6%)')).toBeInTheDocument();
  });

  it('mostra a curva ABC com as classes', async () => {
    renderizarComUsuario(<TelaRelatorios />, { perfil: 'ATENDENTE', api: API });
    await userEvent.click(await screen.findByRole('tab', { name: /Curva ABC/ }));
    const tabela = await screen.findByRole('table', { name: 'Curva ABC' });
    const omeprazol = within(tabela).getByText('Omeprazol 20mg · 28 cáps.').closest('tr')!;
    expect(within(omeprazol).getByText('A')).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: /Classe B · 1 produto/ })).toBeInTheDocument();
  });

  it('mostra as perdas por mês e troca a quantidade de meses', async () => {
    const { chamadas } = renderizarComUsuario(<TelaRelatorios />, {
      perfil: 'ATENDENTE',
      api: API,
    });
    await userEvent.click(await screen.findByRole('tab', { name: /Perdas por vencimento/ }));
    expect(
      await screen.findByRole('listitem', { name: 'Dezembro/2026: R$ 29,00' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Total de R\$ 34,00/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Meses'), '24');
    const ultima = chamadas
      .filter((c) => c.url.pathname === '/api/relatorios/perdas-vencimento')
      .at(-1)!;
    expect(ultima.url.searchParams.get('meses')).toBe('24');
  });

  it('formata o nome do mês', () => {
    expect(nomeMes('2026-03')).toBe('Março/2026');
  });
});

describe('relatórios — período e CSV (RF-REL-05)', () => {
  it('aplica o período escolhido', async () => {
    const { chamadas } = renderizarComUsuario(<TelaRelatorios />, {
      perfil: 'FINANCEIRO',
      api: API,
    });
    await screen.findByRole('table', { name: 'Demonstrativo de resultado' });
    const periodo = screen.getByRole('form', { name: 'Período' });
    const de = within(periodo).getByLabelText('De');
    await userEvent.clear(de);
    await userEvent.type(de, '2026-10-01');
    await userEvent.click(within(periodo).getByRole('button', { name: 'Aplicar' }));
    const ultima = chamadas.filter((c) => c.url.pathname === '/api/relatorios/dre').at(-1)!;
    expect(ultima.url.searchParams.get('inicio')).toBe('2026-10-01');
  });

  it('exporta o CSV do relatório aberto, com o BOM para o Excel', async () => {
    const blobs: Blob[] = [];
    const originais = { criar: URL.createObjectURL, revogar: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b);
      return 'blob:teste';
    });
    URL.revokeObjectURL = vi.fn();
    const clique = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const { chamadas } = renderizarComUsuario(<TelaRelatorios />, {
      perfil: 'FINANCEIRO',
      api: API,
    });
    await screen.findByRole('table', { name: 'Demonstrativo de resultado' });
    await userEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));

    const csv = chamadas.find((c) => c.url.searchParams.get('formato') === 'csv')!;
    expect(csv.url.pathname).toBe('/api/relatorios/dre');
    expect(clique).toHaveBeenCalled();
    const bytes = await new Promise<ArrayBuffer>((ok) => {
      const leitor = new FileReader();
      leitor.onload = () => ok(leitor.result as ArrayBuffer);
      leitor.readAsArrayBuffer(blobs[0]);
    });
    const texto = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    // O simulador da API devolve o texto em JSON; no servidor real o CSV chega sem aspas.
    expect(texto.startsWith('\uFEFF')).toBe(true);
    expect(texto).toContain('Linha;Valor (R$)');
    clique.mockRestore();
    URL.createObjectURL = originais.criar;
    URL.revokeObjectURL = originais.revogar;
  });
});
