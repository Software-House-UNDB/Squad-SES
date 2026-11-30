import axios from 'axios';
import { api } from './api.ts';

export type PapelSignatario = 'REPRESENTANTE_UNDB' | 'SUPERVISOR' | 'DIRETOR_ESP' | 'ESTAGIARIO';

export interface LinkAssinatura {
  nome: string;
  papel: PapelSignatario;
  /** E-mail já mascarado pelo backend (ex.: jo***@dominio.com). */
  email: string;
  linkExpiraEm: string;
  otpAtivo: boolean;
  documento: { id: string; tipo: string; nomeArquivo: string };
}

export interface CodigoEnviado {
  email: string;
  otpExpiraEm: string;
}

export interface UrlDocumento {
  url: string;
  expiraEm: string;
}

export interface AssinaturaFeita {
  assinaturaId: string;
  assinadoEm: string;
  metodo: string;
  nivel: string;
  hashSha256: string;
  codigoValidacao: string | null;
  processoConcluido: boolean;
}

export const PAPEL_ROTULO: Record<PapelSignatario, string> = {
  REPRESENTANTE_UNDB: 'Representante da UNDB',
  SUPERVISOR: 'Supervisor(a) de estágio',
  DIRETOR_ESP: 'Diretor(a) da ESP-MA',
  ESTAGIARIO: 'Estagiário(a)',
};

/** Erro de negócio do backend: `{ erro, motivo }` (ex.: otp_invalido, link_expirado, ja_assinado). */
export interface ErroAssinatura {
  status?: number;
  codigo?: string;
  mensagem: string;
  aguardarSegundos?: number;
  tentativasRestantes?: number;
}

export function lerErroAssinatura(error: unknown, fallback: string): ErroAssinatura {
  if (axios.isAxiosError(error)) {
    if (!error.response) return { mensagem: 'Não foi possível conectar ao servidor.' };
    // O corpo vem de fora (backend, proxy, 502 em HTML): nada dele é confiável. Só entra na tela o que tem o
    // tipo certo, senão um `motivo` que não seja texto derrubaria a página inteira ao ser renderizado.
    const dados: unknown = error.response.data;
    const corpo = (typeof dados === 'object' && dados !== null ? dados : {}) as Record<string, unknown>;
    const texto = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
    const numero = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    return {
      status: error.response.status,
      codigo: texto(corpo.erro),
      mensagem: texto(corpo.motivo) ?? texto(corpo.message) ?? fallback,
      aguardarSegundos: numero(corpo.aguardarSegundos),
      tentativasRestantes: numero(corpo.tentativasRestantes),
    };
  }
  return { mensagem: fallback };
}

// Rotas públicas: o token do link é a credencial (RF-04), por isso o token vai na URL e nunca em log.
const base = (token: string) => `/assinaturas/link/${encodeURIComponent(token)}`;

export async function consultarLink(token: string): Promise<LinkAssinatura> {
  const { data } = await api.get<LinkAssinatura>(base(token));
  return data;
}

export async function enviarCodigo(token: string): Promise<CodigoEnviado> {
  const { data } = await api.post<CodigoEnviado>(`${base(token)}/otp`);
  return data;
}

/** Confere o código e devolve a URL temporária (5 min) do PDF a ser lido. */
export async function obterUrlDocumento(token: string, codigo: string): Promise<UrlDocumento> {
  const { data } = await api.post<UrlDocumento>(`${base(token)}/documento`, { codigo });
  return data;
}

export async function assinar(token: string, codigo: string): Promise<AssinaturaFeita> {
  const { data } = await api.post<AssinaturaFeita>(`${base(token)}/assinar`, { codigo, aceite: true });
  return data;
}
