import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { LoaderCircle, PenLine } from 'lucide-react';
import PageHeader from '../../components/layout/PageHeader.tsx';
import Badge from '../../components/ui/Badge.tsx';
import {
  buscarAssinaturasProcesso,
  listarProcessosAguardando,
  type DocumentoAssinatura,
  type ProcessoResumo,
} from '../../services/assinaturaRepresentanteService.ts';
import { PAPEL_ROTULO } from '../../services/assinaturaService.ts';
import { useAuth } from '../../auth/useAuth.ts';
import { CHAVE_MINHAS_ASSINATURAS, numeroProcesso } from './comum.ts';
import './minhasAssinaturas.css';

export interface PendenciaItem {
  processo: ProcessoResumo;
  documento: DocumentoAssinatura;
  signatarioId: string;
  totalSignatarios: number;
  assinados: number;
  estagiarioNome: string;
}

/** Junta os processos aguardando assinaturas com os signatários e fica com os TCEs que esperam o representante logado. */
function usePendencias() {
  const { usuario } = useAuth();
  const processos = useQuery({
    queryKey: [CHAVE_MINHAS_ASSINATURAS, 'processos'],
    queryFn: listarProcessosAguardando,
  });
  const ids = processos.data?.map((p) => p.id) ?? [];
  const assinaturas = useQuery({
    queryKey: [CHAVE_MINHAS_ASSINATURAS, 'assinaturas', ids],
    queryFn: () => Promise.all(ids.map((id) => buscarAssinaturasProcesso(id))),
    enabled: ids.length > 0,
  });

  if (processos.isError)
    return { estado: 'erro' as const, refetch: () => void processos.refetch() };
  if (processos.isPending) return { estado: 'carregando' as const };
  if (processos.data.length === 0) return { estado: 'vazio' as const };
  if (assinaturas.isError)
    return { estado: 'erro' as const, refetch: () => void assinaturas.refetch() };
  if (assinaturas.isPending) return { estado: 'carregando' as const };

  const porId = new Map(processos.data.map((p) => [p.id, p]));
  const pendencias: PendenciaItem[] = [];
  for (const situacao of assinaturas.data) {
    const processo = porId.get(situacao.id);
    if (!processo) continue;
    for (const documento of situacao.documentos) {
      const meu = documento.signatarios.find(
        (s) => s.usuarioId === usuario?.id && s.papel === 'REPRESENTANTE_UNDB' && !s.assinatura,
      );
      if (!meu) continue;
      pendencias.push({
        processo,
        documento,
        signatarioId: meu.id,
        totalSignatarios: documento.signatarios.length,
        assinados: documento.signatarios.filter((s) => s.assinatura).length,
        estagiarioNome: documento.signatarios.find((s) => s.papel === 'ESTAGIARIO')?.nome ?? '',
      });
    }
  }

  if (pendencias.length === 0) return { estado: 'vazio' as const };
  return { estado: 'ok' as const, pendencias };
}

export default function MinhasAssinaturas() {
  const resultado = usePendencias();

  const cabecalho = (
    <PageHeader
      icon={PenLine}
      title="Minhas assinaturas"
      breadcrumb={['Gerenciamento', 'Minhas assinaturas']}
    />
  );

  if (resultado.estado === 'carregando') {
    return (
      <>
        {cabecalho}
        <p className="ma-estado" role="status">
          <LoaderCircle size={18} className="ma-giro" aria-hidden="true" /> Carregando os termos a
          assinar…
        </p>
      </>
    );
  }

  if (resultado.estado === 'erro') {
    return (
      <>
        {cabecalho}
        <section className="ma-card ma-estado ma-estado--erro" role="alert">
          <p>Não foi possível carregar os termos a assinar. Confira a conexão e tente de novo.</p>
          <button type="button" className="ma-btn ma-btn--secondary" onClick={resultado.refetch}>
            Tentar de novo
          </button>
        </section>
      </>
    );
  }

  if (resultado.estado === 'vazio') {
    return (
      <>
        {cabecalho}
        <section className="ma-card ma-vazio">
          <p>Nenhum termo aguardando a sua assinatura no momento.</p>
        </section>
      </>
    );
  }

  return (
    <>
      {cabecalho}
      <section className="ma-card">
        <p className="ma-aviso" role="status">
          {resultado.pendencias.length === 1
            ? '1 termo aguarda a sua assinatura.'
            : `${resultado.pendencias.length} termos aguardam a sua assinatura.`}
        </p>
        <div className="ma-tabela-wrap ap-tabela-container">
          <table className="ma-tabela ap-tabela-cartoes">
            <caption className="ma-sr-only">Termos pendentes de assinatura</caption>
            <thead>
              <tr>
                <th scope="col">Processo</th>
                <th scope="col">Documento</th>
                <th scope="col">Estagiário</th>
                <th scope="col">Assinaturas</th>
                <th scope="col">
                  <span className="ma-sr-only">Ação</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {resultado.pendencias.map((p) => (
                <tr key={p.signatarioId}>
                  <th scope="row" data-rotulo="Processo">
                    {numeroProcesso(p.processo.id)}
                  </th>
                  <td data-rotulo="Documento">
                    {p.documento.tipo === 'termo_compromisso' ? 'TCE' : p.documento.nomeArquivo}
                  </td>
                  <td data-rotulo="Estagiário">{p.estagiarioNome || '—'}</td>
                  <td data-rotulo="Assinaturas">
                    <Badge variant="info">
                      {p.assinados} de {p.totalSignatarios}
                    </Badge>
                  </td>
                  <td className="ma-acao ap-tabela-cartoes__acao">
                    <Link
                      to={`/gerenciamento/minhas-assinaturas/${p.processo.id}/${p.documento.id}`}
                      className="ma-btn ma-btn--primary ma-btn--sm"
                      aria-label={`Assinar o TCE de ${p.estagiarioNome || 'estagiário'}`}
                    >
                      Assinar
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="ma-legenda">
          <h3 className="ma-legenda__titulo">Quem assina cada TCE</h3>
          <ul className="ma-legenda__lista">
            {(['REPRESENTANTE_UNDB', 'SUPERVISOR', 'DIRETOR_ESP', 'ESTAGIARIO'] as const).map(
              (papel) => (
                <li key={papel}>{PAPEL_ROTULO[papel]}</li>
              ),
            )}
          </ul>
        </div>
      </section>
    </>
  );
}
