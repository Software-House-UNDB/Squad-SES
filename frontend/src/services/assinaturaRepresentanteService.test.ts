import type { InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearSession, getAccessToken } from '../auth/session.ts';
import { fakeServer, loginAs } from '../test-utils.tsx';
import {
  assinarLogado,
  buscarAssinaturasProcesso,
  listarProcessosAguardando,
  obterUrlDocumentoLogado,
} from './assinaturaRepresentanteService.ts';

function capturar(resposta: { status: number; data?: unknown }) {
  const chamadas: InternalAxiosRequestConfig[] = [];
  fakeServer((config) => {
    chamadas.push(config);
    return resposta;
  });
  return chamadas;
}

describe('assinaturaRepresentanteService', () => {
  beforeEach(() => {
    clearSession();
    loginAs('REPRESENTANTE_UNDB');
  });

  it('lista só os processos aguardando assinaturas', async () => {
    const chamadas = capturar({
      status: 200,
      data: { itens: [{ id: 'p1' }], total: 1, pagina: 1, limite: 100 },
    });

    await expect(listarProcessosAguardando()).resolves.toEqual([{ id: 'p1' }]);
    expect(chamadas[0].method).toBe('get');
    expect(chamadas[0].url).toBe('/processos');
    expect(chamadas[0].params).toEqual({ status: 'aguardando_assinaturas', limite: 100 });
  });

  it('busca os signatários do processo', async () => {
    const chamadas = capturar({
      status: 200,
      data: { id: 'p1', status: 'aguardando_assinaturas', documentos: [] },
    });

    await expect(buscarAssinaturasProcesso('p1')).resolves.toMatchObject({ id: 'p1' });
    expect(chamadas[0].url).toBe('/assinaturas/processos/p1');
  });

  it('pede a URL temporária do PDF pelo download autenticado', async () => {
    const chamadas = capturar({ status: 200, data: { url: 'https://storage.test/tce.pdf' } });

    await expect(obterUrlDocumentoLogado('p1', 'd1')).resolves.toBe('https://storage.test/tce.pdf');
    expect(chamadas[0].url).toBe('/processos/p1/documentos/d1/url');
  });

  it('assina com a senha e o aceite "Li e concordo"', async () => {
    const chamadas = capturar({ status: 201, data: { assinaturaId: 'a1' } });

    await expect(assinarLogado('s1', 'Segredo#1')).resolves.toEqual({ assinaturaId: 'a1' });
    expect(chamadas[0].method).toBe('post');
    expect(chamadas[0].url).toBe('/assinaturas/signatarios/s1/assinar');
    expect(JSON.parse(chamadas[0].data as string)).toEqual({ senha: 'Segredo#1', aceite: true });
  });

  it('senha errada (401 senha_invalida) não renova o token nem encerra a sessão', async () => {
    const chamadas = capturar({
      status: 401,
      data: { erro: 'senha_invalida', motivo: 'Senha incorreta' },
    });

    await expect(assinarLogado('s1', 'errada')).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(chamadas).toHaveLength(1);
    expect(getAccessToken()).toBe('access');
  });
});
