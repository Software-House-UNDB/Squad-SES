import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getAccessToken, getRefreshToken } from '../auth/session.ts';
import { DEMO_USER, DEMO_USER_IES } from '../services/authService.ts';
import { fakeServer, renderApp, usuarioDe } from '../test-utils.tsx';
import type { Perfil } from '../types/auth.ts';

const heading = (name: string) => screen.getByRole('heading', { name });

async function preencherEEnviar(email = 'f@x.com', senha = 'segredo') {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('E-mail Institucional'), email);
  await user.type(screen.getByLabelText('Senha'), senha);
  await user.click(screen.getByRole('button', { name: 'Entrar' }));
}

function servidorAutenticaComo(perfil: Perfil) {
  fakeServer(() => ({
    status: 200,
    data: { accessToken: 'novo-access', refreshToken: 'novo-refresh', usuario: usuarioDe(perfil) },
  }));
}

// Caixa preta: usa a tela como o usuário (digita, clica, lê a tela) com o servidor simulado.
describe('fluxo de login (API real)', () => {
  beforeEach(() => clearSession());

  it('valida os campos antes de chamar o servidor', async () => {
    const servidor = vi.fn(() => ({ status: 200 }));
    fakeServer(servidor);
    renderApp('/login');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Entrar' }));

    expect(screen.getByText('Informe seu e-mail institucional.')).toBeInTheDocument();
    expect(screen.getByText('Informe sua senha.')).toBeInTheDocument();
    expect(servidor).not.toHaveBeenCalled();
  });

  it('rejeita e-mail em formato inválido', async () => {
    renderApp('/login');
    await preencherEEnviar('isso-nao-e-email', 'segredo');
    expect(screen.getByText('Digite um e-mail válido.')).toBeInTheDocument();
  });

  it('coordenação cai no painel de processos e a sessão fica guardada', async () => {
    servidorAutenticaComo('COORDENACAO_SES');
    renderApp('/login');

    await preencherEEnviar();

    expect(await screen.findByRole('heading', { name: 'Processos' })).toBeInTheDocument();
    expect(getAccessToken()).toBe('novo-access');
    expect(getRefreshToken()).toBe('novo-refresh');
  });

  it('representante da IES cai no dashboard', async () => {
    servidorAutenticaComo('REPRESENTANTE_UNDB');
    renderApp('/login');

    await preencherEEnviar();

    expect(
      await screen.findByRole('heading', { name: 'Bem-vindo(a) ao SAGES!' }),
    ).toBeInTheDocument();
  });

  it('depois do login volta para a página que o usuário tentou abrir', async () => {
    servidorAutenticaComo('COORDENACAO_SES');
    renderApp('/dashboard');
    expect(heading('Entrar')).toBeInTheDocument();

    await preencherEEnviar();

    expect(
      await screen.findByRole('heading', { name: 'Bem-vindo(a) ao SAGES!' }),
    ).toBeInTheDocument();
  });

  it('mostra a mensagem do servidor e não cria sessão com credenciais inválidas', async () => {
    fakeServer(() => ({ status: 401, data: { message: 'Credenciais incorretas.' } }));
    renderApp('/login');

    await preencherEEnviar('f@x.com', 'errada');

    expect(await screen.findByRole('alert')).toHaveTextContent('Credenciais incorretas.');
    expect(heading('Entrar')).toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
  });

  it('com o limite de tentativas estourado (429), mostra a mensagem do servidor e segue na tela', async () => {
    const mensagem = 'Muitas tentativas. Aguarde um minuto e tente de novo.';
    fakeServer(() => ({
      status: 429,
      data: { statusCode: 429, message: mensagem, erro: 'muitas_tentativas' },
    }));
    renderApp('/login');

    await preencherEEnviar();

    expect(await screen.findByRole('alert')).toHaveTextContent(mensagem);
    expect(heading('Entrar')).toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Entrar' })).toBeEnabled());
  });

  it('avisa quando o servidor está fora do ar e permite tentar de novo', async () => {
    fakeServer(() => 'network-error');
    renderApp('/login');

    await preencherEEnviar();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível conectar ao servidor.',
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Entrar' })).toBeEnabled());
  });

  it('não mostra a credencial de demonstração quando o mock está desligado', () => {
    renderApp('/login');
    expect(screen.queryByText('Acesso de demonstração')).not.toBeInTheDocument();
  });
});

describe('fluxo de login (demonstração, VITE_AUTH_MOCK=true)', () => {
  beforeEach(() => {
    clearSession();
    vi.stubEnv('VITE_AUTH_MOCK', 'true');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('mostra a credencial de demonstração', () => {
    renderApp('/login');
    expect(screen.getByText('Acesso de demonstração')).toBeInTheDocument();
    expect(screen.getByText(DEMO_USER.email)).toBeInTheDocument();
  });

  it('entra com a credencial de demonstração como coordenação, sem usar o servidor', async () => {
    // Só a lista de processos do painel responde; o login, se chamasse o servidor, falharia.
    const servidor = vi.fn((config: InternalAxiosRequestConfig) =>
      config.url?.endsWith('/processos')
        ? { status: 200, data: { itens: [], total: 0, pagina: 1, limite: 20 } }
        : { status: 500 },
    );
    fakeServer(servidor);
    renderApp('/login');

    await preencherEEnviar(DEMO_USER.email, DEMO_USER.senha);

    expect(await screen.findByRole('heading', { name: 'Processos' })).toBeInTheDocument();
    // O login não passa pelo servidor; só o painel, depois, pede a lista de processos à API.
    const rotas = servidor.mock.calls.map(([config]) => config.url);
    expect(rotas).not.toContain('/auth/login');
    expect(rotas.every((url) => url?.endsWith('/processos'))).toBe(true);
  });

  it('mostra também a credencial do representante da IES', () => {
    renderApp('/login');
    expect(screen.getByText(DEMO_USER_IES.email)).toBeInTheDocument();
    expect(screen.getByText(DEMO_USER_IES.senha)).toBeInTheDocument();
  });

  it('entra como representante da IES e cai no início, sem acesso ao painel da coordenação', async () => {
    const servidor = vi.fn(() => ({ status: 500 }));
    fakeServer(servidor);
    renderApp('/login');

    await preencherEEnviar(DEMO_USER_IES.email, DEMO_USER_IES.senha);

    // o login de demonstração demora ~500ms; o início também lista "Novo processo" num atalho
    const atalhos = await screen.findAllByRole(
      'link',
      { name: 'Novo processo' },
      { timeout: 4000 },
    );
    expect(atalhos.length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Processos' })).not.toBeInTheDocument();
    expect(servidor).not.toHaveBeenCalled();
  });

  it('recusa credencial diferente da de demonstração', async () => {
    renderApp('/login');

    await preencherEEnviar(DEMO_USER.email, 'outra-senha');

    expect(await screen.findByRole('alert')).toHaveTextContent('E-mail ou senha inválidos.');
    expect(getAccessToken()).toBeNull();
  });
});
