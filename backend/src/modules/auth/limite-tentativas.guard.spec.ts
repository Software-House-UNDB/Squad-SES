import { ConfigModule, ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { configurarApp } from '../../app.config.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OPCOES_DO_LIMITE } from './limite-tentativas.guard.js';

// Limite de tentativas (#34) pela HTTP, com o controller, o ValidationPipe e o
// armazenamento do throttler de verdade; AuthService e auditoria são falsos.
const REFRESH = 'segredo-refresh-teste-bem-longo';

const auth = {
  login: vi.fn().mockResolvedValue({}),
  refresh: vi.fn().mockResolvedValue({}),
  termoUso: vi.fn().mockReturnValue({ versao: 'x' }),
};
const auditoria = { registrarAcesso: vi.fn() };
const jwt = new JwtService();

let app: NestExpressApplication | undefined;

async function subir(env: Record<string, string> = {}) {
  const modulo = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      JwtModule.register({ global: true }),
      ThrottlerModule.forRoot(OPCOES_DO_LIMITE),
    ],
    controllers: [AuthController],
    providers: [
      { provide: AuthService, useValue: auth },
      { provide: AuditoriaService, useValue: auditoria },
    ],
  })
    .overrideProvider(ConfigService)
    .useValue(
      new ConfigService({
        JWT_ACCESS_SECRET: 'segredo-access-teste-bem-longo',
        JWT_REFRESH_SECRET: REFRESH,
        ...env,
      }),
    )
    .compile();
  app = modulo.createNestApplication<NestExpressApplication>();
  configurarApp(app);
  await app.init();
}

const http = () => request(app!.getHttpServer());

const login = (email: string, ip = '203.0.113.1') =>
  http().post('/auth/login').set('X-Forwarded-For', ip).send({ email, senha: 'qualquer' });

const refresh = (refreshToken: string) => http().post('/auth/refresh').send({ refreshToken });

const token = (sub: string, secret = REFRESH, extra: object = {}) =>
  jwt.signAsync({ sub, ...extra }, { secret });

async function repetir(vezes: number, chamada: () => request.Test, status = 200) {
  for (let i = 0; i < vezes; i++) await chamada().expect(status);
}

