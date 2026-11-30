import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import * as servico from '../../services/analiseService.ts';
import { loginAs, renderWithProviders } from '../../test-utils.tsx';
import { reiniciarServidorFalso, usarServidorFalso } from '../../test/servidorFalsoAnalise.ts';
import ListaProcessos from './ListaProcessos.tsx';

vi.mock('../../services/analiseService.ts', async (original) => {
  const real = await original<typeof import('../../services/analiseService.ts')>();
  return { ...real, listarProcessos: vi.fn(real.listarProcessos) };
});

const abrir = () => {
  loginAs('COORDENACAO_SES');
  return renderWithProviders(
    <Routes>
      <Route path="/gerenciamento/processos" element={<ListaProcessos />} />
      <Route path="/gerenciamento/processos/:id" element={<p>Tela de análise</p>} />
    </Routes>,
    '/gerenciamento/processos',
  );
};

describe('ListaProcessos (painel da coordenação)', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
    reiniciarServidorFalso();
    usarServidorFalso();
    vi.mocked(servico.listarProcessos).mockClear();
  });

  it('lista os processos da API com autor, status e estagiários', async () => {
    abrir();
    const tabela = await screen.findByRole('table');
    expect(within(tabela).getAllByRole('row').slice(1)).toHaveLength(4);
    expect(screen.getByRole('status')).toHaveTextContent('4 processos');
    expect(within(tabela).getAllByText('Representante UNDB').length).toBe(4);
  });

  it('filtra por status e volta para a primeira página', async () => {
    abrir();
    await screen.findByRole('table');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'pendencia');
    expect(await screen.findByText('1 processo')).toBeInTheDocument();
    expect(vi.mocked(servico.listarProcessos)).toHaveBeenLastCalledWith({ status: 'pendencia', pagina: 1, limite: 20 });
  });

  it('o filtro não oferece rascunho (a coordenação não vê rascunhos)', async () => {
    abrir();
    await screen.findByRole('table');
    expect(within(screen.getByLabelText('Status')).queryByRole('option', { name: 'Rascunho' })).not.toBeInTheDocument();
  });

  it('abrir leva à análise do processo', async () => {
    abrir();
    await userEvent.click(await screen.findByRole('link', { name: 'Abrir processo DEVOLVID' }));
    expect(screen.getByText('Tela de análise')).toBeInTheDocument();
  });

  it('falha na carga mostra erro e permite tentar de novo', async () => {
    vi.mocked(servico.listarProcessos).mockRejectedValueOnce(new Error('rede'));
    abrir();
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar os processos');
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });
});
