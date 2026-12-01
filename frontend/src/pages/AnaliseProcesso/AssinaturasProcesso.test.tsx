import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import * as analise from '../../services/analiseService.ts';
import * as assinaturas from '../../services/assinaturasProcessoService.ts';
import * as dossie from '../../services/dossieService.ts';
import { loginAs, renderWithProviders } from '../../test-utils.tsx';
import AssinaturasProcesso from './AssinaturasProcesso.tsx';
import type { ProcessoAnalise } from './analise.ts';

vi.mock('../../services/dossieService.ts', () => ({ baixarDossie: vi.fn() }));
vi.mock('../../services/analiseService.ts', async (original) => {
  const real = await original<typeof import('../../services/analiseService.ts')>();
  return { ...real, iniciarAssinaturas: vi.fn() };
});
vi.mock('../../services/assinaturasProcessoService.ts', async (original) => {
  const real = await original<typeof import('../../services/assinaturasProcessoService.ts')>();
  return {
    ...real,
    listarAssinaturas: vi.fn().mockResolvedValue({ id: 'p1', status: 'concluido', documentos: [] }),
    reenviarLinks: vi.fn(),
  };
});

function processo(status: ProcessoAnalise['status']): ProcessoAnalise {
  return {
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    numero: 'AAAAAAAA',
    status,
    criadoPorId: 'rep-1',
    instituicao: 'UNDB',
    criadoEm: '2026-10-30T10:00:00.000Z',
    enviadoEm: '2026-11-01T10:00:00.000Z',
    estagiarios: 1,
    listaEstagiarios: [{ id: 'e1', nome: 'Ana Souza' }],
    documentos: [],
    tces: [],
  };
}

function abrir(status: ProcessoAnalise['status'], podeAgir = true) {
  loginAs('COORDENACAO_SES');
  return renderWithProviders(
    <AssinaturasProcesso processo={processo(status)} podeAgir={podeAgir} onAtualizado={vi.fn()} />,
  );
}

describe('AssinaturasProcesso — Baixar dossiê', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
    vi.mocked(dossie.baixarDossie).mockReset().mockResolvedValue(undefined);
  });

  it('em processo concluído, baixa o dossiê pelo id do processo', async () => {
    abrir('concluido');
    await userEvent.click(screen.getByRole('button', { name: /Baixar dossiê/ }));
    await waitFor(() =>
      expect(dossie.baixarDossie).toHaveBeenCalledWith('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'),
    );
    expect(await screen.findByText('Dossiê baixado com sucesso.')).toBeInTheDocument();
  });

  it('desabilita o botão enquanto baixa', async () => {
    let terminar: () => void = () => {};
    vi.mocked(dossie.baixarDossie).mockReturnValue(new Promise<void>((r) => (terminar = r)));
    abrir('concluido');
    await userEvent.click(screen.getByRole('button', { name: /Baixar dossiê/ }));
    expect(screen.getByRole('button', { name: /Baixar dossiê/ })).toBeDisabled();
    terminar();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Baixar dossiê/ })).toBeEnabled(),
    );
  });

  it('mostra erro quando o download falha', async () => {
    vi.mocked(dossie.baixarDossie).mockRejectedValue(new Error('falhou'));
    abrir('concluido');
    await userEvent.click(screen.getByRole('button', { name: /Baixar dossiê/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível baixar o dossiê');
  });

  it.each(['aprovado', 'aguardando_assinaturas'] as const)('não aparece em %s', (status) => {
    abrir(status);
    expect(screen.queryByRole('button', { name: /Baixar dossiê/ })).not.toBeInTheDocument();
  });

  it('não aparece para quem não pode agir', () => {
    abrir('concluido', false);
    expect(screen.queryByRole('button', { name: /Baixar dossiê/ })).not.toBeInTheDocument();
  });
});

describe('AssinaturasProcesso — Reenviar links pendentes', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
  });

  const falha = { signatarioId: 's1', papel: 'SUPERVISOR' as const };

  it.each([
    [0, 0, 'status', 'Nenhum link novo foi enviado'],
    [2, 0, 'status', 'Links enviados: 2.'],
    [1, 1, 'alert', 'Links que não saíram: 1.'],
  ] as const)(
    'diz o que a API fez: %i enviados, %i falhas',
    async (enviados, quantasFalhas, papel, texto) => {
      vi.mocked(assinaturas.reenviarLinks).mockResolvedValue({
        enviados,
        falhas: Array.from({ length: quantasFalhas }, () => falha),
      });
      abrir('aguardando_assinaturas');
      await userEvent.click(
        await screen.findByRole('button', { name: 'Reenviar links pendentes' }),
      );
      await waitFor(() =>
        expect(screen.getAllByRole(papel).some((el) => el.textContent?.includes(texto))).toBe(true),
      );
      expect(screen.queryByText(/reenviados a quem ainda não assinou/)).not.toBeInTheDocument();
    },
  );
});

