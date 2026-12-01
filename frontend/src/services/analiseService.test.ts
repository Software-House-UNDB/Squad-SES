import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession } from '../auth/session.ts';
import { loginAs } from '../test-utils.tsx';
import { api } from './api.ts';
import {
  reiniciarServidorFalso,
  tornarRascunho,
  usarServidorFalso,
} from '../test/servidorFalsoAnalise.ts';
import {
  iniciarAssinaturas,
  buscarProcessoParaAnalise,
  concluirAnalise,
  decidirDocumento,
  excluirRascunho,
  iniciarAnalise,
  listarMeusProcessos,
  listarProcessos,
  montarProcesso,
  motivoDaDevolucao,
  ProcessoNaoEncontradoError,
  reenviarProcesso,
  substituirDocumento,
  TransicaoInvalidaError,
  ArquivoRepetidoError,
} from './analiseService.ts';

const DONO = 'rep-1';
const SES = 'coord-1';
const processoBase = {
  id: 'p1',
  criadoPorId: DONO,
  criadoEm: '2026-10-01T10:00:00.000Z',
  estagiarios: [{ id: 'e1', nome: 'Ana' }],
};
const documento = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  tipo: 'apolice',
  estagiarioId: null,
  nomeArquivo: `${id}.pdf`,
  tamanhoBytes: 10,
  hashSha256: id.padEnd(64, '0'),
  enviadoPorId: DONO,
  criadoEm: '2026-10-01T10:00:00.000Z',
  ...extra,
});
const pendencia = (documentoId: string | null, criadoEm: string) => ({
  id: `c-${documentoId}-${criadoEm}`,
  tipo: 'pendencia' as const,
  texto: 'Corrigir',
  documentoId,
  criadoEm,
  autor: { id: SES, nome: 'Coordenação', perfil: 'COORDENACAO_SES' },
});
const pdf = (conteudo: string, nome = 'novo.pdf') =>
  new File([conteudo], nome, { type: 'application/pdf' });

