import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import {
  Perfil,
  StatusProcesso,
  TipoDocumento,
  TipoEstagio,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';
import { ApontarPendenciaDto } from './dto/processo.dto.js';
import type { NotificacoesService } from '../notificacoes/notificacoes.service.js';
import { ProcessosService } from './processos.service.js';

const COORDENACAO = { id: 'coord', perfil: Perfil.COORDENACAO_SES, instituicao: 'SES-MA' };
const REPRESENTANTE = { id: 'rep', perfil: Perfil.REPRESENTANTE_UNDB, instituicao: 'UNDB' };

type ProcessoFalso = {
  id: string;
  status: StatusProcesso;
  observacaoAnalise: string | null;
  criadoPorId: string;
  tipoEstagio: TipoEstagio | null;
  supervisorNome: string | null;
  supervisorEmail: string | null;
};

// Estagiário com todos os dados do TCE e da assinatura preenchidos.
const estagiario = (extra: object = {}) => ({
  id: 'e1',
  nome: 'Ana Souza',
  cpf: '52998224725',
  matricula: '2026001',
  curso: 'Medicina',
  email: 'ana@undb.edu.br',
  cidade: 'São Luís',
  uf: 'MA',
  cep: '65000000',
  dataInicio: new Date('2026-12-01'),
  dataTermino: new Date('2027-05-31'),
  horasPorDia: 6,
  diasSemana: ['seg', 'ter', 'qua', 'qui', 'sex'],
  horarioInicio: '07:00',
  horarioFim: '13:00',
  menorIdade: false,
  responsavelNome: null,
  ...extra,
});

// Pacote completo de um estagiário maior de idade (RF-08), para o "enviar" passar.
const ESTAGIARIOS = [estagiario()];
const DOCUMENTOS = [
  { tipo: TipoDocumento.plano_atividades, estagiarioId: null },
  { tipo: TipoDocumento.apolice, estagiarioId: null },
  { tipo: TipoDocumento.lista_indicados, estagiarioId: null },
  { tipo: TipoDocumento.documento_pessoal, estagiarioId: 'e1' },
];

// Banco falso com um processo só: o updateMany respeita a condição de status,
// como o Postgres faria, para os testes seguirem o fluxo real de transições.
function montar(
  inicial: Partial<ProcessoFalso> | null = {},
  pacote: { estagiarios?: object[]; documentos?: object[] } = {},
) {
  let processo: ProcessoFalso | null = inicial && {
    id: 'p1',
    status: StatusProcesso.rascunho,
    observacaoAnalise: null,
    criadoPorId: 'rep',
    tipoEstagio: TipoEstagio.obrigatorio,
    supervisorNome: 'Maria Souza',
    supervisorEmail: 'maria@saude.ma.gov.br',
    ...inicial,
  };
  const tx = {
    processo: {
      findFirst: vi.fn(() => Promise.resolve(processo && { ...processo })),
      updateMany: vi.fn(({ where, data }: { where: { status: StatusProcesso }; data: object }) => {
        if (!processo || processo.status !== where.status) return Promise.resolve({ count: 0 });
        processo = { ...processo, ...data };
        return Promise.resolve({ count: 1 });
      }),
      findUniqueOrThrow: vi.fn(() => Promise.resolve({ ...processo })),
    },
    estagiario: { findMany: vi.fn().mockResolvedValue(pacote.estagiarios ?? ESTAGIARIOS) },
    documento: { findMany: vi.fn().mockResolvedValue(pacote.documentos ?? DOCUMENTOS) },
  };
  const prisma = {
    $transaction: (operacao: (cliente: typeof tx) => unknown) => operacao(tx),
  } as unknown as PrismaService;
  const auditoria = { registrar: vi.fn() } as unknown as AuditoriaService;
  const notificacoes = { notificarStatus: vi.fn().mockResolvedValue(undefined) };
  const service = new ProcessosService(
    prisma,
    auditoria,
    notificacoes as unknown as NotificacoesService,
  );
  return { tx, auditoria, notificacoes, service, atual: () => processo };
}

const erroDe = (promessa: Promise<unknown>) => promessa.catch((e: unknown) => e);

// Cada ação, chamada pelo perfil certo.
const ACOES = {
  enviar: (s: ProcessosService) => s.enviar('p1', REPRESENTANTE),
  iniciarAnalise: (s: ProcessosService) => s.iniciarAnalise('p1', COORDENACAO),
  apontarPendencia: (s: ProcessosService) =>
    s.apontarPendencia('p1', { motivo: 'Apólice vencida' }, COORDENACAO),
  aprovar: (s: ProcessosService) => s.aprovar('p1', COORDENACAO),
};

describe('ProcessosService: transições permitidas', () => {
  it.each([
    ['enviar', StatusProcesso.rascunho, StatusProcesso.enviado],
    ['enviar', StatusProcesso.pendencia, StatusProcesso.enviado],
    ['iniciarAnalise', StatusProcesso.enviado, StatusProcesso.em_analise],
    ['apontarPendencia', StatusProcesso.em_analise, StatusProcesso.pendencia],
    ['apontarPendencia', StatusProcesso.aprovado, StatusProcesso.pendencia],
    ['aprovar', StatusProcesso.em_analise, StatusProcesso.aprovado],
  ] as const)('%s leva de %s a %s e audita', async (acao, de, para) => {
    const { tx, auditoria, service } = montar({ status: de });

    const processo = await ACOES[acao](service);

    expect(processo.status).toBe(para);
    expect(tx.processo.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', status: de },
      data: expect.objectContaining({ status: para }),
    });
    expect(auditoria.registrar).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      expect.objectContaining({
        acao: 'TRANSICAO',
        entidade: 'processo',
        entidadeId: 'p1',
        dadosAntes: expect.objectContaining({ status: de }),
        dadosDepois: expect.objectContaining({ status: para }),
      }),
    );
  });

  it('a pendência grava o motivo e audita a observação anterior', async () => {
    const { auditoria, service, atual } = montar({
      status: StatusProcesso.em_analise,
      observacaoAnalise: 'nota antiga',
    });

    await service.apontarPendencia('p1', { motivo: 'Apólice vencida' }, COORDENACAO);

    expect(atual()?.observacaoAnalise).toBe('Apólice vencida');
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), COORDENACAO, {
      acao: 'TRANSICAO',
      entidade: 'processo',
      entidadeId: 'p1',
      dadosAntes: expect.objectContaining({
        status: StatusProcesso.em_analise,
        observacaoAnalise: 'nota antiga',
      }),
      dadosDepois: expect.objectContaining({
        status: StatusProcesso.pendencia,
        observacaoAnalise: 'Apólice vencida',
      }),
    });
  });

  it('cada devolução abre uma rodada nova do lembrete de pendência (L67)', async () => {
    const lembreteAntigo = new Date('2026-11-20T12:00:00Z');
    const { service, atual } = montar({
      status: StatusProcesso.aprovado,
      lembretePendenciaEm: lembreteAntigo,
      lembretesPendencia: 5,
    } as Partial<ProcessoFalso>);
    const antes = Date.now();

    await service.apontarPendencia('p1', { motivo: 'TCE incompleto' }, COORDENACAO);

    const processo = atual() as ProcessoFalso & {
      pendenciaEm: Date;
      lembretePendenciaEm: Date | null;
      lembretesPendencia: number;
    };
    expect(processo.pendenciaEm.getTime()).toBeGreaterThanOrEqual(antes);
    expect(processo.lembretePendenciaEm).toBeNull();
    expect(processo.lembretesPendencia).toBe(0);
  });

  it.each([StatusProcesso.rascunho, StatusProcesso.pendencia])(
    'o envio a partir de %s grava enviadoEm (início da rodada de análise)',
    async (de) => {
      const { service, atual } = montar({ status: de });
      const antes = Date.now();

      await service.enviar('p1', REPRESENTANTE);

      const enviadoEm = (atual() as { enviadoEm?: Date } | undefined)?.enviadoEm;
      expect(enviadoEm).toBeInstanceOf(Date);
      expect(enviadoEm!.getTime()).toBeGreaterThanOrEqual(antes);
    },
  );

  it('as transições da coordenação não mexem em enviadoEm', async () => {
    const { tx, service } = montar({ status: StatusProcesso.enviado });

    await service.iniciarAnalise('p1', COORDENACAO);

    expect(tx.processo.updateMany.mock.calls[0][0].data).not.toHaveProperty('enviadoEm');
  });

  it('o reenvio mantém o motivo da pendência', async () => {
    const { service, atual } = montar({
      status: StatusProcesso.pendencia,
      observacaoAnalise: 'Apólice vencida',
    });

    await service.enviar('p1', REPRESENTANTE);

    expect(atual()).toMatchObject({
      status: StatusProcesso.enviado,
      observacaoAnalise: 'Apólice vencida',
    });
  });
});

