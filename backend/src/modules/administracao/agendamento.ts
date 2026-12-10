import cron, { type ScheduledTask } from 'node-cron';
import { FUSO_LOJA } from '@vitalis/shared';
import { executarSeForHorario } from './backup';

/**
 * RF-ADM-03: agendamento diário do backup.
 * Uma verificação por minuto compara a hora da loja com `horarioBackup`; assim, mudar o horário
 * na configuração vale sem reiniciar o servidor. Não roda nos testes (NODE_ENV=test) nem com
 * BACKUP_AGENDAMENTO=desligado.
 */
let tarefa: ScheduledTask | null = null;

export function agendamentoAtivo(): boolean {
  return process.env.NODE_ENV !== 'test' && process.env.BACKUP_AGENDAMENTO !== 'desligado';
}

export function iniciarAgendamento(): void {
  pararAgendamento();
  if (!agendamentoAtivo()) return;
  tarefa = cron.schedule(
    '* * * * *',
    () => {
      executarSeForHorario().catch((erro) =>
        console.error('Falha ao verificar o backup agendado:', erro),
      );
    },
    { timezone: FUSO_LOJA, name: 'backup-diario', noOverlap: true },
  );
}

export function pararAgendamento(): void {
  if (tarefa) {
    void tarefa.stop();
    tarefa = null;
  }
}
