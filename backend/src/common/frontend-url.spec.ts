import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { urlDoFrontend } from './frontend-url.js';

const config = (valores: Record<string, string | undefined>) => ({
  get: <T>(nome: string) => valores[nome] as T | undefined,
});

describe('urlDoFrontend', () => {
  it('usa o FRONTEND_URL sem espaços e sem a barra do fim', () => {
    expect(
      urlDoFrontend(config({ FRONTEND_URL: ' https://ses.exemplo/ ', NODE_ENV: 'production' })),
    ).toBe('https://ses.exemplo');
  });

  it.each(['development', 'test'])('em %s, sem FRONTEND_URL, cai no Vite local', (ambiente) => {
    expect(urlDoFrontend(config({ NODE_ENV: ambiente }))).toBe('http://localhost:5173');
  });

  it.each([
    ['production', 'production'],
    ['NODE_ENV ausente', undefined],
  ])('em %s, sem FRONTEND_URL, responde 503 frontend_url_ausente', (_caso, ambiente) => {
    const erro = (() => {
      try {
        return urlDoFrontend(config({ NODE_ENV: ambiente, FRONTEND_URL: '  ' }));
      } catch (e) {
        return e;
      }
    })();

    expect(erro).toBeInstanceOf(ServiceUnavailableException);
    expect((erro as ServiceUnavailableException).getResponse()).toMatchObject({
      statusCode: 503,
      erro: 'frontend_url_ausente',
    });
  });
});
