import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AxiosError } from 'axios';
import { api } from './api.ts';
import { hashDoArquivo } from '../pages/NovoProcesso/pacote.ts';
import {
  ArquivoRepetidoError,
  corpoDoEstagiario,
  enviarProcesso,
  esquecerDocumento,
  novaRetomada,
  PacoteIncompletoError,
  UploadsIncompletosError,
  type DadosEnvio,
  type ExecutarUpload,
} from './processoService.ts';
import { enviarDocumento } from './uploadService.ts';
import { ESTAGIARIO_VAZIO, PROCESSO_VAZIO, type EstagiarioForm } from '../pages/NovoProcesso/validacao.ts';

vi.mock('./uploadService.ts', async (original) => ({
  ...(await original<typeof import('./uploadService.ts')>()),
  enviarDocumento: vi.fn(),
}));
const enviarDocumentoMock = vi.mocked(enviarDocumento);

const ana: EstagiarioForm = {
  ...ESTAGIARIO_VAZIO,
  nome: ' Ana Souza ',
  cpf: '529.982.247-25',
  matricula: '2024001',
  curso: 'Enfermagem',
  email: ' ANA@Teste.com ',
  periodo: '5',
  dataInicio: '2026-12-01',
  dataTermino: '2027-06-30',
  horasPorDia: '6',
  diasSemana: ['seg', 'qua'],
  horarioInicio: '08:00',
  horarioFim: '14:00',
  cidade: 'São Luís',
  uf: 'MA',
  cep: '65000-000',
};

const pdf = (nome: string) => new File([nome], nome, { type: 'application/pdf' });

function dados(): DadosEnvio {
  return {
    processo: {
      ...PROCESSO_VAZIO,
      tipoEstagio: 'obrigatorio',
      supervisorNome: ' Maria ',
      supervisorEmail: 'Maria@Saude.ma.gov.br',
    },
    estagiarios: [ana],
    arquivos: {
      plano_atividades: pdf('plano.pdf'),
      apolice: pdf('apolice.pdf'),
      lista_indicados: pdf('lista.pdf'),
      '529.982.247-25|documento_pessoal': pdf('pessoal.pdf'),
    },
  };
}

/** Roda o envio do slot como o useUploads faz: `true` se subiu, `false` se falhou. */
const executar: ExecutarUpload = async (_chave, envio) => {
  try {
    await envio({ onProgresso: () => {}, signal: new AbortController().signal });
    return true;
  } catch {
    return false;
  }
};

describe('corpoDoEstagiario', () => {
  it('converte o formulário para o DTO: texto limpo, dígitos, números e e-mail em minúsculas', () => {
    expect(corpoDoEstagiario(ana)).toEqual({
      nome: 'Ana Souza',
      cpf: '52998224725',
      matricula: '2024001',
      curso: 'Enfermagem',
      email: 'ana@teste.com',
      menorIdade: false,
      cidade: 'São Luís',
      uf: 'MA',
      cep: '65000000',
      periodo: 5,
      dataInicio: '2026-12-01',
      dataTermino: '2027-06-30',
      horasPorDia: 6,
      diasSemana: ['seg', 'qua'],
      horarioInicio: '08:00',
      horarioFim: '14:00',
    });
  });

  it('só manda o responsável quando o estagiário é menor de idade', () => {
    const menor = corpoDoEstagiario({ ...ana, menor: true, responsavel: ' Maria Souza ' });
    expect(menor).toMatchObject({ menorIdade: true, responsavelNome: 'Maria Souza' });
    expect(corpoDoEstagiario({ ...ana, responsavel: 'sobrou' })).not.toHaveProperty('responsavelNome');
  });
});

