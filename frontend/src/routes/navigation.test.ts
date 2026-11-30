import { describe, expect, it } from 'vitest';
import { initialsFromEmail, navFor } from './navigation.ts';

const links = (perfil: Parameters<typeof navFor>[0]) =>
  navFor(perfil).flatMap((s) => s.items.map((i) => i.to));

describe('menu por perfil', () => {
  it('coordenação vê gerenciamento e administração', () => {
    expect(links('COORDENACAO_SES')).toEqual([
      '/dashboard',
      '/gerenciamento/processos',
      '/gerenciamento/analise-oficios',
      '/gerenciamento/assinatura-termos',
      '/administracao/usuarios',
      '/administracao/configuracoes',
    ]);
  });

  it('representante da IES vê início, novo processo, meus processos e minhas assinaturas, sem seções vazias', () => {
    expect(links('REPRESENTANTE_UNDB')).toEqual([
      '/dashboard',
      '/gerenciamento/novo-processo',
      '/gerenciamento/meus-processos',
      '/gerenciamento/minhas-assinaturas',
    ]);
    expect(navFor('REPRESENTANTE_UNDB')).toHaveLength(2);
  });
});

describe('initialsFromEmail', () => {
  it.each([
    ['debora.vieira@ses.ma.gov.br', 'DV'],
    ['felipe@undb.edu.br', 'FE'],
    ['a@x.com', 'A'],
  ])('%s -> %s', (email, expected) => {
    expect(initialsFromEmail(email)).toBe(expected);
  });
});
