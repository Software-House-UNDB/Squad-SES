import { BadRequestException, HttpException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { Perfil } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { TokenPayload } from './auth.types.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';
import { AuthService } from './auth.service.js';
import { TERMO_USO_VERSAO } from './termo-uso.js';

const ACCESS = 'segredo-access-teste';
const REFRESH = 'segredo-refresh-teste';
const SENHA = 'Senha@2026';

type UsuarioFalso = Record<string, unknown> & { id: string; email: string; senhaHash: string };

async function montar(extra: Record<string, unknown> = {}) {
  const usuario: UsuarioFalso = {
    id: 'u1',
    nome: 'Ana',
    email: 'ana@ses.ma.gov.br',
    senhaHash: await hash(SENHA),
    perfil: Perfil.COORDENACAO_SES,
    instituicao: 'SES-MA',
    ativo: true,
    senhaTemporaria: false,
    termoVersao: TERMO_USO_VERSAO,
    termoAceitoEm: new Date('2026-11-30T12:00:00Z'),
    ...extra,
  };
  // Banco falso: só conhece a Ana, por e-mail ou por id.
  const prisma = {
    usuario: {
      findUnique: vi.fn(({ where }: { where: { email?: string; id?: string } }) =>
        Promise.resolve(where.email === usuario.email || where.id === usuario.id ? usuario : null),
      ),
      update: vi.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(Object.assign(usuario, data)),
      ),
    },
  };
  const tx = prisma;
  Object.assign(prisma, {
    $transaction: (operacao: (cliente: typeof tx) => unknown) => operacao(tx),
  });
  const jwt = new JwtService();
  const config = new ConfigService({ JWT_ACCESS_SECRET: ACCESS, JWT_REFRESH_SECRET: REFRESH });
  const auditoria = { registrarAcesso: vi.fn(), registrar: vi.fn() };
  return {
    usuario,
    jwt,
    prisma,
    auditoria,
    service: new AuthService(
      prisma as unknown as PrismaService,
      jwt,
      config,
      auditoria as unknown as AuditoriaService,
    ),
  };
}