describe('montarProcesso: decisão por documento derivada dos comentários (unitário)', () => {
  it('pendência só vale na rodada atual (depois do último envio)', () => {
    const p = montarProcesso(
      { ...processoBase, status: 'em_analise', enviadoEm: '2026-11-10T10:00:00.000Z' },
      [documento('a'), documento('b')],
      [pendencia('a', '2026-11-11T10:00:00.000Z'), pendencia('b', '2026-11-05T10:00:00.000Z')],
    );
    expect(p.documentos.find((d) => d.id === 'a')?.decisao).toBe('pendencia');
    // A pendência de "b" é da rodada anterior e "b" já existia: passou intacto pela devolução.
    expect(p.documentos.find((d) => d.id === 'b')?.decisao).toBe('aprovado');
  });

  it('rascunho fica sem data de envio (a de criação não vale como envio)', () => {
    const p = montarProcesso({ ...processoBase, status: 'rascunho', enviadoEm: null }, [], []);
    expect(p.enviadoEm).toBeNull();
    expect(p.criadoEm).toBe(processoBase.criadoEm);
  });

  it('documento novo de uma rodada de reenvio volta a "não analisado"', () => {
    const p = montarProcesso(
      { ...processoBase, status: 'enviado', enviadoEm: '2026-11-10T10:00:00.000Z' },
      [documento('novo', { criadoEm: '2026-11-08T10:00:00.000Z' })],
      [pendencia(null, '2026-11-05T10:00:00.000Z')],
    );
    expect(p.documentos[0].decisao).toBe('pendente');
  });

  it('com o processo já decidido, todo documento sem pendência conta como aprovado', () => {
    const p = montarProcesso(
      { ...processoBase, status: 'aguardando_assinaturas', enviadoEm: '2026-11-10T10:00:00.000Z' },
      [documento('a')],
      [],
    );
    expect(p.documentos[0].decisao).toBe('aprovado');
  });

  it('o pacote é só o que o criador enviou; TCEs da SES vão para a lista de TCEs', () => {
    const p = montarProcesso(
      { ...processoBase, status: 'aprovado', enviadoEm: '2026-11-10T10:00:00.000Z' },
      [
        documento('pacote'),
        documento('tce', { tipo: 'termo_compromisso', enviadoPorId: SES, estagiarioId: 'e1' }),
        documento('oficio', { tipo: 'oficio', enviadoPorId: SES }),
      ],
      [],
    );
    expect(p.documentos.map((d) => d.id)).toEqual(['pacote']);
    expect(p.tces).toEqual([expect.objectContaining({ id: 'tce', estagiario: 'Ana' })]);
  });

  it('marcação da sessão aprova durante a análise, mas não apaga uma pendência', () => {
    const p = montarProcesso(
      { ...processoBase, status: 'em_analise', enviadoEm: '2026-11-10T10:00:00.000Z' },
      [documento('a'), documento('b')],
      [pendencia('a', '2026-11-11T10:00:00.000Z')],
      new Set(['a', 'b']),
    );
    expect(p.documentos.map((d) => d.decisao)).toEqual(['pendencia', 'aprovado']);
  });

  it('numera os documentos pessoais repetidos do mesmo estagiário (L82-19)', () => {
    const pessoal = (id: string, estagiarioId: string, criadoEm: string) =>
      documento(id, { tipo: 'documento_pessoal', estagiarioId, criadoEm });
    const p = montarProcesso(
      {
        ...processoBase,
        estagiarios: [
          { id: 'e1', nome: 'Ana' },
          { id: 'e2', nome: 'Bia' },
        ],
        status: 'em_analise',
        enviadoEm: '2026-11-10T10:00:00.000Z',
      },
      [
        pessoal('bia-2', 'e2', '2026-10-02T10:00:00.000Z'),
        pessoal('ana', 'e1', '2026-10-01T10:00:00.000Z'),
        pessoal('bia-1', 'e2', '2026-10-01T10:00:00.000Z'),
        documento('declaracao', { tipo: 'declaracao', estagiarioId: 'e2' }),
      ],
      [pendencia('bia-2', '2026-11-11T10:00:00.000Z')],
    );
    expect(Object.fromEntries(p.documentos.map((d) => [d.id, d.rotulo]))).toEqual({
      'bia-1': 'Documentos pessoais (1 de 2)',
      'bia-2': 'Documentos pessoais (2 de 2)',
      ana: 'Documentos pessoais',
      declaracao: 'Declaração do responsável',
    });
    // O motivo que vai para a UNDB diz qual dos dois tem a pendência.
    expect(motivoDaDevolucao(p.documentos)).toContain(
      '- Documentos pessoais (2 de 2) (Bia): Corrigir',
    );
  });

  it('o motivo da devolução lista as pendências e respeita o limite da API', () => {
    const p = montarProcesso(
      { ...processoBase, status: 'em_analise', enviadoEm: '2026-11-10T10:00:00.000Z' },
      [documento('a')],
      [{ ...pendencia('a', '2026-11-11T10:00:00.000Z'), texto: 'x'.repeat(5000) }],
    );
    const motivo = motivoDaDevolucao(p.documentos);
    expect(motivo.startsWith('Documentos com pendência:\n- Apólice de seguro: ')).toBe(true);
    expect(motivo.length).toBeLessThanOrEqual(2000);
  });
});

