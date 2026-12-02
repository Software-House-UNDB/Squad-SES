import type { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { CalendarioUtil, diaLocal } from '../../common/dias-uteis.js';
import type { EmailService } from '../../email/email.service.js';
import { Perfil, StatusProcesso } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';
import { ENTIDADE_RESUMO, LembretesParadosSesService } from './lembretes-parados-ses.service.js';

// Quarta-feira, 25/11/2026, 08:30 em São Luís.
const QUARTA = new Date('2026-11-25T11:30:00Z');
const HOJE = diaLocal(QUARTA);
// 3 dias úteis antes de quarta 25/11: quinta 19/11 (sexta 20/11 é feriado,
// Consciência Negra). Vale envio até o fim da quinta.
const LIMITE = new Date('2026-11-20T03:00:00Z');

const PROCESSOS = [
  // Enviado na quarta 18/11: 19, 23, 24 e 25 = 4 dias úteis.
  {
    id: 'ab12cd34-0000-4000-8000-000000000001',
    status: StatusProcesso.enviado,
    enviadoEm: new Date('2026-11-18T14:00:00Z'),
  },
  // Enviado na quinta 19/11: 23, 24 e 25 = 3 dias úteis.
  {
    id: 'ef56ab78-0000-4000-8000-000000000002',
    status: StatusProcesso.em_analise,
    enviadoEm: new Date('2026-11-19T20:00:00Z'),
  },
];
const COORDENACAO = [
  { nome: 'Coordenação SES', email: 'coordenacao@ses.ma.gov.br' },
  { nome: 'Coordenadora 2', email: 'coord2@ses.ma.gov.br' },
];
const CONFIG = { FRONTEND_URL: 'https://ses.exemplo.app/', NODE_ENV: 'production' };

function montar(config: Record<string, string | undefined> = CONFIG) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    auditoria: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const prisma = {
    processo: { findMany: vi.fn().mockResolvedValue(PROCESSOS) },
    usuario: { findMany: vi.fn().mockResolvedValue(COORDENACAO) },
    $transaction: vi.fn((operacao: (cliente: typeof tx) => unknown) => operacao(tx)),
  };
  const email = { enviar: vi.fn().mockResolvedValue(undefined) };
  const auditoria = { registrar: vi.fn() };
  const service = new LembretesParadosSesService(
    prisma as unknown as PrismaService,
    email as unknown as EmailService,
    auditoria as unknown as AuditoriaService,
    { get: (nome: string) => config[nome] } as unknown as ConfigService,
  );
  vi.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  vi.spyOn(service['logger'], 'log').mockImplementation(() => undefined);
  const executar = (agora = QUARTA) => service.executar(diaLocal(agora), new CalendarioUtil());
  return { executar, prisma, tx, email, auditoria };
}