describe('ProcessosService: transições recusadas', () => {
  it.each([
    ['enviar', COORDENACAO],
    ['iniciarAnalise', REPRESENTANTE],
    ['apontarPendencia', REPRESENTANTE],
    ['aprovar', REPRESENTANTE],
  ] as const)('%s com o perfil errado: 403 sem tocar no banco', async (acao, usuario) => {
    const { tx, service } = montar({ status: StatusProcesso.em_analise });
    const chamadas = {
      enviar: () => service.enviar('p1', usuario),
      iniciarAnalise: () => service.iniciarAnalise('p1', usuario),
      apontarPendencia: () => service.apontarPendencia('p1', { motivo: 'x' }, usuario),
      aprovar: () => service.aprovar('p1', usuario),
    };

    expect(await erroDe(chamadas[acao]())).toBeInstanceOf(ForbiddenException);
    expect(tx.processo.findFirst).not.toHaveBeenCalled();
  });

  it('processo inexistente ou fora do escopo: 404', async () => {
    const { service } = montar(null);

    expect(await erroDe(service.enviar('p1', REPRESENTANTE))).toBeInstanceOf(NotFoundException);
  });

  it('o representante só alcança processos da própria instituição (ABAC, #54)', async () => {
    const { tx, service } = montar();

    await service.enviar('p1', REPRESENTANTE);

    expect(tx.processo.findFirst).toHaveBeenCalledWith({
      where: { id: 'p1', criadoPor: { instituicao: 'UNDB' } },
    });
  });

  it.each([
    ['enviar', StatusProcesso.enviado],
    ['enviar', StatusProcesso.em_analise],
    ['enviar', StatusProcesso.aprovado],
    ['enviar', StatusProcesso.aguardando_assinaturas],
    ['enviar', StatusProcesso.concluido],
    ['iniciarAnalise', StatusProcesso.rascunho],
    ['iniciarAnalise', StatusProcesso.em_analise],
    ['iniciarAnalise', StatusProcesso.pendencia],
    ['iniciarAnalise', StatusProcesso.aprovado],
    ['apontarPendencia', StatusProcesso.enviado],
    ['apontarPendencia', StatusProcesso.pendencia],
    ['apontarPendencia', StatusProcesso.aguardando_assinaturas],
    ['apontarPendencia', StatusProcesso.concluido],
    ['aprovar', StatusProcesso.rascunho],
    ['aprovar', StatusProcesso.enviado],
    ['aprovar', StatusProcesso.pendencia],
    ['aprovar', StatusProcesso.aprovado],
    ['aprovar', StatusProcesso.aguardando_assinaturas],
  ] as const)('%s em %s: 409 transicao_invalida com o status atual', async (acao, status) => {
    const { tx, auditoria, service } = montar({ status });

    const erro = await erroDe(ACOES[acao](service));

    expect(erro).toBeInstanceOf(ConflictException);
    expect((erro as ConflictException).getResponse()).toMatchObject({
      erro: 'transicao_invalida',
      message: expect.stringContaining(`Processo em ${status}`),
    });
    expect(tx.processo.updateMany).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('status mudou entre a leitura e o UPDATE: 409 e nada é auditado', async () => {
    const { tx, auditoria, service } = montar({ status: StatusProcesso.enviado });
    tx.processo.updateMany.mockResolvedValueOnce({ count: 0 });

    const erro = await erroDe(service.iniciarAnalise('p1', COORDENACAO));

    expect(erro).toBeInstanceOf(ConflictException);
    expect((erro as ConflictException).getResponse()).toMatchObject({
      erro: 'transicao_invalida',
    });
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });
});

describe('ProcessosService: barramento do pacote incompleto no enviar (RF-08)', () => {
  it.each([StatusProcesso.rascunho, StatusProcesso.pendencia])(
    'em %s, pacote incompleto: 400 com as pendências, sem mudar o status nem auditar',
    async (status) => {
      const { tx, auditoria, service, atual } = montar(
        { status },
        {
          estagiarios: [
            estagiario({ id: 'e2', nome: 'Bia Lima', menorIdade: true, responsavelNome: 'Rita' }),
          ],
          documentos: [],
        },
      );

      const erro = await erroDe(service.enviar('p1', REPRESENTANTE));

      expect(erro).toBeInstanceOf(BadRequestException);
      expect((erro as BadRequestException).getResponse()).toEqual({
        erro: 'pacote_incompleto',
        pendencias: expect.arrayContaining([
          expect.objectContaining({ campo: 'apolice' }),
          expect.objectContaining({ campo: 'declaracao', estagiarioId: 'e2' }),
        ]),
      });
      expect(tx.processo.updateMany).not.toHaveBeenCalled();
      expect(auditoria.registrar).not.toHaveBeenCalled();
      expect(atual()?.status).toBe(status);
    },
  );

  it('processo sem estagiários: 400', async () => {
    const { service } = montar({}, { estagiarios: [] });

    const erro = await erroDe(service.enviar('p1', REPRESENTANTE));

    expect((erro as BadRequestException).getResponse()).toMatchObject({
      erro: 'pacote_incompleto',
      pendencias: [{ campo: 'estagiarios', motivo: 'processo sem estagiários' }],
    });
  });

  it('dados do TCE faltando: pendências com o nome do estagiário (mesma regra do #76)', async () => {
    const { service } = montar({}, { estagiarios: [estagiario({ cidade: null, cep: '' })] });

    const erro = await erroDe(service.enviar('p1', REPRESENTANTE));

    expect((erro as BadRequestException).getResponse()).toEqual({
      erro: 'pacote_incompleto',
      pendencias: [
        { campo: 'cidade', motivo: 'Ana Souza: cidade não informada', estagiarioId: 'e1' },
        { campo: 'cep', motivo: 'Ana Souza: CEP não informado', estagiarioId: 'e1' },
      ],
    });
  });

  it('tipo de estágio não informado: 400', async () => {
    const { service } = montar({ tipoEstagio: null });

    const erro = await erroDe(service.enviar('p1', REPRESENTANTE));

    expect((erro as BadRequestException).getResponse()).toMatchObject({
      pendencias: [{ campo: 'tipoEstagio' }],
    });
  });

  it('jornada acima do teto legal (#79): 400', async () => {
    const { service } = montar(
      {},
      {
        estagiarios: [estagiario({ horasPorDia: 8, horarioInicio: '07:00', horarioFim: '17:00' })],
      },
    );

    const erro = await erroDe(service.enviar('p1', REPRESENTANTE));

    expect((erro as BadRequestException).getResponse()).toMatchObject({
      erro: 'pacote_incompleto',
      pendencias: expect.arrayContaining([
        expect.objectContaining({
          campo: 'horasPorDia',
          motivo: expect.stringContaining('6 horas diárias'),
          estagiarioId: 'e1',
        }),
      ]),
    });
  });

  it('menor de idade sem nome do responsável: 400', async () => {
    const { service } = montar(
      {},
      {
        estagiarios: [estagiario({ menorIdade: true })],
        documentos: [
          ...DOCUMENTOS,
          { tipo: TipoDocumento.documento_pessoal, estagiarioId: 'e1' },
          { tipo: TipoDocumento.declaracao, estagiarioId: 'e1' },
        ],
      },
    );

    const erro = await erroDe(service.enviar('p1', REPRESENTANTE));

    expect((erro as BadRequestException).getResponse()).toMatchObject({
      pendencias: [{ campo: 'responsavelNome', estagiarioId: 'e1' }],
    });
  });

  it('sem supervisor e sem e-mail do estagiário: 400 (exigidos depois na assinatura)', async () => {
    const { service } = montar(
      { supervisorNome: null, supervisorEmail: '  ' },
      { estagiarios: [estagiario({ email: null })] },
    );

    const erro = await erroDe(service.enviar('p1', REPRESENTANTE));

    expect((erro as BadRequestException).getResponse()).toEqual({
      erro: 'pacote_incompleto',
      pendencias: [
        { campo: 'supervisorNome', motivo: 'nome do supervisor não informado' },
        { campo: 'supervisorEmail', motivo: 'e-mail do supervisor não informado' },
        { campo: 'email', motivo: 'Ana Souza: e-mail não informado', estagiarioId: 'e1' },
      ],
    });
  });

  it('confere o pacote só no enviar, e do processo certo', async () => {
    const { tx, service } = montar();

    await service.enviar('p1', REPRESENTANTE);

    expect(tx.documento.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { processoId: 'p1' } }),
    );
  });

  it('status inválido vem antes do pacote: 409, sem consultar documentos', async () => {
    const { tx, service } = montar({ status: StatusProcesso.em_analise }, { documentos: [] });

    expect(await erroDe(service.enviar('p1', REPRESENTANTE))).toBeInstanceOf(ConflictException);
    expect(tx.documento.findMany).not.toHaveBeenCalled();
  });

  it('as ações da coordenação não conferem o pacote', async () => {
    const { tx, service } = montar({ status: StatusProcesso.enviado }, { documentos: [] });

    await service.iniciarAnalise('p1', COORDENACAO);

    expect(tx.documento.findMany).not.toHaveBeenCalled();
  });
});

