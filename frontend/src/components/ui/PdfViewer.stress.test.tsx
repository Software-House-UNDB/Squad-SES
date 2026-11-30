import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PdfViewer from './PdfViewer.tsx';

// Teste de estresse da leitura obrigatória: rolagem, zoom e troca de documento em ordem aleatória (semente
// fixa). Regras que não podem ser violadas: o aviso de "leu até o fim" sai no máximo UMA vez por documento
// e só depois de a área ter chegado embaixo; o progresso é inteiro de 0 a 100; "Página X de N" fica em 1..N.

const getDocument = vi.fn();
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: (...args: unknown[]) => getDocument(...args),
}));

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

function pdfFalso(paginas: number, lento = false) {
  return {
    promise: Promise.resolve({
      numPages: paginas,
      getPage: async () => {
        if (lento) await new Promise((r) => setTimeout(r, 1));
        return {
          getViewport: () => ({ width: 100, height: 140 }),
          render: () => ({ promise: Promise.resolve() }),
        };
      },
    }),
    destroy: vi.fn(),
  };
}

const ALTURA = 1000;
const JANELA = 300;
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });

// O jsdom não faz layout. A área rolável do PdfViewer "mede" ALTURA x JANELA desde que nasce, para nunca haver
// uma janela sem medida (que contaria como "documento curto, nada para rolar").
function medirAreasRolaveis() {
  const alvo = (el: HTMLElement) => el.classList.contains('pdf-viewer__area');
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return alvo(this) ? ALTURA : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return alvo(this) ? JANELA : 0;
    },
  });
}
function soltarMedidas() {
  // @ts-expect-error remove as propriedades simuladas
  delete HTMLElement.prototype.scrollHeight;
  // @ts-expect-error idem
  delete HTMLElement.prototype.clientHeight;
}
const area = () => screen.getByLabelText('Doc', { selector: '.pdf-viewer__area' });

describe('estresse: PdfViewer (leitura obrigatória)', () => {
  beforeEach(() => {
    getDocument.mockReset();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({})) as never;
    medirAreasRolaveis();
  });

  afterEach(soltarMedidas);

  it('60 episódios de rolagem/zoom aleatórios: fim avisado no máximo uma vez e só se chegou embaixo', { timeout: 120_000 }, async () => {
    for (let ep = 0; ep < 60; ep++) {
      const rnd = prng(7000 + ep);
      const paginas = 1 + Math.floor(rnd() * 6);
      getDocument.mockReturnValue(pdfFalso(paginas, rnd() < 0.3));
      const aoFim = vi.fn();
      const progresso = vi.fn();
      const { unmount } = render(
        <PdfViewer url="https://x.test/a.pdf" titulo="Doc" mostrarPaginaAtual onChegouAoFim={aoFim} onProgresso={progresso} />,
      );
      await flush();

      let chegouEmbaixo = false;
      for (let i = 0; i < 20; i++) {
        const op = Math.floor(rnd() * 6);
        if (op <= 2) {
          // Rola para um ponto qualquer (inclusive além do limite, negativo, ou exatamente no fim - 2px).
          const topo = [0, 100, 350, 697, 698, 699, 700, 9999, -50, Math.floor(rnd() * 800)][Math.floor(rnd() * 10)];
          const el = area();
          el.scrollTop = topo;
          fireEvent.scroll(el);
          if (topo + JANELA >= ALTURA - 2) chegouEmbaixo = true;
        } else if (op === 3) {
          const b = screen.getByRole('button', { name: rnd() < 0.5 ? 'Aumentar zoom' : 'Diminuir zoom' });
          fireEvent.click(b);
        }
        await flush();

        // O aviso de fim só pode ter saído se o teste já levou a área até embaixo com o documento desenhado.
        if (!chegouEmbaixo) expect(aoFim, `ep ${ep}: aviso de fim sem ter chegado embaixo`).not.toHaveBeenCalled();
        expect(aoFim.mock.calls.length, `ep ${ep}: aviso de fim repetido`).toBeLessThanOrEqual(1);
        for (const [p] of progresso.mock.calls) {
          expect(Number.isInteger(p), `ep ${ep}: progresso ${p}`).toBe(true);
          expect(p).toBeGreaterThanOrEqual(0);
          expect(p).toBeLessThanOrEqual(100);
        }
        const info = screen.queryByText(/^Página \d+ de \d+$/)?.textContent;
        if (info) {
          const [, x, n] = info.match(/Página (\d+) de (\d+)/)!.map(Number);
          expect(x).toBeGreaterThanOrEqual(1);
          expect(x).toBeLessThanOrEqual(n);
          expect(n).toBe(paginas);
        }
      }
      unmount();
    }
  });

  it('trocar de documento no meio da leitura zera o aviso: cada documento avisa uma vez, nunca herda o anterior', async () => {
    getDocument.mockReturnValue(pdfFalso(2));
    const aoFim = vi.fn();
    const { rerender } = render(<PdfViewer url="https://x.test/1.pdf" titulo="Doc" onChegouAoFim={aoFim} />);
    await flush();

    area().scrollTop = 700;
    fireEvent.scroll(area());
    expect(aoFim).toHaveBeenCalledTimes(1);

    getDocument.mockReturnValue(pdfFalso(2));
    rerender(<PdfViewer url="https://x.test/2.pdf" titulo="Doc" onChegouAoFim={aoFim} />);
    await flush();
    // Documento novo, ainda no topo: não vale o fim do anterior.
    area().scrollTop = 0;
    fireEvent.scroll(area());
    expect(aoFim).toHaveBeenCalledTimes(1);
    area().scrollTop = 700;
    fireEvent.scroll(area());
    expect(aoFim).toHaveBeenCalledTimes(2);
  });

  it('desmontar no meio do desenho não gera erro nem aviso de fim', async () => {
    getDocument.mockReturnValue(pdfFalso(5, true));
    const aoFim = vi.fn();
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = render(<PdfViewer url="https://x.test/a.pdf" titulo="Doc" onChegouAoFim={aoFim} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 2));
    });
    unmount();
    await flush();
    expect(aoFim).not.toHaveBeenCalled();
    expect(erros).not.toHaveBeenCalled();
    erros.mockRestore();
  });
});
