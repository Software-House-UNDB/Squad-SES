import { Link } from 'react-router-dom';
import StatusProcessoBadge from '../../components/ui/StatusProcessoBadge.tsx';
import { numeroDoProcesso } from '../../domain/processo.ts';
import { formatarData } from '../../lib/data.ts';
import type { ProcessoListadoApi } from '../../services/analiseService.ts';
import './processos.css';

const COLUNAS = [
  'N° do processo',
  'Autor',
  'Status',
  'Estagiários',
  'Enviado em',
  'Atualizado em',
  '',
];

export default function ProcessosTable({ processos }: { processos: ProcessoListadoApi[] }) {
  if (processos.length === 0) {
    return <div className="processos-table__empty">Nenhum processo encontrado.</div>;
  }

  return (
    <div className="processos-table-wrap ap-tabela-container--larga">
      <table className="processos-table ap-tabela-cartoes">
        <thead>
          <tr>
            {COLUNAS.map((coluna, i) => (
              <th key={coluna || i}>{coluna || <span className="mp-sr-only">Ação</span>}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {processos.map((processo) => {
            const numero = numeroDoProcesso(processo.id);
            return (
              <tr key={processo.id}>
                <td className="processos-table__numero" data-rotulo="N° do processo">
                  {numero}
                </td>
                <td data-rotulo="Autor">{processo.criadoPor?.nome ?? '—'}</td>
                <td data-rotulo="Status">
                  <StatusProcessoBadge status={processo.status} />
                </td>
                <td data-rotulo="Estagiários">{processo._count.estagiarios}</td>
                <td data-rotulo="Enviado em">{formatarData(processo.enviadoEm)}</td>
                <td data-rotulo="Atualizado em">{formatarData(processo.atualizadoEm)}</td>
                <td className="ap-tabela-cartoes__acao">
                  <Link
                    to={`/gerenciamento/processos/${processo.id}`}
                    className="ap-btn ap-btn--sm ap-btn--secondary"
                    aria-label={`Abrir processo ${numero}`}
                  >
                    Abrir
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
