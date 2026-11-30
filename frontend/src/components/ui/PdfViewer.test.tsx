import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import PdfViewer from './PdfViewer.tsx';

const getDocument = vi.fn();

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: (...args: unknown[]) => getDocument(...args),
}));

function pdfFalso(paginas: number) {
  return {
    promise: Promise.resolve({
      numPages: paginas,
      getPage: async () => ({
        getViewport: () => ({ width: 100, height: 140 }),
        render: () => ({ promise: Promise.resolve() }),
      }),
    }),
    destroy: vi.fn(),
  };
}

describe('PdfViewer', () => {
  beforeEach(() => {
    getDocument.mockReset();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({})) as never;
  });

  it('mostra carregando e depois o número de páginas', async () => {
    getDocument.mockReturnValue(pdfFalso(3));
    render(<PdfViewer url="https://exemplo.test/a.pdf" titulo="Apólice" />);
    expect(screen.getByRole('status')).toHaveTextContent('Carregando documento');
    expect(await screen.findByText('3 páginas')).toBeInTheDocument();
    expect(getDocument).toHaveBeenCalledWith({ url: 'https://exemplo.test/a.pdf' });
    expect(screen.getAllByRole('img')).toHaveLength(3);
  });

  it('mostra erro e permite tentar de novo', async () => {
    getDocument.mockReturnValueOnce({ promise: Promise.reject(new Error('x')), destroy: vi.fn() });
    render(<PdfViewer url="https://exemplo.test/a.pdf" titulo="Apólice" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível abrir o PDF');

    getDocument.mockReturnValue(pdfFalso(1));
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('1 página')).toBeInTheDocument();
  });

  it('zoom muda o percentual e respeita os limites', async () => {
    getDocument.mockReturnValue(pdfFalso(1));
    render(<PdfViewer url="https://exemplo.test/a.pdf" titulo="Apólice" />);
    await screen.findByText('1 página');
    await userEvent.click(screen.getByRole('button', { name: 'Aumentar zoom' }));
    expect(screen.getByText('125%')).toBeInTheDocument();
    for (let i = 0; i < 4; i++)
      await userEvent.click(screen.getByRole('button', { name: 'Diminuir zoom' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Diminuir zoom' })).toBeDisabled(),
    );
    expect(screen.getByText('50%')).toBeInTheDocument();
  });

  it('avisa quando o documento já cabe na tela (nada para rolar)', async () => {
    getDocument.mockReturnValue(pdfFalso(1));
    const aoFim = vi.fn();
    render(<PdfViewer url="https://exemplo.test/a.pdf" titulo="Apólice" onChegouAoFim={aoFim} />);
    await screen.findByText('1 página');
    await waitFor(() => expect(aoFim).toHaveBeenCalledTimes(1));
  });

  it('mudar o zoom redesenha sem baixar o PDF de novo nem repetir o aviso de fim', async () => {
    getDocument.mockReturnValue(pdfFalso(1));
    const aoFim = vi.fn();
    render(<PdfViewer url="https://exemplo.test/a.pdf" titulo="Apólice" onChegouAoFim={aoFim} />);
    await screen.findByText('1 página');
    await waitFor(() => expect(aoFim).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole('button', { name: 'Aumentar zoom' }));
    expect(await screen.findByText('125%')).toBeInTheDocument();
    await screen.findByText('1 página');
    expect(getDocument).toHaveBeenCalledTimes(1);
    expect(aoFim).toHaveBeenCalledTimes(1);
  });

  it('em tela de alta densidade, desenha com mais pixels sem mudar o tamanho na tela', async () => {
    vi.stubGlobal('devicePixelRatio', 3);
    onTestFinished(() => void vi.unstubAllGlobals());
    const render3x = vi.fn(() => ({ promise: Promise.resolve() }));
    getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        getPage: async () => ({
          getViewport: ({ scale }: { scale: number }) => ({
            width: 100 * scale,
            height: 140 * scale,
          }),
          render: render3x,
        }),
      }),
      destroy: vi.fn(),
    });
    render(<PdfViewer url="https://exemplo.test/a.pdf" titulo="Apólice" />);
    await screen.findByText('1 página');
    const canvas = screen.getByRole('img') as HTMLCanvasElement;
    // jsdom não tem largura: vale a ESCALA_BASE (1,4) → 140 px na tela; a densidade é limitada a 2.
    expect(canvas.style.width).toBe('140px');
    expect(canvas.width).toBe(280);
    expect(render3x).toHaveBeenCalledWith(
      expect.objectContaining({ transform: [2, 0, 0, 2, 0, 0] }),
    );
  });

  describe('leitura obrigatória (rolagem até o fim)', () => {
    // O jsdom não faz layout: o teste informa o tamanho do conteúdo (1000px) e da janela (300px) da área rolável.
    function areaRolavel() {
      const area = screen.getByLabelText('Apólice', { selector: '.pdf-viewer__area' });
      Object.defineProperty(area, 'scrollHeight', { configurable: true, value: 1000 });
      Object.defineProperty(area, 'clientHeight', { configurable: true, value: 300 });
      return area;
    }
    const rolar = (area: HTMLElement, topo: number) => {
      area.scrollTop = topo;
      fireEvent.scroll(area);
    };

    it('informa o progresso e só avisa o fim ao chegar embaixo', async () => {
      // Depois de desenhar, o componente agenda um requestAnimationFrame para o caso de documento
      // que já cabe na tela (coberto no teste "avisa quando o documento já cabe na tela"). No jsdom
      // a área tem altura 0; se esse frame rodasse antes de definirmos as alturas abaixo, o documento
      // seria dado como lido a 100% e o teste ficava instável. Aqui só a rolagem conta.
      const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
      onTestFinished(() => raf.mockRestore());
      getDocument.mockReturnValue(pdfFalso(3));
      const aoFim = vi.fn();
      const progresso = vi.fn();
      render(
        <PdfViewer
          url="https://exemplo.test/a.pdf"
          titulo="Apólice"
          onChegouAoFim={aoFim}
          onProgresso={progresso}
        />,
      );
      await screen.findByText('3 páginas');
      const area = areaRolavel();

      rolar(area, 350);
      expect(progresso).toHaveBeenLastCalledWith(50);
      expect(aoFim).not.toHaveBeenCalled();

      rolar(area, 700);
      expect(progresso).toHaveBeenLastCalledWith(100);
      expect(aoFim).toHaveBeenCalledTimes(1);

      rolar(area, 600);
      rolar(area, 700);
      expect(aoFim).toHaveBeenCalledTimes(1);
    });

    it('não conta como lido enquanto as páginas ainda estão sendo desenhadas', async () => {
      let liberar!: () => void;
      const trava = new Promise<void>((resolve) => (liberar = resolve));
      getDocument.mockReturnValue({
        promise: Promise.resolve({
          numPages: 2,
          getPage: async (n: number) => {
            if (n === 2) await trava;
            return {
              getViewport: () => ({ width: 100, height: 140 }),
              render: () => ({ promise: Promise.resolve() }),
            };
          },
        }),
        destroy: vi.fn(),
      });
      const aoFim = vi.fn();
      render(<PdfViewer url="https://exemplo.test/a.pdf" titulo="Apólice" onChegouAoFim={aoFim} />);
      const area = await waitFor(() => areaRolavel());

      // Só a 1ª página existe: chegar ao fim dela não é chegar ao fim do documento.
      rolar(area, 700);
      expect(aoFim).not.toHaveBeenCalled();

      liberar();
      await screen.findByText('2 páginas');
      rolar(area, 700);
      expect(aoFim).toHaveBeenCalledTimes(1);
    });

    it('mostra "Página X de N" e o cabeçalho quando pedido', async () => {
      // Mesma corrida do teste de progresso: com altura 0 no jsdom, o frame agendado depois de
      // desenhar acha que já está no fim e pula direto para "Página 3 de 3".
      const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
      onTestFinished(() => raf.mockRestore());
      getDocument.mockReturnValue(pdfFalso(3));
      render(
        <PdfViewer
          url="https://exemplo.test/a.pdf"
          titulo="Apólice"
          cabecalho="TCE - Ana.pdf"
          mostrarPaginaAtual
        />,
      );
      expect(await screen.findByText('Página 1 de 3')).toBeInTheDocument();
      expect(screen.getByText('TCE - Ana.pdf')).toBeInTheDocument();

      rolar(areaRolavel(), 700);
      expect(screen.getByText('Página 3 de 3')).toBeInTheDocument();
    });
  });
});

describe('pdfViewer.css', () => {
  it('centraliza as páginas sem cortar o lado esquerdo quando o zoom passa da largura', () => {
    // jsdom não faz layout: o que garante a rolagem é centralizar por margem, não por align-items.
    const css = readFileSync('src/components/ui/pdfViewer.css', 'utf8');
    expect(css).toMatch(/\.pdf-viewer__paginas\s*\{[^}]*align-items:\s*flex-start;/);
    expect(css).toMatch(/\.pdf-viewer__pagina\s*\{[^}]*margin-inline:\s*auto;/);
  });
});
