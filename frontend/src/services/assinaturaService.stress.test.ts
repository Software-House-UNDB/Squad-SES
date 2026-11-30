import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';
import { lerErroAssinatura } from './assinaturaService.ts';

// Estresse do leitor de erros: o corpo que chega do servidor pode ser qualquer coisa (proxy, 502 em HTML,
// corpo vazio, tipos trocados). Nunca pode lançar, e a mensagem sempre tem que ser um texto não vazio.

function prng(semente: number) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PRIMITIVOS: unknown[] = [
  undefined,
  null,
  0,
  -1,
  NaN,
  true,
  false,
  '',
  ' ',
  '<html>502 Bad Gateway</html>',
  'x'.repeat(10_000),
  [],
  [1, 2],
  {},
  () => 1,
];
const CHAVES = ['erro', 'motivo', 'message', 'aguardarSegundos', 'tentativasRestantes', 'statusCode', 'x'];

function aleatorio(rnd: () => number, fundo = 0): unknown {
  if (fundo > 2 || rnd() < 0.5) return PRIMITIVOS[Math.floor(rnd() * PRIMITIVOS.length)];
  const o: Record<string, unknown> = {};
  for (const k of CHAVES) if (rnd() < 0.5) o[k] = aleatorio(rnd, fundo + 1);
  return o;
}

function erroHttp(status: number, data: unknown) {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  return new AxiosError('fail', 'ERR_BAD_REQUEST', config, null, {
    data,
    status,
    statusText: '',
    headers: {},
    config,
  });
}

describe('estresse: lerErroAssinatura', () => {
  it('20 mil corpos de erro aleatórios nunca lançam e sempre devolvem mensagem de texto', () => {
    const rnd = prng(42);
    for (let i = 0; i < 20_000; i++) {
      const status = [400, 401, 404, 409, 410, 429, 500, 502, 503][Math.floor(rnd() * 9)];
      const r = lerErroAssinatura(erroHttp(status, aleatorio(rnd)), 'padrão');
      expect(typeof r.mensagem).toBe('string');
      expect(r.mensagem.length).toBeGreaterThan(0);
      expect(r.status).toBe(status);
      // O que não é do tipo esperado não pode vazar para a tela como se fosse.
      if (r.codigo !== undefined) expect(typeof r.codigo).toBe('string');
      if (r.aguardarSegundos !== undefined) expect(typeof r.aguardarSegundos).toBe('number');
      if (r.tentativasRestantes !== undefined) expect(typeof r.tentativasRestantes).toBe('number');
    }
  });

  it('valores que não são erro de HTTP caem no texto padrão', () => {
    for (const v of [undefined, null, 0, 'texto', {}, [], new Error('boom'), Symbol('s')]) {
      expect(lerErroAssinatura(v, 'padrão').mensagem).toBe('padrão');
    }
  });

  it('sem resposta (rede caída) diz que não conectou', () => {
    const e = new AxiosError('Network Error', 'ERR_NETWORK', { headers: {} } as InternalAxiosRequestConfig);
    expect(lerErroAssinatura(e, 'padrão').mensagem).toBe('Não foi possível conectar ao servidor.');
  });
});
