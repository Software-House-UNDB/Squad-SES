import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PerfisGuard } from '../auth/perfis.guard.js';
import { AssinaturasController } from './assinaturas.controller.js';
import { AssinaturasService } from './assinaturas.service.js';

// Contrato HTTP do início das assinaturas: a tela precisa dos números do envio (L82-06).
// Os guards ficam de fora (cobertos em rbac-rotas.spec.ts) e o service é falso.
const PROCESSO = '3f8b1c2e-7a4d-4e5f-9b61-2c0d8e9f1a23';

const resposta = {
  processoId: PROCESSO,
  status: 'aguardando_assinaturas',
  signatariosCriados: 4,
  enviados: 2,
  falhas: [{ signatarioId: 's1', papel: 'SUPERVISOR' }],
};
const service = { iniciarAssinaturas: vi.fn().mockResolvedValue(resposta) };

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
});

describe('POST /assinaturas/processos/:id/iniciar', () => {
  it('devolve no corpo quantos links saíram e quais falharam', async () => {
    const modulo = await Test.createTestingModule({
      controllers: [AssinaturasController],
      providers: [{ provide: AssinaturasService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PerfisGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = modulo.createNestApplication();
    await app.init();

    const { body } = await request(app.getHttpServer())
      .post(`/assinaturas/processos/${PROCESSO}/iniciar`)
      .expect(200);

    expect(body).toEqual(resposta);
  });
});
