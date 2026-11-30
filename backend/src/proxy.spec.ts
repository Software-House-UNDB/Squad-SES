import { describe, expect, it } from 'vitest';
import { SALTOS_PADRAO, saltosDoProxy } from './proxy.js';

describe('saltosDoProxy (TRUST_PROXY_HOPS)', () => {
  it.each([undefined, '', '   '])('sem valor (%j): usa o padrão', (valor) => {
    expect(saltosDoProxy(valor)).toBe(SALTOS_PADRAO);
  });

  it.each([
    ['0', 0],
    ['1', 1],
    ['3', 3],
    [' 2 ', 2],
    ['10', 10],
  ])('lê %j como %d', (valor, esperado) => {
    expect(saltosDoProxy(valor)).toBe(esperado);
  });

  it.each(['true', '-1', '2.5', 'dois', '11', '2,3'])('recusa %j', (valor) => {
    expect(() => saltosDoProxy(valor)).toThrow('TRUST_PROXY_HOPS inválido');
  });
});
