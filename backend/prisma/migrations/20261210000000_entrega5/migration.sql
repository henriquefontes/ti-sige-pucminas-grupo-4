-- Entrega 5: painel, reposição (pedidos de compra), relatórios (categoria do produto)
-- e administração (registro dos backups).

-- CreateEnum
CREATE TYPE "CategoriaProduto" AS ENUM ('ANALGESICOS', 'USO_CONTINUO', 'ANTIMICROBIANOS', 'ANTIALERGICOS', 'SISTEMA_NERVOSO', 'HIGIENE_E_CUIDADOS', 'SUPLEMENTOS', 'OUTROS');

-- CreateEnum
CREATE TYPE "StatusPedidoCompra" AS ENUM ('ABERTO', 'RECEBIDO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "StatusBackup" AS ENUM ('EM_ANDAMENTO', 'SUCESSO', 'ERRO');

-- CreateEnum
CREATE TYPE "OrigemBackup" AS ENUM ('AGENDADO', 'MANUAL');

-- AlterEnum
ALTER TYPE "OrigemContaPagar" ADD VALUE 'PEDIDO_COMPRA';

-- AlterTable
ALTER TABLE "Fornecedor" ADD COLUMN     "prazoEntregaDias" INTEGER NOT NULL DEFAULT 7;

-- AlterTable
ALTER TABLE "Produto" ADD COLUMN     "categoria" "CategoriaProduto" NOT NULL DEFAULT 'OUTROS';

-- AlterTable
ALTER TABLE "ContaPagar" ADD COLUMN     "pedidoCompraId" INTEGER;

-- CreateTable
CREATE TABLE "PedidoCompra" (
    "id" SERIAL NOT NULL,
    "numero" SERIAL NOT NULL,
    "fornecedorId" INTEGER NOT NULL,
    "status" "StatusPedidoCompra" NOT NULL DEFAULT 'ABERTO',
    "valorEstimadoCentavos" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entregaPrevista" DATE NOT NULL,
    "recebidoEm" TIMESTAMP(3),
    "notaEntradaId" INTEGER,
    "canceladoEm" TIMESTAMP(3),
    "motivoCancelamento" TEXT,

    CONSTRAINT "PedidoCompra_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItemPedidoCompra" (
    "id" SERIAL NOT NULL,
    "pedidoId" INTEGER NOT NULL,
    "produtoId" INTEGER NOT NULL,
    "quantidadeSugerida" INTEGER NOT NULL,
    "quantidadePedida" INTEGER NOT NULL,
    "custoEstimadoCentavos" INTEGER NOT NULL,

    CONSTRAINT "ItemPedidoCompra_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Backup" (
    "id" SERIAL NOT NULL,
    "arquivo" TEXT NOT NULL,
    "tamanhoBytes" INTEGER,
    "iniciadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalizadoEm" TIMESTAMP(3),
    "status" "StatusBackup" NOT NULL DEFAULT 'EM_ANDAMENTO',
    "mensagemErro" TEXT,
    "origem" "OrigemBackup" NOT NULL,
    "usuarioId" INTEGER,
    "removidoEm" TIMESTAMP(3),

    CONSTRAINT "Backup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PedidoCompra_numero_key" ON "PedidoCompra"("numero");

-- CreateIndex
CREATE INDEX "PedidoCompra_fornecedorId_status_idx" ON "PedidoCompra"("fornecedorId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ItemPedidoCompra_pedidoId_produtoId_key" ON "ItemPedidoCompra"("pedidoId", "produtoId");

-- CreateIndex
CREATE INDEX "Backup_iniciadoEm_idx" ON "Backup"("iniciadoEm");

-- CreateIndex
CREATE INDEX "Auditoria_usuarioId_criadoEm_idx" ON "Auditoria"("usuarioId", "criadoEm");

-- CreateIndex
CREATE INDEX "Auditoria_acao_idx" ON "Auditoria"("acao");

-- AddForeignKey
ALTER TABLE "ContaPagar" ADD CONSTRAINT "ContaPagar_pedidoCompraId_fkey" FOREIGN KEY ("pedidoCompraId") REFERENCES "PedidoCompra"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoCompra" ADD CONSTRAINT "PedidoCompra_fornecedorId_fkey" FOREIGN KEY ("fornecedorId") REFERENCES "Fornecedor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoCompra" ADD CONSTRAINT "PedidoCompra_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoCompra" ADD CONSTRAINT "PedidoCompra_notaEntradaId_fkey" FOREIGN KEY ("notaEntradaId") REFERENCES "NotaEntrada"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedidoCompra" ADD CONSTRAINT "ItemPedidoCompra_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PedidoCompra"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedidoCompra" ADD CONSTRAINT "ItemPedidoCompra_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "Produto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Backup" ADD CONSTRAINT "Backup_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Ajuste manual (RF-REP-03 e RF-REP-05): prazo e quantidades nunca negativos.
ALTER TABLE "Fornecedor" ADD CONSTRAINT "fornecedor_prazo_nao_negativo" CHECK ("prazoEntregaDias" >= 0);
ALTER TABLE "ItemPedidoCompra" ADD CONSTRAINT "item_pedido_quantidade_positiva" CHECK ("quantidadePedida" > 0);
