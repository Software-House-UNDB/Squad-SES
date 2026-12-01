import { BadRequestException, HttpException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { randomUUID } from 'node:crypto';
import { Perfil } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { TokenPayload } from './auth.types.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';
import { AuthService } from './auth.service.js';
import { TOLERANCIA_ROTACAO_MS } from './sessoes.js';
import { TERMO_USO_VERSAO } from './termo-uso.js';

const ACCESS = 'segredo-access-teste';
const REFRESH = 'segredo-refresh-teste';
const SENHA = 'Senha@2026';

type UsuarioFalso = Record<string, unknown> & { id: string; email: string; senhaHash: string };

type LinhaRefresh = {
  jti: string;
  usuarioId: string;
  expiraEm: Date;
  revogadoEm: Date | null;
  motivoRevogacao: string | null;
};
type FiltroRefresh = {
  jti?: string;
  usuarioId?: string;
  revogadoEm?: null;
  expiraEm?: { gt?: Date; lt?: Date };
};

const confere = (linha: LinhaRefresh, filtro: FiltroRefresh) =>
  (filtro.jti === undefined || linha.jti === filtro.jti) &&
  (filtro.usuarioId === undefined || linha.usuarioId === filtro.usuarioId) &&
  (!('revogadoEm' in filtro) || linha.revogadoEm === null) &&
  (!filtro.expiraEm?.gt || linha.expiraEm > filtro.expiraEm.gt) &&
  (!filtro.expiraEm?.lt || linha.expiraEm < filtro.expiraEm.lt);

// Tabela refresh_tokens falsa, com os filtros que o AuthService usa.
function tabelaRefresh() {
  const linhas = new Map<string, LinhaRefresh>();
  const filtradas = (where: FiltroRefresh) => [...linhas.values()].filter((l) => confere(l, where));
  return {
    linhas,
    refreshToken: {
      create: vi.fn(({ data }: { data: Omit<LinhaRefresh, 'revogadoEm' | 'motivoRevogacao'> }) => {
        const linha = { revogadoEm: null, motivoRevogacao: null, ...data };
        linhas.set(linha.jti, linha);
        return Promise.resolve(linha);
      }),
      updateMany: vi.fn(
        ({ where, data }: { where: FiltroRefresh; data: Partial<LinhaRefresh> }) => {
          const alvo = filtradas(where);
          for (const linha of alvo) Object.assign(linha, data);
          return Promise.resolve({ count: alvo.length });
        },
      ),
      findUnique: vi.fn(({ where }: { where: { jti: string } }) =>
        Promise.resolve(linhas.get(where.jti) ?? null),
      ),
      deleteMany: vi.fn(({ where }: { where: FiltroRefresh }) => {
        const alvo = filtradas(where);
        for (const linha of alvo) linhas.delete(linha.jti);
        return Promise.resolve({ count: alvo.length });
      }),
    },
  };
}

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
  const { linhas, refreshToken } = tabelaRefresh();
  // Banco falso: só conhece a Ana, por e-mail ou por id.
  const prisma = {
    refreshToken,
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
  // Refresh com linha no banco, como se emitido por uma versão com o #33.
  const emitirRefresh = async (payload: TokenPayload, opcoes: { algorithm?: 'HS512' } = {}) => {
    const jti = randomUUID();
    linhas.set(jti, {
      jti,
      usuarioId: payload.sub,
      expiraEm: new Date(Date.now() + 7 * 86_400_000),
      revogadoEm: null,
      motivoRevogacao: null,
    });
    return jwt.signAsync(payload, { secret: REFRESH, expiresIn: '7d', jwtid: jti, ...opcoes });
  };
  return {
    usuario,
    jwt,
    prisma,
    auditoria,
    linhas,
    emitirRefresh,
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
    const { jwt, service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });

    const tokens = await service.refresh({ refreshToken });

    await expect(jwt.verifyAsync(tokens.accessToken, { secret: ACCESS })).resolves.toMatchObject({
      sub: 'u1',
    });
    await expect(jwt.verifyAsync(tokens.refreshToken, { secret: REFRESH })).resolves.toMatchObject({
      sub: 'u1',
    });
  });

  it('renova a instituição do usuário no token novo (escopo ABAC)', async () => {
    const { jwt, service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh({
      sub: 'u1',
      perfil: Perfil.COORDENACAO_SES,
      instituicao: 'antiga',
    });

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
    const { service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES },
      { algorithm: 'HS512' },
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
    const { service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh({ sub: 'removido', perfil: Perfil.COORDENACAO_SES });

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
    const { service, emitirRefresh } = await montar({ ativo: false });
    const refreshToken = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });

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
    const { jwt, service, emitirRefresh } = await montar({ senhaTemporaria: true });
    const refreshToken = await emitirRefresh({
      sub: 'u1',
      perfil: Perfil.COORDENACAO_SES,
      primeiroAcesso: false,
    });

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

describe('AuthService: refresh registrado no banco (#33)', () => {
  const doJwt = (jwt: JwtService, token: string) =>
    jwt.verifyAsync<TokenPayload & { exp: number }>(token, { secret: REFRESH });

  it('o login registra o jti do refresh com a mesma validade do JWT', async () => {
    const { usuario, jwt, linhas, service } = await montar();

    const { refreshToken } = await service.login({ email: usuario.email, senha: SENHA });

    const payload = await doJwt(jwt, refreshToken);
    expect(linhas.get(payload.jti!)).toMatchObject({
      usuarioId: 'u1',
      expiraEm: new Date(payload.exp * 1000),
      revogadoEm: null,
    });
  });

  it('o access token não leva jti', async () => {
    const { usuario, jwt, service } = await montar();

    const { accessToken } = await service.login({ email: usuario.email, senha: SENHA });

    const payload = await jwt.verifyAsync<TokenPayload>(accessToken, { secret: ACCESS });
    expect(payload.jti).toBeUndefined();
  });

  it('o login apaga os refresh vencidos da pessoa', async () => {
    const { usuario, linhas, service } = await montar();
    linhas.set('vencido', {
      jti: 'vencido',
      usuarioId: 'u1',
      expiraEm: new Date(Date.now() - 1000),
      revogadoEm: null,
      motivoRevogacao: null,
    });

    await service.login({ email: usuario.email, senha: SENHA });

    expect(linhas.has('vencido')).toBe(false);
  });

  it('rotação: o refresh usado é revogado e o novo é registrado', async () => {
    const { jwt, linhas, service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });
    const { jti: antigo } = await doJwt(jwt, refreshToken);

    const tokens = await service.refresh({ refreshToken });

    expect(linhas.get(antigo!)).toMatchObject({ motivoRevogacao: 'rotacao' });
    const { jti: novo } = await doJwt(jwt, tokens.refreshToken);
    expect(novo).not.toBe(antigo);
    expect(linhas.get(novo!)).toMatchObject({ usuarioId: 'u1', revogadoEm: null });
  });

  it('refresh emitido antes da tabela (sem jti): 401', async () => {
    const { jwt, service } = await montar();
    const refreshToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES },
      { secret: REFRESH },
    );

    await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refresh com jti que o banco não conhece: 401', async () => {
    const { jwt, service } = await montar();
    const refreshToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES },
      { secret: REFRESH, jwtid: randomUUID() },
    );

    await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('o mesmo refresh logo depois da troca (duas abas): 401 sem derrubar a sessão nova', async () => {
    const { linhas, auditoria, service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });
    await service.refresh({ refreshToken });

    await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(UnauthorizedException);

    const ativas = [...linhas.values()].filter((l) => l.revogadoEm === null);
    expect(ativas).toHaveLength(1);
    expect(auditoria.registrarAcesso).not.toHaveBeenCalled();
  });

  it('refresh trocado que volta depois da tolerância: derruba todas as sessões e audita', async () => {
    const { jwt, linhas, auditoria, service, emitirRefresh } = await montar();
    const roubado = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });
    const outroAparelho = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });
    await service.refresh({ refreshToken: roubado });
    const { jti } = await doJwt(jwt, roubado);
    const trocadoEm = new Date(Date.now() - TOLERANCIA_ROTACAO_MS - 1000);
    linhas.get(jti!)!.revogadoEm = trocadoEm;

    await expect(
      service.refresh({ refreshToken: roubado }, { ip: '200.9.9.9', userAgent: 'UA' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect([...linhas.values()].filter((l) => l.revogadoEm === null)).toEqual([]);
    expect(linhas.get((await doJwt(jwt, outroAparelho)).jti!)).toMatchObject({
      motivoRevogacao: 'reuso',
    });
    expect(auditoria.registrarAcesso).toHaveBeenCalledExactlyOnceWith(
      { id: 'u1', ip: '200.9.9.9' },
      {
        acao: 'REFRESH_REUTILIZADO',
        entidade: 'usuario',
        entidadeId: 'u1',
        dadosDepois: { jti, trocadoEm, sessoesEncerradas: 2, userAgent: 'UA' },
      },
    );
    await expect(service.refresh({ refreshToken: outroAparelho })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('refresh de sessão encerrada no logout: 401, sem tratar como reuso', async () => {
    const { linhas, auditoria, service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });
    const outra = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });
    await service.logout({ refreshToken });
    auditoria.registrarAcesso.mockClear();

    await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(UnauthorizedException);

    expect(auditoria.registrarAcesso).not.toHaveBeenCalled();
    await expect(service.refresh({ refreshToken: outra })).resolves.toBeTruthy();
    expect(linhas.size).toBe(3);
  });
});

