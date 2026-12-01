import { HttpStatus, ServiceUnavailableException } from '@nestjs/common';

// Mesma regra do EmailService: só development e test têm um padrão local.
const AMBIENTES_LOCAIS = ['development', 'test'];
const PADRAO_LOCAL = 'http://localhost:5173';

type LeitorDeConfig = { get<T = string>(nome: string): T | undefined };

// Endereço público do frontend, sem barra no fim. Usado nos links que saem do
// sistema: o de assinatura no e-mail, o de validação impresso no TCE e o do
// dossiê. Fora de development/test, sem FRONTEND_URL responde 503 em vez de
// mandar ou imprimir um link para localhost, que não dá para desfazer depois.
export function urlDoFrontend(config: LeitorDeConfig): string {
  const valor = config.get<string>('FRONTEND_URL')?.trim();
  if (valor) return valor.replace(/\/+$/, '');
  if (AMBIENTES_LOCAIS.includes(config.get<string>('NODE_ENV') ?? '')) return PADRAO_LOCAL;
  throw new ServiceUnavailableException({
    statusCode: HttpStatus.SERVICE_UNAVAILABLE,
    error: 'Service Unavailable',
    message: 'Endereço do frontend não configurado (FRONTEND_URL)',
    erro: 'frontend_url_ausente',
  });
}
