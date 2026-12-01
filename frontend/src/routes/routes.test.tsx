import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearSession } from '../auth/session.ts';
import { loginAs, renderApp } from '../test-utils.tsx';
import { reiniciarServidorFalso, usarServidorFalso } from '../test/servidorFalsoAnalise.ts';

const heading = (name: string) => screen.getByRole('heading', { name });

// Caixa preta: abre uma URL com um perfil e verifica só o que o usuário enxerga.
describe('rotas protegidas por perfil', () => {
  beforeEach(() => {
    clearSession();
    reiniciarServidorFalso();
    usarServidorFalso();
  });

  it('redireciona visitante para o login', () => {
    renderApp('/gerenciamento/processos');
    expect(heading('Entrar')).toBeInTheDocument();
  });

  it('visitante também não abre o dashboard', () => {
    renderApp('/dashboard');
    expect(heading('Entrar')).toBeInTheDocument();
  });

  it('redireciona /cadastro para o login (MVP sem autocadastro)', () => {
    renderApp('/cadastro');
    expect(heading('Entrar')).toBeInTheDocument();
  });

  it('redireciona /cadastro/sucesso para o login', () => {
    renderApp('/cadastro/sucesso');
    expect(heading('Entrar')).toBeInTheDocument();
  });

  it('a demonstração antiga de Ofícios saiu do MVP: o link volta ao início', () => {
    loginAs('COORDENACAO_SES');
    renderApp('/gerenciamento/analise-oficios');
    expect(heading('Bem-vindo(a) ao SAGES!')).toBeInTheDocument();
  });

  it('coordenação abre a análise de um processo', async () => {
    loginAs('COORDENACAO_SES');
    renderApp('/gerenciamento/processos/demo');
    expect(await screen.findByRole('heading', { name: 'Processo DEMO' })).toBeInTheDocument();
  });

  it.each(['/gerenciamento/processos/demo', '/gerenciamento/processos'])(
    'representante da IES não acessa %s',
    (path) => {
      loginAs('REPRESENTANTE_UNDB');
      renderApp(path);
      expect(heading('Acesso negado')).toBeInTheDocument();
    },
  );

  it('representante da IES abre a lista e a correção de um processo', async () => {
    loginAs('REPRESENTANTE_UNDB');
    const lista = renderApp('/gerenciamento/meus-processos');
    expect(heading('Meus processos')).toBeInTheDocument();
    lista.unmount();

    renderApp('/gerenciamento/meus-processos/devolvido');
    expect(await screen.findByRole('heading', { name: 'Processo DEVOLVID' })).toBeInTheDocument();
  });

  it.each(['/gerenciamento/meus-processos', '/gerenciamento/meus-processos/devolvido'])(
    'coordenação não acessa %s',
    (path) => {
      loginAs('COORDENACAO_SES');
      renderApp(path);
      expect(heading('Acesso negado')).toBeInTheDocument();
    },
  );

  it('visitante é mandado ao login ao abrir a correção de um processo', () => {
    renderApp('/gerenciamento/meus-processos/devolvido');
    expect(heading('Entrar')).toBeInTheDocument();
  });

  it('representante da IES acessa o dashboard', () => {
    loginAs('REPRESENTANTE_UNDB');
    renderApp('/dashboard');
    expect(heading('Bem-vindo(a) ao SAGES!')).toBeInTheDocument();
  });

  it('usuário autenticado que abre /login vai para a tela inicial do seu perfil', () => {
    loginAs('COORDENACAO_SES');
    renderApp('/login');
    expect(heading('Processos')).toBeInTheDocument();
  });

  it('rota desconhecida leva o representante para o dashboard', () => {
    loginAs('REPRESENTANTE_UNDB');
    renderApp('/qualquer-coisa');
    expect(heading('Bem-vindo(a) ao SAGES!')).toBeInTheDocument();
  });

  it('rota desconhecida leva o visitante para o login', () => {
    renderApp('/qualquer-coisa');
    expect(heading('Entrar')).toBeInTheDocument();
  });
});

describe('telas ainda não implementadas (links antigos)', () => {
  const antigas = [
    '/gerenciamento/assinatura-termos',
    '/administracao/usuarios',
    '/administracao/configuracoes',
  ];
  const casos = (['COORDENACAO_SES', 'REPRESENTANTE_UNDB'] as const).flatMap((perfil) =>
    antigas.map((path) => [perfil, path] as const),
  );

  beforeEach(() => clearSession());

  it.each(casos)('%s em %s vai para o dashboard', (perfil, path) => {
    loginAs(perfil);
    renderApp(path);
    expect(heading('Bem-vindo(a) ao SAGES!')).toBeInTheDocument();
    expect(screen.queryByText('Em construção')).not.toBeInTheDocument();
  });

  it.each(antigas)('visitante em %s vai para o login', (path) => {
    renderApp(path);
    expect(heading('Entrar')).toBeInTheDocument();
  });
});

describe('novo processo', () => {
  beforeEach(() => {
    clearSession();
    reiniciarServidorFalso();
    usarServidorFalso();
  });

  it('representante da IES abre a tela', () => {
    loginAs('REPRESENTANTE_UNDB');
    renderApp('/gerenciamento/novo-processo');
    expect(heading('Novo processo de documentação')).toBeInTheDocument();
  });

  it('coordenação não cria processo (RF-06)', () => {
    loginAs('COORDENACAO_SES');
    renderApp('/gerenciamento/novo-processo');
    expect(heading('Acesso negado')).toBeInTheDocument();
  });
});

describe('lista de processos', () => {
  beforeEach(() => {
    clearSession();
    reiniciarServidorFalso();
    usarServidorFalso();
  });

  it('coordenação abre a lista com os processos e os badges de status', async () => {
    loginAs('COORDENACAO_SES');
    renderApp('/gerenciamento/processos');

    expect(heading('Processos')).toBeInTheDocument();
    await screen.findByRole('table');
    expect(screen.getAllByRole('row')).toHaveLength(5); // cabeçalho + 4 processos
    for (const status of ['Enviado', 'Em análise', 'Pendência', 'Aguardando assinaturas']) {
      expect(screen.getByText(status, { selector: '.badge' })).toBeInTheDocument();
    }
  });

  it('representante da IES não acessa a lista', () => {
    loginAs('REPRESENTANTE_UNDB');
    renderApp('/gerenciamento/processos');
    expect(heading('Acesso negado')).toBeInTheDocument();
  });

  it('visitante vai para o login', () => {
    renderApp('/gerenciamento/processos');
    expect(heading('Entrar')).toBeInTheDocument();
  });
});