describe('ProcessosService: aviso ao representante depois da transição (linha 81)', () => {
  it('aprovar avisa "aprovado" depois de gravar a transição', async () => {
    const { tx, notificacoes, service } = montar({ status: StatusProcesso.em_analise });

    await service.aprovar('p1', COORDENACAO);

    expect(notificacoes.notificarStatus).toHaveBeenCalledWith('p1', 'aprovado');
    // Depois do UPDATE (transição já gravada), nunca antes.
    expect(tx.processo.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      notificacoes.notificarStatus.mock.invocationCallOrder[0],
    );
  });

  it.each([StatusProcesso.em_analise, StatusProcesso.aprovado])(
    'pendência a partir de %s avisa "pendencia"',
    async (status) => {
      const { notificacoes, service } = montar({ status });

      await service.apontarPendencia('p1', { motivo: 'Apólice vencida' }, COORDENACAO);

      expect(notificacoes.notificarStatus).toHaveBeenCalledWith('p1', 'pendencia');
    },
  );

  it('transição recusada não avisa ninguém', async () => {
    const { notificacoes, service } = montar({ status: StatusProcesso.rascunho });

    await erroDe(service.aprovar('p1', COORDENACAO));

    expect(notificacoes.notificarStatus).not.toHaveBeenCalled();
  });

  it.each([
    ['enviar', (s: ProcessosService) => s.enviar('p1', REPRESENTANTE), StatusProcesso.rascunho],
    [
      'iniciarAnalise',
      (s: ProcessosService) => s.iniciarAnalise('p1', COORDENACAO),
      StatusProcesso.enviado,
    ],
  ] as const)('%s não avisa o representante', async (_acao, chamar, status) => {
    const { notificacoes, service } = montar({ status });

    await chamar(service);

    expect(notificacoes.notificarStatus).not.toHaveBeenCalled();
  });
});

