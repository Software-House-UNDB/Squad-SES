import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getAccessToken } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import { fakeServer, loginAs, renderApp } from '../../test-utils.tsx';

// O PdfViewer tem testes próprios; aqui um de mentira simula o leitor rolando o documento.
vi.mock('../../components/ui/PdfViewer.tsx', async () => {
  const { createElement } = await import('react');
  return {
    default: (props: {
      url: string;
      onProgresso?: (p: number) => void;
      onChegouAoFim?: () => void;
    }) =>
      createElement(
        'div',
        { 'data-testid': 'visualizador', 'data-url': props.url },
        createElement('button', { onClick: () => props.onProgresso?.(50) }, 'rolar até a metade'),
        createElement(
          'button',
          {
            onClick: () => {
              props.onProgresso?.(100);
              props.onChegouAoFim?.();
            },
          },
          'rolar até o fim',
        ),
      ),
  };
});

const PROCESSO = 'a1b2c3d4-0000-4000-8000-000000000001';
const DOC = 'd0c00000-0000-4000-8000-000000000001';

const ASSINATURA_SUPERVISOR = {
  assinadoEm: '2026-11-20T10:00:00.000Z',
  metodo: 'OTP',
  nivel: 'SIMPLES',
  hashSha256: 'h',
};

const sig = (id: string, papel: string, nome: string, extra: object = {}) => ({
  id,
  papel,
  nome,
  email: `${id}@x.com`,
  usuarioId: null as string | null,
  linkEnviadoEm: null,
  tokenExpiraEm: null,
  assinatura: null as typeof ASSINATURA_SUPERVISOR | null,
  ...extra,
});

// loginAs cria o usuário com id '1': é ele o representante do TCE.
const SITUACAO = {
  id: PROCESSO,
  status: 'aguardando_assinaturas',
  documentos: [
    {
      id: DOC,
      tipo: 'termo_compromisso',
      nomeArquivo: 'TCE - Joao Pedro.pdf',
      estagiarioId: 'e1',
      codigoValidacao: null,
      signatarios: [
        sig('s-rep', 'REPRESENTANTE_UNDB', 'Rita Representante', { usuarioId: '1' }),
        sig('s-sup', 'SUPERVISOR', 'Ana Supervisora', { assinatura: ASSINATURA_SUPERVISOR }),
        sig('s-est', 'ESTAGIARIO', 'João Pedro'),
      ],
    },
  ],
};

const ASSINATURA = {
  assinaturaId: 'a1',
  assinadoEm: '2026-11-24T21:14:00.000Z',
  metodo: 'SENHA',
  nivel: 'SIMPLES',
  hashSha256: '9f2c4e1a0000000000000000000000000000000000000000000000b7d03e58c1a9',
  codigoValidacao: null,
  processoConcluido: false,
};

type Resposta = { status: number; data?: unknown };
type Rotas = Record<string, Resposta | ((config: InternalAxiosRequestConfig) => Resposta)>;

/** Servidor simulado por "MÉTODO /caminho"; guarda as chamadas para o teste conferir. */
function servidor(rotas: Rotas) {
  const chamadas: { rota: string; corpo: unknown }[] = [];
  fakeServer((config) => {
    const rota = `${config.method?.toUpperCase()} ${config.url}`;
    chamadas.push({ rota, corpo: config.data ? JSON.parse(config.data as string) : undefined });
    const r = rotas[rota];
    if (!r) return { status: 404, data: { message: rota } };
    return typeof r === 'function' ? r(config) : r;
  });
  return chamadas;
}

const ROTA_ASSINAR = 'POST /assinaturas/signatarios/s-rep/assinar';
const ROTAS: Rotas = {
  'GET /processos': {
    status: 200,
    data: {
      itens: [{ id: PROCESSO, status: 'aguardando_assinaturas', criadoEm: '', enviadoEm: null }],
      total: 1,
      pagina: 1,
      limite: 100,
    },
  },
  [`GET /assinaturas/processos/${PROCESSO}`]: { status: 200, data: SITUACAO },
  [`GET /processos/${PROCESSO}/documentos/${DOC}/url`]: {
    status: 200,
    data: { url: 'https://storage.test/tce.pdf' },
  },
  [ROTA_ASSINAR]: { status: 201, data: ASSINATURA },
};

const clicar = (el: HTMLElement) => fireEvent.click(el);

/** Da lista até o diálogo de senha: lê até o fim e marca "Li e concordo". */
async function abrirConfirmacao() {
  clicar(await screen.findByRole('link', { name: 'Assinar o TCE de João Pedro' }));
  await screen.findByText('Detalhes da assinatura');
  const assinar = screen.getByRole('button', { name: 'Assinar documento' });
  const aceite = screen.getByRole('checkbox', { name: 'Li e concordo com o documento' });
  expect(assinar).toBeDisabled();
  expect(aceite).toBeDisabled();

  clicar(screen.getByRole('button', { name: 'rolar até a metade' }));
  expect(aceite).toBeDisabled();
  clicar(screen.getByRole('button', { name: 'rolar até o fim' }));
  expect(screen.getByText('Você leu o documento até o fim')).toBeInTheDocument();
  clicar(aceite);
  clicar(assinar);
  return screen.findByLabelText('Confirme com a senha da sua conta');
}

function confirmarCom(senha: HTMLElement, valor: string) {
  fireEvent.change(senha, { target: { value: valor } });
  clicar(screen.getByRole('button', { name: 'Confirmar e assinar' }));
}

