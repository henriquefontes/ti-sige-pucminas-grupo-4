import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  hojeNaLoja,
  somarDias,
  type PreviaVendaEntrada,
  type PreviaVendaResposta,
  type ProdutoVenda,
} from '@vitalis/shared';
import { renderizarComUsuario } from '../../testes/utilitarios';
import { problemaNaReceita, RECEITA_VAZIA } from './receita';
import { TelaVendas } from './TelaVendas';

const produto = (dados: Partial<ProdutoVenda>): ProdutoVenda => ({
  id: 1,
  nome: 'Dipirona 500mg · 10 comp.',
  principioAtivo: 'Dipirona sódica',
  codigoBarras: '7891000000001',
  classe: 'GENERICO',
  tipoControle: 'NENHUM',
  listaPortaria344: null,
  precoVendaCentavos: 690,
  saldoTotal: 184,
  loteSugerido: {
    id: 11,
    numero: 'DP2291',
    validade: '2028-03-31',
    quantidade: 184,
    vencido: false,
  },
  lotes: [
    { id: 10, numero: 'DP1100', validade: '2026-01-31', quantidade: 3, vencido: true },
    { id: 11, numero: 'DP2291', validade: '2028-03-31', quantidade: 184, vencido: false },
  ],
  ...dados,
});

const DIPIRONA = produto({});
const AMOXICILINA = produto({
  id: 2,
  nome: 'Amoxicilina 500mg · 21 cáps.',
  principioAtivo: 'Amoxicilina',
  codigoBarras: '7891000000024',
  tipoControle: 'ANTIMICROBIANO',
  precoVendaCentavos: 3250,
  loteSugerido: {
    id: 21,
    numero: 'AX8812',
    validade: '2027-11-30',
    quantidade: 42,
    vencido: false,
  },
  lotes: [{ id: 21, numero: 'AX8812', validade: '2027-11-30', quantidade: 42, vencido: false }],
});
const POR_CODIGO: Record<string, ProdutoVenda> = {
  [DIPIRONA.codigoBarras]: DIPIRONA,
  [AMOXICILINA.codigoBarras]: AMOXICILINA,
};

/** Prévia simulada: calcula com os preços dos produtos acima. */
function previaSimulada(corpo: unknown): PreviaVendaResposta {
  const entrada = corpo as PreviaVendaEntrada;
  const itens = entrada.itens.map((i) => {
    const p = [DIPIRONA, AMOXICILINA].find((x) => x.id === i.produtoId)!;
    const lote = p.lotes.find((l) => l.id === i.loteId) ?? p.loteSugerido!;
    return {
      produtoId: p.id,
      produtoNome: p.nome,
      loteId: lote.id,
      loteNumero: lote.numero,
      validade: lote.validade,
      quantidade: i.quantidade,
      precoUnitarioCentavos: p.precoVendaCentavos,
      subtotalCentavos: p.precoVendaCentavos * i.quantidade,
      tipoControle: p.tipoControle,
    };
  });
  const subtotal = itens.reduce((s, i) => s + i.subtotalCentavos, 0);
  const antimicrobiano = itens.some((i) => i.tipoControle === 'ANTIMICROBIANO');
  return {
    itens,
    subtotalCentavos: subtotal,
    descontoCentavos: 0,
    totalCentavos: subtotal,
    desconto: { convenioId: null, descricao: null },
    exigeReceita: antimicrobiano,
    tiposReceita: antimicrobiano ? ['ANTIMICROBIANO'] : [],
  };
}

function abrirTela() {
  return renderizarComUsuario(<TelaVendas />, {
    perfil: 'ATENDENTE',
    api: {
      'GET /api/vendas/produtos': [],
      'POST /api/vendas/previa': previaSimulada,
      ...Object.fromEntries(
        Object.entries(POR_CODIGO).map(([codigo, p]) => [
          `GET /api/vendas/produtos/codigo/${codigo}`,
          p,
        ]),
      ),
    },
  });
}

