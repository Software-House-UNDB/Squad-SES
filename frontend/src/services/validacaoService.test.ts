import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api.ts';
import {
  CodigoNaoEncontradoError,
  conferirArquivo,
  consultarValidacao,
  formatarCodigo,
  normalizarCodigo,
} from './validacaoService.ts';

const erroHttp = (status: number) =>
  new AxiosError('x', 'ERR', undefined, undefined, { status, data: {} } as never);

// SHA-256 de "abc" (vetor de teste do FIPS 180-2).
const SHA_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('normalizarCodigo', () => {
  it('aceita hífens, espaços e minúsculas', () => {
    expect(normalizarCodigo('abcd-efgh-jkmn')).toBe('ABCDEFGHJKMN');
    expect(normalizarCodigo(' 2345 6789 ABCD ')).toBe('23456789ABCD');
  });

  it('troca O por 0 e I/L por 1, como o Crockford (e o backend)', () => {
    expect(normalizarCodigo('OOOO-IIII-LLLL')).toBe('000011111111');
  });

  it('recusa tamanho errado e U, que não existe no alfabeto', () => {
    expect(normalizarCodigo('ABCD-EFGH')).toBeNull();
    expect(normalizarCodigo('ABCD-EFGH-JKMNP')).toBeNull();
    expect(normalizarCodigo('UUUU-UUUU-UUUU')).toBeNull();
    expect(normalizarCodigo('')).toBeNull();
  });
});

it('formatarCodigo agrupa em XXXX-XXXX-XXXX', () => {
  expect(formatarCodigo('ABCDEFGHJKMN')).toBe('ABCD-EFGH-JKMN');
});

describe('consultarValidacao', () => {
  it('chama a rota pública com o código', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { codigo: 'ABCD-EFGH-JKMN' } });
    await expect(consultarValidacao('ABCDEFGHJKMN')).resolves.toEqual({ codigo: 'ABCD-EFGH-JKMN' });
    expect(get).toHaveBeenCalledWith('/validacao/ABCDEFGHJKMN');
  });

  it('404 vira CodigoNaoEncontradoError; outras falhas sobem sem tradução', async () => {
    vi.spyOn(api, 'get').mockRejectedValueOnce(erroHttp(404));
    await expect(consultarValidacao('ABCDEFGHJKMN')).rejects.toBeInstanceOf(
      CodigoNaoEncontradoError,
    );
    const falha = erroHttp(500);
    vi.spyOn(api, 'get').mockRejectedValueOnce(falha);
    await expect(consultarValidacao('ABCDEFGHJKMN')).rejects.toBe(falha);
  });
});

describe('conferirArquivo', () => {
  const arquivo = () => new File(['abc'], 'tce.pdf', { type: 'application/pdf' });

  it('calcula o SHA-256 no navegador, sem enviar o arquivo', async () => {
    const post = vi.spyOn(api, 'post');
    await expect(conferirArquivo('ABCDEFGHJKMN', SHA_ABC, arquivo())).resolves.toEqual({
      confere: true,
      hashArquivo: SHA_ABC,
      hashDocumento: SHA_ABC,
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('hash diferente não confere', async () => {
    const r = await conferirArquivo('ABCDEFGHJKMN', '0'.repeat(64), arquivo());
    expect(r.confere).toBe(false);
    expect(r.hashArquivo).toBe(SHA_ABC);
  });

  it('sem Web Crypto, usa a rota do backend com multipart', async () => {
    vi.stubGlobal('crypto', {});
    const resposta = { confere: true, hashArquivo: SHA_ABC, hashDocumento: SHA_ABC };
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: resposta });
    await expect(conferirArquivo('ABCDEFGHJKMN', SHA_ABC, arquivo())).resolves.toEqual(resposta);
    const [url, corpo, config] = post.mock.calls[0];
    expect(url).toBe('/validacao/ABCDEFGHJKMN/arquivo');
    expect((corpo as FormData).get('arquivo')).toBeInstanceOf(File);
    expect(config).toEqual({ headers: { 'Content-Type': 'multipart/form-data' } });
  });
});
