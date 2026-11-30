import { Logger, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { origensPermitidas } from './cors.js';
import { saltosDoProxy } from './proxy.js';

// Configuração comum ao main.ts e aos testes de integração: o teste passa
// pelo mesmo ValidationPipe, CORS e trust proxy que a API em produção.
export function configurarApp(app: NestExpressApplication) {
  // Número de proxies na frente da API (ver proxy.ts). No Render há mais de um
  // (Cloudflare + balanceador): o valor certo é ajustado em TRUST_PROXY_HOPS.
  app.set('trust proxy', saltosDoProxy(process.env.TRUST_PROXY_HOPS));

  // Só os sites em CORS_ORIGIN podem chamar a API pelo navegador. A autenticação
  // é por header Authorization (não por cookie), por isso não liga credentials.
  const origens = origensPermitidas(process.env.CORS_ORIGIN);
  if (origens.length > 0) {
    app.enableCors({ origin: origens });
  } else {
    // Sem CORS_ORIGIN o navegador bloqueia o front sem deixar pista no log da API.
    new Logger('Configuracao').warn('CORS_ORIGIN vazio: CORS desligado');
  }

  // Rejeita campos inválidos ou desconhecidos em todas as rotas
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
