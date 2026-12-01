import { readFileSync } from 'node:fs';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hojeNaLoja, isoParaData, somarDias } from '@vitalis/shared';
import { bancoDeTeste, carregarSeed, criarAppDeTeste, loginComo } from '../../../test/helpers';
import { emTransacao, eventos } from '../../core';

const db = bancoDeTeste();
const pastaNfe = new URL('../../../../docs/exemplos/nfe/', import.meta.url);
const XMLS = ['nfe-01-vale-verde.xml', 'nfe-02-medfarma.xml', 'nfe-03-panaceia.xml'];
const lerXml = (nome: string) => readFileSync(new URL(nome, pastaNfe));

async function preparar() {
  await carregarSeed();
  const app = await criarAppDeTeste();
  const { autorizacao, usuario } = await loginComo('FARMACEUTICO');
  return { app, autorizacao, usuario };
}

async function importar(
  app: Awaited<ReturnType<typeof criarAppDeTeste>>,
  auth: string,
  xml: Buffer,
) {
  return request(app)
    .post('/api/estoque/entradas-nfe')
    .set('Authorization', auth)
    .attach('arquivo', xml, 'nota.xml');
}

describe('entrada por NF-e (RF-EST-01)', () => {
  it('importa os três XMLs de exemplo com lotes, validade e duplicatas', async () => {
    const { app, autorizacao } = await preparar();
    for (const nome of XMLS) {
      const res = await importar(app, autorizacao, lerXml(nome));
      expect(res.status, nome).toBe(201);
      expect(res.body.itens.length).toBeGreaterThan(0);
      expect(res.body.duplicatas.length).toBeGreaterThan(0);
    }
    const nota = await db.notaEntrada.findFirstOrThrow({
      where: { numero: '118442' },
      include: { duplicatas: true, itens: true },
    });
    expect(nota.valorTotalCentavos).toBe(91_100);
    expect(nota.duplicatas.map((d) => d.valorCentavos)).toEqual([45_550, 45_550]);

    const lote = await db.lote.findFirstOrThrow({ where: { numero: 'AX9310' } });
    expect(lote.quantidade).toBe(30);
    expect(lote.validade.toISOString().slice(0, 10)).toBe('2028-03-31');
    expect(lote.custoUnitarioCentavos).toBe(1290);

    // RF-EST-07: entradas de antimicrobiano e controlado no livro; losartana (livre) não entra.
    const movimentos = await db.movimentoControlado.findMany({ where: { origemId: nota.id } });
    expect(movimentos.map((m) => m.loteNumero).sort()).toEqual(['AX9310', 'CZ0533']);
    expect(movimentos.every((m) => m.tipo === 'ENTRADA' && m.status === 'OK')).toBe(true);
  });

  it('recusa nota já importada (mesma chave)', async () => {
    const { app, autorizacao } = await preparar();
    expect((await importar(app, autorizacao, lerXml(XMLS[0]))).status).toBe(201);
    const repetida = await importar(app, autorizacao, lerXml(XMLS[0]));
    expect(repetida.status).toBe(409);
    expect(repetida.body.erro.mensagem).toContain('já foi importada');
    expect(await db.notaEntrada.count()).toBe(1);
  });

  it('recusa produto não cadastrado com mensagem clara e não grava nada', async () => {
    const { app, autorizacao } = await preparar();
    const xml = lerXml(XMLS[0]).toString().replaceAll('7891000000006', '7899999999999');
    const res = await importar(app, autorizacao, Buffer.from(xml));
    expect(res.status).toBe(422);
    expect(res.body.erro.mensagem).toContain('Produto não cadastrado');
    expect(res.body.erro.mensagem).toContain('7899999999999');
    expect(await db.notaEntrada.count()).toBe(0);
    expect(await db.lote.count({ where: { numero: 'AX9310' } })).toBe(0);
  });

  it('recusa arquivo que não é NF-e e exige perfil farmacêutico', async () => {
    const { app, autorizacao } = await preparar();
    const invalido = await importar(app, autorizacao, Buffer.from('<nota>nada</nota>'));
    expect(invalido.status).toBe(400);

    const atendente = await loginComo('ATENDENTE');
    const proibido = await importar(app, atendente.autorizacao, lerXml(XMLS[0]));
    expect(proibido.status).toBe(403);
  });
});