describe('ProcessosService: fluxo completo com edição', () => {
  const editavel = (service: ProcessosService, tx: unknown) =>
    erroDe(service.obterEditavel(tx as never, 'p1', REPRESENTANTE));

  it('rascunho → enviado → em_analise → pendencia → enviado → em_analise → aprovado', async () => {
    const { tx, service, atual } = montar();

    expect(await editavel(service, tx)).toMatchObject({ status: StatusProcesso.rascunho });

    await service.enviar('p1', REPRESENTANTE);
    expect(await editavel(service, tx)).toBeInstanceOf(ConflictException);

    await service.iniciarAnalise('p1', COORDENACAO);
    expect(await editavel(service, tx)).toBeInstanceOf(ConflictException);

    await service.apontarPendencia('p1', { motivo: 'Apólice vencida' }, COORDENACAO);
    // Na pendência o representante volta a poder corrigir.
    expect(await editavel(service, tx)).toMatchObject({ status: StatusProcesso.pendencia });

    await service.enviar('p1', REPRESENTANTE);
    expect(atual()?.status).toBe(StatusProcesso.enviado);
    expect(await editavel(service, tx)).toBeInstanceOf(ConflictException);

    await service.iniciarAnalise('p1', COORDENACAO);
    await service.aprovar('p1', COORDENACAO);
    expect(atual()?.status).toBe(StatusProcesso.aprovado);
    expect(await editavel(service, tx)).toBeInstanceOf(ConflictException);
  });
});

describe('ApontarPendenciaDto', () => {
  const validar = (corpo: object) =>
    validate(plainToInstance(ApontarPendenciaDto, corpo), { whitelist: true });

  it('apara o motivo', async () => {
    const dto = plainToInstance(ApontarPendenciaDto, { motivo: '  Apólice vencida  ' });
    expect(await validate(dto)).toEqual([]);
    expect(dto.motivo).toBe('Apólice vencida');
  });

  it.each([{}, { motivo: '' }, { motivo: '   ' }, { motivo: 42 }, { motivo: 'a'.repeat(2001) }])(
    'recusa %j',
    async (corpo) => {
      expect(await validar(corpo)).not.toEqual([]);
    },
  );
});
