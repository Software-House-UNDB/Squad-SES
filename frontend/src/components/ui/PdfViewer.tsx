import { useCallback, useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import './pdfViewer.css';

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
export const ZOOM_PASSO = 0.25;
/**
 * Escala do zoom 100%. O viewport do pdf.js é em pontos (72 dpi), pequeno demais na tela; 1.4 deixa o texto
 * legível e dá nitidez em telas de densidade maior (HiDPI) sem pesar o canvas.
 */
const ESCALA_BASE = 1.4;
/** Pixels do canvas por pixel de tela: acima de 2 o ganho é pouco e a memória do celular pesa. */
const DENSIDADE_MAXIMA = 2;

interface PdfViewerProps {
  /** URL do PDF (normalmente uma URL assinada do storage). */
  url: string;
  /** Nome acessível do visualizador, ex.: "Apólice de seguro". */
  titulo: string;
  /** Disparado uma vez quando o leitor rola até o fim do documento (usado na leitura obrigatória da assinatura). */
  onChegouAoFim?: () => void;
  /** Avisa o quanto já foi rolado (0 a 100), a cada rolagem. Usado na barra de progresso da leitura obrigatória. */
  onProgresso?: (percentual: number) => void;
  /** Troca "N páginas" por "Página X de N", acompanhando a rolagem. */
  mostrarPaginaAtual?: boolean;
  /** Texto à esquerda da barra (ex.: nome do arquivo). Sem ele, a barra mostra só a contagem de páginas e o zoom. */
  cabecalho?: string;
  /** Classe extra no elemento raiz, para ajustar o tamanho conforme a tela. */
  className?: string;
}

type Estado =
  { fase: 'carregando' } | { fase: 'pronto'; paginas: number } | { fase: 'erro'; mensagem: string };

const MSG_ERRO =
  'Não foi possível abrir o PDF. Verifique a conexão e tente de novo; se o problema continuar, o link pode ter expirado.';

/**
 * Visualizador de PDF embutido (pdf.js). Mostra todas as páginas em rolagem contínua, com zoom.
 * O pdf.js só é carregado quando o componente aparece, para não pesar no bundle inicial.
 */
export default function PdfViewer({
  url,
  titulo,
  onChegouAoFim,
  onProgresso,
  mostrarPaginaAtual = false,
  cabecalho,
  className,
}: PdfViewerProps) {
  const areaRef = useRef<HTMLDivElement>(null);
  const paginasRef = useRef<HTMLDivElement>(null);
  const chegouAoFim = useRef(false);
  /** Só vale como "leu até o fim" quando todas as páginas já foram desenhadas (senão a 1ª página sozinha já seria o fim). */
  const desenhado = useRef(false);
  const onChegouAoFimRef = useRef(onChegouAoFim);
  const [estado, setEstado] = useState<Estado>({ fase: 'carregando' });
  const [documento, setDocumento] = useState<PDFDocumentProxy | null>(null);
  const [zoom, setZoom] = useState(1);
  const [tentativa, setTentativa] = useState(0);
  const [paginaAtual, setPaginaAtual] = useState(1);
  const onProgressoRef = useRef(onProgresso);

  useEffect(() => {
    onChegouAoFimRef.current = onChegouAoFim;
    onProgressoRef.current = onProgresso;
  }, [onChegouAoFim, onProgresso]);

  const verificarFim = useCallback(() => {
    const area = areaRef.current;
    if (!area) return;
    const noFim = area.scrollTop + area.clientHeight >= area.scrollHeight - 2;

    const paginas = paginasRef.current?.children;
    if (paginas && paginas.length > 0) {
      if (noFim) {
        setPaginaAtual(paginas.length);
      } else {
        // Página que ocupa o terço de cima da área visível.
        const referencia =
          area.scrollTop + area.clientHeight / 3 - (paginasRef.current?.offsetTop ?? 0);
        let atual = 1;
        for (let i = 0; i < paginas.length; i++) {
          if ((paginas[i] as HTMLElement).offsetTop <= referencia) atual = i + 1;
        }
        setPaginaAtual(atual);
      }
    }

    // Só começa a contar quando o documento já foi desenhado (antes disso não há o que ler).
    if (desenhado.current && !chegouAoFim.current) {
      const rolavel = area.scrollHeight - area.clientHeight;
      // scrollTop pode ficar negativo ou passar do limite no "puxa e solta" de celulares: trava em 0..100.
      const pct = noFim || rolavel <= 0 ? 100 : Math.floor((area.scrollTop / rolavel) * 100);
      onProgressoRef.current?.(Math.min(100, Math.max(0, pct)));
    }

    if (chegouAoFim.current || !noFim || !desenhado.current) return;
    chegouAoFim.current = true;
    onChegouAoFimRef.current?.();
  }, []);

  // Baixa e abre o documento só quando a URL muda (ou no "Tentar de novo"); o zoom não repete esse trabalho.
  useEffect(() => {
    let cancelado = false;
    let destruir: (() => void) | undefined;
    chegouAoFim.current = false;
    desenhado.current = false;
    // Documento novo começa no topo: não herda a posição de rolagem (e o "fim") do anterior.
    if (areaRef.current) areaRef.current.scrollTop = 0;

    async function abrir() {
      try {
        const pdfjs = await import('pdfjs-dist');
        if (cancelado) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();

        const tarefa = pdfjs.getDocument({ url });
        destruir = () => void tarefa.destroy();
        const pdf = await tarefa.promise;
        if (!cancelado) setDocumento(pdf);
      } catch {
        if (!cancelado) setEstado({ fase: 'erro', mensagem: MSG_ERRO });
      }
    }

    void abrir();
    return () => {
      cancelado = true;
      setDocumento(null);
      destruir?.();
    };
  }, [url, tentativa]);

  // Desenha as páginas do documento já aberto; refaz só o desenho quando o zoom muda.
  useEffect(() => {
    if (!documento) return;
    let cancelado = false;

    async function desenhar(pdf: PDFDocumentProxy) {
      try {
        const container = paginasRef.current;
        if (!container) return;
        desenhado.current = false;
        container.replaceChildren();
        // Em tela estreita (celular) a página inteira tem que caber na largura; o zoom parte dessa medida.
        const largura = container.clientWidth;

        for (let n = 1; n <= pdf.numPages; n++) {
          const pagina = await pdf.getPage(n);
          if (cancelado) return;
          const larguraReal = pagina.getViewport({ scale: 1 }).width;
          const ajuste = largura > 0 && larguraReal > 0 ? largura / larguraReal : ESCALA_BASE;
          const viewport = pagina.getViewport({ scale: Math.min(ESCALA_BASE, ajuste) * zoom });
          const canvas = document.createElement('canvas');
          canvas.className = 'pdf-viewer__pagina';
          // Em telas de alta densidade o canvas precisa de mais pixels que o tamanho exibido, senão
          // o texto sai borrado (a leitura obrigatória é feita principalmente no celular).
          const densidade = Math.min(window.devicePixelRatio || 1, DENSIDADE_MAXIMA);
          canvas.width = Math.floor(viewport.width * densidade);
          canvas.height = Math.floor(viewport.height * densidade);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', `${titulo}, página ${n} de ${pdf.numPages}`);
          container.appendChild(canvas);
          const contexto = canvas.getContext('2d');
          const transform = densidade === 1 ? undefined : [densidade, 0, 0, densidade, 0, 0];
          if (contexto) {
            await pagina.render({ canvasContext: contexto, viewport, transform }).promise;
          }
        }
        if (cancelado) return;
        desenhado.current = true;
        setEstado({ fase: 'pronto', paginas: pdf.numPages });
        // Documento curto que já cabe na tela: não há o que rolar, então conta como lido.
        requestAnimationFrame(verificarFim);
      } catch {
        if (!cancelado) setEstado({ fase: 'erro', mensagem: MSG_ERRO });
      }
    }

    void desenhar(documento);
    return () => {
      cancelado = true;
    };
  }, [documento, zoom, titulo, verificarFim]);

  const pronto = estado.fase === 'pronto';
  const info = (
    <span className="pdf-viewer__info" aria-live="polite">
      {pronto
        ? mostrarPaginaAtual
          ? `Página ${Math.min(paginaAtual, estado.paginas)} de ${estado.paginas}`
          : `${estado.paginas} ${estado.paginas === 1 ? 'página' : 'páginas'}`
        : ''}
    </span>
  );

  return (
    <div className={className ? `pdf-viewer ${className}` : 'pdf-viewer'}>
      <div className="pdf-viewer__barra" role="toolbar" aria-label="Controles do visualizador">
        {cabecalho ? <strong className="pdf-viewer__titulo">{cabecalho}</strong> : info}
        <div className="pdf-viewer__direita">
          {cabecalho && info}
          <div className="pdf-viewer__zoom">
            <button
              type="button"
              className="pdf-viewer__botao"
              aria-label="Diminuir zoom"
              disabled={zoom <= ZOOM_MIN}
              onClick={() => setZoom((z) => Math.max(ZOOM_MIN, z - ZOOM_PASSO))}
            >
              <Minus size={16} aria-hidden="true" />
            </button>
            <span className="pdf-viewer__percentual">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="pdf-viewer__botao"
              aria-label="Aumentar zoom"
              disabled={zoom >= ZOOM_MAX}
              onClick={() => setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_PASSO))}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={areaRef}
        className="pdf-viewer__area"
        tabIndex={0}
        aria-label={titulo}
        onScroll={verificarFim}
      >
        {estado.fase === 'carregando' && (
          <p className="pdf-viewer__msg" role="status">
            Carregando documento…
          </p>
        )}
        {estado.fase === 'erro' && (
          <div className="pdf-viewer__msg pdf-viewer__msg--erro" role="alert">
            <p>{estado.mensagem}</p>
            <button
              type="button"
              className="pdf-viewer__botao"
              onClick={() => {
                setEstado({ fase: 'carregando' });
                setTentativa((t) => t + 1);
              }}
            >
              Tentar de novo
            </button>
          </div>
        )}
        <div ref={paginasRef} className="pdf-viewer__paginas" />
      </div>
    </div>
  );
}