describe('AuthService.login', () => {
  it('devolve os tokens e o usuário sem o senhaHash', async () => {
    const { usuario, jwt, service } = await montar();

    const resposta = await service.login({ email: usuario.email, senha: SENHA });

    expect(resposta.usuario).toEqual({
      id: 'u1',
      email: 'ana@ses.ma.gov.br',
      perfil: Perfil.COORDENACAO_SES,
      instituicao: 'SES-MA',
      senhaTemporaria: false,
      termoPendente: false,
    });
    expect(resposta.usuario).not.toHaveProperty('senhaHash');
    const payload = await jwt.verifyAsync<TokenPayload>(resposta.accessToken, { secret: ACCESS });
    expect(payload).toMatchObject({
      sub: 'u1',
      perfil: Perfil.COORDENACAO_SES,
      instituicao: 'SES-MA',
      primeiroAcesso: false,
    });
  });

  it('recusa senha errada', async () => {
    const { usuario, service } = await montar();

    await expect(service.login({ email: usuario.email, senha: 'errada' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('registra o login na auditoria com IP e navegador', async () => {
    const { usuario, auditoria, service } = await montar();

    await service.login(
      { email: usuario.email, senha: SENHA },
      { ip: '200.1.2.3', userAgent: 'UA' },
    );

    expect(auditoria.registrarAcesso).toHaveBeenCalledExactlyOnceWith(
      { id: 'u1', ip: '200.1.2.3' },
      { acao: 'LOGIN', entidade: 'usuario', entidadeId: 'u1', dadosDepois: { userAgent: 'UA' } },
    );
  });

  it('registra a senha errada como LOGIN_FALHA, sem usuário autor', async () => {
    const { usuario, auditoria, service } = await montar();

    await service
      .login({ email: usuario.email, senha: 'errada' }, { ip: '200.1.2.3' })
      .catch(() => undefined);

    expect(auditoria.registrarAcesso).toHaveBeenCalledExactlyOnceWith(
      { ip: '200.1.2.3' },
      {
        acao: 'LOGIN_FALHA',
        entidade: 'usuario',
        entidadeId: 'u1',
        dadosDepois: { email: usuario.email, motivo: 'senha_incorreta', userAgent: undefined },
      },
    );
  });

  it('registra e-mail sem conta como LOGIN_FALHA com o e-mail tentado', async () => {
    const { auditoria, service } = await montar();

    await expect(
      service.login({ email: 'ninguem@x.com', senha: SENHA }, { ip: '200.1.2.3' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(auditoria.registrarAcesso).toHaveBeenCalledWith(
      { ip: '200.1.2.3' },
      expect.objectContaining({
        acao: 'LOGIN_FALHA',
        entidadeId: 'ninguem@x.com',
        dadosDepois: expect.objectContaining({ motivo: 'usuario_inexistente' }),
      }),
    );
  });

  it('recusa e-mail sem conta com a mesma mensagem da senha errada', async () => {
    const { service } = await montar();

    await expect(service.login({ email: 'ninguem@x.com', senha: SENHA })).rejects.toThrow(
      'E-mail ou senha inválidos',
    );
  });
});

describe('AuthService.refresh', () => {
  it('troca um refresh token válido por um par novo', async () => {
    const { jwt, service } = await montar();
    const refreshToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES },
      { secret: REFRESH },
    );

    const tokens = await service.refresh({ refreshToken });

    await expect(jwt.verifyAsync(tokens.accessToken, { secret: ACCESS })).resolves.toMatchObject({
      sub: 'u1',
    });
    await expect(jwt.verifyAsync(tokens.refreshToken, { secret: REFRESH })).resolves.toMatchObject({
      sub: 'u1',
    });
  });

  it('renova a instituição do usuário no token novo (escopo ABAC)', async () => {
    const { jwt, service } = await montar();
    const refreshToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES, instituicao: 'antiga' },
      { secret: REFRESH },
    );

    const tokens = await service.refresh({ refreshToken });

    await expect(jwt.verifyAsync(tokens.accessToken, { secret: ACCESS })).resolves.toMatchObject({
      instituicao: 'SES-MA',
    });
  });

  it('recusa um access token no lugar do refresh token', async () => {
    const { jwt, service } = await montar();
    const accessToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES },
      { secret: ACCESS },
    );

    await expect(service.refresh({ refreshToken: accessToken })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('recusa um refresh token assinado com outro algoritmo (HS512)', async () => {
    const { jwt, service } = await montar();
    const refreshToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES },
      { secret: REFRESH, algorithm: 'HS512' },
    );

    await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('recusa um token malformado', async () => {
    const { service } = await montar();

    await expect(service.refresh({ refreshToken: 'nao-e-um-jwt' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('recusa o refresh de um usuário que não existe mais', async () => {
    const { jwt, service } = await montar();
    const refreshToken = await jwt.signAsync(
      { sub: 'removido', perfil: Perfil.COORDENACAO_SES },
      { secret: REFRESH },
    );

    await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

const statusDe = async (promessa: Promise<unknown>) => {
  const erro = await promessa.catch((e: unknown) => e);
  expect(erro).toBeInstanceOf(HttpException);
  return {
    status: (erro as HttpException).getStatus(),
    corpo: (erro as HttpException).getResponse(),
  };
};

const AUTOR = { id: 'u1', perfil: Perfil.COORDENACAO_SES, ip: '200.1.2.3' };

describe('AuthService: conta desativada (RF-24)', () => {
  it('login com a senha certa responde 403 usuario_inativo e registra LOGIN_FALHA', async () => {
    const { usuario, auditoria, service } = await montar({ ativo: false });

    const { status, corpo } = await statusDe(
      service.login({ email: usuario.email, senha: SENHA }, { ip: '200.1.2.3' }),
    );

    expect(status).toBe(403);
    expect(corpo).toMatchObject({ erro: 'usuario_inativo' });
    expect(auditoria.registrarAcesso).toHaveBeenCalledExactlyOnceWith(
      { ip: '200.1.2.3' },
      expect.objectContaining({
        acao: 'LOGIN_FALHA',
        dadosDepois: expect.objectContaining({ motivo: 'usuario_inativo' }),
      }),
    );
  });

  it('com a senha errada, a conta desativada não se revela: 401 genérico', async () => {
    const { usuario, service } = await montar({ ativo: false });

    await expect(service.login({ email: usuario.email, senha: 'errada' })).rejects.toThrow(
      'E-mail ou senha inválidos',
    );
  });

  it('refresh de conta desativada responde 401 (sessão encerrada)', async () => {
    const { jwt, service } = await montar({ ativo: false });
    const refreshToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES },
      { secret: REFRESH },
    );

    await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('AuthService: primeiro acesso', () => {
  it.each([
    [
      'senha provisória',
      { senhaTemporaria: true },
      { senhaTemporaria: true, termoPendente: false },
    ],
    ['termo nunca aceito', { termoVersao: null }, { senhaTemporaria: false, termoPendente: true }],
    [
      'termo de versão antiga',
      { termoVersao: '2000-01-01' },
      { senhaTemporaria: false, termoPendente: true },
    ],
  ])('%s: o login avisa a tela e marca o token', async (_caso, extra, esperado) => {
    const { usuario, jwt, service } = await montar(extra);

    const resposta = await service.login({ email: usuario.email, senha: SENHA });

    expect(resposta.usuario).toMatchObject(esperado);
    const payload = await jwt.verifyAsync<TokenPayload>(resposta.accessToken, { secret: ACCESS });
    expect(payload.primeiroAcesso).toBe(true);
  });

  it('o refresh recalcula o primeiro acesso pelo banco', async () => {
    const { jwt, service } = await montar({ senhaTemporaria: true });
    const refreshToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES, primeiroAcesso: false },
      { secret: REFRESH },
    );

    const tokens = await service.refresh({ refreshToken });

    const payload = await jwt.verifyAsync<TokenPayload>(tokens.accessToken, { secret: ACCESS });
    expect(payload.primeiroAcesso).toBe(true);
  });

  it('termoUso devolve a versão vigente', async () => {
    const { service } = await montar();
    expect(service.termoUso()).toEqual({ versao: TERMO_USO_VERSAO });
  });
});

describe('AuthService.trocarSenha', () => {
  it('grava o hash novo, tira a senha provisória, audita sem a senha e devolve sessão nova', async () => {
    const { usuario, jwt, auditoria, service } = await montar({ senhaTemporaria: true });

    const resposta = await service.trocarSenha(
      { senhaAtual: SENHA, novaSenha: 'Nova@Senha2027' },
      AUTOR,
      { ip: '200.1.2.3', userAgent: 'UA' },
    );

    expect(usuario.senhaTemporaria).toBe(false);
    await expect(verify(usuario.senhaHash, 'Nova@Senha2027')).resolves.toBe(true);
    expect(resposta.usuario).toMatchObject({ senhaTemporaria: false, termoPendente: false });
    const payload = await jwt.verifyAsync<TokenPayload>(resposta.accessToken, { secret: ACCESS });
    expect(payload.primeiroAcesso).toBe(false);

    expect(auditoria.registrar).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: 'u1', ip: '200.1.2.3' },
      {
        acao: 'TROCA_SENHA',
        entidade: 'usuario',
        entidadeId: 'u1',
        dadosAntes: { senhaTemporaria: true },
        dadosDepois: { senhaTemporaria: false, userAgent: 'UA' },
      },
    );
    expect(JSON.stringify(auditoria.registrar.mock.calls)).not.toMatch(/Nova@Senha2027|argon2/);
  });

  it('senha atual errada: 400 senha_atual_incorreta (não 401, que derrubaria a sessão no front)', async () => {
    const { prisma, service } = await montar();

    const { status, corpo } = await statusDe(
      service.trocarSenha({ senhaAtual: 'errada', novaSenha: 'Nova@Senha2027' }, AUTOR),
    );

    expect(status).toBe(400);
    expect(corpo).toMatchObject({ erro: 'senha_atual_incorreta' });
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('nova senha igual à atual: 400 senha_repetida', async () => {
    const { service } = await montar();

    await expect(
      service.trocarSenha({ senhaAtual: SENHA, novaSenha: SENHA }, AUTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('conta desativada com token ainda válido: 403 usuario_inativo', async () => {
    const { service } = await montar({ ativo: false });

    const { status } = await statusDe(
      service.trocarSenha({ senhaAtual: SENHA, novaSenha: 'Nova@Senha2027' }, AUTOR),
    );

    expect(status).toBe(403);
  });
});

describe('AuthService.aceitarTermo', () => {
  it('grava versão e data no usuário e na auditoria, com IP e navegador', async () => {
    const { usuario, jwt, auditoria, service } = await montar({
      termoVersao: null,
      termoAceitoEm: null,
    });

    const resposta = await service.aceitarTermo({ versao: TERMO_USO_VERSAO }, AUTOR, {
      ip: '200.1.2.3',
      userAgent: 'UA',
    });

    expect(usuario.termoVersao).toBe(TERMO_USO_VERSAO);
    expect(usuario.termoAceitoEm).toBeInstanceOf(Date);
    expect(resposta.usuario).toMatchObject({ termoPendente: false });
    const payload = await jwt.verifyAsync<TokenPayload>(resposta.accessToken, { secret: ACCESS });
    expect(payload.primeiroAcesso).toBe(false);
    expect(auditoria.registrar).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: 'u1', ip: '200.1.2.3' },
      {
        acao: 'ACEITE_TERMO',
        entidade: 'usuario',
        entidadeId: 'u1',
        dadosAntes: { termoVersao: null, termoAceitoEm: null },
        dadosDepois: {
          termoVersao: TERMO_USO_VERSAO,
          termoAceitoEm: usuario.termoAceitoEm,
          userAgent: 'UA',
        },
      },
    );
  });

  it('versão diferente da vigente: 409 termo_desatualizado, nada gravado', async () => {
    const { prisma, service } = await montar({ termoVersao: null });

    const { status, corpo } = await statusDe(service.aceitarTermo({ versao: '2000-01-01' }, AUTOR));

    expect(status).toBe(409);
    expect(corpo).toMatchObject({ erro: 'termo_desatualizado' });
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('aceitar o termo com a senha ainda provisória mantém o primeiro acesso pendente', async () => {
    const { jwt, service } = await montar({ termoVersao: null, senhaTemporaria: true });

    const resposta = await service.aceitarTermo({ versao: TERMO_USO_VERSAO }, AUTOR);

    const payload = await jwt.verifyAsync<TokenPayload>(resposta.accessToken, { secret: ACCESS });
    expect(payload.primeiroAcesso).toBe(true);
  });
});
