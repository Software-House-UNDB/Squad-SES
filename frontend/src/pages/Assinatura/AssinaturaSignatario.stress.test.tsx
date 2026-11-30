import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { InternalAxiosRequestConfig } from 'axios';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { clearSession } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import { fakeServer, renderApp } from '../../test-utils.tsx';

// Teste de estresse do fluxo do signatário. Em cada episódio (semente fixa, reproduzível) um "usuário" faz
// dezenas de ações aleatórias (inclusive clicar em botão desabilitado, Esc, voltar, reenviar) contra um
// servidor que erra de todas as formas do contrato (#64/#65): código incorreto/expirado/bloqueado, link
// expirado, já assinado, processo encerrado, documento alterado, 5xx e rede caída. Em qualquer momento:
//  - a tela não quebra (nenhuma exceção de renderização);
//  - "Assinar documento" só fica habilitado com o PDF lido até o fim E "Li e concordo" marcado;
//  - nunca sai um POST de assinatura sem antes o servidor ter liberado o PDF, e o corpo é sempre
//    { codigo de 6 dígitos, aceite: true };
//  - depois do comprovante, nada mais é enviado e o comprovante não some.

vi.mock('../../components/ui/PdfViewer.tsx', async () => {
  const { createElement } = await import('react');
  return {
    default: (props: { onProgresso?: (p: number) => void; onChegouAoFim?: () => void }) =>
      createElement(
        'div',
        { 'data-testid': 'visualizador' },
        createElement('button', { onClick: () => props.onProgresso?.(40) }, 'rolar até a metade'),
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

function prng(semente: number) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LINK = {
  nome: 'Ana Paula Ribeiro',
  papel: 'SUPERVISOR',
  email: 'a***@gmail.com',
  linkExpiraEm: '2026-12-01T21:40:00.000Z',
  otpAtivo: false,
  documento: { id: 'd1', tipo: 'termo_compromisso', nomeArquivo: 'TCE.pdf' },
};
const ASSINATURA = {
  assinaturaId: 'a1',
  assinadoEm: '2026-11-24T21:14:00.000Z',
  metodo: 'OTP',
  nivel: 'SIMPLES',
  hashSha256: 'f'.repeat(64),
  codigoValidacao: '7K3M-9QX2-HV4T',
  processoConcluido: false,
};
const CERTO = '482917';
const BASE = '/assinaturas/link/tok';

type Resposta = { status: number; data?: unknown } | 'network-error';
const erro = (status: number, e: string, extra: object = {}): Resposta => ({
  status,
  data: { erro: e, motivo: `motivo de ${e}`, ...extra },
});

function escolher<T>(rnd: () => number, opcoes: [number, T][]): T {
  const total = opcoes.reduce((a, [p]) => a + p, 0);
  let x = rnd() * total;
  for (const [p, v] of opcoes) if ((x -= p) < 0) return v;
  return opcoes[opcoes.length - 1][1];
}

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

const botao = (nome: string | RegExp) => screen.queryByRole('button', { name: nome });

/** Qual ação (índice abaixo) leva ao próximo passo do caminho feliz na tela de agora. */
function proximoPasso(): number {
  if (botao('Enviar código')) return 0;
  if (botao('Confirmar e assinar')) return 10;
  const primeira = screen.queryByLabelText('Dígito 1 de 6') as HTMLInputElement | null;
  if (primeira) {
    const completo = [...document.querySelectorAll<HTMLInputElement>('.otp input')].every((i) => i.value !== '');
    return completo ? 4 : 2;
  }
  if (botao('rolar até o fim')) {
    const aceite = screen.queryByLabelText('Li e concordo com o documento') as HTMLInputElement | null;
    if (aceite?.disabled) return 6;
    return aceite?.checked ? 9 : 8;
  }
  if (botao('Pedir novo código')) return 10;
  return 0;
}

describe('estresse: fluxo do signatário', () => {
  const padrao = queryClient.getDefaultOptions();
  beforeAll(() => {
    // Sem repetição automática com espera: o teste decide o que o servidor responde a cada chamada.
    queryClient.setDefaultOptions({ queries: { ...padrao.queries, retry: false } });
  });
  afterAll(() => queryClient.setDefaultOptions(padrao));

  it('30 episódios × 60 ações aleatórias com servidor errático: sem quebrar e sem violar as regras', { timeout: 240_000 }, async () => {
    let totalAssinaturas = 0;
    let totalComprovantes = 0;

    for (let ep = 0; ep < 30; ep++) {
      const rnd = prng(1000 + ep);
      clearSession();
      queryClient.clear();

      let documentoLiberado = 0;
      let assinarEnviados = 0;
      let comprovanteSolto = false;
      const violacoes: string[] = [];
      const trilha: string[] = [];

      fakeServer((config: InternalAxiosRequestConfig) => {
        const rota = `${config.method?.toUpperCase()} ${config.url}`;
        const corpo = config.data ? (JSON.parse(config.data as string) as Record<string, unknown>) : {};
        if (comprovanteSolto) violacoes.push(`chamada depois do comprovante: ${rota}`);

        if (rota === `GET ${BASE}`)
          return escolher<Resposta>(rnd, [
            [14, { status: 200, data: LINK }],
            [1, erro(410, 'link_expirado')],
            [1, erro(409, 'ja_assinado')],
            [1, erro(404, 'link_invalido')],
            [1, erro(409, 'assinatura_encerrada')],
            [1, 'network-error'],
            [1, { status: 502, data: '<html>Bad Gateway</html>' }],
          ]);
        if (rota === `POST ${BASE}/otp`)
          return escolher<Resposta>(rnd, [
            [10, { status: 200, data: { email: 'a***@gmail.com', otpExpiraEm: '2026-11-24T22:00:00.000Z' } }],
            [3, erro(429, 'otp_recente', { aguardarSegundos: 1 + Math.floor(rnd() * 59) })],
            [1, { status: 503, data: { message: 'Serviço de e-mail indisponível' } }],
            [1, 'network-error'],
            [1, erro(410, 'link_expirado')],
          ]);
        if (rota === `POST ${BASE}/documento`) {
          if (!/^\d{6}$/.test(String(corpo.codigo))) violacoes.push(`código fora do formato em /documento: ${String(corpo.codigo)}`);
          const sorte = escolher<Resposta | 'certo'>(rnd, [
            [8, 'certo'],
            [3, erro(410, 'otp_expirado')],
            [2, erro(429, 'otp_bloqueado')],
            [1, 'network-error'],
            [1, { status: 500, data: {} }],
            [1, erro(409, 'ja_assinado')],
          ]);
          if (sorte !== 'certo') return sorte;
          if (corpo.codigo !== CERTO)
            return erro(400, 'otp_invalido', { tentativasRestantes: Math.floor(rnd() * 5) });
          documentoLiberado++;
          return { status: 200, data: { url: 'https://storage.test/x.pdf', expiraEm: '2026-11-24T22:00:00.000Z' } };
        }
        if (rota === `POST ${BASE}/assinar`) {
          assinarEnviados++;
          if (documentoLiberado === 0) violacoes.push('assinar sem o PDF ter sido liberado');
          if (!/^\d{6}$/.test(String(corpo.codigo)) || corpo.aceite !== true)
            violacoes.push(`corpo de assinar inválido: ${JSON.stringify(corpo)}`);
          return escolher<Resposta>(rnd, [
            [8, { status: 201, data: ASSINATURA }],
            [2, erro(410, 'otp_expirado')],
            [1, erro(409, 'documento_alterado')],
            [1, erro(409, 'ja_assinado')],
            [1, erro(409, 'assinatura_encerrada')],
            [1, { status: 500, data: null }],
            [1, 'network-error'],
          ]);
        }
        violacoes.push(`rota inesperada: ${rota}`);
        return { status: 404, data: {} };
      });

      renderApp('/assinar/tok');
      await flush();

      for (let passo = 0; passo < 60; passo++) {
        // Metade das vezes o usuário segue o caminho feliz (para o ataque chegar às etapas finais);
        // na outra metade faz qualquer coisa.
        const acao = rnd() < 0.5 ? proximoPasso() : Math.floor(rnd() * 12);
        trilha.push(String(acao));
        if (acao === 0) {
          const b = botao('Enviar código');
          if (b) fireEvent.click(b);
        }
        else if (acao === 1) {
          const b = botao('Já tenho um código');
          if (b) fireEvent.click(b);
        }
        else if (acao === 2 || acao === 3) {
          const primeira = screen.queryByLabelText('Dígito 1 de 6');
          if (primeira) {
            const colado = escolher<string>(rnd, [[5, CERTO], [3, '111111'], [2, '4829'], [1, 'abcdef'], [1, '']]);
            fireEvent.paste(primeira, { clipboardData: { getData: () => colado } });
          }
        } else if (acao === 4) {
          const b = botao('Verificar código');
          if (b) fireEvent.click(b); // também com o botão desabilitado
        } else if (acao === 5) {
          const b = botao('rolar até a metade');
          if (b) fireEvent.click(b);
        } else if (acao === 6 || acao === 7) {
          const b = botao('rolar até o fim');
          if (b) fireEvent.click(b);
        } else if (acao === 8) {
          const c = screen.queryByLabelText('Li e concordo com o documento');
          if (c) fireEvent.click(c); // também desabilitado
        } else if (acao === 9) {
          const b = botao('Assinar documento');
          if (b) fireEvent.click(b);
        } else if (acao === 10) {
          const b = botao('Confirmar e assinar') ?? botao('Pedir novo código') ?? botao('Voltar') ?? botao('Reenviar código');
          if (b) fireEvent.click(b);
        } else {
          const d = screen.queryByRole('dialog');
          if (d) fireEvent.keyDown(d, { key: 'Escape' });
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        }
        await flush();

        // Invariante 1: assinar habilitado ⇒ leu até o fim e marcou o aceite.
        const assinar = botao('Assinar documento');
        if (assinar && !(assinar as HTMLButtonElement).disabled) {
          const aceite = screen.getByLabelText('Li e concordo com o documento') as HTMLInputElement;
          if (!aceite.checked) violacoes.push('assinar habilitado sem o "Li e concordo"');
          if (!screen.queryByText('Você leu o documento até o fim')) violacoes.push('assinar habilitado sem ler até o fim');
        }
        // Invariante 2: o aceite só fica habilitado depois de ler até o fim (e só então). O `checked` de um
        // checkbox desabilitado não vale aqui: o jsdom o inverte num clique que o navegador nem entregaria.
        const aceite = screen.queryByLabelText('Li e concordo com o documento') as HTMLInputElement | null;
        if (aceite) {
          const leu = !!screen.queryByText('Você leu o documento até o fim');
          if (aceite.disabled === leu) violacoes.push(`aceite ${aceite.disabled ? 'desabilitado' : 'habilitado'} com leu=${leu}`);
        }
        // Invariante 3: o comprovante, uma vez na tela, não some.
        const temComprovante = !!screen.queryByRole('heading', { name: 'Documento assinado!' });
        if (comprovanteSolto && !temComprovante) violacoes.push('o comprovante sumiu');
        if (temComprovante && !comprovanteSolto) {
          comprovanteSolto = true;
          totalComprovantes++;
        }
        // Invariante 4: no máximo um POST de assinatura por confirmação aceita.
        if (comprovanteSolto && assinarEnviados > 0) {
          // depois do comprovante, `fakeServer` registra qualquer chamada nova como violação
        }
        if (violacoes.length) break;
      }

      totalAssinaturas += assinarEnviados;
      expect(violacoes, `episódio ${ep} ações: ${trilha.join(",")}`).toEqual([]);
      cleanup();
    }

    // O ataque tem que ter chegado longe: ao menos alguns episódios completaram a assinatura.
    expect(totalAssinaturas).toBeGreaterThan(0);
    expect(totalComprovantes).toBeGreaterThan(0);
  });

  it('texto do servidor com HTML/script é mostrado como texto, nunca interpretado', async () => {
    const veneno = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';
    clearSession();
    queryClient.clear();
    fakeServer((config: InternalAxiosRequestConfig) => {
      const rota = `${config.method?.toUpperCase()} ${config.url}`;
      if (rota === `GET ${BASE}`)
        return { status: 200, data: { ...LINK, nome: veneno, email: veneno, documento: { ...LINK.documento, nomeArquivo: veneno } } };
      if (rota === `POST ${BASE}/otp`) return erro(429, 'otp_recente', { motivo: veneno, aguardarSegundos: 5 });
      return { status: 404, data: {} };
    });
    renderApp('/assinar/tok');
    expect(await screen.findByText(/Olá, <img/)).toBeInTheDocument();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
  });

  it('duplo clique em "Confirmar e assinar" envia uma única assinatura e mostra o comprovante (não "já assinou")', async () => {
    clearSession();
    queryClient.clear();
    let assinar = 0;
    fakeServer((config: InternalAxiosRequestConfig) => {
      const rota = `${config.method?.toUpperCase()} ${config.url}`;
      if (rota === `GET ${BASE}`) return { status: 200, data: LINK };
      if (rota === `POST ${BASE}/otp`) return { status: 200, data: { email: 'a***@gmail.com', otpExpiraEm: 'x' } };
      if (rota === `POST ${BASE}/documento`) return { status: 200, data: { url: 'https://storage.test/x.pdf', expiraEm: 'x' } };
      if (rota === `POST ${BASE}/assinar`) {
        assinar++;
        // O backend barra a segunda assinatura do mesmo signatário.
        return assinar === 1 ? { status: 201, data: ASSINATURA } : erro(409, 'ja_assinado');
      }
      return { status: 404, data: {} };
    });
    renderApp('/assinar/tok');
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar código' }));
    await screen.findByLabelText('Dígito 1 de 6');
    fireEvent.paste(screen.getByLabelText('Dígito 1 de 6'), { clipboardData: { getData: () => CERTO } });
    fireEvent.click(screen.getByRole('button', { name: 'Verificar código' }));
    fireEvent.click(await screen.findByRole('button', { name: 'rolar até o fim' }));
    fireEvent.click(screen.getByLabelText('Li e concordo com o documento'));
    fireEvent.click(screen.getByRole('button', { name: 'Assinar documento' }));
    const confirmar = await screen.findByRole('button', { name: 'Confirmar e assinar' });
    fireEvent.click(confirmar);
    fireEvent.click(confirmar);
    fireEvent.click(confirmar);
    await flush();
    expect(assinar).toBe(1);
    expect(await screen.findByRole('heading', { name: 'Documento assinado!' })).toBeInTheDocument();
  });
});