describe('produtos, alertas e perdas', () => {
  it('lista produtos com saldo por lote e filtros (RF-EST-02, RF-EST-04)', async () => {
    const { app, autorizacao } = await preparar();
    const todos = await request(app).get('/api/estoque/produtos').set('Authorization', autorizacao);
    expect(todos.status).toBe(200);
    expect(todos.body).toHaveLength(30);
    const p = todos.body[0];
    expect(p.saldoTotal).toBe(
      p.lotes.reduce((s: number, l: { quantidade: number }) => s + l.quantidade, 0),
    );

    const controlados = await request(app)
      .get('/api/estoque/produtos?filtro=controlados')
      .set('Authorization', autorizacao);
    expect(controlados.body).toHaveLength(7);

    const alertas = await request(app)
      .get('/api/estoque/alertas')
      .set('Authorization', autorizacao);
    expect(alertas.body.lotesVencendo.length).toBeGreaterThan(0);
    expect(alertas.body.lotesVencidos.length).toBeGreaterThan(0);
    expect(alertas.body.abaixoMinimo.length).toBeGreaterThan(0);
    for (const l of alertas.body.lotesVencendo) {
      expect(l.diasParaVencer).toBeGreaterThanOrEqual(0);
      expect(l.diasParaVencer).toBeLessThanOrEqual(60);
    }
  });

  it('exige a lista da Portaria 344 para produto controlado (RF-EST-03)', async () => {
    const { app, autorizacao } = await preparar();
    const produto = await db.produto.findFirstOrThrow({ where: { tipoControle: 'NENHUM' } });
    const sem = await request(app)
      .put(`/api/estoque/produtos/${produto.id}`)
      .set('Authorization', autorizacao)
      .send({ tipoControle: 'CONTROLADO' });
    expect(sem.status).toBe(400);
    const com = await request(app)
      .put(`/api/estoque/produtos/${produto.id}`)
      .set('Authorization', autorizacao)
      .send({ tipoControle: 'CONTROLADO', listaPortaria344: 'C1', estoqueMinimo: 3 });
    expect(com.status).toBe(200);
    expect(com.body).toMatchObject({
      tipoControle: 'CONTROLADO',
      listaPortaria344: 'C1',
      estoqueMinimo: 3,
    });
  });

  it('registra perda baixando o lote e recusa saldo insuficiente (RF-EST-05)', async () => {
    const { app, autorizacao } = await preparar();
    const lote = await db.lote.findFirstOrThrow({
      where: { quantidade: { gte: 2 }, produto: { tipoControle: 'CONTROLADO' } },
    });
    const res = await request(app)
      .post('/api/estoque/perdas')
      .set('Authorization', autorizacao)
      .send({ loteId: lote.id, quantidade: 2, motivo: 'AVARIA', observacao: 'Caixa amassada' });
    expect(res.status).toBe(201);
    expect(res.body.usuarioNome).toBeTruthy();
    expect((await db.lote.findUniqueOrThrow({ where: { id: lote.id } })).quantidade).toBe(
      lote.quantidade - 2,
    );
    const movimento = await db.movimentoControlado.findFirstOrThrow({
      where: { origemTipo: 'PERDA' },
    });
    expect(movimento).toMatchObject({ tipo: 'PERDA', quantidade: 2, loteId: lote.id });

    const demais = await request(app)
      .post('/api/estoque/perdas')
      .set('Authorization', autorizacao)
      .send({ loteId: lote.id, quantidade: 9999, motivo: 'FURTO' });
    expect(demais.status).toBe(422);

    const atendente = await loginComo('ATENDENTE');
    const proibido = await request(app)
      .post('/api/estoque/perdas')
      .set('Authorization', atendente.autorizacao)
      .send({ loteId: lote.id, quantidade: 1, motivo: 'AVARIA' });
    expect(proibido.status).toBe(403);
  });
});

describe('inventário (RF-EST-06)', () => {
  it('abre, registra contagens, exige todas e ajusta as diferenças ao fechar', async () => {
    const { app, autorizacao } = await preparar();
    const aberto = await request(app)
      .post('/api/estoque/inventarios')
      .set('Authorization', autorizacao)
      .send({ observacao: 'Inventário mensal' });
    expect(aberto.status).toBe(201);
    const { id, itens } = aberto.body;
    expect(itens.length).toBeGreaterThan(0);

    const segundo = await request(app)
      .post('/api/estoque/inventarios')
      .set('Authorization', autorizacao)
      .send({});
    expect(segundo.status).toBe(409);

    const [primeiro, ...resto] = itens;
    await request(app)
      .put(`/api/estoque/inventarios/${id}/contagens`)
      .set('Authorization', autorizacao)
      .send({
        contagens: [{ loteId: primeiro.loteId, quantidadeContada: primeiro.quantidadeSistema - 1 }],
      });

    const incompleto = await request(app)
      .post(`/api/estoque/inventarios/${id}/fechar`)
      .set('Authorization', autorizacao);
    expect(incompleto.status).toBe(422);

    const contagens = await request(app)
      .put(`/api/estoque/inventarios/${id}/contagens`)
      .set('Authorization', autorizacao)
      .send({
        contagens: resto.map((i: { loteId: number; quantidadeSistema: number }) => ({
          loteId: i.loteId,
          quantidadeContada: i.quantidadeSistema,
        })),
      });
    expect(contagens.body.itens[0].diferenca).toBe(-1);

    const fechado = await request(app)
      .post(`/api/estoque/inventarios/${id}/fechar`)
      .set('Authorization', autorizacao);
    expect(fechado.status).toBe(200);
    expect(fechado.body.status).toBe('FECHADO');
    expect(fechado.body.fechadoPorNome).toBeTruthy();
    const lote = await db.lote.findUniqueOrThrow({ where: { id: primeiro.loteId } });
    expect(lote.quantidade).toBe(primeiro.quantidadeSistema - 1);
  });
});

