import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, Download, FileSignature, Send, Wand2 } from 'lucide-react';
import Badge from '../../components/ui/Badge.tsx';
import {
  gerarTces,
  iniciarAssinaturas,
  OperacaoRecusadaError,
  TransicaoInvalidaError,
} from '../../services/analiseService.ts';
import {
  listarAssinaturas,
  PAPEL_ROTULO,
  reenviarLink,
  reenviarLinks,
  type SignatarioDoDocumento,
} from '../../services/assinaturasProcessoService.ts';
import { baixarDossie } from '../../services/dossieService.ts';
import { obterUrlDocumento } from '../../services/documentoService.ts';
import { formatarData, tcesCompletos, type ProcessoAnalise } from './analise.ts';

interface Props {
  processo: ProcessoAnalise;
  /** Só a coordenação gera TCEs, inicia as assinaturas e reenvia links. */
  podeAgir: boolean;
  onAtualizado: (processo: ProcessoAnalise) => void;
}

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Fortaleza',
  });

function mensagemDe(e: unknown, padrao: string): { texto: string; itens: string[] } {
  if (e instanceof OperacaoRecusadaError) return { texto: e.message, itens: e.pendencias };
  if (e instanceof TransicaoInvalidaError) {
    return {
      texto: 'O status do processo mudou. Recarregue a página para ver a situação atual.',
      itens: [],
    };
  }
  return { texto: padrao, itens: [] };
}

/**
 * Depois da aprovação: gerar os TCEs, iniciar as assinaturas (L83, Figma #9/01–01c) e acompanhar
 * quem já assinou, com reenvio de link (L57, Figma #9/04–05).
 */
