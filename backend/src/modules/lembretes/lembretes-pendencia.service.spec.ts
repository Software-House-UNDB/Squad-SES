import type { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { CalendarioUtil, diaLocal } from '../../common/dias-uteis.js';
import type { EmailService } from '../../email/email.service.js';
import { StatusProcesso } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';
import { LembretesPendenciaService } from './lembretes-pendencia.service.js';

// Quarta-feira, 25/11/2026, 08:30 em São Luís.
const QUARTA = new Date('2026-11-25T11:30:00Z');
// 3 dias úteis antes de quarta 25/11: quinta 19/11 (sexta 20/11 é feriado,
// Consciência Negra). Vale devolução ou lembrete até o fim da quinta.
const LIMITE = new Date('2026-11-20T03:00:00Z');
const ATUALIZADO_EM = new Date('2026-11-18T14:00:00Z');

const PROCESSO = {
  id: 'p1',
  pendenciaEm: new Date('2026-11-18T14:00:00Z'),
  lembretePendenciaEm: null as Date | null,
  lembretesPendencia: 0,
  atualizadoEm: ATUALIZADO_EM,
  enviadoEm: new Date('2026-11-10T15:00:00Z'),
  observacaoAnalise: 'A apólice está vencida. Envie a vigente.',
  criadoPor: { nome: 'Representante UNDB', email: 'representante@undb.edu.br' },
  _count: { estagiarios: 3 },
};

const CONFIG = { FRONTEND_URL: 'https://ses.exemplo.app/', NODE_ENV: 'production' };

function montar(config: Record<string, string | undefined> = CONFIG) {
  const tx = {};
  const prisma = {
    processo: {
      findMany: vi.fn().mockResolvedValue([PROCESSO]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: (operacao: (cliente: typeof tx) => unknown) => operacao(tx),
  };
  const email = { enviar: vi.fn().mockResolvedValue(undefined) };
  const auditoria = { registrar: vi.fn() };
  const service = new LembretesPendenciaService(
    prisma as unknown as PrismaService,
    email as unknown as EmailService,
    auditoria as unknown as AuditoriaService,
    { get: (nome: string) => config[nome] } as unknown as ConfigService,
  );
  vi.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  vi.spyOn(service['logger'], 'log').mockImplementation(() => undefined);
  const executar = (agora = QUARTA) =>
    service.executar(diaLocal(agora), agora, new CalendarioUtil());
  return { executar, prisma, email, auditoria };
}

describe('LembretesPendenciaService.executar', () => {
  it('busca processo em pendência há 3 dias úteis, sem lembrete nesse prazo, até 5 vezes', async () => {
    const { executar, prisma } = montar();

    await executar();

    const { where } = prisma.processo.findMany.mock.calls[0][0];
    expect(where).toEqual({
      status: StatusProcesso.pendencia,
      pendenciaEm: { lt: LIMITE },
      lembretesPendencia: { lt: 5 },
      OR: [{ lembretePendenciaEm: null }, { lembretePendenciaEm: { lt: LIMITE } }],
      criadoPor: { ativo: true },
    });
  });

  it('respeita os dias úteis e o máximo configurados', async () => {
    const { executar, prisma } = montar({
      ...CONFIG,
      LEMBRETE_PENDENCIA_DIAS_UTEIS: '1',
      LEMBRETE_PENDENCIA_MAXIMO: '2',
    });

    await executar();

    const { where } = prisma.processo.findMany.mock.calls[0][0];
    expect(where.lembretesPendencia).toEqual({ lt: 2 });
    // 1 dia útil antes de quarta 25/11 é terça 24/11: vale até o fim dela.
    expect(where.pendenciaEm).toEqual({ lt: new Date('2026-11-25T03:00:00Z') });
  });

  it('valor inválido na configuração cai no padrão', async () => {
    const { executar, prisma } = montar({ ...CONFIG, LEMBRETE_PENDENCIA_DIAS_UTEIS: 'tres' });

    await executar();

    expect(prisma.processo.findMany.mock.calls[0][0].where.pendenciaEm).toEqual({ lt: LIMITE });
  });

  it('trava sem mexer no atualizadoEm, avisa o criador e audita sem usuário', async () => {
    const { executar, prisma, email, auditoria } = montar();

    expect(await executar()).toEqual({ enviados: 1, falhas: 0 });

    expect(prisma.processo.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', status: StatusProcesso.pendencia, lembretePendenciaEm: null },
      data: {
        lembretePendenciaEm: QUARTA,
        lembretesPendencia: { increment: 1 },
        atualizadoEm: ATUALIZADO_EM,
      },
    });
    const mensagem = email.enviar.mock.calls[0][0];
    expect(mensagem.para).toBe('representante@undb.edu.br');
    expect(mensagem.assunto).toBe('Lembrete: processo de estágio aguardando correção');
    expect(mensagem.texto).toContain('devolvido com pendência em 18/11/2026');
    expect(mensagem.texto).toContain('A apólice está vencida. Envie a vigente.');
    expect(mensagem.texto).toContain('https://ses.exemplo.app/gerenciamento/meus-processos/p1');
    expect(auditoria.registrar).toHaveBeenCalledWith(
      {},
      {},
      {
        acao: 'LEMBRETE',
        entidade: 'processo',
        entidadeId: 'p1',
        dadosDepois: { motivo: 'pendencia', lembrete: 1 },
      },
    );
    // O e-mail do representante não vai para a auditoria.
    expect(JSON.stringify(auditoria.registrar.mock.calls)).not.toContain('@undb.edu.br');
  });

  it('a auditoria conta o lembrete da rodada (2º, 3º...)', async () => {
    const { executar, prisma, auditoria } = montar();
    prisma.processo.findMany.mockResolvedValue([
      { ...PROCESSO, lembretePendenciaEm: new Date('2026-11-18T11:30:00Z'), lembretesPendencia: 3 },
    ]);

    await executar();

    expect(auditoria.registrar.mock.calls[0][2].dadosDepois).toEqual({
      motivo: 'pendencia',
      lembrete: 4,
    });
  });

  it('outra execução já pegou o processo (ou ele foi reenviado): não envia', async () => {
    const { executar, prisma, email, auditoria } = montar();
    prisma.processo.updateMany.mockResolvedValue({ count: 0 });

    expect(await executar()).toEqual({ enviados: 0, falhas: 0 });
    expect(email.enviar).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('falha no e-mail devolve a vez e não para os outros', async () => {
    const { executar, prisma, email, auditoria } = montar();
    const anterior = new Date('2026-11-18T11:30:00Z');
    prisma.processo.findMany.mockResolvedValue([
      { ...PROCESSO, lembretePendenciaEm: anterior, lembretesPendencia: 1 },
      { ...PROCESSO, id: 'p2' },
    ]);
    email.enviar.mockRejectedValueOnce(new Error('SMTP fora do ar'));

    expect(await executar()).toEqual({ enviados: 1, falhas: 1 });
    expect(prisma.processo.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'p1', lembretePendenciaEm: QUARTA },
      data: {
        lembretePendenciaEm: anterior,
        lembretesPendencia: { decrement: 1 },
        atualizadoEm: ATUALIZADO_EM,
      },
    });
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar.mock.calls[0][2].entidadeId).toBe('p2');
  });

  it('sem FRONTEND_URL em produção não manda link para localhost: conta como falha', async () => {
    const { executar, email } = montar({ NODE_ENV: 'production' });

    expect(await executar()).toEqual({ enviados: 0, falhas: 1 });
    expect(email.enviar).not.toHaveBeenCalled();
  });

  it('falha na auditoria não desfaz o lembrete já enviado', async () => {
    const { executar, prisma, auditoria } = montar();
    auditoria.registrar.mockRejectedValue(new Error('banco fora do ar'));

    expect(await executar()).toEqual({ enviados: 1, falhas: 0 });
    expect(prisma.processo.updateMany).toHaveBeenCalledTimes(1);
  });
});
