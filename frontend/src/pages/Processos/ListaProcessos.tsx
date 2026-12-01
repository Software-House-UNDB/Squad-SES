import { useCallback, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, FolderOpen, LoaderCircle } from 'lucide-react';
import PageHeader from '../../components/layout/PageHeader.tsx';
import {
  STATUS_PROCESSO,
  STATUS_PROCESSO_LABEL,
  type StatusProcesso,
} from '../../domain/processo.ts';
import { exportarProcessosCSV, listarProcessos } from '../../services/analiseService.ts';
import ProcessosTable from './ProcessosTable.tsx';
import '../AnaliseProcesso/analiseProcesso.css';
import './processos.css';

const POR_PAGINA = 20;
// A coordenação não vê rascunhos (lista, total, CSV e detalhe: ver escopo-processo.ts no
// backend), então o filtro não oferece esse status.
const FILTROS = STATUS_PROCESSO.filter((s) => s !== 'rascunho');

/** Painel da coordenação SES (RF-20): processos recebidos, com filtro por status e paginação. */
export default function ListaProcessos() {
  const [status, setStatus] = useState<StatusProcesso | ''>('');
  const [pagina, setPagina] = useState(1);

  const [exportando, setExportando] = useState(false);
  const [erroExport, setErroExport] = useState<string | null>(null);

  const consulta = useQuery({
    queryKey: ['processos', status, pagina],
    queryFn: () => listarProcessos({ status: status || undefined, pagina, limite: POR_PAGINA }),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const dados = consulta.data;
  const totalPaginas = dados ? Math.max(1, Math.ceil(dados.total / POR_PAGINA)) : 1;
  const listaVazia = !dados || dados.total === 0;

  const exportarCSV = useCallback(async () => {
    setExportando(true);
    setErroExport(null);
    try {
      await exportarProcessosCSV({ status: status || undefined });
    } catch {
      setErroExport('Não foi possível exportar. Tente de novo.');
    } finally {
      setExportando(false);
    }
  }, [status]);

  return (
    <>
      <PageHeader icon={FolderOpen} title="Processos" breadcrumb={['Gerenciamento', 'Processos']} />
      <div className="processos-card">
        <div className="processos-filtros">
          <label className="ap-label" htmlFor="filtro-status">
            Status
          </label>
          <select
            id="filtro-status"
            className="processos-filtros__select"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as StatusProcesso | '');
              setPagina(1);
            }}
          >
            <option value="">Todos</option>
            {FILTROS.map((s) => (
              <option key={s} value={s}>
                {STATUS_PROCESSO_LABEL[s]}
              </option>
            ))}
          </select>
          {dados && (
            <span className="processos-filtros__total" role="status">
              {dados.total} {dados.total === 1 ? 'processo' : 'processos'}
            </span>
          )}
          <button
            type="button"
            className="ap-btn ap-btn--secondary ap-btn--sm processos-filtros__exportar"
            disabled={listaVazia || exportando}
            onClick={() => void exportarCSV()}
            aria-label="Exportar CSV"
          >
            {exportando ? (
              <LoaderCircle size={14} className="ap-giro" aria-hidden="true" />
            ) : (
              <Download size={14} aria-hidden="true" />
            )}
            {exportando ? 'Exportando…' : 'Exportar CSV'}
          </button>
          {erroExport && (
            <span className="processos-filtros__erro" role="alert">
              {erroExport}
            </span>
          )}
        </div>

        {consulta.isPending ? (
          <p className="ap-estado" role="status">
            <LoaderCircle size={18} className="ap-giro" aria-hidden="true" /> Carregando os
            processos…
          </p>
        ) : !dados ? (
          <section className="ap-estado ap-estado--erro" role="alert">
            <p>Não foi possível carregar os processos. Confira a conexão e tente de novo.</p>
            <button
              type="button"
              className="ap-btn ap-btn--secondary"
              onClick={() => void consulta.refetch()}
            >
              Tentar de novo
            </button>
          </section>
        ) : (
          <>
            <ProcessosTable processos={dados.itens} />
            {totalPaginas > 1 && (
              <nav className="processos-paginacao" aria-label="Paginação">
                <button
                  type="button"
                  className="ap-btn ap-btn--ghost ap-btn--sm"
                  disabled={pagina <= 1}
                  onClick={() => setPagina((p) => p - 1)}
                >
                  Anterior
                </button>
                <span>
                  Página {pagina} de {totalPaginas}
                </span>
                <button
                  type="button"
                  className="ap-btn ap-btn--ghost ap-btn--sm"
                  disabled={pagina >= totalPaginas}
                  onClick={() => setPagina((p) => p + 1)}
                >
                  Próxima
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </>
  );
}
