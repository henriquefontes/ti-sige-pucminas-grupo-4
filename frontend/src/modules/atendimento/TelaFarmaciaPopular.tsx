import { useState, type FormEvent } from 'react';
import { hojeNaLoja, rotasAtendimento, rotasEstoque } from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarData, formatarDataHora } from '../../core/formatos';
import { Botao, CampoTexto, Cartao, Selecao, Tabela, useAviso } from '../../core/ui';
import { useCarregar, useValorAtrasado } from './comum';

interface ItemForm {
  produtoId: string;
  quantidade: string;
}

/** RF-ATD-07 (simulado): dispensação exige CPF do cliente e os dados da receita. */
export function TelaFarmaciaPopular() {
  const { avisar } = useAviso();
  const dispensacoes = useCarregar(() => chamar(rotasAtendimento.listarDispensacoes));
  // A lista de produtos vem do estoque; sem o módulo, o campo fica vazio.
  const produtos = useCarregar(() => chamar(rotasEstoque.listarProdutos).catch(() => []));

  const [buscaCliente, setBuscaCliente] = useState('');
  const termo = useValorAtrasado(buscaCliente.trim());
  const clientes = useCarregar(
    () =>
      termo.length >= 3
        ? chamar(rotasAtendimento.listarClientes, { query: { busca: termo } })
        : Promise.resolve([]),
    [termo],
  );
  const [clienteId, setClienteId] = useState('');
  const [numeroReceita, setNumeroReceita] = useState('');
  const [dataReceita, setDataReceita] = useState(hojeNaLoja());
  const [crm, setCrm] = useState('');
  const [uf, setUf] = useState('MG');
  const [itens, setItens] = useState<ItemForm[]>([{ produtoId: '', quantidade: '1' }]);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const alterarItem = (i: number, campo: keyof ItemForm, valor: string) =>
    setItens((lista) => lista.map((item, j) => (j === i ? { ...item, [campo]: valor } : item)));

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!clienteId) return setErro('Identifique o cliente pelo CPF ou nome');
    if (!numeroReceita || !crm || uf.length !== 2) return setErro('Preencha os dados da receita');
    const validos = itens.filter((i) => i.produtoId && Number(i.quantidade) > 0);
    if (validos.length === 0) return setErro('Inclua ao menos um item');
    setSalvando(true);
    setErro(null);
    try {
      const d = await chamar(rotasAtendimento.criarDispensacao, {
        corpo: {
          clienteId: Number(clienteId),
          numeroReceita,
          dataReceita,
          crmPrescritor: crm,
          ufCrm: uf,
          itens: validos.map((i) => ({
            produtoId: Number(i.produtoId),
            quantidade: Number(i.quantidade),
          })),
        },
      });
      avisar(`Dispensação registrada · autorização ${d.autorizacao}`);
      setNumeroReceita('');
      setCrm('');
      setItens([{ produtoId: '', quantidade: '1' }]);
      await dispensacoes.recarregar();
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
      <Cartao
        titulo="Nova dispensação"
        extra={<span className="texto-suave">Autorização simulada</span>}
        comPadding
      >
        <form className="atd-form" onSubmit={salvar}>
          <div className="atd-grade-2">
            <CampoTexto
              rotulo="Cliente (CPF ou nome)"
              value={buscaCliente}
              onChange={(e) => setBuscaCliente(e.target.value)}
            />
            <Selecao
              rotulo="Cliente encontrado"
              vazio={termo.length >= 3 ? 'Selecione' : 'Digite ao menos 3 caracteres'}
              value={clienteId}
              onChange={(e) => setClienteId(e.target.value)}
              opcoes={(clientes.dados ?? []).map((c) => ({
                valor: String(c.id),
                rotulo: `${c.nome} · ${c.cpf}`,
              }))}
            />
          </div>
          <div className="atd-grade-3">
            <CampoTexto
              rotulo="Nº da receita"
              value={numeroReceita}
              onChange={(e) => setNumeroReceita(e.target.value)}
            />
            <CampoTexto
              rotulo="Data da receita"
              type="date"
              max={hojeNaLoja()}
              value={dataReceita}
              onChange={(e) => setDataReceita(e.target.value)}
            />
            <div className="atd-grade-2">
              <CampoTexto rotulo="CRM" value={crm} onChange={(e) => setCrm(e.target.value)} />
              <CampoTexto
                rotulo="UF"
                maxLength={2}
                value={uf}
                onChange={(e) => setUf(e.target.value.toUpperCase())}
              />
            </div>
          </div>
          <div className="atd-itens">
            {itens.map((item, i) => (
              <div key={i} className="atd-item">
                <Selecao
                  rotulo={`Produto ${i + 1}`}
                  vazio="Selecione"
                  value={item.produtoId}
                  onChange={(e) => alterarItem(i, 'produtoId', e.target.value)}
                  opcoes={(produtos.dados ?? []).map((p) => ({
                    valor: String(p.id),
                    rotulo: p.nome,
                  }))}
                />
                <CampoTexto
                  rotulo="Quantidade"
                  type="number"
                  min={1}
                  value={item.quantidade}
                  onChange={(e) => alterarItem(i, 'quantidade', e.target.value)}
                />
                <Botao
                  variante="fantasma"
                  disabled={itens.length === 1}
                  onClick={() => setItens((l) => l.filter((_, j) => j !== i))}
                >
                  Remover
                </Botao>
              </div>
            ))}
          </div>
          <div className="atd-acoes" style={{ justifyContent: 'space-between' }}>
            <Botao onClick={() => setItens((l) => [...l, { produtoId: '', quantidade: '1' }])}>
              Adicionar item
            </Botao>
            <Botao variante="primario" type="submit" carregando={salvando}>
              Registrar dispensação
            </Botao>
          </div>
          {erro && (
            <p className="campo__erro" role="alert">
              {erro}
            </p>
          )}
        </form>
      </Cartao>

      <div className="atd-secao">
        <Cartao titulo="Dispensações registradas">
          <Tabela
            legenda="Dispensações registradas"
            linhas={dispensacoes.dados ?? []}
            chaveLinha={(d) => d.id}
            vazio="Nenhuma dispensação registrada."
            colunas={[
              { chave: 'criadoEm', titulo: 'Data', render: (d) => formatarDataHora(d.criadoEm) },
              {
                chave: 'cliente',
                titulo: 'Cliente',
                render: (d) => `${d.cliente.nome} · ${d.cliente.cpf}`,
              },
              {
                chave: 'receita',
                titulo: 'Receita',
                render: (d) =>
                  `${d.numeroReceita} · ${formatarData(d.dataReceita)} · CRM-${d.ufCrm} ${d.crmPrescritor}`,
              },
              {
                chave: 'itens',
                titulo: 'Itens',
                render: (d) => d.itens.map((i) => `${i.quantidade}× ${i.produtoNome}`).join(', '),
              },
              {
                chave: 'autorizacao',
                titulo: 'Autorização',
                render: (d) => <span className="mono">{d.autorizacao}</span>,
              },
              { chave: 'usuarioNome', titulo: 'Responsável' },
            ]}
          />
        </Cartao>
      </div>
    </>
  );
}
