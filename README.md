# Vitalis — Sistema de Gestão Farmacêutica Integrado

Sistema web para drogaria com módulos integrados: **registro de vendas**, **atendimento ao cliente**, **estoque com controle** (incluindo controlados e SNGPC), **financeiro**, **painel**, **reposição automática**, **relatórios gerenciais** e **administração** (auditoria, usuários e backups). Trabalho do grupo 4 de TI — PUC Minas.

A interface segue o projeto visual de referência (em [`docs/design/`](docs/design/)) e os requisitos estão em [`docs/requisitos.md`](docs/requisitos.md).

## Tecnologias

TypeScript em todo o projeto, num monorepo com npm workspaces:

| Pasta       | Conteúdo                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| `shared/`   | Contratos HTTP (Zod), enums, eventos e utilitários (dinheiro em centavos, CPF, datas) usados pelo backend e pelo frontend  |
| `backend/`  | Node.js 20 ou superior, Express 5, Prisma 6 e PostgreSQL 16; autenticação com bcrypt e JWT; node-cron para o backup diário |
| `frontend/` | React 18, Vite e React Router                                                                                              |

Testes com Vitest (Supertest no backend, Testing Library no frontend), ESLint, Prettier e GitHub Actions.

## Como rodar

Pré-requisitos: Node.js 20 ou superior e Docker.

```bash
cp .env.example .env        # ajuste se precisar; o .env nunca vai para o Git
docker compose up -d        # PostgreSQL 16 local com os bancos vitalis e vitalis_teste
npm install
npm run db:reset            # cria as tabelas no banco local e insere os dados de exemplo
npm run dev                 # API em http://localhost:3333 e telas em http://localhost:5173
```

### Usuários de demonstração

Todos com a senha **`vitalis123`**:

| Login          | Nome                     | Perfil                |
| -------------- | ------------------------ | --------------------- |
| `admin`        | Administrador do Sistema | ADMIN (acesso a tudo) |
| `farmaceutico` | Marina Souza             | FARMACEUTICO          |
| `atendente`    | Caio Ribeiro             | ATENDENTE             |
| `financeiro`   | Ana Lima                 | FINANCEIRO            |

O seed também cria `roberto.admin`, um administrador **desativado**, para demonstrar o cadastro de usuários.

Além do cadastro básico, o `db:reset` e o `db:seed` inserem um **histórico de exemplo**: 60 dias de vendas, NF-e de entrada dos três fornecedores, livro de controlados com transmissões ao SNGPC (simuladas), perdas por vencimento em meses diferentes e despesas pagas. É o que alimenta o painel, a reposição e os relatórios. Todos os dados são fictícios.

## Scripts

| Comando                     | O que faz                                                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `npm run dev`               | Sobe a API e o frontend em modo de desenvolvimento                                                        |
| `npm test`                  | Testes de `shared`, backend e frontend                                                                    |
| `npm run typecheck`         | Verificação de tipos de todo o projeto                                                                    |
| `npm run lint`              | ESLint                                                                                                    |
| `npm run build`             | Verifica o backend e gera o frontend em `frontend/dist`                                                   |
| `npm start`                 | Sobe a API (com `NODE_ENV=production`, serve também o `frontend/dist`)                                    |
| `npm run db:reset`          | **Apaga** o banco de `DATABASE_URL`, aplica as migrações e roda o seed. Só aceita banco local ou de teste |
| `npm run db:migrate:deploy` | Aplica as migrações pendentes sem apagar dados (servidor do grupo)                                        |
| `npm run db:seed`           | Insere os dados de exemplo se o banco não tiver usuários                                                  |
| `npm run backup`            | Gera na hora um `pg_dump` datado na pasta de backup (ver "Backup" abaixo)                                 |

## Banco de dados

| Variável             | Uso                                                                 |
| -------------------- | ------------------------------------------------------------------- |
| `DATABASE_URL`       | Banco usado pela aplicação: o local (Docker) ou o servidor do grupo |
| `DATABASE_URL_TESTE` | Banco exclusivo dos testes, recriado a cada `npm test`              |
| `JWT_SEGREDO`        | Chave de assinatura dos tokens                                      |
| `BACKUP_DIR`         | Pasta dos backups (opcional; padrão `backups/` na raiz)             |
| `PG_DUMP`            | Comando do `pg_dump` (opcional; padrão `pg_dump`)                   |

> **Testes e `db:reset` apagam todos os dados.** Os scripts recusam rodar se a URL não apontar para `localhost` ou para um banco cujo nome termine em `_teste`. Nunca aponte os testes para o servidor do grupo.

Servidor do grupo (feito pelo responsável pela integração, com a URL só no `.env` local):

```bash
npm run db:migrate:deploy
npm run db:seed
```

## Backup

O módulo de administração gera o backup **uma vez por dia**, no horário configurado (padrão 02:00), e mantém os N mais recentes (padrão 7), apagando os mais antigos. A tela **Administração → Backups** lista os backups e permite gerar um na hora. O agendamento não roda durante os testes.

- **O `pg_dump` precisa estar instalado na máquina que roda o backend** (cliente do PostgreSQL 16). Sem ele, o backup fica com situação de erro e a mensagem aparece na tela. Para usar o `pg_dump` do contêiner local, defina `PG_DUMP="docker exec vitalis-postgres pg_dump"`.
- A pasta pode ficar **fora da máquina do banco**: um disco externo ou uma pasta de rede, por exemplo `BACKUP_DIR="E:/backups-vitalis"` ou `BACKUP_DIR="//servidor/backups/vitalis"`. A configuração `pastaBackup` da tabela `Configuracao`, se preenchida, tem prioridade sobre a variável.
- Horário, pasta e quantidade mantida ficam na tabela `Configuracao` (`horarioBackup`, `pastaBackup`, `backupsMantidos`).

## Estrutura

```
shared/src/contratos/     rotas de cada módulo: caminho, método, entrada e saída (Zod)
backend/prisma/           schema completo, migrações, seed e histórico de exemplo
backend/src/core/         base: banco, auth, eventos, ganchos, auditoria, validação, erros
backend/src/modules/      um módulo por pasta (carregado automaticamente)
frontend/src/core/        base: API, login, layout, componentes do design system
frontend/src/modules/     um módulo por pasta (registrado automaticamente no menu)
docs/                     requisitos, referência visual e NF-e de exemplo
```

Enquanto um módulo não existe, a tela correspondente mostra "Módulo em desenvolvimento".
