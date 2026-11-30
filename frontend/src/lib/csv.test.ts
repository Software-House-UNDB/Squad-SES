import { describe, expect, it } from 'vitest';
import { formatarDataCSV, gerarCSV, gerarLinhaCSV, hojeEmSaoPaulo } from './csv.ts';

describe('gerarLinhaCSV', () => {
  it('junta campos simples com ponto-e-vírgula', () => {
    expect(gerarLinhaCSV(['a', 'b', 'c'])).toBe('a;b;c');
  });

  it('envolve campos com ponto-e-vírgula em aspas', () => {
    expect(gerarLinhaCSV(['campo;com', 'ok'])).toBe('"campo;com";ok');
  });

  it('duplica aspas internas', () => {
    expect(gerarLinhaCSV(['diz "olá"'])).toBe('"diz ""olá"""');
  });

  it('envolve campos com quebra de linha', () => {
    expect(gerarLinhaCSV(['linha1\nlinha2'])).toBe('"linha1\nlinha2"');
  });

  it('trata campo com aspas e ponto-e-vírgula ao mesmo tempo', () => {
    expect(gerarLinhaCSV(['"a";b'])).toBe('"""a"";b"');
  });
});

describe('gerarCSV', () => {
  it('inclui BOM UTF-8 no início', () => {
    const csv = gerarCSV(['A'], [['1']]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });

  it('usa CRLF como separador de linhas', () => {
    const csv = gerarCSV(
      ['Col1', 'Col2'],
      [
        ['a', 'b'],
        ['c', 'd'],
      ],
    );
    expect(csv).toBe('\uFEFFCol1;Col2\r\na;b\r\nc;d\r\n');
  });

  it('gera só o cabeçalho quando não há linhas', () => {
    const csv = gerarCSV(['A', 'B'], []);
    expect(csv).toBe('\uFEFFA;B\r\n');
  });

  it('escapa campos com caracteres especiais nas linhas', () => {
    const csv = gerarCSV(['Nome'], [['João "Zé"']]);
    expect(csv).toContain('"João ""Zé"""');
  });
});

describe('formatarDataCSV', () => {
  it('formata data ISO em dd/mm/aaaa HH:mm no fuso de SP', () => {
    // 2026-11-10T13:20:00.000Z → no fuso America/Sao_Paulo (UTC-3) = 10:20
    const resultado = formatarDataCSV('2026-11-10T13:20:00.000Z');
    expect(resultado).toBe('10/11/2026 10:20');
  });

  it('retorna string vazia para null', () => {
    expect(formatarDataCSV(null)).toBe('');
  });

  it('retorna string vazia para undefined', () => {
    expect(formatarDataCSV(undefined)).toBe('');
  });
});

describe('proteções extras', () => {
  it('neutraliza campos que o Excel trataria como fórmula', () => {
    expect(gerarLinhaCSV(['=SOMA(A1)', '+1', '-2', '@x', 'normal'])).toBe(
      "'=SOMA(A1);'+1;'-2;'@x;normal",
    );
  });

  it('formata a data sem vírgula', () => {
    expect(formatarDataCSV('2026-11-30T17:05:00Z')).toBe('30/11/2026 14:05');
  });

  it('usa a data de São Paulo no nome do arquivo (23h de 30/11 em SP ainda é 30/11)', () => {
    expect(hojeEmSaoPaulo(new Date('2026-12-01T02:00:00Z'))).toBe('2026-11-30');
  });
});