describe('Minhas assinaturas (representante da UNDB)', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
    loginAs('REPRESENTANTE_UNDB');
  });

  it('sem processos aguardando, mostra que não há termos a assinar', async () => {
    servidor({
      'GET /processos': { status: 200, data: { itens: [], total: 0, pagina: 1, limite: 100 } },
    });
    renderApp('/gerenciamento/minhas-assinaturas');

    expect(
      await screen.findByText('Nenhum termo aguardando a sua assinatura no momento.'),
    ).toBeInTheDocument();
  });

  it('termo já assinado pelo representante não aparece na lista', async () => {
    const assinado = structuredClone(SITUACAO);
    assinado.documentos[0].signatarios[0].assinatura = ASSINATURA_SUPERVISOR;
    servidor({
      ...ROTAS,
      [`GET /assinaturas/processos/${PROCESSO}`]: { status: 200, data: assinado },
    });
    renderApp('/gerenciamento/minhas-assinaturas');

    expect(
      await screen.findByText('Nenhum termo aguardando a sua assinatura no momento.'),
    ).toBeInTheDocument();
  });

  it('lista o TCE pendente, exige leitura e aceite, pede a senha e assina', async () => {
    const chamadas = servidor(ROTAS);
    renderApp('/gerenciamento/minhas-assinaturas');

    expect(await screen.findByText('1 termo aguarda a sua assinatura.')).toBeInTheDocument();
    // O número do processo é o mesmo das outras telas: em maiúsculas.
    expect(screen.getByRole('rowheader', { name: 'A1B2C3D4' })).toBeInTheDocument();
    expect(screen.getByText('1 de 3')).toBeInTheDocument();

    const senha = await abrirConfirmacao();
    expect(screen.getByTestId('visualizador')).toHaveAttribute(
      'data-url',
      'https://storage.test/tce.pdf',
    );
    expect(screen.getByRole('button', { name: 'Confirmar e assinar' })).toBeDisabled();
    confirmarCom(senha, 'Segredo#1');

    expect(await screen.findByRole('heading', { name: 'Termo assinado!' })).toBeInTheDocument();
    expect(chamadas.find((c) => c.rota === ROTA_ASSINAR)?.corpo).toEqual({
      senha: 'Segredo#1',
      aceite: true,
    });
  });

  it('mantém o comprovante quando a releitura já traz o termo como assinado', async () => {
    const assinado = structuredClone(SITUACAO);
    assinado.documentos[0].signatarios[0].assinatura = ASSINATURA_SUPERVISOR;
    let assinou = false;
    let releituras = 0;
    servidor({
      ...ROTAS,
      [`GET /assinaturas/processos/${PROCESSO}`]: () => {
        if (assinou) releituras++;
        return { status: 200, data: assinou ? assinado : SITUACAO };
      },
      [ROTA_ASSINAR]: () => {
        assinou = true;
        return { status: 201, data: ASSINATURA };
      },
    });
    renderApp('/gerenciamento/minhas-assinaturas');

    confirmarCom(await abrirConfirmacao(), 'Segredo#1');

    expect(await screen.findByRole('heading', { name: 'Termo assinado!' })).toBeInTheDocument();
    await waitFor(() => expect(releituras).toBeGreaterThan(0));
    // Dá tempo de a tela redesenhar com a resposta nova.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByRole('heading', { name: 'Termo assinado!' })).toBeInTheDocument();
    expect(screen.queryByText('Você já assinou este termo')).not.toBeInTheDocument();
  });

  it('senha errada mostra o aviso, mantém a sessão e deixa tentar de novo', async () => {
    let tentativas = 0;
    servidor({
      ...ROTAS,
      [ROTA_ASSINAR]: () =>
        ++tentativas === 1
          ? { status: 401, data: { erro: 'senha_invalida', motivo: 'Senha incorreta' } }
          : { status: 201, data: ASSINATURA },
    });
    renderApp('/gerenciamento/minhas-assinaturas');

    const senha = await abrirConfirmacao();
    confirmarCom(senha, 'errada');

    expect(await screen.findByText('Senha incorreta')).toBeInTheDocument();
    expect(senha).toHaveAttribute('aria-invalid', 'true');
    expect(senha).toHaveValue('');
    expect(getAccessToken()).toBe('access');

    confirmarCom(senha, 'Segredo#1');
    expect(await screen.findByRole('heading', { name: 'Termo assinado!' })).toBeInTheDocument();
  });

  it('processo fora de aguardando assinaturas fecha o diálogo e explica o motivo', async () => {
    servidor({
      ...ROTAS,
      [ROTA_ASSINAR]: {
        status: 409,
        data: {
          erro: 'assinatura_encerrada',
          motivo: 'O processo não está mais aguardando assinaturas',
        },
      },
    });
    renderApp('/gerenciamento/minhas-assinaturas');

    confirmarCom(await abrirConfirmacao(), 'Segredo#1');

    expect(await screen.findByText('Assinaturas encerradas')).toBeInTheDocument();
    expect(screen.queryByLabelText('Confirme com a senha da sua conta')).not.toBeInTheDocument();
  });

  it('403 explica que só o representante indicado pode assinar', async () => {
    servidor({ ...ROTAS, [ROTA_ASSINAR]: { status: 403, data: { message: 'Forbidden' } } });
    renderApp('/gerenciamento/minhas-assinaturas');

    confirmarCom(await abrirConfirmacao(), 'Segredo#1');

    expect(await screen.findByText('Sem permissão para assinar')).toBeInTheDocument();
  });

  it('coordenação não acessa a tela', async () => {
    clearSession();
    loginAs('COORDENACAO_SES');
    servidor(ROTAS);
    renderApp('/gerenciamento/minhas-assinaturas');

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Minhas assinaturas' })).not.toBeInTheDocument(),
    );
    expect(screen.queryByText('Carregando os termos a assinar…')).not.toBeInTheDocument();
  });
});
