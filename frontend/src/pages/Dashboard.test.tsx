import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearSession } from '../auth/session.ts';
import { loginAs, renderApp } from '../test-utils.tsx';

const atalhos = () =>
  within(screen.getByRole('main'))
    .getAllByRole('link')
    .map((link) => link.textContent);

describe('atalhos do dashboard', () => {
  beforeEach(() => clearSession());

  it('coordenação vê só os atalhos das telas implementadas', () => {
    loginAs('COORDENACAO_SES');
    renderApp('/dashboard');
    expect(atalhos()).toEqual(['Processos', 'Análise de Ofícios']);
  });

  it('representante da IES vê os atalhos do seu menu', () => {
    loginAs('REPRESENTANTE_UNDB');
    renderApp('/dashboard');
    expect(atalhos()).toEqual(['Novo processo', 'Meus processos', 'Minhas assinaturas']);
  });
});
