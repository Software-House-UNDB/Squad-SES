import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Perfil } from '../../generated/prisma/enums.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { LiberadoNoPrimeiroAcesso } from './primeiro-acesso.js';

const ACCESS = 'segredo-access-teste';
const jwt = new JwtService();
const reflector = new Reflector();
const guard = new JwtAuthGuard(jwt, new ConfigService({ JWT_ACCESS_SECRET: ACCESS }), reflector);

class Rotas {
  comum() {}
  @LiberadoNoPrimeiroAcesso()
  primeiroAcesso() {}
}

// Requisição falsa, só com o cabeçalho Authorization.
function contexto(authorization?: string, handler: () => void = Rotas.prototype.comum) {
  const requisicao: { headers: Record<string, string>; usuario?: unknown } = {
    headers: authorization ? { authorization } : {},
  };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => requisicao }),
    getHandler: () => handler,
    getClass: () => Rotas,
  } as unknown as ExecutionContext;
  return { requisicao, ctx };
}

const PAYLOAD = { sub: 'u1', perfil: Perfil.REPRESENTANTE_UNDB, instituicao: 'UNDB' };

describe('JwtAuthGuard', () => {
  it('libera token válido e preenche requisicao.usuario', async () => {
    const token = await jwt.signAsync(PAYLOAD, { secret: ACCESS });
    const { requisicao, ctx } = contexto(`Bearer ${token}`);

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(requisicao.usuario).toEqual({
      id: 'u1',
      perfil: Perfil.REPRESENTANTE_UNDB,
      instituicao: 'UNDB',
    });
  });

  it('token antigo, sem instituição, vira instituição nula (falha fechada)', async () => {
    const token = await jwt.signAsync(
      { sub: 'u1', perfil: Perfil.REPRESENTANTE_UNDB },
      { secret: ACCESS },
    );
    const { requisicao, ctx } = contexto(`Bearer ${token}`);

    await guard.canActivate(ctx);
    expect(requisicao.usuario).toMatchObject({ instituicao: null });
  });

  it.each([undefined, 'Basic abc', 'Bearer'])('recusa cabeçalho %j', async (cabecalho) => {
    await expect(guard.canActivate(contexto(cabecalho).ctx)).rejects.toThrow(
      'Token de acesso ausente',
    );
  });

  it('recusa token assinado com outro segredo (ex.: refresh token)', async () => {
    const token = await jwt.signAsync(PAYLOAD, { secret: 'outro-segredo' });

    await expect(guard.canActivate(contexto(`Bearer ${token}`).ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each(['HS384', 'HS512'] as const)(
    'recusa token assinado com %s, mesmo com o segredo certo',
    async (algorithm) => {
      const token = await jwt.signAsync(PAYLOAD, { secret: ACCESS, algorithm });

      await expect(guard.canActivate(contexto(`Bearer ${token}`).ctx)).rejects.toThrow(
        'Token de acesso inválido ou expirado',
      );
    },
  );

  it('recusa token sem assinatura (alg none)', async () => {
    const parte = (dados: object) => Buffer.from(JSON.stringify(dados)).toString('base64url');
    const token = `${parte({ alg: 'none', typ: 'JWT' })}.${parte(PAYLOAD)}.`;

    await expect(guard.canActivate(contexto(`Bearer ${token}`).ctx)).rejects.toThrow(
      'Token de acesso inválido ou expirado',
    );
  });

  it('recusa token vencido', async () => {
    const vencido = Math.floor(Date.now() / 1000) - 60;
    const token = await jwt.signAsync({ ...PAYLOAD, exp: vencido }, { secret: ACCESS });

    await expect(guard.canActivate(contexto(`Bearer ${token}`).ctx)).rejects.toThrow(
      'Token de acesso inválido ou expirado',
    );
  });
});

describe('JwtAuthGuard: primeiro acesso pendente', () => {
  const exigindo = new JwtAuthGuard(
    jwt,
    new ConfigService({ JWT_ACCESS_SECRET: ACCESS, EXIGIR_PRIMEIRO_ACESSO: 'true' }),
    reflector,
  );
  const tokenPendente = () =>
    jwt.signAsync({ ...PAYLOAD, primeiroAcesso: true }, { secret: ACCESS });

  it('com EXIGIR_PRIMEIRO_ACESSO=true, barra as rotas comuns com 403 primeiro_acesso_pendente', async () => {
    const erro = await exigindo
      .canActivate(contexto(`Bearer ${await tokenPendente()}`).ctx)
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ForbiddenException);
    expect((erro as ForbiddenException).getResponse()).toMatchObject({
      erro: 'primeiro_acesso_pendente',
    });
  });

  it('libera as rotas @LiberadoNoPrimeiroAcesso (trocar senha, aceitar termo)', async () => {
    const { ctx } = contexto(`Bearer ${await tokenPendente()}`, Rotas.prototype.primeiroAcesso);
    await expect(exigindo.canActivate(ctx)).resolves.toBe(true);
  });

  it('token sem a marca (já concluiu, ou emitido antes desta mudança) passa', async () => {
    const token = await jwt.signAsync(PAYLOAD, { secret: ACCESS });
    await expect(exigindo.canActivate(contexto(`Bearer ${token}`).ctx)).resolves.toBe(true);
  });

  it('sem a variável (padrão), não bloqueia: só avisa a tela pelo login', async () => {
    await expect(guard.canActivate(contexto(`Bearer ${await tokenPendente()}`).ctx)).resolves.toBe(
      true,
    );
  });
});