describe('enviarProcesso', () => {
  let post: MockInstance<typeof api.post>;
  let patch: MockInstance<typeof api.patch>;
  let apagar: MockInstance<typeof api.delete>;
  let get: MockInstance<typeof api.get>;
  let proximoEstagiario: number;
  let documentosNoServidor: { id: string; hashSha256: string; estagiarioId: string | null }[];

  beforeEach(() => {
    enviarDocumentoMock.mockReset();
    enviarDocumentoMock.mockImplementation(async (_id, d) => ({
      id: `doc-${d.tipo}-${d.estagiarioId ?? 'processo'}`,
      hashSha256: 'h',
    }));
    proximoEstagiario = 1;
    documentosNoServidor = [];
    post = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
      if (url === '/processos') return { data: { id: 'p1' } };
      if (url === '/processos/p1/estagiarios') return { data: { id: `e${proximoEstagiario++}` } };
      return { data: {} };
    });
    patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: {} });
    apagar = vi.spyOn(api, 'delete').mockResolvedValue({ data: {} });
    get = vi.spyOn(api, 'get').mockImplementation(async () => ({ data: documentosNoServidor }));
  });
  afterEach(() => vi.restoreAllMocks());

  it('cria o processo e o estagiário, sobe cada PDF e só então envia à coordenação', async () => {
    await enviarProcesso(dados(), novaRetomada(), executar);

    expect(post.mock.calls.map(([url]) => url)).toEqual([
      '/processos',
      '/processos/p1/estagiarios',
      '/processos/p1/enviar',
    ]);
    expect(post.mock.calls[0][1]).toEqual({
      tipoEstagio: 'obrigatorio',
      supervisorNome: 'Maria',
      supervisorEmail: 'maria@saude.ma.gov.br',
    });

    const envios = enviarDocumentoMock.mock.calls.map(([processoId, d]) => [processoId, d.tipo, d.estagiarioId]);
    expect(envios).toEqual([
      ['p1', 'plano_atividades', undefined],
      ['p1', 'apolice', undefined],
      ['p1', 'lista_indicados', undefined],
      ['p1', 'documento_pessoal', 'e1'],
    ]);
  });

  it('se um arquivo falhar, não envia o processo e guarda o que já foi feito', async () => {
    enviarDocumentoMock.mockImplementation(async (_id, d) => {
      if (d.tipo === 'apolice') throw new Error('sem rede');
      return { id: 'doc', hashSha256: 'h' };
    });
    const retomada = novaRetomada();

    await expect(enviarProcesso(dados(), retomada, executar)).rejects.toBeInstanceOf(UploadsIncompletosError);

    expect(post.mock.calls.map(([url]) => url)).not.toContain('/processos/p1/enviar');
    expect(retomada.processoId).toBe('p1');
    expect(Object.fromEntries(Object.entries(retomada.estagiarios).map(([cpf, e]) => [cpf, e.id]))).toEqual({
      '52998224725': 'e1',
    });
    expect([...retomada.enviados.keys()].sort()).toEqual(
      ['529.982.247-25|documento_pessoal', 'lista_indicados', 'plano_atividades'].sort(),
    );
  });

  it('na nova tentativa não recria nada nem reenvia o que já subiu', async () => {
    enviarDocumentoMock.mockRejectedValueOnce(new Error('x')); // o 1º arquivo falha só na primeira vez
    const retomada = novaRetomada();
    await expect(enviarProcesso(dados(), retomada, executar)).rejects.toBeInstanceOf(UploadsIncompletosError);
    post.mockClear();
    enviarDocumentoMock.mockClear();

    await enviarProcesso(dados(), retomada, executar);

    expect(post.mock.calls.map(([url]) => url)).toEqual(['/processos/p1/enviar']);
    expect(enviarDocumentoMock).toHaveBeenCalledTimes(1);
    expect(enviarDocumentoMock.mock.calls[0][1].tipo).toBe('plano_atividades');
  });

  describe('edições depois de uma falha parcial', () => {
    /** Primeira tentativa: tudo sobe, menos a apólice. Devolve a retomada para a segunda tentativa. */
    async function comFalhaNaApolice(d: DadosEnvio) {
      enviarDocumentoMock.mockImplementation(async (_id, doc) => {
        if (doc.tipo === 'apolice') throw new Error('sem rede');
        return { id: `doc-${doc.tipo}-${doc.estagiarioId ?? 'processo'}`, hashSha256: 'h' };
      });
      const retomada = novaRetomada();
      await expect(enviarProcesso(d, retomada, executar)).rejects.toBeInstanceOf(UploadsIncompletosError);
      // Daqui em diante os envios funcionam.
      enviarDocumentoMock.mockImplementation(async (_id, doc) => ({
        id: `novo-${doc.tipo}-${doc.estagiarioId ?? 'processo'}`,
        hashSha256: 'h',
      }));
      post.mockClear();
      enviarDocumentoMock.mockClear();
      return retomada;
    }

    it('dados do processo e do estagiário editados vão por PATCH, sem recriar nada', async () => {
      const d = dados();
      const retomada = await comFalhaNaApolice(d);

      const editado: DadosEnvio = {
        ...d,
        processo: { ...d.processo, supervisorNome: 'João' },
        estagiarios: [{ ...ana, curso: 'Fisioterapia' }],
      };
      await enviarProcesso(editado, retomada, executar);

      expect(patch.mock.calls.map(([url]) => url)).toEqual(['/processos/p1', '/processos/p1/estagiarios/e1']);
      expect(patch.mock.calls[0][1]).toMatchObject({ supervisorNome: 'João' });
      expect(patch.mock.calls[1][1]).toMatchObject({ curso: 'Fisioterapia' });
      expect(post.mock.calls.map(([url]) => url)).toEqual(['/processos/p1/enviar']);
    });

    it('sem edição não faz PATCH', async () => {
      const d = dados();
      const retomada = await comFalhaNaApolice(d);
      await enviarProcesso(d, retomada, executar);
      expect(patch).not.toHaveBeenCalled();
      expect(apagar).not.toHaveBeenCalled();
    });

    it('arquivo trocado depois de enviado: apaga o documento antigo antes de subir o novo', async () => {
      const d = dados();
      const retomada = await comFalhaNaApolice(d);

      esquecerDocumento(retomada, 'plano_atividades');
      const ordem: string[] = [];
      apagar.mockImplementation(async (url: string) => {
        ordem.push(`DELETE ${url}`);
        return { data: {} };
      });
      enviarDocumentoMock.mockImplementation(async (_id, doc) => {
        ordem.push(`UPLOAD ${doc.tipo}`);
        return { id: `novo-${doc.tipo}`, hashSha256: 'h' };
      });
      await enviarProcesso(
        { ...d, arquivos: { ...d.arquivos, plano_atividades: pdf('plano-novo.pdf') } },
        retomada,
        executar,
      );

      expect(ordem.slice(0, 2)).toEqual([
        'DELETE /processos/p1/documentos/doc-plano_atividades-processo',
        'UPLOAD plano_atividades',
      ]);
      expect(retomada.aApagar.size).toBe(0);
    });

    it('estagiário removido: apaga os documentos dele e depois ele, e o /enviar não trava', async () => {
      const bia: EstagiarioForm = { ...ana, nome: 'Bia', cpf: '111.444.777-35', email: 'bia@teste.com' };
      const d = dados();
      d.estagiarios = [ana, bia];
      d.arquivos['111.444.777-35|documento_pessoal'] = pdf('bia.pdf');
      const retomada = await comFalhaNaApolice(d);
      expect(Object.keys(retomada.estagiarios)).toHaveLength(2);

      // A Bia sai da tela; um documento dela ficou no servidor sem a tela saber o id.
      documentosNoServidor = [
        { id: 'doc-da-bia', hashSha256: 'x', estagiarioId: 'e2' },
        { id: 'doc-da-ana', hashSha256: 'y', estagiarioId: 'e1' },
      ];
      esquecerDocumento(retomada, '111.444.777-35|documento_pessoal');
      await enviarProcesso({ ...d, estagiarios: [ana] }, retomada, executar);

      const apagados = apagar.mock.calls.map(([url]) => url);
      expect(apagados).toEqual([
        '/processos/p1/documentos/doc-documento_pessoal-e2',
        '/processos/p1/documentos/doc-da-bia',
        '/processos/p1/estagiarios/e2',
      ]);
      expect(Object.keys(retomada.estagiarios)).toEqual(['52998224725']);
      expect(post.mock.calls.map(([url]) => url)).toContain('/processos/p1/enviar');
    });

    it('CPF trocado: o estagiário antigo sai do servidor e o novo é criado', async () => {
      const d = dados();
      const retomada = await comFalhaNaApolice(d);

      const novoCpf = '111.444.777-35';
      const trocado: DadosEnvio = {
        ...d,
        estagiarios: [{ ...ana, cpf: novoCpf }],
        arquivos: {
          ...d.arquivos,
          [`${novoCpf}|documento_pessoal`]: pdf('pessoal.pdf'),
        },
      };
      esquecerDocumento(retomada, '529.982.247-25|documento_pessoal');
      await enviarProcesso(trocado, retomada, executar);

      expect(apagar.mock.calls.map(([url]) => url)).toContain('/processos/p1/estagiarios/e1');
      expect(post.mock.calls.map(([url]) => url)).toContain('/processos/p1/estagiarios');
      expect(Object.keys(retomada.estagiarios)).toEqual(['11144477735']);
      const documentoPessoal = enviarDocumentoMock.mock.calls.find(([, doc]) => doc.tipo === 'documento_pessoal');
      expect(documentoPessoal?.[1].estagiarioId).toBe('e2');
    });
  });

  describe('arquivo que já chegou ao servidor', () => {
    it('409 na nova tentativa conta como enviado e guarda o id do documento', async () => {
      const arquivo = pdf('apolice.pdf');
      const hash = await hashDoArquivo(arquivo);
      if (!hash) return; // sem WebCrypto neste ambiente não há como achar o documento pelo hash
      documentosNoServidor = [{ id: 'doc-que-ja-subiu', hashSha256: hash, estagiarioId: null }];
      enviarDocumentoMock.mockImplementation(async (_id, doc) => {
        if (doc.tipo === 'apolice') throw new ArquivoRepetidoError();
        return { id: `doc-${doc.tipo}`, hashSha256: 'h' };
      });
      const retomada = novaRetomada();
      const d = dados();
      d.arquivos.apolice = arquivo;

      await enviarProcesso(d, retomada, executar);

      expect(retomada.enviados.get('apolice')).toBe('doc-que-ja-subiu');
      expect(post.mock.calls.map(([url]) => url)).toContain('/processos/p1/enviar');
      expect(get).toHaveBeenCalledWith('/processos/p1/documentos');
    });

    it('409 sem documento igual no servidor continua sendo falha do slot', async () => {
      documentosNoServidor = [];
      enviarDocumentoMock.mockImplementation(async (_id, doc) => {
        if (doc.tipo === 'apolice') throw new ArquivoRepetidoError();
        return { id: `doc-${doc.tipo}`, hashSha256: 'h' };
      });
      await expect(enviarProcesso(dados(), novaRetomada(), executar)).rejects.toBeInstanceOf(
        UploadsIncompletosError,
      );
    });
  });

  it('400 pacote_incompleto vira PacoteIncompletoError com os motivos da API', async () => {
    post.mockImplementation(async (url: string) => {
      if (url === '/processos') return { data: { id: 'p1' } };
      if (url === '/processos/p1/estagiarios') return { data: { id: 'e1' } };
      throw new AxiosError('bad', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 400,
        data: { erro: 'pacote_incompleto', pendencias: [{ campo: 'apolice', motivo: 'Apólice não anexado(a)' }] },
      } as never);
    });

    const erro = await enviarProcesso(dados(), novaRetomada(), executar).catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(PacoteIncompletoError);
    expect((erro as PacoteIncompletoError).pendencias).toEqual(['Apólice não anexado(a)']);
  });
});
