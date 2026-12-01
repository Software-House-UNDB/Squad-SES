import { useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { FolderOpen, LoaderCircle } from 'lucide-react';
import PageHeader from '../../components/layout/PageHeader.tsx';
import Badge from '../../components/ui/Badge.tsx';
import Toast from '../../components/ui/Toast.tsx';
import { listarMeusProcessos } from '../../services/analiseService.ts';
import { formatarData } from '../AnaliseProcesso/analise.ts';
import { STATUS_PROCESSO_LABEL, STATUS_PROCESSO_VARIANT } from '../../domain/processo.ts';
import '../AnaliseProcesso/analiseProcesso.css';
import './meusProcessos.css';

const MSG_ERRO_CARGA =
  'Não foi possível carregar os seus processos. Confira a conexão e tente de novo.';

/** Processos enviados pela UNDB, com os devolvidos pela SES em destaque (RF-07, RF-12). */
export default function MeusProcessos() {
  const consulta = useQuery({
    queryKey: ['meus-processos'],
    queryFn: listarMeusProcessos,
    retry: false,
  });
  const processos = consulta.data;

  // Aviso de quem chega de "Excluir rascunho": vem no estado da navegação e sai dele ao fechar,
  // para não reaparecer ao recarregar a página.
  const location = useLocation();
  const navigate = useNavigate();
  const excluido = (location.state as { rascunhoExcluido?: string } | null)?.rascunhoExcluido;
  const fecharToast = useCallback(() => navigate('.', { replace: true, state: null }), [navigate]);

  const cabecalho = (
    <>
      <PageHeader
        icon={FolderOpen}
        title="Meus processos"
        breadcrumb={['Gerenciamento', 'Meus processos']}
      />
      {excluido && (
        <Toast
          variant="approved"
          title="Rascunho excluído"
          message={`O processo ${excluido} foi excluído.`}
          onClose={fecharToast}
        />
      )}
    </>
  );

  if (consulta.isPending) {
    return (
      <>
        {cabecalho}
        <p className="ap-estado" role="status">
          <LoaderCircle size={18} className="ap-giro" aria-hidden="true" /> Carregando os processos…
        </p>
      </>
    );
  }

  if (!processos) {
    return (
      <>
        {cabecalho}
        <section className="ap-card ap-estado ap-estado--erro" role="alert">
          <p>{MSG_ERRO_CARGA}</p>
          <button
            type="button"
            className="ap-btn ap-btn--secondary"
            onClick={() => consulta.refetch()}
          >
            Tentar de novo
          </button>
        </section>
      </>
    );
  }

  const devolvidos = processos.filter((p) => p.status === 'pendencia').length;

  return (
    <>
      {cabecalho}

      {processos.length === 0 ? (
        <section className="ap-card mp-vazio">
          <p>Você ainda não enviou nenhum processo.</p>
          <Link to="/gerenciamento/novo-processo" className="ap-btn ap-btn--primary">
            Novo processo
          </Link>
        </section>
      ) : (
        <section className="ap-card mp-lista">
          {devolvidos > 0 && (
            <p className="ap-aviso" role="status">
              {devolvidos === 1
                ? '1 processo foi devolvido pela SES e aguarda a sua correção.'
                : `${devolvidos} processos foram devolvidos pela SES e aguardam a sua correção.`}
            </p>
          )}
          <div className="mp-tabela-wrap ap-tabela-container">
            <table className="mp-tabela ap-tabela-cartoes">
              <caption className="mp-sr-only">Meus processos</caption>
              <thead>
                <tr>
                  <th scope="col">Processo</th>
                  <th scope="col">Status</th>
                  <th scope="col">Enviado em</th>
                  <th scope="col">Análise</th>
                  <th scope="col">Pendências</th>
                  <th scope="col">
                    <span className="mp-sr-only">Ação</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {processos.map((p) => {
                  const devolvido = p.status === 'pendencia';
                  return (
                    <tr key={p.id}>
                      <th scope="row" data-rotulo="Processo">
                        {p.numero}
                      </th>
                      <td data-rotulo="Status">
                        <Badge variant={STATUS_PROCESSO_VARIANT[p.status]}>
                          {STATUS_PROCESSO_LABEL[p.status]}
                        </Badge>
                      </td>
                      <td data-rotulo="Enviado em">{formatarData(p.enviadoEm)}</td>
                      <td data-rotulo="Análise">
                        {p.analisados} de {p.totalDocumentos} analisados
                      </td>
                      <td data-rotulo="Pendências">{p.pendencias > 0 ? p.pendencias : '—'}</td>
                      <td className="mp-acao ap-tabela-cartoes__acao">
                        <Link
                          to={`/gerenciamento/meus-processos/${p.id}`}
                          className={`ap-btn ap-btn--sm ${devolvido ? 'ap-btn--primary' : 'ap-btn--secondary'}`}
                          aria-label={`${devolvido ? 'Corrigir' : 'Ver'} processo ${p.numero}`}
                        >
                          {devolvido ? 'Corrigir' : 'Ver'}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
