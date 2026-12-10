import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { PendenciaPainel, ResumoPainel, SerieVendasPainel } from '@vitalis/shared';
import { renderizarComUsuario } from '../../testes/utilitarios';
import { GraficoVendas, ListaPendencias, TelaPainel } from './TelaPainel';

const RESUMO: ResumoPainel = {
  data: '2026-12-07', // segunda-feira
  vendas: {
    totalCentavos: 594_230,
    quantidadeVendas: 124,
    ticketMedioCentavos: 4_790,
    totalSemanaAnteriorCentavos: 548_000,
    variacaoPercentual: 8.4,
  },
  lotesVencendo: { quantidadeLotes: 3, custoCentavos: 118_400, dias: 60 },
  contasPagarSemana: { totalCentavos: 1_923_290, quantidade: 4, atrasadas: 1 },
};

const serie = (dias: number): SerieVendasPainel => ({
  dias,
  totalCentavos: dias * 100_000,
  pontos: Array.from({ length: dias }, (_, i) => ({
    data: `2026-12-${String(i + 1).padStart(2, '0')}`,
    totalCentavos: 100_000 + i * 10_000,
    quantidadeVendas: 20 + i,
  })),
});

const PENDENCIAS: PendenciaPainel[] = [
  {
    tipo: 'SNGPC_INCONSISTENTE',
    titulo: '2 inconsistências no SNGPC',
    detalhe: 'Corrigir antes da transmissão',
    quantidade: 2,
    caminho: '/controlados',
    gravidade: 'ALTA',
  },
  {
    tipo: 'ABAIXO_MINIMO',
    titulo: '2 produtos abaixo do mínimo',
    detalhe: 'Losartana e Metformina · ver sugestões de reposição',
    quantidade: 2,
    caminho: '/reposicao',
    gravidade: 'MEDIA',
  },
];

const api = (resumo: ResumoPainel = RESUMO) => ({
  'GET /api/painel/resumo': resumo,
  'GET /api/painel/vendas': (_c: unknown, url: URL) => serie(Number(url.searchParams.get('dias'))),
  'GET /api/painel/pendencias': PENDENCIAS,
});

describe('painel — indicadores (RF-PAI-01, RF-PAI-04)', () => {
  it('mostra vendas, ticket médio, lotes a vencer e contas da semana', async () => {
    renderizarComUsuario(<TelaPainel />, { perfil: 'ADMIN', api: api() });
    expect(await screen.findByText('R$ 5.942,30')).toBeInTheDocument();
    expect(screen.getByText('+8,4% vs. segunda anterior')).toBeInTheDocument();
    expect(screen.getByText('R$ 47,90')).toBeInTheDocument();
    expect(screen.getByText('124 atendimentos')).toBeInTheDocument();
    expect(screen.getByText('Lotes a vencer (60 dias)')).toBeInTheDocument();
    expect(screen.getByText('R$ 1.184,00 em custo')).toBeInTheDocument();
    expect(screen.getByText('R$ 19.232,90')).toBeInTheDocument();
    expect(screen.getByText('1 conta atrasada')).toBeInTheDocument();
  });

  it('não mostra os blocos que o perfil não pode ver', async () => {
    renderizarComUsuario(<TelaPainel />, {
      perfil: 'ATENDENTE',
      api: api({ ...RESUMO, contasPagarSemana: null }),
    });
    expect(await screen.findByText('Vendas hoje')).toBeInTheDocument();
    expect(screen.getByText('Lotes a vencer (60 dias)')).toBeInTheDocument();
    expect(screen.queryByText('A pagar nos próximos 7 dias')).not.toBeInTheDocument();
  });

  it('para o financeiro, esconde os lotes', async () => {
    renderizarComUsuario(<TelaPainel />, {
      perfil: 'FINANCEIRO',
      api: api({ ...RESUMO, lotesVencendo: null }),
    });
    expect(await screen.findByText('A pagar nos próximos 7 dias')).toBeInTheDocument();
    expect(screen.queryByText(/Lotes a vencer/)).not.toBeInTheDocument();
  });
});

describe('painel — gráfico de vendas (RF-PAI-02)', () => {
  it('troca entre 7 e 30 dias', async () => {
    const { chamadas } = renderizarComUsuario(<TelaPainel />, { perfil: 'ADMIN', api: api() });
    const grafico = await screen.findByRole('list', { name: 'Vendas por dia nos últimos 7 dias' });
    expect(within(grafico).getAllByRole('listitem')).toHaveLength(7);

    await userEvent.click(screen.getByRole('tab', { name: '30 dias' }));
    const trinta = await screen.findByRole('list', { name: 'Vendas por dia nos últimos 30 dias' });
    expect(within(trinta).getAllByRole('listitem')).toHaveLength(30);
    expect(
      chamadas.filter((c) => c.url.pathname === '/api/painel/vendas').map((c) => c.url.search),
    ).toEqual(['?dias=7', '?dias=30']);
  });

  it('desenha barras proporcionais e destaca o dia de hoje', () => {
    render(<GraficoVendas serie={serie(7)} />);
    const dias = screen.getAllByRole('listitem');
    expect(dias[0]).toHaveAccessibleName('01/12/2026: R$ 1.000,00 em 20 vendas');
    const barras = dias.map((d) => d.querySelector('.pai-dia__barra') as HTMLElement);
    expect(barras[6].style.height).toBe('100%');
    expect(barras[0].style.height).toBe('63%');
    expect(barras[6]).toHaveClass('pai-dia__barra--hoje');
    expect(within(dias[0]).getByText('Ter')).toBeInTheDocument();
  });
});

describe('painel — pendências (RF-PAI-03)', () => {
  it('lista cada pendência com link para a tela correspondente', () => {
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ListaPendencias pendencias={PENDENCIAS} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: '2 inconsistências no SNGPC' })).toHaveAttribute(
      'href',
      '/controlados',
    );
    expect(screen.getByRole('link', { name: '2 produtos abaixo do mínimo' })).toHaveAttribute(
      'href',
      '/reposicao',
    );
    expect(screen.getByText(/Losartana e Metformina/)).toBeInTheDocument();
  });

  it('mostra o estado vazio quando não há pendências', () => {
    render(<ListaPendencias pendencias={[]} />);
    expect(screen.getByText('Nenhuma pendência')).toBeInTheDocument();
  });
});
