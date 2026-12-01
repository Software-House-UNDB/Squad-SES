import { fireEvent, screen } from '@testing-library/react';
import type { InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import { fakeServer, renderApp } from '../../test-utils.tsx';

// O PdfViewer tem testes próprios (rolagem, zoom, pdf.js). Aqui ele é trocado por um de mentira com botões
// que simulam o leitor rolando o documento, para testar só a regra da tela do signatário.
vi.mock('../../components/ui/PdfViewer.tsx', async () => {
  const { createElement } = await import('react');
  return {
    default: (props: {
      url: string;
      cabecalho?: string;
      onProgresso?: (p: number) => void;
      onChegouAoFim?: () => void;
    }) =>
      createElement(
        'div',
        { 'data-testid': 'visualizador', 'data-url': props.url },
        createElement('span', null, props.cabecalho),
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

const LINK = {
  nome: 'Ana Paula Ribeiro',
  papel: 'SUPERVISOR',
  email: 'a***@gmail.com',
  linkExpiraEm: '2026-12-01T21:40:00.000Z',
  otpAtivo: false,
  documento: { id: 'd1', tipo: 'termo_compromisso', nomeArquivo: 'TCE - Joao Pedro.pdf' },
};

const ASSINATURA = {
  assinaturaId: 'a1',
  assinadoEm: '2026-11-24T21:14:00.000Z',
  metodo: 'OTP',
  nivel: 'SIMPLES',
  hashSha256: '9f2c4e1a0000000000000000000000000000000000000000000000b7d03e58c1a9',
  codigoValidacao: '7K3M-9QX2-HV4T',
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
    if (!r) return { status: 404, data: { erro: 'sem_rota', motivo: rota } };
    return typeof r === 'function' ? r(config) : r;
  });
  return chamadas;
}

const BASE = '/assinaturas/link/tok123';
const ROTAS_OK: Rotas = {
  [`GET ${BASE}`]: { status: 200, data: LINK },
  [`POST ${BASE}/otp`]: {
    status: 200,
    data: { email: 'a***@gmail.com', otpExpiraEm: '2026-11-24T22:00:00.000Z' },
  },
  [`POST ${BASE}/documento`]: {
    status: 200,
    data: { url: 'https://storage.test/tce.pdf', expiraEm: '2026-11-24T22:00:00.000Z' },
  },
  [`POST ${BASE}/assinar`]: { status: 201, data: ASSINATURA },
};

// Cola o código inteiro na 1ª caixa, como o usuário faria.
function digitarCodigo(codigo: string) {
  fireEvent.paste(screen.getByLabelText('Dígito 1 de 6'), {
    clipboardData: { getData: () => codigo },
  });
}

const clicar = (el: HTMLElement) => fireEvent.click(el);

async function ate(etapa: 'codigo' | 'leitura') {
  clicar(await screen.findByRole('button', { name: 'Enviar código' }));
  await screen.findByRole('heading', { name: 'Digite o código enviado' });
  if (etapa === 'codigo') return;
  digitarCodigo('482917');
  clicar(screen.getByRole('button', { name: 'Verificar código' }));
  await screen.findByText('Detalhes da assinatura');
}

describe('tela do signatário (link do e-mail)', () => {
  beforeEach(() => {
    clearSession();
    // O cache do React Query é global: sem limpar, um teste herdaria o link do anterior.
    queryClient.clear();
  });

  it('abre sem login e mostra quem assina, o documento e a validade do link', async () => {
    servidor(ROTAS_OK);
    renderApp('/assinar/tok123');

    expect(
      await screen.findByRole('heading', { name: 'Assinatura eletrônica de documento' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Olá, Ana Paula Ribeiro/)).toHaveTextContent(
      'Supervisor(a) de estágio',
    );
    expect(screen.getByText('Termo de Compromisso de Estágio (TCE)')).toBeInTheDocument();
    expect(screen.getByText(/Este link vale até/)).toBeInTheDocument();
    expect(screen.getByText(/a\*\*\*@gmail\.com/)).toBeInTheDocument();
  });

  it('mostra o erro do código incorreto com as tentativas que restam', async () => {
    servidor({
      ...ROTAS_OK,
      [`POST ${BASE}/documento`]: {
        status: 400,
        data: { erro: 'otp_invalido', motivo: 'Código incorreto', tentativasRestantes: 3 },
      },
    });
    renderApp('/assinar/tok123');
    await ate('codigo');

    digitarCodigo('111111');
    clicar(screen.getByRole('button', { name: 'Verificar código' }));

    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('Código incorreto');
    expect(alerta).toHaveTextContent('Restam 3 tentativas.');
    expect(screen.getByLabelText('Dígito 1 de 6')).toHaveAttribute('aria-invalid', 'true');
  });

  it('na última tentativa errada, manda pedir um novo código em vez de "Restam 0"', async () => {
    servidor({
      ...ROTAS_OK,
      [`POST ${BASE}/documento`]: {
        status: 400,
        data: { erro: 'otp_invalido', motivo: 'Código incorreto', tentativasRestantes: 0 },
      },
    });
    renderApp('/assinar/tok123');
    await ate('codigo');

    digitarCodigo('111111');
    clicar(screen.getByRole('button', { name: 'Verificar código' }));

    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('Tentativas esgotadas. Peça um novo código.');
    expect(alerta).not.toHaveTextContent('Restam 0');
  });

  it('só habilita "Verificar código" com os 6 dígitos', async () => {
    servidor(ROTAS_OK);
    renderApp('/assinar/tok123');
    await ate('codigo');

    const verificar = screen.getByRole('button', { name: 'Verificar código' });
    expect(verificar).toBeDisabled();
    digitarCodigo('4829');
    expect(verificar).toBeDisabled();
    digitarCodigo('482917');
    expect(verificar).toBeEnabled();
  });

  it('leitura obrigatória: assinar só libera depois de rolar até o fim e marcar "Li e concordo"', async () => {
    servidor(ROTAS_OK);
    renderApp('/assinar/tok123');
    await ate('leitura');

    const aceite = screen.getByLabelText('Li e concordo com o documento');
    const assinar = screen.getByRole('button', { name: 'Assinar documento' });
    await screen.findByTestId('visualizador');
    expect(aceite).toBeDisabled();
    expect(assinar).toBeDisabled();
    expect(screen.getByText(/Role até o fim do documento/)).toBeInTheDocument();

    // No meio do documento ainda não vale.
    clicar(screen.getByRole('button', { name: 'rolar até a metade' }));
    expect(await screen.findByText('50%')).toBeInTheDocument();
    expect(aceite).toBeDisabled();

    // Chegou ao fim: libera o aceite, mas o botão espera a marcação.
    clicar(screen.getByRole('button', { name: 'rolar até o fim' }));
    expect(await screen.findByText('Você leu o documento até o fim')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(aceite).toBeEnabled();
    expect(assinar).toBeDisabled();

    clicar(aceite);
    expect(assinar).toBeEnabled();
  });

  it('assina: confirma no modal, envia código + aceite e mostra o comprovante', async () => {
    const chamadas = servidor(ROTAS_OK);
    renderApp('/assinar/tok123');
    await ate('leitura');

    await screen.findByTestId('visualizador');
    clicar(screen.getByRole('button', { name: 'rolar até o fim' }));
    clicar(await screen.findByLabelText('Li e concordo com o documento'));
    clicar(screen.getByRole('button', { name: 'Assinar documento' }));

    const modal = await screen.findByRole('dialog', { name: 'Confirmar assinatura' });
    expect(modal).toHaveTextContent('Evidências registradas');
    clicar(screen.getByRole('button', { name: 'Confirmar e assinar' }));

    expect(await screen.findByRole('heading', { name: 'Documento assinado!' })).toBeInTheDocument();
    expect(screen.getByText('7K3M-9QX2-HV4T')).toBeInTheDocument();
    expect(screen.getByText('9f2c4e1a…b7d03e58c1a9')).toBeInTheDocument();
    const envio = chamadas.find((c) => c.rota === `POST ${BASE}/assinar`);
    expect(envio?.corpo).toEqual({ codigo: '482917', aceite: true });
  });

  it('código que expirou durante a leitura: avisa e leva de volta a pedir outro', async () => {
    servidor({
      ...ROTAS_OK,
      [`POST ${BASE}/assinar`]: {
        status: 410,
        data: { erro: 'otp_expirado', motivo: 'Peça um novo código' },
      },
    });
    renderApp('/assinar/tok123');
    await ate('leitura');

    await screen.findByTestId('visualizador');
    clicar(screen.getByRole('button', { name: 'rolar até o fim' }));
    clicar(await screen.findByLabelText('Li e concordo com o documento'));
    clicar(screen.getByRole('button', { name: 'Assinar documento' }));
    clicar(await screen.findByRole('button', { name: 'Confirmar e assinar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Código expirado');
    clicar(screen.getByRole('button', { name: 'Pedir novo código' }));
    expect(
      await screen.findByRole('heading', { name: 'Digite o código enviado' }),
    ).toBeInTheDocument();
  });

  it('link expirado', async () => {
    servidor({
      [`GET ${BASE}`]: { status: 410, data: { erro: 'link_expirado', motivo: 'O link expirou' } },
    });
    renderApp('/assinar/tok123');
    expect(await screen.findByRole('heading', { name: 'Este link expirou' })).toBeInTheDocument();
    expect(screen.getByText('erro: link_expirado')).toBeInTheDocument();
  });

  it('documento já assinado', async () => {
    servidor({
      [`GET ${BASE}`]: {
        status: 409,
        data: { erro: 'ja_assinado', motivo: 'Este documento já foi assinado' },
      },
    });
    renderApp('/assinar/tok123');
    expect(
      await screen.findByRole('heading', { name: 'Você já assinou este documento' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/A sua assinatura foi registrada/)).toHaveTextContent(
      'na página pública /validar, com o código de validação impresso nele.',
    );
    expect(screen.queryByText(/comprovante/)).not.toBeInTheDocument();
  });

  it('falha de rede ao abrir o link oferece tentar de novo', async () => {
    // Rede fora é repetida com espera (shouldRetry); no teste, sem repetição para a tela de erro aparecer logo.
    const padrao = queryClient.getDefaultOptions();
    queryClient.setDefaultOptions({ queries: { ...padrao.queries, retry: false } });
    try {
      fakeServer(() => 'network-error');
      renderApp('/assinar/tok123');
      expect(
        await screen.findByRole('heading', { name: 'Não foi possível abrir o link' }),
      ).toBeInTheDocument();
      expect(screen.getByText('Não foi possível conectar ao servidor.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
    } finally {
      queryClient.setDefaultOptions(padrao);
    }
  });
});
