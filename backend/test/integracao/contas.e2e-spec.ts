import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { criarUsuarios, iniciarApp, SENHA } from './app.js';

// LGPD ampliada pela HTTP, com o banco de verdade e o bloqueio do primeiro
// acesso ligado (como ficará depois da tela do Figma #16).
process.env.EXIGIR_PRIMEIRO_ACESSO = 'true';

const NOVA_SENHA = 'Nova@Integracao2';

let app: INestApplication;
let prisma: PrismaService;
let usuarios: Awaited<ReturnType<typeof criarUsuarios>>;

beforeAll(async () => {
  ({ app, prisma } = await iniciarApp());
  usuarios = await criarUsuarios(prisma);
  // Conta criada pela SH com senha provisória (L92).
  await prisma.usuario.update({
    where: { id: usuarios.representante.id },
    data: { senhaTemporaria: true },
  });
});

afterAll(() => app.close());

const http = () => request(app.getHttpServer());
const login = (email: string, senha: string) => http().post('/auth/login').send({ email, senha });
const comToken = (token: string) => ({
  get: (url: string) => http().get(url).set('Authorization', `Bearer ${token}`),
  post: (url: string) => http().post(url).set('Authorization', `Bearer ${token}`),
  patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${token}`),
});

async function versaoDoTermo() {
  const resposta = await http().get('/auth/termo-uso').expect(200);
  return resposta.body.versao as string;
}

// Coordenação que já concluiu o primeiro acesso (aceitou o termo).
async function coordenacaoLiberada() {
  const entrada = await login(usuarios.coordenacao.email, SENHA).expect(200);
  const aceite = await comToken(entrada.body.accessToken)
    .post('/auth/aceitar-termo')
    .send({ versao: await versaoDoTermo() })
    .expect(200);
  return comToken(aceite.body.accessToken as string);
}

describe('primeiro acesso: senha provisória e termo de uso', () => {
  it('só libera o sistema depois de trocar a senha e aceitar o termo', async () => {
    const entrada = await login(usuarios.representante.email, SENHA).expect(200);
    expect(entrada.body.usuario).toMatchObject({ senhaTemporaria: true, termoPendente: true });

    const pendente = comToken(entrada.body.accessToken);
    const barrado = await pendente.get('/processos').expect(403);
    expect(barrado.body).toMatchObject({ erro: 'primeiro_acesso_pendente' });

    // Regras da nova senha no DTO (400 antes de chegar ao service).
    await pendente
      .post('/auth/trocar-senha')
      .send({ senhaAtual: SENHA, novaSenha: 'curta1' })
      .expect(400);

    const troca = await pendente
      .post('/auth/trocar-senha')
      .send({ senhaAtual: SENHA, novaSenha: NOVA_SENHA })
      .expect(200);
    expect(troca.body.usuario).toMatchObject({ senhaTemporaria: false, termoPendente: true });
    // Ainda falta o termo.
    await comToken(troca.body.accessToken).get('/processos').expect(403);

    const desatualizado = await comToken(troca.body.accessToken)
      .post('/auth/aceitar-termo')
      .send({ versao: '2000-01-01' })
      .expect(409);
    expect(desatualizado.body).toMatchObject({ erro: 'termo_desatualizado' });

    const versao = await versaoDoTermo();
    const aceite = await comToken(troca.body.accessToken)
      .post('/auth/aceitar-termo')
      .set('User-Agent', 'navegador-de-teste')
      .send({ versao })
      .expect(200);
    expect(aceite.body.usuario).toMatchObject({ senhaTemporaria: false, termoPendente: false });
    await comToken(aceite.body.accessToken).get('/processos').expect(200);

    // A senha antiga não entra mais; a nova, sim.
    await login(usuarios.representante.email, SENHA).expect(401);
    await login(usuarios.representante.email, NOVA_SENHA).expect(200);

    const conta = await prisma.usuario.findUniqueOrThrow({
      where: { id: usuarios.representante.id },
    });
    expect(conta).toMatchObject({ senhaTemporaria: false, termoVersao: versao });
    expect(conta.termoAceitoEm).toBeInstanceOf(Date);

    const trilha = await prisma.auditoria.findMany({
      where: {
        entidadeId: usuarios.representante.id,
        acao: { in: ['TROCA_SENHA', 'ACEITE_TERMO'] },
      },
      orderBy: { criadoEm: 'asc' },
    });
    expect(trilha.map((linha) => linha.acao)).toEqual(['TROCA_SENHA', 'ACEITE_TERMO']);
    expect(trilha[1].dadosDepois).toMatchObject({
      termoVersao: versao,
      userAgent: 'navegador-de-teste',
    });
    expect(JSON.stringify(trilha)).not.toContain(NOVA_SENHA);
  });
});

describe('limite de tentativas no login (#34)', () => {
  it('depois de 5 erros responde 429 e audita o bloqueio uma vez', async () => {
    const email = `limite-${Date.now()}@integracao.teste`;
    for (let i = 0; i < 5; i++) await login(email, 'errada').expect(401);

    const bloqueada = await login(email, 'errada').expect(429);
    await login(email, 'errada').expect(429);

    expect(bloqueada.body).toMatchObject({ erro: 'muitas_tentativas' });
    const trilha = await prisma.auditoria.findMany({ where: { entidadeId: email } });
    expect(trilha.filter((linha) => linha.acao === 'LOGIN_FALHA')).toHaveLength(5);
    expect(trilha.filter((linha) => linha.acao === 'LOGIN_BLOQUEADO')).toHaveLength(1);
  });
});

describe('contas: listar, desativar e reativar (coordenação SES)', () => {
  it('conta desativada não entra nem renova a sessão; reativada volta a entrar', async () => {
    const coordenacao = await coordenacaoLiberada();
    const alvo = usuarios.outraIes;

    // Representante não administra contas.
    const rep = await login(usuarios.representante.email, NOVA_SENHA).expect(200);
    await comToken(rep.body.accessToken).get('/usuarios').expect(403);

    const lista = await coordenacao
      .get('/usuarios?perfil=REPRESENTANTE_UNDB&ativo=true')
      .expect(200);
    const linha = lista.body.find((u: { id: string }) => u.id === alvo.id);
    expect(linha).toMatchObject({ email: alvo.email, ativo: true, termoPendente: true });
    expect(linha).not.toHaveProperty('senhaHash');

    // Sessão aberta antes da desativação.
    const sessao = await login(alvo.email, SENHA).expect(200);

    const inativada = await coordenacao.patch(`/usuarios/${alvo.id}/inativar`).expect(200);
    expect(inativada.body).toMatchObject({ id: alvo.id, ativo: false });

    const recusa = await login(alvo.email, SENHA).expect(403);
    expect(recusa.body).toMatchObject({ erro: 'usuario_inativo' });
    // Senha errada não revela que a conta existe e foi desativada.
    await login(alvo.email, 'errada').expect(401);
    await http().post('/auth/refresh').send({ refreshToken: sessao.body.refreshToken }).expect(401);

    const desativadas = await coordenacao.get('/usuarios?ativo=false').expect(200);
    expect(desativadas.body.map((u: { id: string }) => u.id)).toContain(alvo.id);

    await coordenacao.patch(`/usuarios/${alvo.id}/reativar`).expect(200);
    await login(alvo.email, SENHA).expect(200);

    const trilha = await prisma.auditoria.findMany({
      where: { entidadeId: alvo.id, acao: { in: ['INATIVACAO', 'REATIVACAO'] } },
      orderBy: { criadoEm: 'asc' },
    });
    expect(trilha.map((t) => [t.acao, t.usuarioId])).toEqual([
      ['INATIVACAO', usuarios.coordenacao.id],
      ['REATIVACAO', usuarios.coordenacao.id],
    ]);
  });

  it('a coordenação não desativa a própria conta', async () => {
    const coordenacao = await coordenacaoLiberada();

    const resposta = await coordenacao
      .patch(`/usuarios/${usuarios.coordenacao.id}/inativar`)
      .expect(409);

    expect(resposta.body).toMatchObject({ erro: 'auto_inativacao' });
  });
});