describe('AssinaturasProcesso — Iniciar assinaturas', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
  });

  async function iniciar(linksComFalha: number) {
    const atualizado = processo('aguardando_assinaturas');
    vi.mocked(analise.iniciarAssinaturas).mockResolvedValue({
      processo: atualizado,
      linksComFalha,
    });
    const onAtualizado = vi.fn();
    loginAs('COORDENACAO_SES');
    renderWithProviders(
      <AssinaturasProcesso
        processo={{
          ...processo('aprovado'),
          tces: [
            {
              id: 'tce-1',
              estagiarioId: 'e1',
              estagiario: 'Ana Souza',
              nomeArquivo: 'tce.pdf',
              criadoEm: '2026-11-02T10:00:00.000Z',
            },
          ],
        }}
        podeAgir
        onAtualizado={onAtualizado}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Iniciar assinaturas' }));
    await waitFor(() => expect(onAtualizado).toHaveBeenCalledWith(atualizado));
  }

  it('sem falhas, confirma que os links foram enviados', async () => {
    await iniciar(0);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Assinaturas iniciadas: os links foram enviados por e-mail.',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('com falhas, diz quantos links não saíram e como reenviar', async () => {
    await iniciar(2);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Links que não saíram: 2. Para reenviar, use "Reenviar links pendentes" neste quadro.',
    );
    expect(screen.queryByText(/os links foram enviados/)).not.toBeInTheDocument();
  });
});

describe('AssinaturasProcesso — validade do link', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
  });

  const signatario = (
    tokenExpiraEm: string,
    assinatura: assinaturas.SignatarioDoDocumento['assinatura'] = null,
  ): assinaturas.SignatarioDoDocumento => ({
    id: 's1',
    papel: 'SUPERVISOR',
    nome: 'Carla Dias',
    email: 'carla@exemplo.test',
    usuarioId: null,
    linkEnviadoEm: '2026-01-01T10:00:00.000Z',
    tokenExpiraEm,
    assinatura,
  });

  function abrirCom(s: assinaturas.SignatarioDoDocumento, podeAgir = true) {
    vi.mocked(assinaturas.listarAssinaturas).mockResolvedValueOnce({
      id: 'p1',
      status: 'aguardando_assinaturas',
      documentos: [
        {
          id: 'tce-1',
          tipo: 'termo_compromisso',
          nomeArquivo: 'tce.pdf',
          estagiarioId: 'e1',
          codigoValidacao: null,
          signatarios: [s],
        },
      ],
    });
    abrir('aguardando_assinaturas', podeAgir);
  }

  it('link vencido aparece destacado e continua com o reenvio', async () => {
    abrirCom(signatario('2026-01-08T13:00:00.000Z'));
    const aviso = await screen.findByText(/^Link vencido em 08\/01\/2026/);
    expect(aviso).toHaveClass('ap-erro');
    expect(screen.queryByText(/vale até/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reenviar link' })).toBeEnabled();
  });

  it('quem não pode agir também vê que o link venceu', async () => {
    abrirCom(signatario('2026-01-08T13:00:00.000Z'), false);
    expect(await screen.findByText(/^Link vencido em/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reenviar link' })).not.toBeInTheDocument();
  });

  it('link dentro do prazo mostra até quando vale', async () => {
    abrirCom(signatario('2999-01-08T13:00:00.000Z'));
    expect(await screen.findByText(/Link enviado em .* vale até 08\/01\/2999/)).toBeInTheDocument();
    expect(screen.queryByText(/Link vencido/)).not.toBeInTheDocument();
  });

  it('quem já assinou não aparece com link vencido', async () => {
    abrirCom(
      signatario('2026-01-08T13:00:00.000Z', {
        assinadoEm: '2026-01-02T10:00:00.000Z',
        metodo: 'OTP',
        nivel: 'SIMPLES',
        hashSha256: 'a'.repeat(64),
      }),
    );
    expect(await screen.findByText(/^Assinou em/)).toBeInTheDocument();
    expect(screen.queryByText(/Link vencido/)).not.toBeInTheDocument();
  });
});
