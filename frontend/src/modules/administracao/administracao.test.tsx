import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Backup, ListaBackups, PaginaAuditoria, UsuarioAdmin } from '@vitalis/shared';
import { renderizarComUsuario, respostaErro } from '../../testes/utilitarios';
import { formatarBytes } from './comum';
import { TelaAuditoria } from './TelaAuditoria';
import { TelaBackups } from './TelaBackups';
import { TelaUsuarios } from './TelaUsuarios';

const usuario = (dados: Partial<UsuarioAdmin>): UsuarioAdmin => ({
  id: 1,
  nome: 'Usuária de Teste',
  login: 'teste',
  perfil: 'ADMIN',
  ativo: true,
  criadoEm: '2026-11-25T12:00:00.000Z',
  ...dados,
});

const USUARIOS = [
  usuario({}),
  usuario({ id: 2, nome: 'Marina Souza', login: 'farmaceutico', perfil: 'FARMACEUTICO' }),
  usuario({ id: 5, nome: 'Roberto Nunes', login: 'roberto.admin', ativo: false }),
];

const pagina = (dados: Partial<PaginaAuditoria> = {}): PaginaAuditoria => ({
  itens: [
    {
      id: 30,
      criadoEm: '2026-12-10T14:12:00.000Z',
      usuario: { id: 2, nome: 'Marina Souza', login: 'farmaceutico' },
      acao: 'venda.finalizar',
      entidade: 'Venda',
      entidadeId: '118',
      dados: { totalCentavos: 4023, formaPagamento: 'PIX' },
    },
    {
      id: 29,
      criadoEm: '2026-12-10T05:00:00.000Z',
      usuario: null,
      acao: 'backup.agendado',
      entidade: 'Backup',
      entidadeId: '3',
      dados: null,
    },
  ],
  pagina: 1,
  tamanhoPagina: 20,
  total: 45,
  totalPaginas: 3,
  opcoes: { acoes: ['backup.agendado', 'venda.finalizar'], entidades: ['Backup', 'Venda'] },
  ...dados,
});

describe('auditoria (RF-ADM-01)', () => {
  it('lista os registros, filtra e pagina', async () => {
    const { chamadas } = renderizarComUsuario(<TelaAuditoria />, {
      api: {
        'GET /api/administracao/usuarios': USUARIOS,
        'GET /api/administracao/auditoria': (_c: unknown, url: URL) =>
          pagina({ pagina: Number(url.searchParams.get('pagina')) }),
      },
    });
    const tabela = await screen.findByRole('table', { name: 'Registro de auditoria' });
    expect(within(tabela).getByText('venda.finalizar')).toBeInTheDocument();
    expect(within(tabela).getByText('Sistema')).toBeInTheDocument();
    expect(screen.getByText(/Página 1 de 3 · 45 registros/)).toBeInTheDocument();

    const filtros = screen.getByRole('form', { name: 'Filtros da auditoria' });
    await userEvent.selectOptions(within(filtros).getByLabelText('Usuário'), '2');
    await userEvent.selectOptions(within(filtros).getByLabelText('Ação'), 'venda.finalizar');
    await userEvent.type(within(filtros).getByLabelText('De'), '2026-12-01');
    await userEvent.click(within(filtros).getByRole('button', { name: 'Filtrar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Próxima' }));

    const consultas = chamadas
      .filter((c) => c.url.pathname === '/api/administracao/auditoria')
      .map((c) => Object.fromEntries(c.url.searchParams));
    expect(consultas.at(-2)).toEqual({
      usuarioId: '2',
      acao: 'venda.finalizar',
      inicio: '2026-12-01',
      pagina: '1',
    });
    expect(consultas.at(-1)).toMatchObject({ usuarioId: '2', pagina: '2' });
  });

  it('mostra os dados registrados ao clicar no registro', async () => {
    renderizarComUsuario(<TelaAuditoria />, {
      api: {
        'GET /api/administracao/usuarios': USUARIOS,
        'GET /api/administracao/auditoria': pagina(),
      },
    });
    await userEvent.click(await screen.findByText('venda.finalizar', { selector: 'span' }));
    const dialogo = screen.getByRole('dialog', { name: 'Detalhe do registro' });
    expect(within(dialogo).getByText('Venda #118')).toBeInTheDocument();
    expect(within(dialogo).getByText(/"formaPagamento": "PIX"/)).toBeInTheDocument();
  });
});

