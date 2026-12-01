import { useState } from 'react';
import { rotasAtendimento, type ClienteResumo } from '@vitalis/shared';
import { chamar } from '../../core/api';
import { formatarPercentualBp } from '../../core/formatos';
import { Botao, CampoTexto, Carregando, Cartao, Etiqueta, Tabela } from '../../core/ui';
import { formatarTelefone, useCarregar, useValorAtrasado } from './comum';
import { FichaCliente } from './FichaCliente';
import { FormCliente } from './FormCliente';

/** RF-ATD-01 a 03 e 08: lista com busca, cadastro e ficha do cliente. */
export function TelaClientes() {
  const [busca, setBusca] = useState('');
  const termo = useValorAtrasado(busca.trim());
  const clientes = useCarregar(
    () => chamar(rotasAtendimento.listarClientes, { query: { busca: termo || undefined } }),
    [termo],
  );
  const convenios = useCarregar(() => chamar(rotasAtendimento.listarConvenios));
  const [novo, setNovo] = useState(false);
  const [ficha, setFicha] = useState<number | null>(null);

  return (
    <>
      <div className="atd-barra">
        <CampoTexto
          className="atd-barra__busca"
          aria-label="Buscar cliente"
          placeholder="Buscar por nome ou CPF"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <Botao variante="escuro" onClick={() => setNovo(true)}>
          Novo cliente
        </Botao>
      </div>
      <Cartao>
        {clientes.carregando && !clientes.dados ? (
          <Carregando />
        ) : (
          <Tabela<ClienteResumo>
            legenda="Clientes"
            linhas={clientes.dados ?? []}
            chaveLinha={(c) => c.id}
            aoClicarLinha={(c) => setFicha(c.id)}
            vazio={termo ? 'Nenhum cliente encontrado.' : 'Nenhum cliente cadastrado.'}
            colunas={[
              {
                chave: 'nome',
                titulo: 'Nome',
                valorOrdenacao: (c) => c.nome,
                render: (c) => <span className="atd-nome">{c.nome}</span>,
              },
              { chave: 'cpf', titulo: 'CPF', render: (c) => <span className="mono">{c.cpf}</span> },
              {
                chave: 'telefone',
                titulo: 'Telefone',
                render: (c) => formatarTelefone(c.telefone),
              },
              {
                chave: 'convenio',
                titulo: 'Convênio',
                render: (c) =>
                  c.convenio ? (
                    <Etiqueta situacao={c.convenio.ativo ? 'ok' : 'neutro'}>
                      {c.convenio.nome} · {formatarPercentualBp(c.convenio.percentualDescontoBp)}
                    </Etiqueta>
                  ) : (
                    <span className="texto-suave">—</span>
                  ),
              },
              {
                chave: 'acoes',
                titulo: <span className="somente-leitor">Ações</span>,
                alinhar: 'direita',
                render: (c) => (
                  <Botao tamanho="pequeno" variante="fantasma" onClick={() => setFicha(c.id)}>
                    Abrir ficha
                  </Botao>
                ),
              },
            ]}
          />
        )}
      </Cartao>

      <FormCliente
        aberto={novo}
        convenios={convenios.dados ?? []}
        aoFechar={() => setNovo(false)}
        aoSalvar={(c) => {
          setNovo(false);
          setFicha(c.id);
          void clientes.recarregar();
        }}
      />
      <FichaCliente
        clienteId={ficha}
        convenios={convenios.dados ?? []}
        aoFechar={() => setFicha(null)}
        aoAlterar={() => void clientes.recarregar()}
      />
    </>
  );
}
