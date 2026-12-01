import type { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { EmailService } from '../../email/email.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { NotificacoesService } from './notificacoes.service.js';

const PROCESSO = {
  enviadoEm: new Date('2026-11-30T15:00:00Z'),
  observacaoAnalise: 'A apólice está vencida. Envie a vigente.',
  criadoPor: { nome: 'Representante UNDB', email: 'representante@undb.edu.br' },
  _count: { estagiarios: 3 },
};

const CONFIG: Record<string, string | undefined> = {
  FRONTEND_URL: 'https://squad-ses-frontend.vercel.app/',
  NODE_ENV: 'production',
};

function montar(processo: object | null = PROCESSO, config = CONFIG) {
  const prisma = { processo: { findUnique: vi.fn().mockResolvedValue(processo) } };
  const email = { enviar: vi.fn().mockResolvedValue(undefined) };
  const leitor = { get: (nome: string) => config[nome] };
  const service = new NotificacoesService(
    prisma as unknown as PrismaService,
    email as unknown as EmailService,
    leitor as unknown as ConfigService,
  );
  const erros = vi.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  return { service, prisma, email, erros };
}

describe('NotificacoesService.notificarStatus', () => {
  it.each([
    ['pendencia', 'Processo de estágio devolvido com pendência'],
    ['aprovado', 'Processo de estágio aprovado pela SES-MA'],
    ['concluido', 'Processo de estágio concluído'],
  ] as const)('%s: envia ao criador do processo', async (status, assunto) => {
    const { service, email } = montar();

    await service.notificarStatus('p1', status);

    expect(email.enviar).toHaveBeenCalledTimes(1);
    const [mensagem] = email.enviar.mock.calls[0];
    expect(mensagem).toMatchObject({ para: 'representante@undb.edu.br', assunto });
    expect(mensagem.texto).toContain('Olá, Representante UNDB.');
    // Link para a tela do representante, sem barra dupla vinda da FRONTEND_URL.
    expect(mensagem.texto).toContain(
      'https://squad-ses-frontend.vercel.app/gerenciamento/meus-processos/p1',
    );
    expect(mensagem.texto).toContain('enviado em 30/11/2026, com 3 estagiários');
  });

  it('a pendência leva o motivo escrito pela coordenação', async () => {
    const { service, email } = montar();

    await service.notificarStatus('p1', 'pendencia');

    expect(email.enviar.mock.calls[0][0].texto).toContain(
      'A apólice está vencida. Envie a vigente.',
    );
  });

  it('falha no envio não lança: só registra no log, sem o e-mail do destinatário', async () => {
    const { service, email, erros } = montar();
    email.enviar.mockRejectedValue(new Error('SMTP fora'));

    await expect(service.notificarStatus('p1', 'aprovado')).resolves.toBeUndefined();

    expect(erros).toHaveBeenCalledTimes(1);
    expect(erros.mock.calls[0][0]).toContain('processo p1');
    expect(JSON.stringify(erros.mock.calls)).not.toContain('representante@undb.edu.br');
  });

  it('falha ao ler o processo também não lança', async () => {
    const { service, prisma, email } = montar();
    prisma.processo.findUnique.mockRejectedValue(new Error('banco fora'));

    await expect(service.notificarStatus('p1', 'concluido')).resolves.toBeUndefined();
    expect(email.enviar).not.toHaveBeenCalled();
  });

  it('sem FRONTEND_URL em produção: não envia link para localhost, só registra no log', async () => {
    const { service, email, erros } = montar(PROCESSO, { NODE_ENV: 'production' });

    await expect(service.notificarStatus('p1', 'aprovado')).resolves.toBeUndefined();

    // urlDoFrontend lança 503 (frontend_url_ausente) e o catch do serviço segura.
    expect(email.enviar).not.toHaveBeenCalled();
    expect(erros).toHaveBeenCalledTimes(1);
    expect(erros.mock.calls[0][0]).toContain('processo p1');
  });

  it('processo inexistente: não envia nada', async () => {
    const { service, email } = montar(null);

    await service.notificarStatus('p1', 'aprovado');

    expect(email.enviar).not.toHaveBeenCalled();
  });
});
