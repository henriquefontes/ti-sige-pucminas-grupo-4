/**
 * npm run backup — gera na hora um pg_dump datado do banco em DATABASE_URL (RNF-GER-04).
 * O backup diário automático, com registro e retenção, é feito pelo módulo de administração
 * (RF-ADM-03); este script continua como atalho para quem administra o servidor.
 *
 * Variáveis (ver README):
 * - BACKUP_DIR: pasta de destino (padrão: ./backups na raiz do repositório);
 * - PG_DUMP: comando do pg_dump (padrão: "pg_dump"; ex.: "docker exec vitalis-postgres pg_dump").
 * O dump sai pela saída padrão e é gravado aqui, por isso funciona também com docker exec.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { RAIZ_REPOSITORIO, variavelObrigatoria } from '../src/core/env';

const url = new URL(variavelObrigatoria('DATABASE_URL'));
// O pg_dump não aceita parâmetros específicos do Prisma, como ?schema=public.
url.search = '';

const pastaInformada = process.env.BACKUP_DIR?.trim();
const pasta = pastaInformada
  ? isAbsolute(pastaInformada)
    ? pastaInformada
    : resolve(RAIZ_REPOSITORIO, pastaInformada)
  : resolve(RAIZ_REPOSITORIO, 'backups');
mkdirSync(pasta, { recursive: true });

const carimbo = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const arquivo = resolve(pasta, `vitalis-${carimbo}.dump`);

const [comando, ...argumentos] = (process.env.PG_DUMP?.trim() || 'pg_dump').split(/\s+/);
const processo = spawn(comando, [...argumentos, '--format=custom', url.toString()], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
const saida = createWriteStream(arquivo);
processo.stdout.pipe(saida);

processo.on('error', (erro) => {
  console.error(`Não foi possível executar "${comando}". Ele está instalado e no PATH?`);
  console.error(erro.message);
  process.exit(1);
});
processo.on('close', (codigo) => {
  saida.close(() => {
    if (codigo !== 0) process.exit(codigo ?? 1);
    console.log(`Cópia de segurança gravada em ${arquivo} (${statSync(arquivo).size} bytes)`);
  });
});
