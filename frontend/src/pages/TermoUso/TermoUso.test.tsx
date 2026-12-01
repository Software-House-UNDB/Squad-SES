import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getAccessToken, loadUsuario, saveSession } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import { fakeServer, renderApp, usuarioDe } from '../../test-utils.tsx';

const BEM_VINDO = 'Bem-vindo(a) ao SAGES!';
const TITULO = 'Termo de uso e política de privacidade';
const ACEITE = 'Li e aceito o termo de uso e a política de privacidade';

function usuarioPendente() {
  return { ...usuarioDe('REPRESENTANTE_UNDB'), termoPendente: true };
}

function sessaoComTermoPendente() {
  saveSession({ accessToken: 'access', refreshToken: 'refresh', usuario: usuarioPendente() });
}

type Rota = (config: InternalAxiosRequestConfig) => { status: number; data?: unknown } | undefined;

// Servidor falso: termo na versão dada, aceite e login configuráveis; o resto responde vazio.
function servidor({
  versao = '2026-11-30',
  aceite,
  extra,
}: { versao?: string; aceite?: Rota; extra?: Rota } = {}) {
  const chamadas = vi.fn((config: InternalAxiosRequestConfig) => {
    const resposta = extra?.(config);
    if (resposta) return resposta;
    if (config.url === '/auth/termo-uso') return { status: 200, data: { versao } };
    if (config.url === '/auth/aceitar-termo') {
      return (
        aceite?.(config) ?? {
          status: 200,
          data: {
            accessToken: 'access-aceito',
            refreshToken: 'refresh-aceito',
            usuario: { ...usuarioDe('REPRESENTANTE_UNDB'), termoPendente: false },
          },
        }
      );
    }
    return { status: 200, data: [] };
  });
  fakeServer(chamadas);
  return chamadas;
}

const corpo = (config: InternalAxiosRequestConfig) =>
  typeof config.data === 'string' ? JSON.parse(config.data) : config.data;

