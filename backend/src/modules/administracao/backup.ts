import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import type { Backup as BackupDb, OrigemBackup, Usuario } from '@prisma/client';
import {
  CHAVES_CONFIGURACAO,
  dataNoFusoLoja,
  FUSO_LOJA,
  intervaloDoDiaNaLoja,
  somarDias,
  type Backup,
} from '@vitalis/shared';
import {
  ErroConflito,
  obterConfiguracao,
  obterConfiguracaoNumero,
  prisma,
  registrarAuditoria,
} from '../../core';
import { RAIZ_REPOSITORIO } from '../../core/env';

/** Grava o dump do banco no arquivo de destino. Substituível nos testes. */
export type FuncaoDump = (destino: string) => Promise<void>;

/**
 * RF-ADM-03: executa o pg_dump (variável PG_DUMP, padrão "pg_dump") e grava a saída padrão no
 * destino. Por usar a saída padrão, funciona também com "docker exec <contêiner> pg_dump".
 */
export const pgDump: FuncaoDump = (destino) =>
  new Promise((ok, falha) => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    url.search = ''; // o pg_dump não aceita parâmetros do Prisma (ex.: ?schema=public)
    const [comando, ...args] = (process.env.PG_DUMP?.trim() || 'pg_dump').split(/\s+/);
    const processo = spawn(comando, [...args, '--format=custom', url.toString()], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const saida = createWriteStream(destino);
    let erros = '';
    processo.stdout.pipe(saida);
    processo.stderr.on('data', (d: Buffer) => (erros += d.toString()));
    processo.on('error', (e) =>
      falha(new Error(`Não foi possível executar "${comando}": ${e.message}`)),
    );
    processo.on('close', (codigo) => {
      saida.close(() =>
        codigo === 0
          ? ok()
          : falha(new Error(erros.trim() || `${comando} terminou com código ${codigo}`)),
      );
    });
  });

let funcaoDump: FuncaoDump = pgDump;

/** Troca o pg_dump por outra função (testes). `null` restaura o padrão. */
export function definirFuncaoDump(fn: FuncaoDump | null): void {
  funcaoDump = fn ?? pgDump;
}

/** Pasta efetiva: configuração `pastaBackup`, senão BACKUP_DIR, senão ./backups (RF-ADM-03). */
export async function pastaDoBackup(): Promise<string> {
  const informada =
    (await obterConfiguracao(CHAVES_CONFIGURACAO.pastaBackup)).trim() ||
    process.env.BACKUP_DIR?.trim() ||
    'backups';
  return isAbsolute(informada) ? informada : resolve(RAIZ_REPOSITORIO, informada);
}

/** Horário diário configurado (HH:MM, fuso da loja). Valor inválido volta ao padrão 02:00. */
export async function horarioDoBackup(): Promise<string> {
  const valor = (await obterConfiguracao(CHAVES_CONFIGURACAO.horarioBackup)).trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(valor) ? valor : '02:00';
}

/** Horário atual da loja em HH:MM. */
export function horaNaLoja(agora = new Date()): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO_LOJA,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(agora);
}

/** Próxima execução do agendamento: hoje no horário, ou amanhã se já passou. */
export function proximaExecucao(horario: string, agora = new Date()): Date {
  const [h, m] = horario.split(':').map(Number);
  const hoje = dataNoFusoLoja(agora);
  const noDia = (dia: string) =>
    new Date(intervaloDoDiaNaLoja(dia).inicio.getTime() + (h * 60 + m) * 60_000);
  const hojeNoHorario = noDia(hoje);
  return hojeNoHorario > agora ? hojeNoHorario : noDia(somarDias(hoje, 1));
}

let emAndamento = false;

/**
 * RF-ADM-03 e RF-ADM-04: gera um backup e registra o resultado.
 * Falha do pg_dump não lança erro: o backup fica com situação ERRO e a mensagem (RF-ADM-03).
 */
