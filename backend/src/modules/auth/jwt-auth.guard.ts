import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { TokenPayload } from './auth.types.js';
import { LIBERADO_NO_PRIMEIRO_ACESSO, primeiroAcessoPendente } from './primeiro-acesso.js';

// Protege as rotas: só passa quem envia "Authorization: Bearer <accessToken>" válido.
// Preenche requisicao.usuario, que o @UsuarioAtual() lê nos controllers.
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly secret: string;
  private readonly exigirPrimeiroAcesso: boolean;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService,
    private readonly reflector: Reflector,
  ) {
    this.secret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
    // Desligado por padrão até a tela de primeiro acesso (Figma #16) estar no ar:
    // as contas existentes ainda não aceitaram o termo e ficariam presas.
    this.exigirPrimeiroAcesso = config.get<string>('EXIGIR_PRIMEIRO_ACESSO') === 'true';
  }

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const requisicao = contexto.switchToHttp().getRequest();
    const [tipo, token] = (requisicao.headers.authorization ?? '').split(' ');
    if (tipo !== 'Bearer' || !token) {
      throw new UnauthorizedException('Token de acesso ausente');
    }

    const payload = await this.jwt
      .verifyAsync<TokenPayload>(token, { secret: this.secret, algorithms: ['HS256'] })
      .catch(() => {
        throw new UnauthorizedException('Token de acesso inválido ou expirado');
      });

    if (
      this.exigirPrimeiroAcesso &&
      payload.primeiroAcesso &&
      !this.reflector.getAllAndOverride<boolean>(LIBERADO_NO_PRIMEIRO_ACESSO, [
        contexto.getHandler(),
        contexto.getClass(),
      ])
    ) {
      throw primeiroAcessoPendente();
    }

    requisicao.usuario = {
      id: payload.sub,
      perfil: payload.perfil,
      instituicao: payload.instituicao ?? null,
    };
    return true;
  }
}
