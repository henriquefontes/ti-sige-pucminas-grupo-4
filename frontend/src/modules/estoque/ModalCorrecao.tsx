import { useEffect, useState, type FormEvent } from 'react';
import {
  SEXOS,
  rotasEstoque,
  type CorrecaoMovimentoEntrada,
  type LoteEstoque,
  type MovimentoControlado,
  type Sexo,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarMesAno } from '../../core/formatos';
import { Botao, CampoTexto, Modal, Selecao, useAviso } from '../../core/ui';

interface Props {
  movimento: MovimentoControlado | null;
  aoFechar: () => void;
  aoSalvar: () => void;
}

type CamposReceita = {
  numero: string;
  prescritorNome: string;
  crm: string;
  uf: string;
  dataEmissao: string;
  pacienteNome: string;
  pacienteIdade: string;
  pacienteSexo: string;
};

/**
 * RNF-EST-02: a correção cria um novo movimento que aponta para o original.
 * O original continua no livro.
 */
export function ModalCorrecao({ movimento, aoFechar, aoSalvar }: Props) {
  const { avisar } = useAviso();
  const [justificativa, setJustificativa] = useState('');
  const [loteId, setLoteId] = useState('');
  const [quantidade, setQuantidade] = useState('');
  const [receita, setReceita] = useState<CamposReceita | null>(null);
  const [lotes, setLotes] = useState<LoteEstoque[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!movimento) return;
    setJustificativa('');
    setLoteId(movimento.loteId ? String(movimento.loteId) : '');
    setQuantidade(String(Math.abs(movimento.quantidade)));
    setErro(null);
    const r = movimento.receita;
    setReceita(
      movimento.tipo === 'SAIDA'
        ? {
            numero: r?.numero ?? '',
            prescritorNome: r?.prescritorNome ?? '',
            crm: r?.crm ?? '',
            uf: r?.uf ?? '',
            dataEmissao: r?.dataEmissao ?? '',
            pacienteNome: r?.pacienteNome ?? '',
            pacienteIdade: r?.pacienteIdade == null ? '' : String(r.pacienteIdade),
            pacienteSexo: r?.pacienteSexo ?? '',
          }
        : null,
    );
    chamar(rotasEstoque.obterProduto, { params: { id: movimento.produtoId } })
      .then((p) => setLotes(p.lotes))
      .catch(() => setLotes([]));
  }, [movimento]);

  const alterarReceita = (campo: keyof CamposReceita, valor: string) =>
    setReceita((r) => (r ? { ...r, [campo]: valor } : r));

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!movimento) return;
    if (justificativa.trim().length < 3) return setErro('Informe a justificativa da correção');
    const corpo: CorrecaoMovimentoEntrada = { justificativa: justificativa.trim() };
    if (loteId && Number(loteId) !== movimento.loteId) corpo.loteId = Number(loteId);
    if (quantidade && Number(quantidade) !== movimento.quantidade)
      corpo.quantidade = Number(quantidade);
    if (receita) {
      corpo.receita = {
        numero: receita.numero || undefined,
        prescritorNome: receita.prescritorNome || undefined,
        crm: receita.crm || undefined,
        uf: receita.uf ? receita.uf.toUpperCase() : undefined,
        dataEmissao: receita.dataEmissao || undefined,
        pacienteNome: receita.pacienteNome || undefined,
        pacienteIdade: receita.pacienteIdade ? Number(receita.pacienteIdade) : undefined,
        pacienteSexo: (receita.pacienteSexo || undefined) as Sexo | undefined,
      };
    }
    setSalvando(true);
    try {
      await chamar(rotasEstoque.corrigirMovimento, { params: { id: movimento.id }, corpo });
      avisar('Correção registrada; o movimento original foi mantido');
      aoSalvar();
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal
      aberto={movimento !== null}
      titulo="Corrigir movimento"
      aoFechar={aoFechar}
      largo
      rodape={
        <>
          <Botao variante="fantasma" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao variante="primario" type="submit" form="form-correcao" carregando={salvando}>
            Registrar correção
          </Botao>
        </>
      }
    >
      {movimento && (
        <form id="form-correcao" onSubmit={salvar} className="est-resumo">
          <p>
            <strong>{movimento.produtoNome}</strong>
            <span className="est-sub">
              {movimento.origemDescricao} · lote informado{' '}
              <span className="mono">{movimento.loteNumero}</span>
            </span>
            {movimento.inconsistencias.length > 0 && (
              <span className="est-motivos">{movimento.inconsistencias.join(' · ')}</span>
            )}
          </p>
          <div className="est-grade-2">
            <Selecao
              rotulo="Lote"
              value={loteId}
              vazio="Selecione"
              onChange={(e) => setLoteId(e.target.value)}
              opcoes={lotes.map((l) => ({
                valor: String(l.id),
                rotulo: `${l.numero} · val. ${formatarMesAno(l.validade)} · saldo ${l.quantidade}`,
              }))}
            />
            <CampoTexto
              rotulo="Quantidade"
              type="number"
              min={1}
              value={quantidade}
              onChange={(e) => setQuantidade(e.target.value)}
            />
          </div>
          {receita && (
            <div className="est-grade-2">
              <CampoTexto
                rotulo="Nº da receita"
                value={receita.numero}
                onChange={(e) => alterarReceita('numero', e.target.value)}
              />
              <CampoTexto
                rotulo="Prescritor"
                value={receita.prescritorNome}
                onChange={(e) => alterarReceita('prescritorNome', e.target.value)}
              />
              <CampoTexto
                rotulo="CRM"
                value={receita.crm}
                onChange={(e) => alterarReceita('crm', e.target.value)}
              />
              <CampoTexto
                rotulo="UF"
                maxLength={2}
                value={receita.uf}
                onChange={(e) => alterarReceita('uf', e.target.value)}
              />
              <CampoTexto
                rotulo="Data da prescrição"
                type="date"
                value={receita.dataEmissao}
                onChange={(e) => alterarReceita('dataEmissao', e.target.value)}
              />
              <CampoTexto
                rotulo="Paciente"
                value={receita.pacienteNome}
                onChange={(e) => alterarReceita('pacienteNome', e.target.value)}
              />
              <CampoTexto
                rotulo="Idade"
                type="number"
                min={0}
                value={receita.pacienteIdade}
                onChange={(e) => alterarReceita('pacienteIdade', e.target.value)}
              />
              <Selecao
                rotulo="Sexo"
                vazio="Selecione"
                value={receita.pacienteSexo}
                onChange={(e) => alterarReceita('pacienteSexo', e.target.value)}
                opcoes={SEXOS.map((s) => ({
                  valor: s,
                  rotulo: s === 'F' ? 'Feminino' : 'Masculino',
                }))}
              />
            </div>
          )}
          <CampoTexto
            rotulo="Justificativa"
            value={justificativa}
            onChange={(e) => setJustificativa(e.target.value)}
            ajuda="Fica registrada no novo movimento e na auditoria."
          />
          {erro && (
            <p className="campo__erro" role="alert">
              {erro}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}