describe('LembretesParadosSesService.executar', () => {
  it('busca processos enviados ou em análise com último envio há 3 dias úteis ou mais', async () => {
    const { executar, prisma } = montar();

    await executar();

    const { where } = prisma.processo.findMany.mock.calls[0][0];
    expect(where).toEqual({
      status: { in: [StatusProcesso.enviado, StatusProcesso.em_analise] },
      enviadoEm: { lt: LIMITE },
    });
  });

  it('respeita os dias úteis configurados', async () => {
    const { executar, prisma } = montar({ ...CONFIG, LEMBRETE_PARADO_SES_DIAS_UTEIS: '1' });

    await executar();

    // 1 dia útil antes de quarta 25/11 = terça 24/11: envio até o fim da terça.
    const { where } = prisma.processo.findMany.mock.calls[0][0];
    expect(where.enviadoEm).toEqual({ lt: new Date('2026-11-25T03:00:00Z') });
  });

  it('manda um resumo a cada conta ativa da coordenação, só com número, status e dias', async () => {
    const { executar, prisma, email } = montar();

    const resultado = await executar();

    expect(prisma.usuario.findMany.mock.calls[0][0].where).toEqual({
      perfil: Perfil.COORDENACAO_SES,
      ativo: true,
    });
    expect(resultado).toEqual({ processos: 2, enviados: 2, falhas: 0 });
    expect(email.enviar).toHaveBeenCalledTimes(2);
    const [mensagem] = email.enviar.mock.calls[0];
    expect(mensagem.para).toBe('coordenacao@ses.ma.gov.br');
    expect(mensagem.assunto).toBe('Resumo diário: 2 processos de estágio aguardando a SES');
    expect(mensagem.texto).toContain('Olá, Coordenação SES.');
    expect(mensagem.texto).toContain(
      '- Processo AB12CD34: Enviado (análise não iniciada), enviado em 18/11/2026 (4 dias úteis)',
    );
    expect(mensagem.texto).toContain(
      '- Processo EF56AB78: Em análise, enviado em 19/11/2026 (3 dias úteis)',
    );
    expect(mensagem.texto).toContain('https://ses.exemplo.app/gerenciamento/processos');
    expect(email.enviar.mock.calls[1][0].para).toBe('coord2@ses.ma.gov.br');
  });

  it('marca o dia na auditoria, dentro da transação que segura a trava', async () => {
    const { executar, tx, auditoria } = montar();

    await executar();

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.auditoria.findFirst.mock.calls[0][0].where).toEqual({
      acao: 'LEMBRETE',
      entidade: ENTIDADE_RESUMO,
      entidadeId: HOJE,
    });
    expect(auditoria.registrar).toHaveBeenCalledWith(
      tx,
      {},
      {
        acao: 'LEMBRETE',
        entidade: ENTIDADE_RESUMO,
        entidadeId: HOJE,
        dadosDepois: { processos: PROCESSOS.map((p) => p.id), destinatarios: 2, falhas: 0 },
      },
    );
  });

  it('não manda de novo no mesmo dia', async () => {
    const { executar, tx, email, auditoria } = montar();
    tx.auditoria.findFirst.mockResolvedValue({ id: 'a1' });

    const resultado = await executar();

    expect(resultado).toEqual({ processos: 2, enviados: 0, falhas: 0, motivo: 'ja_enviado' });
    expect(email.enviar).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('sem processo parado, não abre transação nem manda e-mail', async () => {
    const { executar, prisma, email } = montar();
    prisma.processo.findMany.mockResolvedValue([]);

    const resultado = await executar();

    expect(resultado).toEqual({ processos: 0, enviados: 0, falhas: 0 });
    expect(prisma.usuario.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(email.enviar).not.toHaveBeenCalled();
  });

  it('sem conta ativa da coordenação, não manda nada', async () => {
    const { executar, prisma, email } = montar();
    prisma.usuario.findMany.mockResolvedValue([]);

    expect(await executar()).toEqual({
      processos: 2,
      enviados: 0,
      falhas: 0,
      motivo: 'sem_destinatario',
    });
    expect(email.enviar).not.toHaveBeenCalled();
  });

  it('falha em uma conta não impede as outras e o dia fica marcado', async () => {
    const { executar, email, auditoria } = montar();
    email.enviar.mockRejectedValueOnce(new Error('SMTP fora'));

    const resultado = await executar();

    expect(resultado).toEqual({ processos: 2, enviados: 1, falhas: 1 });
    expect(auditoria.registrar.mock.calls[0][2].dadosDepois).toMatchObject({
      destinatarios: 1,
      falhas: 1,
    });
  });

  it('se nenhum e-mail sair, não marca o dia: a próxima execução tenta de novo', async () => {
    const { executar, email, auditoria } = montar();
    email.enviar.mockRejectedValue(new Error('SMTP fora'));

    const resultado = await executar();

    expect(resultado).toEqual({ processos: 2, enviados: 0, falhas: 2 });
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('1 processo: assunto e texto no singular', async () => {
    const { executar, prisma, email } = montar();
    prisma.processo.findMany.mockResolvedValue([PROCESSOS[1]]);

    await executar();

    const [mensagem] = email.enviar.mock.calls[0];
    expect(mensagem.assunto).toBe('Resumo diário: 1 processo de estágio aguardando a SES');
    expect(mensagem.texto).toContain(
      '1 processo está com a coordenação de estágios há 3 dias úteis',
    );
  });

  it('sem FRONTEND_URL em produção, lança antes de enviar (o job registra a falha)', async () => {
    const { executar, email } = montar({ NODE_ENV: 'production' });

    await expect(executar()).rejects.toThrow();
    expect(email.enviar).not.toHaveBeenCalled();
  });
});