describe('usuários (RF-ADM-02)', () => {
  it('cadastra e mostra a senha temporária uma única vez', async () => {
    const { chamadas } = renderizarComUsuario(<TelaUsuarios />, {
      api: {
        'GET /api/administracao/usuarios': USUARIOS,
        'POST /api/administracao/usuarios': {
          usuario: usuario({ id: 9, nome: 'Paula Reis', login: 'paula.reis', perfil: 'ATENDENTE' }),
          senhaTemporaria: 'xK4m9pQr2s',
        },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Novo usuário' }));
    const dialogo = screen.getByRole('dialog', { name: 'Novo usuário' });
    await userEvent.type(within(dialogo).getByLabelText('Nome'), 'Paula Reis');
    await userEvent.type(within(dialogo).getByLabelText('Login'), 'paula.reis');
    await userEvent.selectOptions(within(dialogo).getByLabelText('Perfil'), 'ATENDENTE');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cadastrar' }));

    expect(chamadas.find((c) => c.metodo === 'POST')?.corpo).toEqual({
      nome: 'Paula Reis',
      login: 'paula.reis',
      perfil: 'ATENDENTE',
    });
    const senha = await screen.findByRole('dialog', { name: 'Senha temporária' });
    expect(within(senha).getByLabelText('Senha temporária')).toHaveTextContent('xK4m9pQr2s');
    await userEvent.click(within(senha).getByRole('button', { name: 'Já anotei a senha' }));
    expect(screen.queryByText('xK4m9pQr2s')).not.toBeInTheDocument();
  });

  it('não deixa desativar o próprio usuário e desativa outro com confirmação', async () => {
    const { chamadas } = renderizarComUsuario(<TelaUsuarios />, {
      api: {
        'GET /api/administracao/usuarios': USUARIOS,
        'POST /api/administracao/usuarios/2/desativar': usuario({ id: 2, ativo: false }),
      },
    });
    const tabela = await screen.findByRole('table', { name: 'Usuários' });
    const propria = within(tabela).getByText('Usuária de Teste').closest('tr')!;
    expect(within(propria).getByRole('button', { name: 'Desativar' })).toBeDisabled();
    const inativo = within(tabela).getByText('Roberto Nunes').closest('tr')!;
    expect(within(inativo).getByRole('button', { name: 'Reativar' })).toBeInTheDocument();

    const marina = within(tabela).getByText('Marina Souza').closest('tr')!;
    await userEvent.click(within(marina).getByRole('button', { name: 'Desativar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Desativar usuário' });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Desativar' }));
    expect(chamadas.some((c) => c.url.pathname === '/api/administracao/usuarios/2/desativar')).toBe(
      true,
    );
  });

  it('mostra o erro do servidor ao editar o perfil do último administrador', async () => {
    renderizarComUsuario(<TelaUsuarios />, {
      api: {
        'GET /api/administracao/usuarios': USUARIOS,
        'PUT /api/administracao/usuarios/1': respostaErro(
          422,
          'Não é possível tirar o perfil de administrador do último administrador ativo',
        ),
      },
    });
    const tabela = await screen.findByRole('table', { name: 'Usuários' });
    const propria = within(tabela).getByText('Usuária de Teste').closest('tr')!;
    await userEvent.click(within(propria).getByRole('button', { name: 'Editar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Editar usuário' });
    expect(within(dialogo).getByLabelText('Login')).toBeDisabled();
    await userEvent.selectOptions(within(dialogo).getByLabelText('Perfil'), 'FINANCEIRO');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    expect(await within(dialogo).findByRole('alert')).toHaveTextContent(/último administrador/);
  });

  it('redefine a senha e mostra a temporária', async () => {
    renderizarComUsuario(<TelaUsuarios />, {
      api: {
        'GET /api/administracao/usuarios': USUARIOS,
        'POST /api/administracao/usuarios/2/redefinir-senha': {
          usuario: USUARIOS[1],
          senhaTemporaria: 'Ab3dEf6hJk',
        },
      },
    });
    const tabela = await screen.findByRole('table', { name: 'Usuários' });
    const marina = within(tabela).getByText('Marina Souza').closest('tr')!;
    await userEvent.click(within(marina).getByRole('button', { name: 'Redefinir senha' }));
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Redefinir senha' })).getByRole('button', {
        name: 'Gerar senha temporária',
      }),
    );
    const senha = await screen.findByRole('dialog', { name: 'Senha temporária' });
    expect(within(senha).getByLabelText('Senha temporária')).toHaveTextContent('Ab3dEf6hJk');
  });
});

describe('backups (RF-ADM-03, RF-ADM-04)', () => {
  const backup = (dados: Partial<Backup>): Backup => ({
    id: 1,
    arquivo: 'E:\\backups-vitalis\\vitalis-20261210-050000.dump',
    tamanhoBytes: 1_572_864,
    iniciadoEm: '2026-12-10T05:00:00.000Z',
    finalizadoEm: '2026-12-10T05:00:03.000Z',
    status: 'SUCESSO',
    mensagemErro: null,
    origem: 'AGENDADO',
    usuarioNome: null,
    removidoEm: null,
    ...dados,
  });
  const LISTA: ListaBackups = {
    configuracao: {
      horario: '02:00',
      pasta: 'E:\\backups-vitalis',
      mantidos: 7,
      agendamentoAtivo: true,
      proximaExecucao: '2026-12-11T05:00:00.000Z',
    },
    backups: [
      backup({}),
      backup({
        id: 2,
        status: 'ERRO',
        origem: 'MANUAL',
        tamanhoBytes: null,
        usuarioNome: 'Administrador do Sistema',
        mensagemErro: 'Não foi possível executar "pg_dump"',
      }),
    ],
  };

  it('mostra o horário, a pasta e a lista com situação e tamanho', async () => {
    renderizarComUsuario(<TelaBackups />, { api: { 'GET /api/administracao/backups': LISTA } });
    expect(await screen.findByText('02:00')).toBeInTheDocument();
    expect(screen.getByText('Agendamento ligado')).toBeInTheDocument();
    expect(screen.getByText('E:\\backups-vitalis')).toBeInTheDocument();
    const tabela = screen.getByRole('table', { name: 'Backups' });
    expect(within(tabela).getByText('1,5 MB')).toBeInTheDocument();
    expect(within(tabela).getByText('Concluído')).toBeInTheDocument();
    expect(within(tabela).getByText('Não foi possível executar "pg_dump"')).toBeInTheDocument();
  });

  it('gera um backup na hora e recarrega a lista', async () => {
    const { chamadas } = renderizarComUsuario(<TelaBackups />, {
      api: {
        'GET /api/administracao/backups': LISTA,
        'POST /api/administracao/backups': backup({ id: 3, origem: 'MANUAL' }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Gerar agora' }));
    expect(await screen.findByText('Backup gerado')).toBeInTheDocument();
    expect(chamadas.filter((c) => c.url.pathname === '/api/administracao/backups')).toHaveLength(3);
  });

  it('formata os tamanhos', () => {
    expect(formatarBytes(null)).toBe('—');
    expect(formatarBytes(512)).toBe('512 B');
    expect(formatarBytes(110_615)).toBe('108 KB');
  });
});
