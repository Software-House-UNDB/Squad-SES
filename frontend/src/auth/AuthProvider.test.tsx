import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { queryClient } from '../lib/queryClient.ts';
import { fakeServer, loginAs, renderApp } from '../test-utils.tsx';
import { clearSession, getAccessToken, UNAUTHORIZED_EVENT } from './session.ts';

// Integração: AuthProvider + rotas + axios juntos.
describe('encerramento de sessão', () => {
  beforeEach(() => clearSession());

  it('"Sair" no topo limpa a sessão e volta para o login', async () => {
    loginAs('COORDENACAO_SES');
    renderApp('/dashboard');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Sair' }));

    expect(screen.getByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
  });

  it('ao sair, descarta os dados em cache para não vazar para o próximo usuário', async () => {
    loginAs('COORDENACAO_SES');
    queryClient.setQueryData(['processos'], [{ id: 1 }]);
    renderApp('/dashboard');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Sair' }));

    expect(queryClient.getQueryData(['processos'])).toBeUndefined();
  });

  it('"Sair" do dashboard também encerra a sessão', async () => {
    loginAs('REPRESENTANTE_UNDB');
    renderApp('/dashboard');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Sair' }));

    expect(screen.getByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
  });

  it('"Sair" pede ao servidor para revogar o refresh token (#33)', async () => {
    const pedidos: string[] = [];
    fakeServer((config) => {
      pedidos.push(`${config.method?.toUpperCase()} ${config.url} ${config.data ?? ''}`);
      return { status: 204 };
    });
    loginAs('COORDENACAO_SES');
    renderApp('/dashboard');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Sair' }));

    expect(pedidos).toContain('POST /auth/logout {"refreshToken":"refresh"}');
  });

  it('sem rede, "Sair" encerra a sessão local mesmo assim', async () => {
    fakeServer(() => 'network-error');
    loginAs('COORDENACAO_SES');
    renderApp('/dashboard');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Sair' }));

    expect(screen.getByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
  });

  it('expiração de sessão (evento do interceptor) leva o usuário ao login', () => {
    loginAs('REPRESENTANTE_UNDB');
    renderApp('/dashboard');
    expect(screen.getByRole('heading', { name: 'Bem-vindo(a) ao SAGES!' })).toBeInTheDocument();

    act(() => {
      clearSession();
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    });

    expect(screen.getByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
  });
});
