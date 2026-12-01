// Regras da análise documento a documento feita pela coordenação da SES (RF-07, RF-08, RF-12).
// Funções puras: a tela só pergunta "posso?"; a máquina de estados de verdade fica no backend.

import type { StatusProcesso } from '../../domain/processo.ts';
import { formatarData } from '../../lib/data.ts';

export type DecisaoDoc = 'pendente' | 'aprovado' | 'pendencia';

export type TipoComentario = 'pendencia' | 'observacao' | 'resposta';

export interface Comentario {
  id: string;
  autor: string;
  tipo: TipoComentario;
  texto: string;
  /** ISO 8601 em UTC. */
  criadoEm: string;
}

export const TIPO_COMENTARIO_LABEL: Record<TipoComentario, string> = {
  pendencia: 'Pendência',
  observacao: 'Observação',
  resposta: 'Resposta da UNDB',
};

/** Comentário que perdeu o documento: o arquivo foi substituído ou removido. */
export interface ComentarioHistorico extends Comentario {
  /** Perfil do autor, como a API devolve. */
  perfil: string;
}

export interface DocumentoAnalise {
  id: string;
  rotulo: string;
  tipo: string;
  /** Nome do estagiário dono do documento; ausente = documento do processo inteiro. */
  estagiario?: string;
  /** Id do estagiário no servidor (a nova versão vai para o mesmo estagiário). */
  estagiarioId?: string | null;
  nomeArquivo: string;
  tamanhoBytes: number;
  hashSha256: string;
  versao: number;
  decisao: DecisaoDoc;
  comentarios: Comentario[];
}

export interface ProcessoAnalise {
  id: string;
  numero: string;
  status: StatusProcesso;
  /** Quem criou o processo (representante da UNDB); separa o pacote da UNDB do retorno da SES. */
  criadoPorId: string;
  instituicao: string;
  criadoEm: string;
  /** `null` = rascunho: o processo ainda não foi enviado à SES. */
  enviadoEm: string | null;
  estagiarios: number;
  /** Estagiários do lote (id e nome), para conferir os TCEs gerados. */
  listaEstagiarios?: { id: string; nome: string }[];
  documentos: DocumentoAnalise[];
  /** Comentários sem documento, do mais antigo para o mais recente (só leitura). */
  historico?: ComentarioHistorico[];
  /** TCEs gerados pela coordenação (um por estagiário), depois da aprovação. */
  tces?: TceDoProcesso[];
}

export interface TceDoProcesso {
  id: string;
  estagiarioId: string | null;
  estagiario: string;
  nomeArquivo: string;
  criadoEm: string;
}

/** Cada estagiário do lote tem o seu TCE gerado: só então dá para iniciar as assinaturas. */
export function tcesCompletos(p: ProcessoAnalise): boolean {
  const lista = p.listaEstagiarios ?? [];
  const comTce = new Set((p.tces ?? []).map((t) => t.estagiarioId));
  return lista.length > 0 && lista.every((e) => comTce.has(e.id));
}

export { formatarData };

/** Data do resumo do processo. Rascunho não foi enviado: mostra quando foi criado. */
export function textoDaData(p: Pick<ProcessoAnalise, 'criadoEm' | 'enviadoEm'>): string {
  return p.enviadoEm
    ? `enviado em ${formatarData(p.enviadoEm)}`
    : `rascunho criado em ${formatarData(p.criadoEm)}`;
}

export const DECISAO_LABEL: Record<DecisaoDoc, string> = {
  pendente: 'Não analisado',
  aprovado: 'Aprovado',
  pendencia: 'Pendência',
};

export const LIMITE_COMENTARIO = 1000;

export function progresso(docs: DocumentoAnalise[]) {
  return { analisados: docs.filter((d) => d.decisao !== 'pendente').length, total: docs.length };
}

/** A coordenação só decide documentos enquanto o processo está em análise. */
export function podeDecidir(status: StatusProcesso): boolean {
  return status === 'em_analise';
}

/** RF-08: pacote incompleto ou com pendência não avança. */
export function podeAprovarProcesso(status: StatusProcesso, docs: DocumentoAnalise[]): boolean {
  return podeDecidir(status) && docs.length > 0 && docs.every((d) => d.decisao === 'aprovado');
}

