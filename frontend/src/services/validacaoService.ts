import axios from 'axios';
import { hashDoArquivo } from '../pages/NovoProcesso/pacote.ts';
import { api } from './api.ts';
import type { PapelSignatario } from './assinaturasProcessoService.ts';

// Validação pública de documento assinado (RF-17, Figma #10). Rotas sem login do #66:
// GET /validacao/:codigo e POST /validacao/:codigo/arquivo.

export interface AssinaturaValidada {
  papel: PapelSignatario;
  nome: string;
  assinadoEm: string;
  metodo: 'OTP' | 'SENHA' | string;
  nivel: 'SIMPLES' | 'AVANCADA' | 'QUALIFICADA' | string;
}

export interface ResultadoValidacao {
  codigo: string;
  situacao: 'assinado' | 'pendente';
  documento: { tipo: string; descricao: string; hashSha256: string };
  assinaturas: AssinaturaValidada[];
  pendentes: { papel: PapelSignatario }[];
}

export interface ConferenciaArquivo {
  confere: boolean;
  hashArquivo: string;
  hashDocumento: string;
}

export class CodigoNaoEncontradoError extends Error {
  constructor() {
    super('Nenhum documento com este código de validação.');
    this.name = 'CodigoNaoEncontradoError';
  }
}

const TAMANHO_CODIGO = 12;
// Base32 de Crockford, igual ao backend (codigo-validacao.ts): sem I, L, O e U.
const FORMATO = /^[0-9A-HJKMNP-TV-Z]{12}$/;

/**
 * Aceita o código como a pessoa digitar (minúsculas, hífens, espaços; O vira 0, I e L viram 1),
 * com a mesma regra do backend. Devolve os 12 caracteres sem hífen, ou `null` se não for um código.
 */
export function normalizarCodigo(entrada: string): string | null {
  const codigo = entrada
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return FORMATO.test(codigo) ? codigo : null;
}

/** XXXX-XXXX-XXXX, como o código aparece no documento. */
export const formatarCodigo = (codigo: string): string =>
  codigo.length === TAMANHO_CODIGO ? codigo.match(/.{4}/g)!.join('-') : codigo;

const ehNaoEncontrado = (erro: unknown) =>
  axios.isAxiosError(erro) && erro.response?.status === 404;

export async function consultarValidacao(codigo: string): Promise<ResultadoValidacao> {
  try {
    const { data } = await api.get<ResultadoValidacao>(`/validacao/${encodeURIComponent(codigo)}`);
    return data;
  } catch (erro) {
    if (ehNaoEncontrado(erro)) throw new CodigoNaoEncontradoError();
    throw erro;
  }
}

/**
 * Confere se uma cópia do PDF é idêntica ao documento assinado (mesmo SHA-256).
 * O hash é calculado no navegador, então o arquivo não sai do computador de quem confere.
 * Sem Web Crypto (página fora de HTTPS) ou se a leitura falhar, usa a rota do backend, que calcula o mesmo hash.
 */
export async function conferirArquivo(
  codigo: string,
  hashDocumento: string,
  arquivo: File,
): Promise<ConferenciaArquivo> {
  const hashArquivo = await hashDoArquivo(arquivo);
  if (hashArquivo) {
    return { confere: hashArquivo === hashDocumento.toLowerCase(), hashArquivo, hashDocumento };
  }

  const corpo = new FormData();
  corpo.append('arquivo', arquivo);
  try {
    const { data } = await api.post<ConferenciaArquivo>(
      `/validacao/${encodeURIComponent(codigo)}/arquivo`,
      corpo,
      // Sem isso o axios converte o FormData em JSON (ver uploadService.ts).
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
    return data;
  } catch (erro) {
    if (ehNaoEncontrado(erro)) throw new CodigoNaoEncontradoError();
    throw erro;
  }
}
