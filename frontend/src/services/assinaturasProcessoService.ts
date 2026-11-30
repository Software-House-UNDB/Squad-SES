import { api } from './api.ts';

export type PapelSignatario = 'REPRESENTANTE_UNDB' | 'SUPERVISOR' | 'DIRETOR_ESP' | 'ESTAGIARIO';

export const PAPEL_ROTULO: Record<PapelSignatario, string> = {
  REPRESENTANTE_UNDB: 'Representante da UNDB',
  SUPERVISOR: 'Supervisor(a)',
  DIRETOR_ESP: 'Diretor(a) da ESP-MA',
  ESTAGIARIO: 'Estagiário(a)',
};

// Acompanhamento das assinaturas pela coordenação (US15, Figma #9/04–05): quem já assinou cada
// documento, quando e por qual método, e o reenvio dos links de quem ainda não assinou.

export interface AssinaturaRegistrada {
  assinadoEm: string;
  metodo: 'OTP' | 'SENHA' | string;
  nivel: string;
  hashSha256: string;
}

export interface SignatarioDoDocumento {
  id: string;
  papel: PapelSignatario;
  nome: string;
  email: string;
  usuarioId: string | null;
  linkEnviadoEm: string | null;
  tokenExpiraEm: string | null;
  assinatura: AssinaturaRegistrada | null;
}

export interface DocumentoEmAssinatura {
  id: string;
  tipo: string;
  nomeArquivo: string;
  estagiarioId: string | null;
  codigoValidacao: string | null;
  signatarios: SignatarioDoDocumento[];
}

export interface AssinaturasDoProcesso {
  id: string;
  status: string;
  documentos: DocumentoEmAssinatura[];
}

export async function listarAssinaturas(processoId: string): Promise<AssinaturasDoProcesso> {
  const { data } = await api.get<AssinaturasDoProcesso>(`/assinaturas/processos/${processoId}`);
  return data;
}

/** Reenvia o link de um signatário (o anterior deixa de valer). Só coordenação. */
export async function reenviarLink(signatarioId: string): Promise<void> {
  await api.post(`/assinaturas/signatarios/${signatarioId}/reenviar-link`);
}

export interface EnvioDeLinks {
  enviados: number;
  falhas: { signatarioId: string; papel: PapelSignatario }[];
}

/**
 * Manda o link a quem ainda não assinou **e nunca o recebeu** (falha de e-mail no início). Quem já
 * recebeu fica de fora: para essa pessoa vale `reenviarLink`. Só coordenação.
 */
export async function reenviarLinks(processoId: string): Promise<EnvioDeLinks> {
  const { data } = await api.post<EnvioDeLinks>(
    `/assinaturas/processos/${processoId}/reenviar-links`,
  );
  return data;
}