describe('AuthService.logout', () => {
  it('revoga só o refresh da sessão e audita com IP e navegador', async () => {
    const { jwt, linhas, auditoria, service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });
    const outra = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });

    await expect(
      service.logout({ refreshToken }, { ip: '200.1.2.3', userAgent: 'UA' }),
    ).resolves.toBeUndefined();

    const { jti } = await jwt.verifyAsync<TokenPayload>(refreshToken, { secret: REFRESH });
    expect(linhas.get(jti!)).toMatchObject({ motivoRevogacao: 'logout' });
    const { jti: jtiOutra } = await jwt.verifyAsync<TokenPayload>(outra, { secret: REFRESH });
    expect(linhas.get(jtiOutra!)?.revogadoEm).toBeNull();
    expect(auditoria.registrarAcesso).toHaveBeenCalledExactlyOnceWith(
      { id: 'u1', ip: '200.1.2.3' },
      { acao: 'LOGOUT', entidade: 'usuario', entidadeId: 'u1', dadosDepois: { userAgent: 'UA' } },
    );
  });

  it('repetir o logout não audita de novo', async () => {
    const { auditoria, service, emitirRefresh } = await montar();
    const refreshToken = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });

    await service.logout({ refreshToken });
    await service.logout({ refreshToken });

    expect(auditoria.registrarAcesso).toHaveBeenCalledTimes(1);
  });

  it('refresh vencido ainda encerra a sessão', async () => {
    const { jwt, linhas, service } = await montar();
    const jti = randomUUID();
    linhas.set(jti, {
      jti,
      usuarioId: 'u1',
      expiraEm: new Date(Date.now() + 60_000),
      revogadoEm: null,
      motivoRevogacao: null,
    });
    const refreshToken = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.COORDENACAO_SES, exp: Math.floor(Date.now() / 1000) - 10 },
      { secret: REFRESH, jwtid: jti },
    );

    await service.logout({ refreshToken });

    expect(linhas.get(jti)).toMatchObject({ motivoRevogacao: 'logout' });
  });

  it.each([
    ['malformado', 'nao-e-um-jwt'],
    ['assinado com outro segredo', 'outro'],
  ])('token %s: termina sem erro e sem mexer no banco', async (_caso, tipo) => {
    const { jwt, prisma, auditoria, service } = await montar();
    const refreshToken =
      tipo === 'outro'
        ? await jwt.signAsync({ sub: 'u1' }, { secret: 'outro-segredo', jwtid: randomUUID() })
        : tipo;

    await expect(service.logout({ refreshToken })).resolves.toBeUndefined();

    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(auditoria.registrarAcesso).not.toHaveBeenCalled();
  });
});

describe('AuthService.trocarSenha encerra as outras sessões (#33)', () => {
  it('revoga os refresh abertos e devolve um par novo que funciona', async () => {
    const { linhas, service, emitirRefresh } = await montar();
    const antiga = await emitirRefresh({ sub: 'u1', perfil: Perfil.COORDENACAO_SES });

    const resposta = await service.trocarSenha(
      { senhaAtual: SENHA, novaSenha: 'Nova@Senha2027' },
      AUTOR,
    );

    const motivos = [...linhas.values()].map((l) => l.motivoRevogacao);
    expect(motivos).toEqual(['troca_senha', null]);
    await expect(service.refresh({ refreshToken: antiga })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.refresh({ refreshToken: resposta.refreshToken })).resolves.toBeTruthy();
  });
});