beforeEach(() => {
  vi.clearAllMocks();
  // Só o relógio: o supertest continua com os timers reais.
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(async () => {
  vi.useRealTimers();
  // Fica sem app quando a subida falha de propósito.
  await app?.close();
  app = undefined;
});

describe('limite de tentativas no login', () => {
  beforeEach(() => subir());

  it('a 6ª tentativa responde 429 muitas_tentativas com Retry-After, sem chegar ao service', async () => {
    await repetir(5, () => login('ana@ses.ma.gov.br'));

    const bloqueada = await login('ana@ses.ma.gov.br').expect(429);

    expect(bloqueada.body).toEqual({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Muitas tentativas. Aguarde um minuto e tente de novo.',
      erro: 'muitas_tentativas',
    });
    expect(bloqueada.headers['retry-after']).toBe('60');
    expect(auth.login).toHaveBeenCalledTimes(5);
  });

  it('grava uma auditoria LOGIN_BLOQUEADO por janela, não uma por tentativa', async () => {
    await repetir(5, () => login('ana@ses.ma.gov.br'));
    expect(auditoria.registrarAcesso).not.toHaveBeenCalled();

    await repetir(4, () => login('ana@ses.ma.gov.br').set('User-Agent', 'robo'), 429);

    expect(auditoria.registrarAcesso).toHaveBeenCalledTimes(1);
    expect(auditoria.registrarAcesso).toHaveBeenCalledWith(
      { ip: '203.0.113.1' },
      {
        acao: 'LOGIN_BLOQUEADO',
        entidade: 'usuario',
        entidadeId: 'ana@ses.ma.gov.br',
        dadosDepois: { email: 'ana@ses.ma.gov.br', userAgent: 'robo' },
      },
    );
  });

  it('maiúsculas e espaços no e-mail não abrem um balde novo', async () => {
    await repetir(3, () => login('ana@ses.ma.gov.br'));
    await repetir(2, () => login('  ANA@SES.ma.gov.br '));

    await login('Ana@ses.ma.gov.br').expect(429);
  });

  it('e-mails diferentes do mesmo IP não se bloqueiam', async () => {
    await repetir(5, () => login('ana@ses.ma.gov.br'));
    await login('ana@ses.ma.gov.br').expect(429);

    await login('bia@ses.ma.gov.br').expect(200);
  });

  it('o mesmo e-mail de outro IP não é bloqueado', async () => {
    await repetir(5, () => login('ana@ses.ma.gov.br'));
    await login('ana@ses.ma.gov.br').expect(429);

    await login('ana@ses.ma.gov.br', '203.0.113.2').expect(200);
  });

  it('a janela expira: depois de um minuto volta a aceitar, e um novo bloqueio é auditado', async () => {
    await repetir(5, () => login('ana@ses.ma.gov.br'));
    await login('ana@ses.ma.gov.br').expect(429);

    vi.advanceTimersByTime(59_000);
    // Insistir bloqueado não estende o bloqueio.
    const quase = await login('ana@ses.ma.gov.br').expect(429);
    expect(quase.headers['retry-after']).toBe('1');

    vi.advanceTimersByTime(1_000);
    await repetir(5, () => login('ana@ses.ma.gov.br'));
    await login('ana@ses.ma.gov.br').expect(429);

    expect(auditoria.registrarAcesso).toHaveBeenCalledTimes(2);
  });

  it('as outras rotas de auth não têm limite', async () => {
    await repetir(30, () => http().get('/auth/termo-uso'));
  });
});

describe('limite de tentativas no refresh', () => {
  beforeEach(() => subir());

  it('a 21ª renovação do mesmo usuário responde 429, mesmo com o token trocado', async () => {
    const primeiro = await token('u1');
    const segundo = await token('u1', REFRESH, { n: 2 });
    await repetir(10, () => refresh(primeiro));
    await repetir(10, () => refresh(segundo));

    const bloqueada = await refresh(segundo).expect(429);

    expect(bloqueada.body).toMatchObject({ erro: 'muitas_tentativas' });
    expect(bloqueada.headers['retry-after']).toBe('60');
    expect(auth.refresh).toHaveBeenCalledTimes(20);
  });

  it('outro usuário do mesmo IP não é bloqueado', async () => {
    const ana = await token('u1');
    await repetir(20, () => refresh(ana));
    await refresh(ana).expect(429);

    await refresh(await token('u2')).expect(200);
  });

  it('token forjado com o sub de outra pessoa cai no balde do IP', async () => {
    const forjado = await token('u1', 'segredo-do-atacante');
    await repetir(20, () => refresh(forjado));
    // Todo token sem assinatura válida divide o mesmo balde...
    await refresh('nao-e-um-jwt').expect(429);

    // ...e o dono do sub continua renovando.
    await refresh(await token('u1')).expect(200);
  });
});

describe('limites pelo ambiente', () => {
  it('LOGIN_LIMITE_POR_MINUTO e REFRESH_LIMITE_POR_MINUTO mudam os limites', async () => {
    await subir({ LOGIN_LIMITE_POR_MINUTO: '2', REFRESH_LIMITE_POR_MINUTO: '1' });

    await repetir(2, () => login('ana@ses.ma.gov.br'));
    await login('ana@ses.ma.gov.br').expect(429);
    const ana = await token('u1');
    await refresh(ana).expect(200);
    await refresh(ana).expect(429);
  });

  it.each(['0', '-1', 'cinco', '2.5'])('valor inválido (%s) derruba a subida', async (valor) => {
    await expect(subir({ LOGIN_LIMITE_POR_MINUTO: valor })).rejects.toThrow(
      'LOGIN_LIMITE_POR_MINUTO inválido',
    );
  });
});
