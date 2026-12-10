import { useState } from 'react';
import {
  ROTULOS_ORIGEM_BACKUP,
  ROTULOS_STATUS_BACKUP,
  rotasAdministracao,
  type Backup,
} from '@vitalis/shared';
import { chamar, mensagemDeErro } from '../../core/api';
import { formatarDataHora } from '../../core/formatos';
import {
  Botao,
  Carregando,
  Cartao,
  CartaoIndicador,
  Etiqueta,
  GradeIndicadores,
  Tabela,
  useAviso,
  type ColunaTabela,
  type SituacaoEtiqueta,
} from '../../core/ui';
import { formatarBytes, useCarregar } from './comum';

const TOM: Record<Backup['status'], SituacaoEtiqueta> = {
  SUCESSO: 'ok',
  ERRO: 'critico',
  EM_ANDAMENTO: 'atencao',
};

/** Backups: RF-ADM-03 e RF-ADM-04. Configuração, lista e "Gerar agora". */
export function TelaBackups() {
  const { avisar } = useAviso();
  const lista = useCarregar(() => chamar(rotasAdministracao.listarBackups));
  const [gerando, setGerando] = useState(false);

  const gerar = async () => {
    setGerando(true);
    try {
      const backup = await chamar(rotasAdministracao.gerarBackup);
      if (backup.status === 'SUCESSO') avisar('Backup gerado');
      else avisar(`O backup falhou: ${backup.mensagemErro ?? 'erro desconhecido'}`, 'erro');
      void lista.recarregar();
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setGerando(false);
    }
  };

  const colunas: ColunaTabela<Backup>[] = [
    {
      chave: 'inicio',
      titulo: 'Início',
      render: (b) => <span className="mono">{formatarDataHora(b.iniciadoEm)}</span>,
    },
    { chave: 'origem', titulo: 'Origem', render: (b) => ROTULOS_ORIGEM_BACKUP[b.origem] },
    {
      chave: 'situacao',
      titulo: 'Situação',
      render: (b) => (
        <>
          <Etiqueta situacao={TOM[b.status]}>{ROTULOS_STATUS_BACKUP[b.status]}</Etiqueta>
          {b.mensagemErro && <span className="adm-sub tom-critico">{b.mensagemErro}</span>}
          {b.removidoEm && (
            <span className="adm-sub">
              Arquivo apagado pela retenção em {formatarDataHora(b.removidoEm)}
            </span>
          )}
        </>
      ),
    },
    {
      chave: 'tamanho',
      titulo: 'Tamanho',
      alinhar: 'direita',
      render: (b) => <span className="mono">{formatarBytes(b.tamanhoBytes)}</span>,
    },
    {
      chave: 'arquivo',
      titulo: 'Arquivo',
      render: (b) => (
        <span className="mono adm-arquivo" title={b.arquivo}>
          {b.arquivo.split(/[\\/]/).pop()}
        </span>
      ),
    },
    { chave: 'usuario', titulo: 'Solicitado por', render: (b) => b.usuarioNome ?? 'Agendamento' },
  ];

  const config = lista.dados?.configuracao;
  return (
    <>
      {lista.erro && <p className="tom-critico">{lista.erro}</p>}
      {config && (
        <GradeIndicadores>
          <CartaoIndicador
            rotulo="Backup diário"
            valor={config.horario}
            nota={config.agendamentoAtivo ? 'Agendamento ligado' : 'Agendamento desligado'}
            tomNota={config.agendamentoAtivo ? 'ok' : 'atencao'}
          />
          <CartaoIndicador
            rotulo="Próxima execução"
            valor={config.proximaExecucao ? formatarDataHora(config.proximaExecucao) : '—'}
          />
          <CartaoIndicador
            rotulo="Cópias mantidas"
            valor={config.mantidos}
            nota="As mais antigas são apagadas"
          />
          <CartaoIndicador
            rotulo="Pasta"
            valor={<span className="adm-pasta mono">{config.pasta}</span>}
            nota="Pode ser um disco externo ou uma pasta de rede"
          />
        </GradeIndicadores>
      )}
      <div className="adm-barra">
        <span className="texto-suave">
          {lista.dados ? `${lista.dados.backups.length} backups registrados` : ''}
        </span>
        <Botao variante="primario" carregando={gerando} onClick={gerar}>
          Gerar agora
        </Botao>
      </div>
      <Cartao>
        {lista.dados ? (
          <Tabela
            legenda="Backups"
            colunas={colunas}
            linhas={lista.dados.backups}
            chaveLinha={(b) => b.id}
            vazio="Nenhum backup gerado ainda"
          />
        ) : (
          !lista.erro && <Carregando />
        )}
      </Cartao>
    </>
  );
}