describe('tela de vendas (RF-VEN-01 a 06, RNF-VEN-02)', () => {
  it('adiciona o item pelo código de barras com Enter, com o lote FEFO', async () => {
    abrirTela();
    const busca = await screen.findByLabelText('Buscar produto');
    expect(busca).toHaveFocus();
    // O leitor "digita" o código e envia Enter.
    await userEvent.type(busca, `${DIPIRONA.codigoBarras}{enter}`);

    const itens = await screen.findByRole('table', { name: 'Itens da venda' });
    expect(within(itens).getByText(DIPIRONA.nome)).toBeInTheDocument();
    const lote = within(itens).getByLabelText(`Lote de ${DIPIRONA.nome}`) as HTMLSelectElement;
    expect(lote.value).toBe('11');
    // RF-VEN-03: o lote vencido aparece bloqueado.
    expect(within(lote).getByRole('option', { name: /DP1100.*vencido/ })).toBeDisabled();
    await waitFor(() => expect(busca).toHaveFocus());
    expect(busca).toHaveValue('');

    // Segunda leitura do mesmo produto soma a quantidade.
    await userEvent.type(busca, `${DIPIRONA.codigoBarras}{enter}`);
    await waitFor(() =>
      expect(within(itens).getByLabelText(`Quantidade de ${DIPIRONA.nome}`)).toHaveTextContent('2'),
    );
    expect(await screen.findByLabelText('Total da venda')).toHaveTextContent('R$ 13,80');
  });

  it('bloqueia finalizar enquanto a receita do antimicrobiano estiver incompleta', async () => {
    abrirTela();
    const busca = await screen.findByLabelText('Buscar produto');
    await userEvent.type(busca, `${AMOXICILINA.codigoBarras}{enter}`);
    const bloco = await screen.findByRole('group', { name: /Retenção de receita/ });
    await userEvent.click(screen.getByRole('button', { name: 'Pix' }));
    const finalizar = screen.getByRole('button', { name: 'Finalizar venda' });
    expect(finalizar).toBeDisabled();

    const preencher = async (rotulo: string, valor: string) =>
      userEvent.type(within(bloco).getByLabelText(rotulo), valor);
    await preencher('Nº da receita', '0098-221');
    await preencher('Prescritor', 'Dr. Paulo Lima');
    await preencher('CRM', '45120');
    await preencher('UF', 'MG');
    await preencher('Paciente', 'João Pereira');
    await preencher('Idade', '54');
    await userEvent.selectOptions(within(bloco).getByLabelText('Sexo'), 'M');
    // Receita com 11 dias: antimicrobiano continua bloqueado (RF-VEN-05).
    await preencher('Data da prescrição', somarDias(hojeNaLoja(), -11));
    expect(finalizar).toBeDisabled();
    expect(within(bloco).getByText(/limite é 10 dias/)).toBeInTheDocument();

    await userEvent.clear(within(bloco).getByLabelText('Data da prescrição'));
    await preencher('Data da prescrição', hojeNaLoja());
    await waitFor(() => expect(finalizar).toBeEnabled());
  });

  it('não habilita convênio sem cliente conveniado', async () => {
    abrirTela();
    await userEvent.type(
      await screen.findByLabelText('Buscar produto'),
      `${DIPIRONA.codigoBarras}{enter}`,
    );
    await screen.findByText(DIPIRONA.nome);
    expect(screen.getByRole('button', { name: 'Convênio' })).toBeDisabled();
  });
});

describe('regras da receita (RF-VEN-04, RF-VEN-05)', () => {
  const completa = {
    ...RECEITA_VAZIA,
    numero: '1',
    prescritorNome: 'Dra. Ana',
    crm: '123',
    uf: 'MG',
    dataEmissao: hojeNaLoja(),
    pacienteNome: 'Paciente',
    pacienteIdade: '30',
    pacienteSexo: 'F',
  };

  it('exige todos os campos e aceita receita completa', () => {
    expect(problemaNaReceita('ANTIMICROBIANO', RECEITA_VAZIA)).toMatch(/^Preencha/);
    expect(problemaNaReceita('ANTIMICROBIANO', { ...completa, pacienteSexo: '' })).toContain(
      'sexo',
    );
    expect(problemaNaReceita('ANTIMICROBIANO', completa)).toBeNull();
  });

  it('limita o antimicrobiano a 10 dias, mas não a receita de controle especial', () => {
    const antiga = { ...completa, dataEmissao: somarDias(hojeNaLoja(), -11) };
    expect(problemaNaReceita('ANTIMICROBIANO', antiga)).toContain('10 dias');
    expect(
      problemaNaReceita('ANTIMICROBIANO', { ...antiga, dataEmissao: somarDias(hojeNaLoja(), -10) }),
    ).toBeNull();
    expect(problemaNaReceita('CONTROLE_ESPECIAL', antiga)).toBeNull();
  });
});
