import { useEffect, useState } from 'react';
import { rotasEstoque, type InventarioDetalhe } from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarDataHora, formatarMesAno } from '../../core/formatos';
import {
  Botao,
  CabecalhoPagina,
  Carregando,
  Cartao,
  Etiqueta,
  Modal,
  Tabela,
  useAviso,
} from '../../core/ui';
import { useCarregar } from './comum';

/** RF-EST-06: abrir o inventário, digitar as contagens, ver as diferenças e fechar. */
export function TelaInventario() {
  const { avisar } = useAviso();
  const lista = useCarregar(() => chamar(rotasEstoque.listarInventarios));
  const aberto = lista.dados?.find((i) => i.status === 'ABERTO') ?? null;
  const [detalhe, setDetalhe] = useState<InventarioDetalhe | null>(null);
  const [contagens, setContagens] = useState<Record<number, string>>({});
  const [ocupado, setOcupado] = useState(false);
  const [confirmarFechamento, setConfirmarFechamento] = useState(false);

  const carregarDetalhe = async (id: number) => {
    const d = await chamar(rotasEstoque.obterInventario, { params: { id } });
    setDetalhe(d);
    setContagens(
      Object.fromEntries(
        d.itens.map((i) => [
          i.loteId,
          i.quantidadeContada === null ? '' : String(i.quantidadeContada),
        ]),
      ),
    );
  };

  useEffect(() => {
    if (aberto) void carregarDetalhe(aberto.id).catch((e) => avisar(mensagemDeErro(e), 'erro'));
    else setDetalhe(null);
  }, [aberto?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const executar = async (acao: () => Promise<void>, sucesso: string) => {
    setOcupado(true);
    try {
      await acao();
      avisar(sucesso);
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setOcupado(false);
    }
  };

  const abrir = () =>
    executar(async () => {
      await chamar(rotasEstoque.abrirInventario, { corpo: {} });
      await lista.recarregar();
    }, 'Inventário aberto');

  const salvar = () =>
    executar(async () => {
      if (!detalhe) return;
      const preenchidas = Object.entries(contagens)
        .filter(([, v]) => v !== '')
        .map(([loteId, v]) => ({ loteId: Number(loteId), quantidadeContada: Number(v) }));
      if (preenchidas.length === 0) throw new Error('Informe ao menos uma contagem');
      const d = await chamar(rotasEstoque.registrarContagens, {
        params: { id: detalhe.id },
        corpo: { contagens: preenchidas },
      });
      setDetalhe(d);
    }, 'Contagens salvas');

  const fechar = () =>
    executar(async () => {
      if (!detalhe) return;
      setConfirmarFechamento(false);
      await chamar(rotasEstoque.fecharInventario, { params: { id: detalhe.id } });
      await lista.recarregar();
    }, 'Inventário fechado e diferenças ajustadas');

  const diferencaDe = (loteId: number, sistema: number) => {
    const valor = contagens[loteId];
    return valor === '' || valor === undefined ? null : Number(valor) - sistema;
  };
  const faltando = detalhe?.itens.filter((i) => (contagens[i.loteId] ?? '') === '').length ?? 0;

  return (
    <>
      <CabecalhoPagina
        trilha="Estoque"
        titulo="Inventário"
        acoes={
          aberto ? (
            <>
              <Botao onClick={salvar} carregando={ocupado}>
                Salvar contagens
              </Botao>
              <Botao
                variante="escuro"
                disabled={ocupado || faltando > 0}
                title={faltando > 0 ? `Faltam ${faltando} lote(s) sem contagem` : undefined}
                onClick={() => setConfirmarFechamento(true)}
              >
                Fechar inventário
              </Botao>
            </>
          ) : (
            <Botao variante="primario" onClick={abrir} carregando={ocupado}>
              Abrir inventário
            </Botao>
          )
        }
      />

      {lista.carregando && !lista.dados ? (
        <Carregando />
      ) : detalhe ? (
        <Cartao
          titulo={`Inventário #${detalhe.id} · aberto em ${formatarDataHora(detalhe.abertoEm)} por ${detalhe.abertoPorNome}`}
          extra={<Etiqueta situacao="atencao">{faltando} sem contagem</Etiqueta>}
        >
          <Tabela
            legenda="Contagem do inventário"
            linhas={detalhe.itens}
            chaveLinha={(i) => i.id}
            colunas={[
              {
                chave: 'produto',
                titulo: 'Produto',
                valorOrdenacao: (i) => i.produtoNome,
                render: (i) => <span className="est-produto__nome">{i.produtoNome}</span>,
              },
              {
                chave: 'lote',
                titulo: 'Lote',
                render: (i) => <span className="mono">{i.loteNumero}</span>,
              },
              { chave: 'validade', titulo: 'Validade', render: (i) => formatarMesAno(i.validade) },
              {
                chave: 'sistema',
                titulo: 'Sistema',
                alinhar: 'direita',
                render: (i) => i.quantidadeSistema,
              },
              {
                chave: 'contada',
                titulo: 'Contado',
                alinhar: 'direita',
                render: (i) => (
                  <input
                    className="campo__controle est-contagem"
                    type="number"
                    min={0}
                    aria-label={`Contagem do lote ${i.loteNumero}`}
                    value={contagens[i.loteId] ?? ''}
                    onChange={(e) => setContagens((c) => ({ ...c, [i.loteId]: e.target.value }))}
                  />
                ),
              },
              {
                chave: 'diferenca',
                titulo: 'Diferença',
                alinhar: 'direita',
                render: (i) => {
                  const d = diferencaDe(i.loteId, i.quantidadeSistema);
                  if (d === null) return <span className="texto-suave">—</span>;
                  return (
                    <span className={d < 0 ? 'tom-critico' : d > 0 ? 'tom-ok' : ''}>
                      {d > 0 ? `+${d}` : d}
                    </span>
                  );
                },
              },
            ]}
          />
        </Cartao>
      ) : (
        <Cartao titulo="Inventários anteriores">
          <Tabela
            legenda="Inventários anteriores"
            linhas={lista.dados ?? []}
            chaveLinha={(i) => i.id}
            vazio="Nenhum inventário realizado. Abra um para começar a contagem."
            colunas={[
              { chave: 'id', titulo: 'Nº', render: (i) => `#${i.id}` },
              {
                chave: 'abertoEm',
                titulo: 'Aberto em',
                render: (i) => formatarDataHora(i.abertoEm),
              },
              { chave: 'abertoPorNome', titulo: 'Aberto por' },
              {
                chave: 'fechadoEm',
                titulo: 'Fechado em',
                render: (i) => formatarDataHora(i.fechadoEm),
              },
              {
                chave: 'fechadoPorNome',
                titulo: 'Responsável',
                render: (i) => i.fechadoPorNome ?? '—',
              },
            ]}
          />
        </Cartao>
      )}

      <Modal
        aberto={confirmarFechamento}
        titulo="Fechar inventário"
        aoFechar={() => setConfirmarFechamento(false)}
        rodape={
          <>
            <Botao variante="fantasma" onClick={() => setConfirmarFechamento(false)}>
              Voltar
            </Botao>
            <Botao variante="escuro" onClick={fechar} carregando={ocupado}>
              Fechar e ajustar
            </Botao>
          </>
        }
      >
        <p>
          As diferenças entre o sistema e a contagem serão ajustadas nos lotes, com o seu usuário
          como responsável. Salve as contagens antes de fechar.
        </p>
      </Modal>
    </>
  );
}