describe('analiseService contra a API (servidor falso)', () => {
  beforeEach(() => {
    clearSession();
    reiniciarServidorFalso();
    usarServidorFalso();
  });

  it('processo inexistente vira ProcessoNaoEncontradoError', async () => {
    loginAs('COORDENACAO_SES');
    await expect(buscarProcessoParaAnalise('nao-existe')).rejects.toBeInstanceOf(
      ProcessoNaoEncontradoError,
    );
  });

  it('transição recusada (409) vira TransicaoInvalidaError', async () => {
    loginAs('COORDENACAO_SES');
    await expect(iniciarAnalise('em-analise')).rejects.toBeInstanceOf(TransicaoInvalidaError);
  });

  it('ciclo completo: devolve, a UNDB corrige e reenvia, e a nova rodada recomeça a análise', async () => {
    loginAs('COORDENACAO_SES');
    await concluirAnalise('em-analise', 'pendencia');

    loginAs('REPRESENTANTE_UNDB');
    let p = await buscarProcessoParaAnalise('em-analise');
    expect(p.status).toBe('pendencia');
    const apolice = p.documentos.find((d) => d.tipo === 'apolice')!;
    expect(apolice.decisao).toBe('pendencia');
    await expect(reenviarProcesso('em-analise')).rejects.toBeInstanceOf(TransicaoInvalidaError);

    p = await substituirDocumento('em-analise', apolice.id, pdf('apolice-nova'));
    expect(p.documentos.filter((d) => d.decisao === 'pendencia')).toHaveLength(0);
    p = await reenviarProcesso('em-analise');
    expect(p.status).toBe('enviado');

    loginAs('COORDENACAO_SES');
    p = await buscarProcessoParaAnalise('em-analise');
    const nova = p.documentos.find((d) => d.tipo === 'apolice')!;
    expect(nova.decisao).toBe('pendente');
    // Os que não mudaram continuam aprovados da rodada anterior.
    expect(p.documentos.filter((d) => d.decisao === 'aprovado')).toHaveLength(6);
  });

  it('o mesmo arquivo duas vezes no processo é ArquivoRepetidoError e nada muda', async () => {
    loginAs('REPRESENTANTE_UNDB');
    const p = await buscarProcessoParaAnalise('devolvido');
    const [primeiro, segundo] = p.documentos.filter((d) => d.decisao === 'pendencia');
    await substituirDocumento('devolvido', primeiro.id, pdf('igual'));
    await expect(substituirDocumento('devolvido', segundo.id, pdf('igual'))).rejects.toBeInstanceOf(
      ArquivoRepetidoError,
    );
    const depois = await buscarProcessoParaAnalise('devolvido');
    expect(depois.documentos.find((d) => d.id === segundo.id)?.decisao).toBe('pendencia');
  });

  it('aprovar documento com pendência da rodada é recusado', async () => {
    loginAs('COORDENACAO_SES');
    const p = await buscarProcessoParaAnalise('em-analise');
    const apolice = p.documentos.find((d) => d.decisao === 'pendencia')!;
    await expect(
      decidirDocumento('em-analise', apolice.id, { decisao: 'aprovado' }),
    ).rejects.toBeInstanceOf(TransicaoInvalidaError);
  });

  it('lista do painel filtra por status e esconde rascunhos da coordenação', async () => {
    loginAs('COORDENACAO_SES');
    const todos = await listarProcessos({});
    expect(todos.total).toBe(4);
    const pendentes = await listarProcessos({ status: 'pendencia' });
    expect(pendentes.itens.map((p) => p.id)).toEqual(['devolvido']);
  });

  it('iniciar assinaturas conta os links que a API não conseguiu enviar', async () => {
    loginAs('COORDENACAO_SES');
    const post = vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: { enviados: 4, falhas: [{ signatarioId: 's1', papel: 'SUPERVISOR' }] },
    });
    await expect(iniciarAssinaturas('demo')).resolves.toMatchObject({ linksComFalha: 1 });
    post.mockResolvedValueOnce({ data: { enviados: 5, falhas: [] } });
    await expect(iniciarAssinaturas('demo')).resolves.toMatchObject({ linksComFalha: 0 });
    post.mockRestore();
  });

  it('meus processos: devolvido primeiro, com a contagem de pendências', async () => {
    loginAs('REPRESENTANTE_UNDB');
    const lista = await listarMeusProcessos();
    expect(lista[0]).toMatchObject({ id: 'devolvido', pendencias: 2, totalDocumentos: 7 });
    // Em análise a pendência ainda é provisória: o representante não a vê.
    expect(lista.find((r) => r.id === 'em-analise')?.pendencias).toBe(0);
  });
});

describe('excluirRascunho (L82-16)', () => {
  beforeEach(() => {
    clearSession();
    reiniciarServidorFalso();
    usarServidorFalso();
    loginAs('REPRESENTANTE_UNDB');
  });

  it('remove os documentos e depois o processo', async () => {
    tornarRascunho('demo');
    const apagar = vi.spyOn(api, 'delete');

    await excluirRascunho('demo');

    const rotas = apagar.mock.calls.map(([url]) => url);
    expect(rotas).toHaveLength(8);
    expect(rotas.slice(0, -1).every((r) => r.startsWith('/processos/demo/documentos/'))).toBe(true);
    expect(rotas.at(-1)).toBe('/processos/demo');
    await expect(buscarProcessoParaAnalise('demo')).rejects.toBeInstanceOf(
      ProcessoNaoEncontradoError,
    );
    apagar.mockRestore();
  });

  // A API deixa o representante remover documento de processo em pendência: nada pode sair.
  it.each(['devolvido', 'demo', 'aprovado'])('recusa o processo %s sem apagar nada', async (id) => {
    const apagar = vi.spyOn(api, 'delete');

    await expect(excluirRascunho(id)).rejects.toBeInstanceOf(TransicaoInvalidaError);

    expect(apagar).not.toHaveBeenCalled();
    apagar.mockRestore();
  });
});
