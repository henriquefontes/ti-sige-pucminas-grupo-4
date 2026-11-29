/**
 * Telas do estoque com controle (integrante 6): produtos e lotes, inventário e controlados.
 */
import { rotasEstoque } from '@vitalis/shared';
import { chamar } from '../../core/api';
import type { ModuloFrontend } from '../../core/modulo';
import './estoque.css';
import { TelaControlados } from './TelaControlados';
import { TelaInventario } from './TelaInventario';
import { TelaProdutos } from './TelaProdutos';

export default {
  rotas: [
    { caminho: '/estoque', elemento: <TelaProdutos />, perfis: ['FARMACEUTICO', 'ATENDENTE'] },
    { caminho: '/inventario', elemento: <TelaInventario />, perfis: ['FARMACEUTICO'] },
    { caminho: '/controlados', elemento: <TelaControlados />, perfis: ['FARMACEUTICO'] },
  ],
  // Números vermelhos no menu: produtos com alerta (RF-EST-04) e inconsistências (RF-EST-08).
  pendencias: async () => {
    const [alertas, sngpc] = await Promise.all([
      chamar(rotasEstoque.alertas).catch(() => null),
      chamar(rotasEstoque.statusSngpc).catch(() => null),
    ]);
    const produtos = new Set([
      ...(alertas?.lotesVencendo ?? []).map((a) => a.produtoId),
      ...(alertas?.lotesVencidos ?? []).map((a) => a.produtoId),
      ...(alertas?.abaixoMinimo ?? []).map((a) => a.produtoId),
    ]);
    return { '/estoque': produtos.size, '/controlados': sngpc?.inconsistencias ?? 0 };
  },
} satisfies ModuloFrontend;
