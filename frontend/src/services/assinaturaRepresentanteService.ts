import { api } from './api.ts';
import type { AssinaturaFeita, PapelSignatario } from './assinaturaService.ts';

// Tipos que o backend devolve em GET /assinaturas/processos/:processoId.
export interface SignatarioResumo {
  id: string;
  papel: PapelSignatario;
  nome: string;
  email: string;
  usuarioId: string | null;
  linkEnviadoEm: string | null;
  tokenExpiraEm: string | null;
  assinatura: {
    assinadoEm: string;
    metodo: string;
    nivel: string;
    hashSha256: string;
  } | null;
}

export interface DocumentoAssinatura {
  id: string;
  tipo: string;
  nomeArquivo: string;
  estagiarioId: string | null;
  codigoValidacao: string | null;
  signatarios: SignatarioResumo[];
}

export interface AssinaturasProcesso {
  id: string;
  status: string;
  documentos: DocumentoAssinatura[];
}

// Item de GET /processos (filtro por status=aguardando_assinaturas). O número exibido é o começo do id.
export interface ProcessoResumo {
  id: string;
  status: string;
  criadoEm: string;
  enviadoEm: string | null;
}

interface ListaProcessosResposta {
  itens: ProcessoResumo[];
  total: number;
  pagina: number;
  limite: number;
}

/** Lista os processos do representante logado que estão aguardando assinaturas. */
export async function listarProcessosAguardando(): Promise<ProcessoResumo[]> {
  const { data } = await api.get<ListaProcessosResposta>('/processos', {
    params: { status: 'aguardando_assinaturas', limite: 100 },
  });
  return data.itens;
}

/** Busca as assinaturas de um processo (signatários e situação de cada TCE). */
export async function buscarAssinaturasProcesso(processoId: string): Promise<AssinaturasProcesso> {
  const { data } = await api.get<AssinaturasProcesso>(`/assinaturas/processos/${processoId}`);
  return data;
}

/** URL temporária do PDF de um documento, pelo download autenticado (fica registrado na auditoria). */
export async function obterUrlDocumentoLogado(
  processoId: string,
  documentoId: string,
): Promise<string> {
  const { data } = await api.get<{ url: string }>(
    `/processos/${processoId}/documentos/${documentoId}/url`,
  );
  return data.url;
}

/** Assina um TCE como representante logado, confirmando a senha no ato. O aceite "Li e concordo" vai junto. */
export async function assinarLogado(signatarioId: string, senha: string): Promise<AssinaturaFeita> {
  const { data } = await api.post<AssinaturaFeita>(
    `/assinaturas/signatarios/${signatarioId}/assinar`,
    {
      senha,
      aceite: true,
    },
  );
  return data;
}
