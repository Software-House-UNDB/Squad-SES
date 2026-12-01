import { type ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerRequest,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { TokenPayload } from './auth.types.js';
import { normalizarEmail } from './dto/login.dto.js';

// Limite de tentativas (#34), só no login e no refresh: não há guard global.
// A contagem fica em memória, o que vale enquanto a API tiver uma instância só.
//
// A chave nunca é só o IP: atrás do proxy do Render o req.ip pode ser o IP interno
// (TRUST_PROXY_HOPS ainda não validado), e todos os usuários dividiriam o mesmo balde.

const LOGIN_PADRAO = 5;
const REFRESH_PADRAO = 20;

// Janela de contagem e também duração do bloqueio. O `limit` daqui é substituído
// pelo de cada guard.
export const OPCOES_DO_LIMITE = [{ ttl: 60_000, limit: LOGIN_PADRAO }];

// Vazio usa o padrão; valor que não seja inteiro maior que zero derruba a subida.
function lerLimite(config: ConfigService, nome: string, padrao: number): number {
  const texto = config.get<string>(nome)?.trim();
  if (!texto) return padrao;
  if (!/^[1-9]\d*$/.test(texto)) {
    throw new Error(`${nome} inválido: "${texto}" (use um inteiro maior que zero)`);
  }
  return Number(texto);
}

function muitasTentativas() {
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      error: 'Too Many Requests',
      message: 'Muitas tentativas. Aguarde um minuto e tente de novo.',
      erro: 'muitas_tentativas',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

// Guards rodam antes do ValidationPipe: o corpo aqui é o que o cliente mandou, sem
// transformação. E-mail ausente ou que não é texto vira vazio (o DTO recusa depois).
function emailDoCorpo(requisicao: Record<string, any>): string {
  const email = normalizarEmail(requisicao.body?.email);
  return typeof email === 'string' ? email.slice(0, 254) : '';
}

// Chave: IP + e-mail.
@Injectable()
export class LimiteLoginGuard extends ThrottlerGuard {
  private readonly limite: number;
  // Chave bloqueada -> fim do bloqueio, para auditar uma vez por janela.
  private readonly bloqueiosAuditados = new Map<string, number>();

  constructor(
    @InjectThrottlerOptions() opcoes: ThrottlerModuleOptions,
    @InjectThrottlerStorage() armazenamento: ThrottlerStorage,
    reflector: Reflector,
    config: ConfigService,
    private readonly auditoria: AuditoriaService,
  ) {
    super(opcoes, armazenamento, reflector);
    this.limite = lerLimite(config, 'LOGIN_LIMITE_POR_MINUTO', LOGIN_PADRAO);
  }

  protected override handleRequest(pedido: ThrottlerRequest) {
    return super.handleRequest({ ...pedido, limit: this.limite });
  }

  protected override async getTracker(requisicao: Record<string, any>) {
    return `${await super.getTracker(requisicao)}|${emailDoCorpo(requisicao)}`;
  }

  protected override async throwThrottlingException(
    contexto: ExecutionContext,
    { key, timeToBlockExpire }: ThrottlerLimitDetail,
  ): Promise<void> {
    const agora = Date.now();
    if ((this.bloqueiosAuditados.get(key) ?? 0) <= agora) {
      for (const [chave, fim] of this.bloqueiosAuditados) {
        if (fim <= agora) this.bloqueiosAuditados.delete(chave);
      }
      // Marca antes do await: tentativas simultâneas não gravam duas linhas.
      this.bloqueiosAuditados.set(key, agora + timeToBlockExpire * 1000);

      const requisicao = contexto.switchToHttp().getRequest();
      const email = emailDoCorpo(requisicao);
      // Sem consultar o usuário: o bloqueio existe para poupar CPU e banco.
      await this.auditoria.registrarAcesso(
        { ip: requisicao.ip },
        {
          acao: 'LOGIN_BLOQUEADO',
          entidade: 'usuario',
          entidadeId: email || 'sem_email',
          dadosDepois: { email, userAgent: requisicao.headers['user-agent'] },
        },
      );
    }
    throw muitasTentativas();
  }
}

// Chave: IP + usuário do refresh token. Sem token com assinatura válida, só o IP.
@Injectable()
export class LimiteRefreshGuard extends ThrottlerGuard {
  private readonly limite: number;
  private readonly secret: string;

  constructor(
    @InjectThrottlerOptions() opcoes: ThrottlerModuleOptions,
    @InjectThrottlerStorage() armazenamento: ThrottlerStorage,
    reflector: Reflector,
    config: ConfigService,
    private readonly jwt: JwtService,
  ) {
    super(opcoes, armazenamento, reflector);
    this.limite = lerLimite(config, 'REFRESH_LIMITE_POR_MINUTO', REFRESH_PADRAO);
    this.secret = config.getOrThrow<string>('JWT_REFRESH_SECRET');
  }

  protected override handleRequest(pedido: ThrottlerRequest) {
    return super.handleRequest({ ...pedido, limit: this.limite });
  }

  protected override async getTracker(requisicao: Record<string, any>) {
    const ip = await super.getTracker(requisicao);
    const usuario = await this.usuarioDoToken(requisicao.body?.refreshToken);
    return usuario ? `${ip}|${usuario}` : ip;
  }

  protected override async throwThrottlingException(): Promise<void> {
    throw muitasTentativas();
  }

  // A assinatura é conferida para ninguém gastar o limite de outra pessoa com um `sub`
  // inventado. A validade não: aqui o token só escolhe o balde, quem autoriza é o
  // AuthService, e quem tem o token vencido deve receber o 401 dele, não um 429 alheio.
  private async usuarioDoToken(token: unknown): Promise<string | undefined> {
    if (typeof token !== 'string') return undefined;
    return this.jwt
      .verifyAsync<TokenPayload>(token, {
        secret: this.secret,
        algorithms: ['HS256'],
        ignoreExpiration: true,
      })
      .then(
        (payload) => payload.sub,
        () => undefined,
      );
  }
}
