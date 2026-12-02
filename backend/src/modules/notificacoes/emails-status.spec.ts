import { describe, expect, it } from 'vitest';
import {
  emailLembretePendencia,
  emailProcessoAprovado,
  emailProcessoConcluido,
  emailProcessoPendencia,
} from './emails-status.js';

const DADOS = {
  nome: 'Maria',
  url: 'https://exemplo/gerenciamento/meus-processos/p1',
  enviadoEm: new Date('2026-12-01T02:30:00Z'),
  estagiarios: 1,
};

describe('e-mails de mudança de status', () => {
  it('data no fuso do Maranhão e singular para 1 estagiário', () => {
    // 02:30 UTC de 01/12 ainda é 30/11 em São Luís (UTC-3).
    expect(emailProcessoAprovado(DADOS).texto).toContain(
      'enviado em 30/11/2026, com 1 estagiário,',
    );
  });

  it('sem data de envio: omite a data', () => {
    expect(emailProcessoConcluido({ ...DADOS, enviadoEm: null }).texto).toContain(
      'O processo de documentação de estágio, com 1 estagiário,',
    );
  });

  it('pendência sem motivo não deixa linha vazia de motivo', () => {
    const { texto } = emailProcessoPendencia({ ...DADOS, motivo: null });
    expect(texto).not.toContain('Motivo informado');
    expect(texto).toContain(DADOS.url);
  });

  it('lembrete de pendência: data da devolução no fuso do Maranhão, motivo e link', () => {
    const { assunto, texto } = emailLembretePendencia({
      ...DADOS,
      pendenciaEm: new Date('2026-11-24T01:00:00Z'),
      motivo: 'Apólice vencida.',
    });
    expect(assunto).toBe('Lembrete: processo de estágio aguardando correção');
    // 01:00 UTC de 24/11 ainda é 23/11 em São Luís.
    expect(texto).toContain('devolvido com pendência em 23/11/2026');
    expect(texto).toContain('Apólice vencida.');
    expect(texto).toContain(DADOS.url);
    expect(
      emailLembretePendencia({ ...DADOS, pendenciaEm: new Date(), motivo: null }).texto,
    ).not.toContain('Motivo informado');
  });

  it.each([emailProcessoAprovado, emailProcessoConcluido])('%o leva o link', (montar) => {
    expect(montar(DADOS).texto).toContain(DADOS.url);
  });
});