/** Cria uma venda mínima direto no banco (o módulo de vendas pode não existir). */
async function criarVendaControlada(opcoes: { comReceita: boolean; quantidade?: number }) {
  const operador = await db.usuario.findFirstOrThrow({ where: { perfil: 'ATENDENTE' } });
  const lote = await db.lote.findFirstOrThrow({
    where: { produto: { tipoControle: 'ANTIMICROBIANO' }, quantidade: { gte: 3 } },
    include: { produto: true },
  });
  const quantidade = opcoes.quantidade ?? 1;
  const venda = await db.venda.create({
    data: {
      operadorId: operador.id,
      subtotalCentavos: lote.produto.precoVendaCentavos * quantidade,
      totalCentavos: lote.produto.precoVendaCentavos * quantidade,
      formaPagamento: 'DINHEIRO',
      itens: {
        create: {
          produtoId: lote.produtoId,
          loteId: lote.id,
          quantidade,
          precoUnitarioCentavos: lote.produto.precoVendaCentavos,
          subtotalCentavos: lote.produto.precoVendaCentavos * quantidade,
        },
      },
      receitas: opcoes.comReceita
        ? {
            create: {
              tipo: 'ANTIMICROBIANO',
              numero: 'R-123',
              prescritorNome: 'Dra. Paula Reis',
              crm: '45678',
              uf: 'MG',
              dataEmissao: isoParaData(hojeNaLoja()),
              pacienteNome: 'João Pereira',
              pacienteIdade: 41,
              pacienteSexo: 'M',
            },
          }
        : undefined,
    },
  });
  await db.lote.update({ where: { id: lote.id }, data: { quantidade: { decrement: quantidade } } });
  return { venda, lote };
}