export async function gerarBackup(
  origem: OrigemBackup,
  usuarioId: number | null,
): Promise<BackupDb & { usuario: Pick<Usuario, 'nome'> | null }> {
  if (emAndamento) throw new ErroConflito('Já existe um backup em andamento. Aguarde terminar.');
  emAndamento = true;
  try {
    const pasta = await pastaDoBackup();
    const carimbo = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const arquivo = resolve(pasta, `vitalis-${carimbo}.dump`);
    const registro = await prisma.backup.create({ data: { arquivo, origem, usuarioId } });

    let final: BackupDb;
    try {
      await mkdir(pasta, { recursive: true });
      await funcaoDump(arquivo);
      const { size } = await stat(arquivo);
      final = await prisma.backup.update({
        where: { id: registro.id },
        data: { status: 'SUCESSO', tamanhoBytes: size, finalizadoEm: new Date() },
      });
    } catch (erro) {
      await rm(arquivo, { force: true }).catch(() => undefined);
      final = await prisma.backup.update({
        where: { id: registro.id },
        data: {
          status: 'ERRO',
          finalizadoEm: new Date(),
          mensagemErro: (erro as Error).message.slice(0, 1000),
        },
      });
    }

    await registrarAuditoria({
      usuarioId,
      acao: origem === 'MANUAL' ? 'backup.gerar' : 'backup.agendado',
      entidade: 'Backup',
      entidadeId: final.id,
      dados: { arquivo, status: final.status, tamanhoBytes: final.tamanhoBytes },
    });
    if (final.status === 'SUCESSO') await aplicarRetencao();

    return prisma.backup.findUniqueOrThrow({
      where: { id: final.id },
      include: { usuario: { select: { nome: true } } },
    });
  } finally {
    emAndamento = false;
  }
}

/**
 * RNF-ADM-02: mantém os N backups bem-sucedidos mais recentes e apaga os arquivos dos demais.
 * O registro continua na lista, com a data em que o arquivo foi removido.
 */
export async function aplicarRetencao(): Promise<number> {
  const mantidos = Math.max(1, await obterConfiguracaoNumero(CHAVES_CONFIGURACAO.backupsMantidos));
  const antigos = await prisma.backup.findMany({
    where: { status: 'SUCESSO', removidoEm: null },
    orderBy: [{ iniciadoEm: 'desc' }, { id: 'desc' }],
    skip: mantidos,
  });
  for (const b of antigos) {
    await rm(b.arquivo, { force: true });
    await prisma.backup.update({ where: { id: b.id }, data: { removidoEm: new Date() } });
  }
  return antigos.length;
}

/**
 * Verificação feita a cada minuto pelo agendamento: gera o backup se for o horário configurado e
 * ainda não houver backup agendado no dia (RF-ADM-03).
 */
export async function executarSeForHorario(agora = new Date()): Promise<boolean> {
  if (horaNaLoja(agora) !== (await horarioDoBackup())) return false;
  const { inicio, fim } = intervaloDoDiaNaLoja(dataNoFusoLoja(agora));
  const jaFeito = await prisma.backup.count({
    where: { origem: 'AGENDADO', iniciadoEm: { gte: inicio, lt: fim } },
  });
  if (jaFeito > 0) return false;
  await gerarBackup('AGENDADO', null);
  return true;
}

export function mapearBackup(b: BackupDb & { usuario: Pick<Usuario, 'nome'> | null }): Backup {
  return {
    id: b.id,
    arquivo: b.arquivo,
    tamanhoBytes: b.tamanhoBytes,
    iniciadoEm: b.iniciadoEm.toISOString(),
    finalizadoEm: b.finalizadoEm?.toISOString() ?? null,
    status: b.status,
    mensagemErro: b.mensagemErro,
    origem: b.origem,
    usuarioNome: b.usuario?.nome ?? null,
    removidoEm: b.removidoEm?.toISOString() ?? null,
  };
}
