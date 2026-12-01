import { HttpException } from '@nestjs/common';
import { Perfil } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';
import { TERMO_USO_VERSAO } from '../auth/termo-uso.js';
import { UsuariosService } from './usuarios.service.js';

const COORDENACAO = { id: 'coord', perfil: Perfil.COORDENACAO_SES, ip: '10.0.0.2' };

const conta = (extra: Record<string, unknown> = {}) => ({
  id: 'rep',
  nome: 'Representante',
  email: 'rep@undb.edu.br',
  perfil: Perfil.REPRESENTANTE_UNDB,
  instituicao: 'UNDB',
  ativo: true,
  senhaTemporaria: false,
  termoVersao: TERMO_USO_VERSAO,
  termoAceitoEm: new Date('2026-11-30T12:00:00Z'),
  criadoEm: new Date('2026-11-01T12:00:00Z'),
  ...extra,
});

function montar(existente: ReturnType<typeof conta> | null = conta()) {
  const tx = {
    usuario: {
      findUnique: vi.fn().mockResolvedValue(existente),
      update: vi.fn(({ data }) => Promise.resolve({ ...existente, ...data })),
    },
    refreshToken: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
  };
  const prisma = {
    usuario: {
      findMany: vi.fn().mockResolvedValue([conta(), conta({ id: 'novo', termoVersao: null })]),
    },
    $transaction: (operacao: (cliente: typeof tx) => unknown) => operacao(tx),
  };
  const auditoria = { registrar: vi.fn(), registrarAcesso: vi.fn() };
  const service = new UsuariosService(
    prisma as unknown as PrismaService,
    auditoria as unknown as AuditoriaService,
  );
  return { service, prisma, tx, auditoria };
}

async function respostaDe(promessa: Promise<unknown>) {
  const erro = await promessa.catch((e: unknown) => e);
  expect(erro).toBeInstanceOf(HttpException);
  return {
    status: (erro as HttpException).getStatus(),
    corpo: (erro as HttpException).getResponse(),
  };
}

describe('UsuariosService.listar', () => {
  it('filtra, nunca seleciona o senhaHash, marca o termo pendente e audita o acesso', async () => {
    const { service, prisma, auditoria } = await montar();

    const lista = await service.listar(
      { ativo: true, perfil: Perfil.REPRESENTANTE_UNDB },
      COORDENACAO,
    );

    const consulta = prisma.usuario.findMany.mock.calls[0][0];
    expect(consulta.where).toEqual({ ativo: true, perfil: Perfil.REPRESENTANTE_UNDB });
    expect(consulta.select).not.toHaveProperty('senhaHash');
    expect(lista.map((u) => [u.id, u.termoPendente])).toEqual([
      ['rep', false],
      ['novo', true],
    ]);
    expect(auditoria.registrarAcesso).toHaveBeenCalledExactlyOnceWith(COORDENACAO, [
      { acao: 'ACESSO', entidade: 'usuario', entidadeId: 'rep' },
      { acao: 'ACESSO', entidade: 'usuario', entidadeId: 'novo' },
    ]);
  });

  it('sem filtro, não restringe (undefined no where do Prisma = todos)', async () => {
    const { service, prisma } = await montar();

    await service.listar({}, COORDENACAO);

    expect(prisma.usuario.findMany.mock.calls[0][0].where).toEqual({
      ativo: undefined,
      perfil: undefined,
    });
  });
});

describe('UsuariosService.inativar / reativar', () => {
  it('desativa e registra INATIVACAO com o antes e o depois', async () => {
    const { service, tx, auditoria } = await montar();

    const resposta = await service.inativar('rep', COORDENACAO);

    expect(tx.usuario.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'rep' }, data: { ativo: false } }),
    );
    expect(resposta).toMatchObject({ id: 'rep', ativo: false, termoPendente: false });
    expect(auditoria.registrar).toHaveBeenCalledExactlyOnceWith(tx, COORDENACAO, {
      acao: 'INATIVACAO',
      entidade: 'usuario',
      entidadeId: 'rep',
      dadosAntes: { ativo: true },
      dadosDepois: { ativo: false },
    });
  });

  it('desativar revoga as sessões abertas, na mesma transação (#33)', async () => {
    const { service, tx } = await montar();

    await service.inativar('rep', COORDENACAO);

    expect(tx.refreshToken.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { usuarioId: 'rep', revogadoEm: null, expiraEm: { gt: expect.any(Date) } },
      data: { revogadoEm: expect.any(Date), motivoRevogacao: 'inativacao' },
    });
  });

  it('reativar não mexe nas sessões', async () => {
    const { service, tx } = await montar(conta({ ativo: false }));

    await service.reativar('rep', COORDENACAO);

    expect(tx.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  it('reativa e registra REATIVACAO', async () => {
    const { service, auditoria } = await montar(conta({ ativo: false }));

    const resposta = await service.reativar('rep', COORDENACAO);

    expect(resposta).toMatchObject({ ativo: true });
    expect(auditoria.registrar.mock.calls[0][2]).toMatchObject({ acao: 'REATIVACAO' });
  });

  it('pedido repetido devolve a conta como está, sem update nem auditoria', async () => {
    const { service, tx, auditoria } = await montar(conta({ ativo: false }));

    const resposta = await service.inativar('rep', COORDENACAO);

    expect(resposta).toMatchObject({ ativo: false });
    expect(tx.usuario.update).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('a coordenação não desativa a própria conta: 409 auto_inativacao', async () => {
    const { service, tx } = await montar(conta({ id: 'coord' }));

    const { status, corpo } = await respostaDe(service.inativar('coord', COORDENACAO));

    expect(status).toBe(409);
    expect(corpo).toMatchObject({ erro: 'auto_inativacao' });
    expect(tx.usuario.update).not.toHaveBeenCalled();
  });

  it('conta inexistente: 404', async () => {
    const { service } = await montar(null);

    expect((await respostaDe(service.reativar('x', COORDENACAO))).status).toBe(404);
  });
});