export function podeDevolverProcesso(status: StatusProcesso, docs: DocumentoAnalise[]): boolean {
  return podeDecidir(status) && docs.some((d) => d.decisao === 'pendencia');
}

export function documentosComPendencia(docs: DocumentoAnalise[]): DocumentoAnalise[] {
  return docs.filter((d) => d.decisao === 'pendencia');
}

/** Texto do comentário de pendência mais recente do documento; `null` se não houver. */
export function ultimaPendencia(doc: DocumentoAnalise): string | null {
  return doc.comentarios.filter((c) => c.tipo === 'pendencia').at(-1)?.texto ?? null;
}

/**
 * Decisão como o representante a enxerga. Uma pendência só vale depois que a SES devolve o
 * processo; antes disso é decisão provisória da coordenação (que ainda pode mudá-la) e não
 * pede nenhuma ação da UNDB, então aparece como "não analisado".
 */
export function decisaoVisivel(status: StatusProcesso, decisao: DecisaoDoc): DecisaoDoc {
  return decisao === 'pendencia' && status !== 'pendencia' ? 'pendente' : decisao;
}

/** O representante só troca o arquivo de um documento em pendência, com o processo devolvido (RF-12). */
export function podeSubstituir(status: StatusProcesso, doc: DocumentoAnalise): boolean {
  return status === 'pendencia' && doc.decisao === 'pendencia';
}

/** RF-07/RF-08: o reenvio (pendencia → enviado) só acontece com todas as pendências corrigidas. */
export function podeReenviar(status: StatusProcesso, docs: DocumentoAnalise[]): boolean {
  return status === 'pendencia' && docs.length > 0 && documentosComPendencia(docs).length === 0;
}

/** Mensagem de erro para o comentário de pendência; `null` se estiver válido. */
export function validarComentario(texto: string): string | null {
  const limpo = texto.trim();
  if (!limpo) return 'Explique o que precisa ser corrigido neste documento.';
  if (limpo.length > LIMITE_COMENTARIO)
    return `O comentário passa de ${LIMITE_COMENTARIO} caracteres.`;
  return null;
}

export interface GrupoDocumentos {
  titulo: string;
  documentos: DocumentoAnalise[];
}

/** "Do processo" primeiro, depois um grupo por estagiário, na ordem em que aparecem. */
export function agruparDocumentos(docs: DocumentoAnalise[]): GrupoDocumentos[] {
  const doProcesso = docs.filter((d) => !d.estagiario);
  const porEstagiario = new Map<string, DocumentoAnalise[]>();
  for (const d of docs) {
    if (d.estagiario)
      porEstagiario.set(d.estagiario, [...(porEstagiario.get(d.estagiario) ?? []), d]);
  }
  return [
    ...(doProcesso.length ? [{ titulo: 'Do processo', documentos: doProcesso }] : []),
    ...[...porEstagiario].map(([titulo, documentos]) => ({ titulo, documentos })),
  ];
}

/** Linha da lista "Meus processos" (visão do representante). */
export interface ResumoProcesso {
  id: string;
  numero: string;
  status: StatusProcesso;
  criadoEm: string;
  enviadoEm: string | null;
  estagiarios: number;
  totalDocumentos: number;
  analisados: number;
  pendencias: number;
}

export function resumirProcesso(p: ProcessoAnalise): ResumoProcesso {
  return {
    id: p.id,
    numero: p.numero,
    status: p.status,
    criadoEm: p.criadoEm,
    enviadoEm: p.enviadoEm,
    estagiarios: p.estagiarios,
    totalDocumentos: p.documentos.length,
    analisados: progresso(p.documentos).analisados,
    pendencias: p.status === 'pendencia' ? documentosComPendencia(p.documentos).length : 0,
  };
}

/** Devolvidos primeiro (são os que pedem ação do representante); depois o mais recente. */
export function ordenarResumos(lista: ResumoProcesso[]): ResumoProcesso[] {
  const devolvido = (r: ResumoProcesso) => (r.status === 'pendencia' ? 0 : 1);
  const data = (r: ResumoProcesso) => r.enviadoEm ?? r.criadoEm;
  return [...lista].sort((a, b) => devolvido(a) - devolvido(b) || data(b).localeCompare(data(a)));
}
