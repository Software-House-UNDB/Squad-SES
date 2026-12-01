import { describe, expect, it } from 'vitest';
import {
  emailCodigoOtp,
  emailLembreteAssinatura,
  emailLembreteMesmoLink,
  emailLembreteRepresentante,
  emailLinkAssinatura,
} from './emails.js';

const base = {
  nome: 'Sup Souza',
  papel: 'SUPERVISOR' as const,
  url: 'https://ses.exemplo/assinar/token',
  expiraEm: new Date('2026-11-30T12:00:00Z'),
  codigo: '123456',
  minutos: 10,
};

const TEMPLATES = [
  ['link', emailLinkAssinatura],
  ['lembrete com link novo', emailLembreteAssinatura],
  ['lembrete do mesmo link', emailLembreteMesmoLink],
  ['lembrete do representante', emailLembreteRepresentante],
  ['código', emailCodigoOtp],
] as const;

describe('e-mails de assinatura identificam o estagiário do TCE (L82-20)', () => {
  it.each(TEMPLATES)('%s: nome no assunto e no corpo', (_caso, template) => {
    const { assunto, texto } = template({ ...base, estagiario: 'Ana Souza' });

    expect(assunto).toContain('TCE de Ana Souza');
    expect(texto).toContain('Termo de Compromisso de Estágio (TCE) de Ana Souza');
  });

  it.each(TEMPLATES)('%s: dois estagiários geram assuntos diferentes', (_caso, template) => {
    expect(template({ ...base, estagiario: 'Ana Souza' }).assunto).not.toBe(
      template({ ...base, estagiario: 'Bia Lima' }).assunto,
    );
  });

  it.each(TEMPLATES)('%s: sem estagiário, o texto continua inteiro', (_caso, template) => {
    const { assunto, texto } = template({ ...base, estagiario: null });

    expect(`${assunto}\n${texto}`).not.toMatch(/null|undefined|TCE de /);
    expect(texto).toContain('Termo de Compromisso de Estágio (TCE)');
  });

  it.each(TEMPLATES)('%s: quebra de linha no nome não entra no assunto', (_caso, template) => {
    const { assunto } = template({ ...base, estagiario: '  Ana\r\n  Souza ' });

    expect(assunto).toContain('TCE de Ana Souza');
    expect(assunto).not.toMatch(/[\r\n]/);
  });

  it('o assunto do código começa pelo código', () => {
    expect(emailCodigoOtp({ ...base, estagiario: 'Ana Souza' }).assunto).toBe(
      'Código de verificação: 123456 · TCE de Ana Souza',
    );
  });
});
