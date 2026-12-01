import { Perfil, StatusProcesso } from '../../generated/prisma/enums.js';
import { escopoProcesso } from './escopo-processo.js';

describe('escopoProcesso', () => {
  it('coordenação: tudo menos rascunho', () => {
    expect(
      escopoProcesso({ id: 'c', perfil: Perfil.COORDENACAO_SES, instituicao: 'SES-MA' }),
    ).toEqual({ status: { not: StatusProcesso.rascunho } });
  });

  it('representante: a própria instituição, em qualquer status', () => {
    expect(
      escopoProcesso({ id: 'r', perfil: Perfil.REPRESENTANTE_UNDB, instituicao: 'UNDB' }),
    ).toEqual({ criadoPor: { instituicao: 'UNDB' } });
  });

  it('representante sem instituição não vê nada', () => {
    expect(
      escopoProcesso({ id: 'r', perfil: Perfil.REPRESENTANTE_UNDB, instituicao: null }),
    ).toEqual({ id: { in: [] } });
  });
});