describe('livro de controlados e SNGPC (RF-EST-07 a 09, RNF-EST-02)', () => {
  const periodo = () => ({ inicio: somarDias(hojeNaLoja(), -1), fim: hojeNaLoja() });

  it('escritura a saída da venda na transação do evento venda.finalizada', async () => {
    const { app } = await preparar();
    void app; // carrega o módulo e registra os ouvintes
    const { venda, lote } = await criarVendaControlada({ comReceita: true, quantidade: 2 });
    await emTransacao((tx) => eventos.emitir('venda.finalizada', { vendaId: venda.id }, tx));
    const mov = await db.movimentoControlado.findFirstOrThrow({ where: { origemTipo: 'VENDA' } });
    expect(mov).toMatchObject({ tipo: 'SAIDA', quantidade: 2, loteId: lote.id, status: 'OK' });
    expect(mov.receitaId).not.toBeNull();
  });

  it('marca inconsistências, bloqueia a transmissão e corrige sem apagar o original', async () => {
    const { app, autorizacao } = await preparar();
    const { venda } = await criarVendaControlada({ comReceita: false });
    await emTransacao((tx) => eventos.emitir('venda.finalizada', { vendaId: venda.id }, tx));

    // Movimento com número de lote diferente do estoque.
    const lote = await db.lote.findFirstOrThrow({
      where: { produto: { tipoControle: 'CONTROLADO' } },
    });
    await db.movimentoControlado.create({
      data: {
        produtoId: lote.produtoId,
        loteId: lote.id,
        loteNumero: 'NAO-EXISTE',
        tipo: 'PERDA',
        quantidade: 1,
        origemTipo: 'PERDA',
      },
    });

    const validar = () =>
      request(app)
        .post('/api/estoque/controlados/validar')
        .set('Authorization', autorizacao)
        .send(periodo());
    const transmitir = () =>
      request(app)
        .post('/api/estoque/controlados/transmissoes')
        .set('Authorization', autorizacao)
        .send(periodo());
    const corrigir = (id: number, corpo: object) =>
      request(app)
        .post(`/api/estoque/controlados/movimentos/${id}/correcao`)
        .set('Authorization', autorizacao)
        .send(corpo);

    const validacao = await validar();
    expect(validacao.status).toBe(200);
    expect(validacao.body.inconsistentes).toBe(2);
    const motivos = validacao.body.movimentos.flatMap(
      (m: { inconsistencias: string[] }) => m.inconsistencias,
    );
    expect(motivos).toContain('Saída sem receita');
    expect(motivos).toContain('Lote não encontrado no estoque');

    expect((await transmitir()).status).toBe(422);
    expect(await db.transmissaoSngpc.count()).toBe(0);

    // Correções: novos movimentos apontam para os originais.
    const [saida, perda] = validacao.body.movimentos;
    const correcaoSaida = await corrigir(saida.id, {
      justificativa: 'Receita apresentada depois',
      receita: {
        numero: 'R-999',
        prescritorNome: 'Dr. Ivo Santos',
        crm: '12345',
        uf: 'MG',
        dataEmissao: hojeNaLoja(),
        pacienteNome: 'Maria Santos',
        pacienteIdade: 60,
        pacienteSexo: 'F',
      },
    });
    expect(correcaoSaida.status).toBe(201);
    expect(correcaoSaida.body).toMatchObject({ corrigeMovimentoId: saida.id, status: 'OK' });
    expect(correcaoSaida.body.receita.numero).toBe('R-999');

    // Correção com quantidade maior que o saldo que o lote tinha: continua inconsistente.
    const excessiva = await corrigir(perda.id, {
      justificativa: 'Lote digitado errado',
      loteId: lote.id,
      quantidade: lote.quantidade + 50,
    });
    expect(excessiva.status).toBe(201);
    const revalidacao = await validar();
    expect(revalidacao.body.inconsistentes).toBe(1);
    expect(
      revalidacao.body.movimentos.find((m: { id: number }) => m.id === excessiva.body.id)
        .inconsistencias[0],
    ).toMatch(/^Quantidade maior que o saldo/);

    // O original continua no livro, sem alteração dos dados, e só o mais recente pode ser corrigido.
    const original = await db.movimentoControlado.findUniqueOrThrow({ where: { id: perda.id } });
    expect(original).toMatchObject({ loteNumero: 'NAO-EXISTE', quantidade: 1 });
    expect((await corrigir(perda.id, { justificativa: 'Outra correção' })).status).toBe(422);
    expect(
      (await corrigir(excessiva.body.id, { justificativa: 'Quantidade certa', quantidade: 1 }))
        .status,
    ).toBe(201);

    const transmissao = await transmitir();
    expect(transmissao.status).toBe(201);
    expect(transmissao.body.protocolo).toMatch(/^SIM\d{14}$/);
    expect(transmissao.body.totalMovimentos).toBe(2);

    const arquivo = await request(app)
      .get(`/api/estoque/controlados/transmissoes/${transmissao.body.id}/arquivo`)
      .set('Authorization', autorizacao);
    expect(arquivo.headers['content-type']).toContain('application/xml');
    expect(arquivo.text).toContain('<mensagemSNGPC');
    expect(arquivo.text).toContain('R-999');

    const status = await request(app)
      .get('/api/estoque/sngpc/status')
      .set('Authorization', autorizacao);
    expect(status.body).toMatchObject({
      situacao: 'EM_DIA',
      inconsistencias: 0,
      pendentesEnvio: 0,
    });
    expect(status.body.ultimaTransmissao.protocolo).toBe(transmissao.body.protocolo);
  });

  it('registra a devolução no livro quando a venda é cancelada', async () => {
    await preparar();
    const { venda } = await criarVendaControlada({ comReceita: true });
    await emTransacao((tx) => eventos.emitir('venda.finalizada', { vendaId: venda.id }, tx));
    const item = await db.itemVenda.findFirstOrThrow({ where: { vendaId: venda.id } });
    await db.itemVenda.update({
      where: { id: item.id },
      data: { cancelado: true, motivoCancelamento: 'Desistência' },
    });
    await emTransacao((tx) =>
      eventos.emitir(
        'venda.cancelada',
        { vendaId: venda.id, itensCanceladosIds: [item.id], vendaInteira: true },
        tx,
      ),
    );
    const devolucao = await db.movimentoControlado.findFirstOrThrow({
      where: { origemTipo: 'CANCELAMENTO_VENDA' },
    });
    expect(devolucao).toMatchObject({ tipo: 'ENTRADA', quantidade: 1, origemId: venda.id });
  });

  it('restringe o livro de controlados a farmacêutico e administrador', async () => {
    const { app } = await preparar();
    const atendente = await loginComo('ATENDENTE');
    const res = await request(app)
      .get('/api/estoque/controlados/movimentos')
      .set('Authorization', atendente.autorizacao);
    expect(res.status).toBe(403);
    const status = await request(app)
      .get('/api/estoque/sngpc/status')
      .set('Authorization', atendente.autorizacao);
    expect(status.status).toBe(200);
  });
});