export default function AssinaturasProcesso({ processo, podeAgir, onAtualizado }: Props) {
  const { status } = processo;
  const emAssinatura = status === 'aguardando_assinaturas' || status === 'concluido';
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<{ texto: string; itens: string[] } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const assinaturas = useQuery({
    queryKey: ['assinaturas-processo', processo.id],
    queryFn: () => listarAssinaturas(processo.id),
    enabled: emAssinatura,
    retry: false,
  });

  if (status !== 'aprovado' && !emAssinatura) return null;

  async function executar(acao: () => Promise<void>, padrao: string) {
    setErro(null);
    setAviso(null);
    setOcupado(true);
    try {
      await acao();
    } catch (e) {
      setErro(mensagemDe(e, padrao));
    } finally {
      setOcupado(false);
    }
  }

  // Abre a janela antes do await: depois dele o navegador trata como pop-up e bloqueia.
  async function abrirTce(documentoId: string) {
    setErro(null);
    const janela = window.open('', '_blank');
    try {
      const { url } = await obterUrlDocumento(processo.id, documentoId);
      if (janela) janela.location.href = url;
      else window.location.assign(url);
    } catch {
      janela?.close();
      setErro({ texto: 'Não foi possível abrir o TCE. Tente de novo.', itens: [] });
    }
  }

  const tces = processo.tces ?? [];
  const estagiarios = processo.listaEstagiarios ?? [];
  const prontos = tcesCompletos(processo);

  return (
    <section className="ap-card ap-assinaturas" aria-labelledby="ap-assinaturas-titulo">
      <h2 id="ap-assinaturas-titulo" className="ap-subtitulo">
        <FileSignature size={18} aria-hidden="true" /> TCEs e assinaturas
      </h2>

      {status === 'aprovado' && (
        <>
          <p className="ap-dica">
            {podeAgir
              ? 'Gere um TCE por estagiário, confira e inicie as assinaturas. Os signatários recebem o link por e-mail.'
              : 'A coordenação da SES está gerando os TCEs para iniciar as assinaturas.'}
          </p>
          <ul className="ap-tces">
            {estagiarios.map((e) => {
              const tce = tces.find((t) => t.estagiarioId === e.id);
              return (
                <li key={e.id} className="ap-tces__item">
                  <span>{e.nome}</span>
                  {tce ? (
                    <>
                      <Badge variant="approved">TCE gerado em {dataHora(tce.criadoEm)}</Badge>
                      <button
                        type="button"
                        className="ap-btn ap-btn--ghost"
                        aria-label={`Abrir o PDF do TCE de ${e.nome}`}
                        onClick={() => void abrirTce(tce.id)}
                      >
                        <Download size={16} aria-hidden="true" /> Abrir PDF
                      </button>
                    </>
                  ) : (
                    <Badge variant="neutral">Sem TCE</Badge>
                  )}
                </li>
              );
            })}
          </ul>
          {podeAgir && (
            <div className="ap-acoes">
              <button
                type="button"
                className="ap-btn ap-btn--secondary"
                disabled={ocupado}
                onClick={() =>
                  void executar(async () => {
                    onAtualizado(await gerarTces(processo.id));
                    setAviso('TCEs gerados. Confira cada PDF em "Abrir PDF" antes de iniciar.');
                  }, 'Não foi possível gerar os TCEs. Tente de novo.')
                }
              >
                <Wand2 size={16} aria-hidden="true" />{' '}
                {tces.length > 0 ? 'Gerar TCEs de novo' : 'Gerar TCEs'}
              </button>
              <button
                type="button"
                className="ap-btn ap-btn--primary"
                disabled={ocupado || !prontos}
                title={prontos ? undefined : 'Gere os TCEs de todos os estagiários primeiro.'}
                onClick={() =>
                  void executar(async () => {
                    const { processo: atualizado, linksComFalha } = await iniciarAssinaturas(
                      processo.id,
                    );
                    onAtualizado(atualizado);
                    if (linksComFalha > 0) {
                      setErro({
                        texto: `Assinaturas iniciadas. Links que não saíram: ${linksComFalha}. Para reenviar, use "Reenviar links pendentes" neste quadro.`,
                        itens: [],
                      });
                    } else {
                      setAviso('Assinaturas iniciadas: os links foram enviados por e-mail.');
                    }
                  }, 'Não foi possível iniciar as assinaturas. Tente de novo.')
                }
              >
                <Send size={16} aria-hidden="true" /> Iniciar assinaturas
              </button>
            </div>
          )}
        </>
      )}

      {emAssinatura && assinaturas.isPending && (
        <p className="ap-estado" role="status">
          Carregando as assinaturas…
        </p>
      )}
      {emAssinatura && assinaturas.isError && (
        <p className="ap-erro" role="alert">
          Não foi possível carregar as assinaturas.{' '}
          <button
            type="button"
            className="ap-btn ap-btn--ghost ap-btn--sm"
            onClick={() => void assinaturas.refetch()}
          >
            Tentar de novo
          </button>
        </p>
      )}
      {emAssinatura && assinaturas.data && (
        <>
          {podeAgir && status === 'aguardando_assinaturas' && (
            <div className="ap-acoes">
              <button
                type="button"
                className="ap-btn ap-btn--secondary ap-btn--sm"
                disabled={ocupado}
                onClick={() =>
                  void executar(async () => {
                    const { enviados, falhas } = await reenviarLinks(processo.id);
                    await assinaturas.refetch();
                    if (falhas.length > 0) {
                      setErro({
                        texto: `Links que não saíram: ${falhas.length}. Tente de novo em instantes.`,
                        itens: [],
                      });
                    } else {
                      setAviso(
                        enviados > 0
                          ? `Links enviados: ${enviados}.`
                          : 'Nenhum link novo foi enviado: quem falta assinar já recebeu o seu. Para mandar de novo, use "Reenviar link" na linha da pessoa.',
                      );
                    }
                  }, 'Não foi possível reenviar os links. Tente de novo.')
                }
              >
                <Send size={15} aria-hidden="true" /> Reenviar links pendentes
              </button>
            </div>
          )}
          {assinaturas.data.documentos.map((doc) => {
            const estagiario = estagiarios.find((e) => e.id === doc.estagiarioId)?.nome;
            const feitas = doc.signatarios.filter((s) => s.assinatura).length;
            return (
              <div key={doc.id} className="ap-assinaturas__doc">
                <p className="ap-assinaturas__doc-titulo">
                  <strong>TCE{estagiario ? ` · ${estagiario}` : ''}</strong>
                  <span>
                    {feitas} de {doc.signatarios.length} assinaturas
                  </span>
                  {doc.codigoValidacao && (
                    <code className="ap-assinaturas__codigo">{doc.codigoValidacao}</code>
                  )}
                </p>
                <ul className="ap-assinaturas__lista">
                  {doc.signatarios.map((s) => (
                    <LinhaSignatario
                      key={s.id}
                      s={s}
                      consultadoEm={assinaturas.dataUpdatedAt}
                      podeReenviar={podeAgir && status === 'aguardando_assinaturas'}
                      ocupado={ocupado}
                      onReenviar={() =>
                        void executar(async () => {
                          await reenviarLink(s.id);
                          await assinaturas.refetch();
                          setAviso(`Link reenviado para ${s.nome}.`);
                        }, 'Não foi possível reenviar o link. Tente de novo.')
                      }
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </>
      )}

      {podeAgir && status === 'concluido' && (
        <div className="ap-acoes">
          <button
            type="button"
            className="ap-btn ap-btn--primary"
            disabled={ocupado}
            onClick={() =>
              void executar(async () => {
                await baixarDossie(processo.id);
                setAviso('Dossiê baixado com sucesso.');
              }, 'Não foi possível baixar o dossiê. Tente de novo.')
            }
          >
            <Download size={16} aria-hidden="true" /> Baixar dossiê
          </button>
        </div>
      )}

      {aviso && (
        <p className="ap-dica" role="status">
          {aviso}
        </p>
      )}
      {erro && (
        <div className="ap-erro" role="alert">
          <p>{erro.texto}</p>
          {erro.itens.length > 0 && (
            <ul>
              {erro.itens.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function LinhaSignatario({
  s,
  consultadoEm,
  podeReenviar,
  ocupado,
  onReenviar,
}: {
  s: SignatarioDoDocumento;
  /** Quando a lista veio da API: o vencimento do link é medido contra esse instante. */
  consultadoEm: number;
  podeReenviar: boolean;
  ocupado: boolean;
  onReenviar: () => void;
}) {
  const assinou = s.assinatura;
  const vencidoEm =
    !assinou && s.tokenExpiraEm && Date.parse(s.tokenExpiraEm) < consultadoEm
      ? s.tokenExpiraEm
      : null;
  return (
    <li className="ap-assinaturas__signatario">
      <div>
        <strong>{s.nome}</strong>{' '}
        <span className="ap-resumo__meta">· {PAPEL_ROTULO[s.papel] ?? s.papel}</span>
        <p className={vencidoEm ? 'ap-erro' : 'ap-resumo__meta'}>
          {assinou
            ? `Assinou em ${dataHora(assinou.assinadoEm)} · ${assinou.metodo === 'SENHA' ? 'senha' : 'código por e-mail (OTP)'}`
            : vencidoEm
              ? `Link vencido em ${dataHora(vencidoEm)}`
              : s.linkEnviadoEm
                ? `Link enviado em ${formatarData(s.linkEnviadoEm)}${s.tokenExpiraEm ? ` · vale até ${dataHora(s.tokenExpiraEm)}` : ''}`
                : s.papel === 'REPRESENTANTE_UNDB'
                  ? 'Assina logado no sistema'
                  : 'Link ainda não enviado'}
        </p>
      </div>
      {assinou ? (
        <Badge variant="approved">
          <CheckCircle2 size={14} aria-hidden="true" /> Assinado
        </Badge>
      ) : podeReenviar && s.papel !== 'REPRESENTANTE_UNDB' ? (
        <button
          type="button"
          className="ap-btn ap-btn--ghost ap-btn--sm"
          disabled={ocupado}
          onClick={onReenviar}
        >
          Reenviar link
        </button>
      ) : (
        <Badge variant="pending">
          <Clock size={14} aria-hidden="true" /> Pendente
        </Badge>
      )}
    </li>
  );
}
