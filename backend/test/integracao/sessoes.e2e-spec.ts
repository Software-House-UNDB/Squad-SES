import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { criarUsuarios, iniciarApp, SENHA } from './app.js';

// Refresh tokens registrados no banco (#33), pela HTTP e com o Postgres de verdade.

let app: INestApplication;
let prisma: PrismaService;
let usuarios: Awaited<ReturnType<typeof criarUsuarios>>;

beforeAll(async () => {
  ({ app, prisma } = await iniciarApp());
  usuarios = await criarUsuarios(prisma);
});

afterAll(() => app.close());

const http = () => request(app.getHttpServer());
const entrar = async (email: string, senha = SENHA) =>
  (await http().post('/auth/login').send({ email, senha }).expect(200)).body as {
    accessToken: string;
    refreshToken: string;
  };
const renovar = (refreshToken: string) => http().post('/auth/refresh').send({ refreshToken });
const sair = (refreshToken: string) => http().post('/auth/logout').send({ refreshToken });

const jtiDe = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).jti as string;

describe('refresh com rotação', () => {
  it('cada refresh troca o par; o refresh usado não renova de novo', async () => {
    const sessao = await entrar(usuarios.coordenacao.email);

    const novo = await renovar(sessao.refreshToken).expect(200);
    expect(novo.body.refreshToken).not.toBe(sessao.refreshToken);
    await renovar(novo.body.refreshToken).expect(200);

    // Logo depois da troca: 401, mas a sessão nova continua (tolerância das abas).
    await renovar(sessao.refreshToken).expect(401);
    const linha = await prisma.refreshToken.findUniqueOrThrow({
      where: { jti: jtiDe(sessao.refreshToken) },
    });
    expect(linha.motivoRevogacao).toBe('rotacao');
  });

  it('dois pedidos simultâneos com o mesmo refresh: só um recebe o par novo', async () => {
    const sessao = await entrar(usuarios.coordenacao.email);

    const respostas = await Promise.all([
      renovar(sessao.refreshToken),
      renovar(sessao.refreshToken),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 401]);
    const vencedor = respostas.find((r) => r.status === 200)!;
    await renovar(vencedor.body.refreshToken).expect(200);
  });

  it('refresh trocado que volta depois da tolerância derruba todas as sessões', async () => {
    const roubado = await entrar(usuarios.representante.email);
    const outroAparelho = await entrar(usuarios.representante.email);
    const legitimo = await renovar(roubado.refreshToken).expect(200);
    // Simula a troca feita há um minuto.
    await prisma.refreshToken.update({
      where: { jti: jtiDe(roubado.refreshToken) },
      data: { revogadoEm: new Date(Date.now() - 60_000) },
    });

    await renovar(roubado.refreshToken).set('User-Agent', 'atacante').expect(401);

    await renovar(legitimo.body.refreshToken).expect(401);
    await renovar(outroAparelho.refreshToken).expect(401);
    const alerta = await prisma.auditoria.findFirstOrThrow({
      where: { entidadeId: usuarios.representante.id, acao: 'REFRESH_REUTILIZADO' },
    });
    expect(alerta.dadosDepois).toMatchObject({ sessoesEncerradas: 2, userAgent: 'atacante' });
    // Entrar de novo funciona.
    const nova = await entrar(usuarios.representante.email);
    await renovar(nova.refreshToken).expect(200);
  });
});

describe('POST /auth/logout', () => {
  it('encerra só a sessão do refresh enviado e audita', async () => {
    const sessao = await entrar(usuarios.outraIes.email);
    const outra = await entrar(usuarios.outraIes.email);

    await sair(sessao.refreshToken).set('User-Agent', 'navegador-de-teste').expect(204);

    await renovar(sessao.refreshToken).expect(401);
    await renovar(outra.refreshToken).expect(200);
    const trilha = await prisma.auditoria.findMany({
      where: { entidadeId: usuarios.outraIes.id, acao: 'LOGOUT' },
    });
    expect(trilha).toHaveLength(1);
    expect(trilha[0]).toMatchObject({
      usuarioId: usuarios.outraIes.id,
      dadosDepois: { userAgent: 'navegador-de-teste' },
    });
  });

  it('sem access token, com token inválido ou repetido: sempre 204', async () => {
    const sessao = await entrar(usuarios.outraIes.email);

    await sair(sessao.refreshToken).expect(204);
    await sair(sessao.refreshToken).expect(204);
    await sair('nao-e-um-jwt').expect(204);
    await http().post('/auth/logout').send({}).expect(400);
  });
});

describe('troca de senha e desativação encerram as sessões', () => {
  it('trocar a senha derruba os outros aparelhos e mantém o par devolvido', async () => {
    const { coordenacao } = await criarUsuarios(prisma);
    const outroAparelho = await entrar(coordenacao.email);
    const atual = await entrar(coordenacao.email);

    const troca = await http()
      .post('/auth/trocar-senha')
      .set('Authorization', `Bearer ${atual.accessToken}`)
      .send({ senhaAtual: SENHA, novaSenha: 'Nova@Sessoes33' })
      .expect(200);

    await renovar(outroAparelho.refreshToken).expect(401);
    await renovar(atual.refreshToken).expect(401);
    await renovar(troca.body.refreshToken).expect(200);
  });

  it('conta desativada e depois reativada não volta com o refresh antigo', async () => {
    const { representante } = await criarUsuarios(prisma);
    const sessao = await entrar(representante.email);
    const coordenacao = await entrar(usuarios.coordenacao.email);
    const comoCoordenacao = (url: string) =>
      http().patch(url).set('Authorization', `Bearer ${coordenacao.accessToken}`);

    await comoCoordenacao(`/usuarios/${representante.id}/inativar`).expect(200);
    await comoCoordenacao(`/usuarios/${representante.id}/reativar`).expect(200);

    await renovar(sessao.refreshToken).expect(401);
    await entrar(representante.email);
  });
});
