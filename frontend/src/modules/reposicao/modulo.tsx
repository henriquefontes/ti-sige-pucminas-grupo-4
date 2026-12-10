/**
 * Reposição (integrante 6): sugestões de compra e pedidos por fornecedor.
 */
import type { ModuloFrontend } from '../../core/modulo';
import './reposicao.css';
import { TelaReposicao } from './TelaReposicao';

export default {
  rotas: [{ caminho: '/reposicao', elemento: <TelaReposicao />, perfis: ['FARMACEUTICO'] }],
} satisfies ModuloFrontend;