describe('aceite do termo de uso no primeiro acesso (L84)', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
  });

  it('login com termoPendente cai na tela do termo, com foco no título e a versão', async () => {
    servidor({
      extra: (config) =>
        config.url === '/auth/login'
          ? {
              status: 200,
              data: { accessToken: 'a', refreshToken: 'r', usuario: usuarioPendente() },
            }
          : undefined,
    });
    renderApp('/login');

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('E-mail Institucional'), 'f@x.com');
    await user.type(screen.getByLabelText('Senha'), 'segredo');
    await user.click(screen.getByRole('button', { name: 'Entrar' }));

    const titulo = await screen.findByRole('heading', { name: TITULO });
    // No CI o clique em "Entrar" ainda pode estar com o foco quando o título aparece.
    await waitFor(() => expect(titulo).toHaveFocus());
    expect(await screen.findByText('Versão 2026-11-30')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: BEM_VINDO })).not.toBeInTheDocument();
    // O flag fica guardado junto com a sessão.
    expect(loadUsuario()?.termoPendente).toBe(true);
  });

  it('"Aceitar e continuar" só habilita com o checkbox marcado', async () => {
    servidor();
    sessaoComTermoPendente();
    renderApp('/dashboard');

    await screen.findByText('Versão 2026-11-30');
    const botao = screen.getByRole('button', { name: 'Aceitar e continuar' });
    expect(botao).toBeDisabled();

    await userEvent.setup().click(screen.getByLabelText(ACEITE));
    expect(botao).toBeEnabled();
  });

  it('aceitar envia a versão, troca a sessão e segue para o destino original', async () => {
    const chamadas = servidor();
    sessaoComTermoPendente();
    renderApp('/dashboard');

    await screen.findByText('Versão 2026-11-30');
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(ACEITE));
    await user.click(screen.getByRole('button', { name: 'Aceitar e continuar' }));

    expect(await screen.findByRole('heading', { name: BEM_VINDO })).toBeInTheDocument();
    const aceite = chamadas.mock.calls.find(([c]) => c.url === '/auth/aceitar-termo')?.[0];
    expect(aceite?.method).toBe('post');
    expect(corpo(aceite!)).toEqual({ versao: '2026-11-30' });
    expect(getAccessToken()).toBe('access-aceito');
    expect(loadUsuario()?.termoPendente).toBe(false);
  });

  it('409 termo_desatualizado recarrega a versão, desmarca o aceite e avisa', async () => {
    let versao = '2026-11-30';
    servidor({
      extra: (config) =>
        config.url === '/auth/termo-uso' ? { status: 200, data: { versao } } : undefined,
      aceite: () => {
        versao = '2026-12-15';
        return {
          status: 409,
          data: { statusCode: 409, message: 'recarregue', erro: 'termo_desatualizado' },
        };
      },
    });
    sessaoComTermoPendente();
    renderApp('/dashboard');

    await screen.findByText('Versão 2026-11-30');
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(ACEITE));
    await user.click(screen.getByRole('button', { name: 'Aceitar e continuar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'O termo de uso foi atualizado. Leia a nova versão e aceite novamente.',
    );
    expect(await screen.findByText('Versão 2026-12-15')).toBeInTheDocument();
    expect(screen.getByLabelText(ACEITE)).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Aceitar e continuar' })).toBeDisabled();
    expect(loadUsuario()?.termoPendente).toBe(true);
  });

  it('outro erro no aceite mostra a mensagem e continua na tela', async () => {
    servidor({ aceite: () => ({ status: 500, data: { message: 'Falha interna' } }) });
    sessaoComTermoPendente();
    renderApp('/dashboard');

    await screen.findByText('Versão 2026-11-30');
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(ACEITE));
    await user.click(screen.getByRole('button', { name: 'Aceitar e continuar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Falha interna');
    expect(screen.getByRole('heading', { name: TITULO })).toBeInTheDocument();
  });

  it('"Sair" encerra a sessão e volta para o login', async () => {
    servidor();
    sessaoComTermoPendente();
    renderApp('/dashboard');

    await screen.findByRole('heading', { name: TITULO });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sair' }));

    expect(await screen.findByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
  });

  it('F5 com o flag salvo continua no termo, em qualquer rota protegida', async () => {
    servidor();
    sessaoComTermoPendente();
    renderApp('/gerenciamento/meus-processos');

    expect(await screen.findByRole('heading', { name: TITULO })).toBeInTheDocument();
  });

  it('termoPendente=false não mostra a tela e /termo-de-uso volta ao início', async () => {
    servidor();
    saveSession({
      accessToken: 'access',
      refreshToken: 'refresh',
      usuario: { ...usuarioDe('REPRESENTANTE_UNDB'), termoPendente: false },
    });
    renderApp('/termo-de-uso');

    expect(await screen.findByRole('heading', { name: BEM_VINDO })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: TITULO })).not.toBeInTheDocument();
  });

  it('403 primeiro_acesso_pendente de qualquer rota leva ao termo', async () => {
    servidor({
      extra: (config) =>
        config.url !== '/auth/termo-uso'
          ? {
              status: 403,
              data: {
                statusCode: 403,
                message: 'Troque a senha provisória e aceite o termo de uso para continuar',
                erro: 'primeiro_acesso_pendente',
              },
            }
          : undefined,
    });
    // Sessão antiga, sem o flag: só o backend sabe que o termo está pendente.
    saveSession({
      accessToken: 'access',
      refreshToken: 'refresh',
      usuario: usuarioDe('REPRESENTANTE_UNDB'),
    });
    renderApp('/gerenciamento/meus-processos');

    expect(await screen.findByRole('heading', { name: TITULO })).toBeInTheDocument();
    await waitFor(() => expect(loadUsuario()?.termoPendente).toBe(true));
    expect(getAccessToken()).toBe('access');
  });
});
