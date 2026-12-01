// Servidor falso, em memória, das rotas que as telas de análise usam. Segue as regras do backend
// (máquina de estados, quem comenta o quê, visibilidade das pendências, arquivo repetido) para os
// testes das telas exercitarem o mesmo caminho da produção: tela → serviço → axios → "API".
import {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { loadUsuario } from '../auth/session.ts';
import { api } from '../services/api.ts';
import { esquecerMarcacoes } from '../services/analiseService.ts';

type Status =
  | 'rascunho'
  | 'enviado'
  | 'em_analise'
  | 'pendencia'
  | 'aprovado'
  | 'aguardando_assinaturas'
  | 'concluido';

interface Processo {
  id: string;
  status: Status;
  criadoPorId: string;
  criadoEm: string;
  atualizadoEm: string;
  enviadoEm: string | null;
  observacaoAnalise: string | null;
  estagiarios: { id: string; nome: string }[];
}

interface Documento {
  id: string;
  processoId: string;
  tipo: string;
  estagiarioId: string | null;
  nomeArquivo: string;
  tamanhoBytes: number;
  hashSha256: string;
  enviadoPorId: string;
  criadoEm: string;
}

interface Comentario {
  id: string;
  processoId: string;
  documentoId: string | null;
  tipo: 'pendencia' | 'observacao' | 'resposta';
  texto: string;
  criadoEm: string;
  autor: { id: string; nome: string; perfil: string };
}

interface Signatario {
  id: string;
  documentoId: string;
  papel: string;
  nome: string;
  email: string;
  assinado: boolean;
}

const REPRESENTANTE = 'rep-1';
const COORDENACAO = 'coord-1';
const AUTOR_SES = { id: COORDENACAO, nome: 'Coordenação SES', perfil: 'COORDENACAO_SES' };

let processos: Record<string, Processo> = {};
let documentos: Documento[] = [];
let comentarios: Comentario[] = [];
let signatarios: Signatario[] = [];
let sequencia = 0;
/** Relógio do servidor: cada escrita anda 1 minuto (as rodadas de análise dependem da ordem). */
let agora = Date.parse('2026-11-20T12:00:00.000Z');
const novoId = (prefixo: string) => `${prefixo}-${++sequencia}`;
const marcarTempo = () => new Date((agora += 60_000)).toISOString();

/** Hex de 64 caracteres derivado do conteúdo: mesmo conteúdo, mesmo "SHA-256". */
function hashDe(texto: string): string {
  let h = 0;
  for (const c of texto) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({ length: 8 }, (_, i) =>
    ((h ^ (i * 2654435761)) >>> 0).toString(16).padStart(8, '0'),
  ).join('');
}

function doc(
  processoId: string,
  chave: string,
  tipo: string,
  estagiarioId: string | null,
  criadoEm: string,
): Documento {
  return {
    id: `${processoId}:${chave}`,
    processoId,
    tipo,
    estagiarioId,
    nomeArquivo: `${chave}.pdf`,
    tamanhoBytes: 180_000 + chave.length * 17_000,
    hashSha256: hashDe(`${processoId}:${chave}`),
    enviadoPorId: REPRESENTANTE,
    criadoEm,
  };
}

function pacote(processoId: string, criadoEm: string): Documento[] {
  const ana = `${processoId}:ana`;
  const bia = `${processoId}:bia`;
  return [
    doc(processoId, 'plano-atividades', 'plano_atividades', null, criadoEm),
    doc(processoId, 'apolice', 'apolice', null, criadoEm),
    doc(processoId, 'lista-indicados', 'lista_indicados', null, criadoEm),
    doc(processoId, 'pessoais-ana', 'documento_pessoal', ana, criadoEm),
    doc(processoId, 'pessoais-bia', 'documento_pessoal', bia, criadoEm),
    doc(processoId, 'identidade-resp-bia', 'documento_pessoal', bia, criadoEm),
    doc(processoId, 'declaracao-resp-bia', 'declaracao', bia, criadoEm),
  ];
}

function processo(id: string, status: Status, enviadoEm: string): Processo {
  return {
    id,
    status,
    criadoPorId: REPRESENTANTE,
    criadoEm: '2026-10-01T10:00:00.000Z',
    atualizadoEm: enviadoEm,
    enviadoEm,
    observacaoAnalise: null,
    estagiarios: [
      { id: `${id}:ana`, nome: 'Ana Souza' },
      { id: `${id}:bia`, nome: 'Bia Lima' },
    ],
  };
}

function pendencia(processoId: string, chave: string, texto: string, criadoEm: string): Comentario {
  return {
    id: novoId('c'),
    processoId,
    documentoId: `${processoId}:${chave}`,
    tipo: 'pendencia',
    texto,
    criadoEm,
    autor: AUTOR_SES,
  };
}

/** Volta aos 4 processos de exemplo: enviado, em análise, devolvido e aguardando assinaturas. */
export function reiniciarServidorFalso() {
  sequencia = 0;
  agora = Date.parse('2026-11-20T12:00:00.000Z');
  esquecerMarcacoes();
  const antes = '2026-10-01T10:00:00.000Z';
  processos = {
    demo: processo('demo', 'enviado', '2026-11-10T13:20:00.000Z'),
    'em-analise': processo('em-analise', 'em_analise', '2026-11-05T09:10:00.000Z'),
    devolvido: processo('devolvido', 'pendencia', '2026-11-03T11:00:00.000Z'),
    aprovado: processo('aprovado', 'aguardando_assinaturas', '2026-10-30T16:45:00.000Z'),
  };
  documentos = Object.keys(processos).flatMap((id) => pacote(id, antes));
  comentarios = [
    pendencia(
      'em-analise',
      'apolice',
      'A apólice está vencida. Envie a vigente.',
      '2026-11-12T14:05:00.000Z',
    ),
    pendencia(
      'devolvido',
      'apolice',
      'A apólice está vencida. Envie a vigente.',
      '2026-11-14T10:30:00.000Z',
    ),
    pendencia(
      'devolvido',
      'declaracao-resp-bia',
      'Falta a assinatura do responsável na declaração.',
      '2026-11-14T10:30:00.000Z',
    ),
  ];
  // Aguardando assinaturas: um TCE por estagiário, gerado pela SES, com 4 signatários.
  signatarios = [];
  for (const e of processos.aprovado.estagiarios) {
    const tce: Documento = {
      ...doc('aprovado', `tce-${e.nome}`, 'termo_compromisso', e.id, '2026-11-01T10:00:00.000Z'),
      enviadoPorId: COORDENACAO,
    };
    documentos.push(tce);
    for (const papel of ['REPRESENTANTE_UNDB', 'SUPERVISOR', 'DIRETOR_ESP', 'ESTAGIARIO']) {
      signatarios.push({
        id: novoId('s'),
        documentoId: tce.id,
        papel,
        nome: papel === 'ESTAGIARIO' ? e.nome : `Pessoa ${papel}`,
        email: 'pessoa@exemplo.test',
        assinado: papel === 'DIRETOR_ESP',
      });
    }
  }
  // Na análise em andamento, a coordenação já tinha conferido dois documentos nesta aba.
  try {
    sessionStorage.setItem(
      'ses:analise:aprovados',
      JSON.stringify({
        [`em-analise@${processos['em-analise'].enviadoEm}`]: [
          'em-analise:plano-atividades',
          'em-analise:lista-indicados',
        ],
      }),
    );
  } catch {
    // sem armazenamento no ambiente de teste: os testes que dependem disso falham e avisam
  }
}

/** Transforma um processo de exemplo em rascunho (nunca enviado). */
export function tornarRascunho(id: string) {
  processos[id].status = 'rascunho';
  processos[id].enviadoEm = null;
}

// --- Respostas ---

class Falha {
  constructor(
    public status: number,
    public corpo: Record<string, unknown>,
  ) {}
}

const naoEncontrado = () => new Falha(404, { message: 'Processo não encontrado' });
const conflito = (erro: string, message: string) => new Falha(409, { erro, message });

function perfilAtual(): string {
  return loadUsuario()?.perfil ?? 'ANONIMO';
}

function obter(id: string): Processo {
  if (!Object.hasOwn(processos, id)) throw naoEncontrado();
  const p = processos[id];
  if (perfilAtual() === 'COORDENACAO_SES' && p.status === 'rascunho') throw naoEncontrado();
  return p;
}

const TRANSICOES: Record<string, { de: Status[]; para: Status; perfil: string }> = {
  enviar: { de: ['rascunho', 'pendencia'], para: 'enviado', perfil: 'REPRESENTANTE_UNDB' },
  'iniciar-analise': { de: ['enviado'], para: 'em_analise', perfil: 'COORDENACAO_SES' },
  pendencia: { de: ['em_analise', 'aprovado'], para: 'pendencia', perfil: 'COORDENACAO_SES' },
  aprovar: { de: ['em_analise'], para: 'aprovado', perfil: 'COORDENACAO_SES' },
};

const REGRAS_COMENTARIO: Record<Comentario['tipo'], { perfil: string; status: Status[] }> = {
  pendencia: { perfil: 'COORDENACAO_SES', status: ['enviado', 'em_analise', 'pendencia'] },
  observacao: { perfil: 'COORDENACAO_SES', status: ['enviado', 'em_analise', 'pendencia'] },
  resposta: { perfil: 'REPRESENTANTE_UNDB', status: ['pendencia'] },
};

async function rotear(
  metodo: string,
  url: string,
  params: Record<string, unknown>,
  corpo: unknown,
): Promise<unknown> {
  const partes = url.replace(/^\/+/, '').split('/').map(decodeURIComponent);
  const perfil = perfilAtual();

  // GET /processos
  if (metodo === 'get' && partes.length === 1 && partes[0] === 'processos') {
    const status = params.status as Status | undefined;
    const lista = Object.values(processos)
      .filter((p) => !(perfil === 'COORDENACAO_SES' && p.status === 'rascunho'))
      .filter((p) => !status || p.status === status);
    const pagina = Number(params.pagina ?? 1);
    const limite = Number(params.limite ?? 20);
    const itens = lista
      .slice((pagina - 1) * limite, pagina * limite)
      .map(({ estagiarios, ...p }) => ({
        ...p,
        _count: { estagiarios: estagiarios.length },
        criadoPor: { nome: 'Representante UNDB' },
      }));
    return { itens, total: lista.length, pagina, limite };
  }

  if (partes[0] === 'processos' && partes.length >= 2) {
    const p = obter(partes[1]);

    if (partes.length === 2 && metodo === 'get') return p;

    // DELETE /processos/:id — só rascunho sem documentos.
    if (partes.length === 2 && metodo === 'delete') {
      if (perfil !== 'REPRESENTANTE_UNDB') throw new Falha(403, { message: 'perfil' });
      if (p.status !== 'rascunho')
        throw new Falha(409, { message: 'Só é possível excluir um rascunho' });
      if (documentos.some((d) => d.processoId === p.id))
        throw new Falha(409, { message: 'Processo possui documentos enviados' });
      delete processos[p.id];
      return null;
    }

    if (partes.length === 3 && metodo === 'post' && partes[2] in TRANSICOES) {
      const regra = TRANSICOES[partes[2]];
      if (perfil !== regra.perfil) throw new Falha(403, { message: 'perfil' });
      if (!regra.de.includes(p.status))
        throw conflito('transicao_invalida', `Processo em ${p.status} não pode`);
      p.status = regra.para;
      p.atualizadoEm = marcarTempo();
      if (partes[2] === 'enviar') p.enviadoEm = p.atualizadoEm;
      if (partes[2] === 'pendencia')
        p.observacaoAnalise = String((corpo as { motivo?: unknown })?.motivo ?? '');
      return p;
    }

    if (partes[2] === 'documentos') {
      // GET /processos/:id/documentos
      if (partes.length === 3 && metodo === 'get')
        return documentos.filter((d) => d.processoId === p.id);

      // POST /processos/:id/documentos (multipart)
      if (partes.length === 3 && metodo === 'post') {
        const form = corpo as FormData;
        const arquivo = form.get('arquivo') as File;
        if (perfil === 'REPRESENTANTE_UNDB' && !['rascunho', 'pendencia'].includes(p.status)) {
          throw conflito('status_invalido', `Processo em ${p.status} não aceita documentos`);
        }
        // O File do jsdom não tem .text(): lê pelo FileReader.
        const conteudo = await new Promise<string>((resolve, reject) => {
          const leitor = new FileReader();
          leitor.onload = () => resolve(String(leitor.result));
          leitor.onerror = () => reject(leitor.error);
          leitor.readAsText(arquivo);
        });
        const hash = hashDe(conteudo);
        if (documentos.some((d) => d.processoId === p.id && d.hashSha256 === hash)) {
          throw conflito('arquivo_repetido', 'Documento já enviado neste processo');
        }
        const novo: Documento = {
          id: novoId('d'),
          processoId: p.id,
          tipo: String(form.get('tipo')),
          estagiarioId: (form.get('estagiarioId') as string | null) ?? null,
          nomeArquivo: arquivo.name,
          tamanhoBytes: arquivo.size,
          hashSha256: hash,
          enviadoPorId: perfil === 'COORDENACAO_SES' ? COORDENACAO : p.criadoPorId,
          criadoEm: marcarTempo(),
        };
        documentos.push(novo);
        return novo;
      }

      // GET /processos/:id/documentos/:docId/url — URL assinada de curta duração.
      if (partes.length === 5 && partes[4] === 'url' && metodo === 'get') {
        if (!documentos.some((d) => d.processoId === p.id && d.id === partes[3]))
          throw new Falha(404, { message: 'Documento não encontrado' });
        return {
          url: `https://arquivos.falso/${partes[3]}.pdf`,
          expiraEm: new Date(Date.parse(marcarTempo()) + 5 * 60_000).toISOString(),
        };
      }

      // DELETE /processos/:id/documentos/:docId — o comentário fica, sem o vínculo (SetNull).
      if (partes.length === 4 && metodo === 'delete') {
        const antes = documentos.length;
        documentos = documentos.filter((d) => !(d.processoId === p.id && d.id === partes[3]));
        if (documentos.length === antes)
          throw new Falha(404, { message: 'Documento não encontrado' });
        for (const c of comentarios) if (c.documentoId === partes[3]) c.documentoId = null;
        return null;
      }

      // POST /processos/:id/documentos/:docId/comentarios
      if (partes.length === 5 && partes[4] === 'comentarios' && metodo === 'post') {
        const { tipo, texto } = corpo as { tipo: Comentario['tipo']; texto: string };
        const regra = REGRAS_COMENTARIO[tipo];
        if (perfil !== regra.perfil) throw new Falha(403, { message: 'perfil' });
        if (!regra.status.includes(p.status))
          throw conflito('status_invalido', `Processo em ${p.status}`);
        if (!documentos.some((d) => d.id === partes[3] && d.processoId === p.id)) {
          throw new Falha(404, { message: 'Documento não encontrado' });
        }
        const novo: Comentario = {
          id: novoId('c'),
          processoId: p.id,
          documentoId: partes[3],
          tipo,
          texto,
          criadoEm: marcarTempo(),
          autor:
            perfil === 'COORDENACAO_SES'
              ? AUTOR_SES
              : { id: REPRESENTANTE, nome: 'Representante UNDB', perfil: 'REPRESENTANTE_UNDB' },
        };
        comentarios.push(novo);
        return novo;
      }
    }

    // GET /processos/:id/comentarios — a UNDB não vê as anotações da SES durante a análise.
    if (partes.length === 3 && partes[2] === 'comentarios' && metodo === 'get') {
      const rascunhoDaSes =
        perfil !== 'COORDENACAO_SES' && ['enviado', 'em_analise'].includes(p.status);
      return comentarios
        .filter((c) => c.processoId === p.id)
        .filter((c) => !rascunhoDaSes || c.tipo === 'resposta');
    }

    // POST /processos/:id/tces
    if (partes.length === 3 && partes[2] === 'tces' && metodo === 'post') {
      if (p.status !== 'aprovado') throw conflito('status_invalido', `Processo em ${p.status}`);
      documentos = documentos.filter(
        (d) => !(d.processoId === p.id && d.tipo === 'termo_compromisso'),
      );
      for (const e of p.estagiarios) {
        documentos.push({
          ...doc(p.id, `tce-${e.id}-${++sequencia}`, 'termo_compromisso', e.id, marcarTempo()),
          enviadoPorId: COORDENACAO,
        });
      }
      return { criados: p.estagiarios.length };
    }
  }

  if (partes[0] === 'assinaturas' && partes[1] === 'processos') {
    const p = obter(partes[2]);
    if (partes.length === 4 && partes[3] === 'iniciar' && metodo === 'post') {
      if (p.status !== 'aprovado') throw conflito('transicao_invalida', `Processo em ${p.status}`);
      const tces = documentos.filter(
        (d) => d.processoId === p.id && d.tipo === 'termo_compromisso',
      );
      if (tces.length < p.estagiarios.length) {
        throw new Falha(400, { erro: 'assinatura_incompleta', pendencias: ['TCE não gerado'] });
      }
      p.status = 'aguardando_assinaturas';
      return {
        processoId: p.id,
        status: p.status,
        signatariosCriados: tces.length * 4,
        enviados: tces.length * 3,
        falhas: [],
      };
    }
    if (partes.length === 3 && metodo === 'get') {
      return {
        id: p.id,
        status: p.status,
        documentos: documentos
          .filter((d) => d.processoId === p.id && d.tipo === 'termo_compromisso')
          .map((d) => ({
            id: d.id,
            tipo: d.tipo,
            nomeArquivo: d.nomeArquivo,
            estagiarioId: d.estagiarioId,
            codigoValidacao: null,
            signatarios: signatarios
              .filter((s) => s.documentoId === d.id)
              .map((s) => ({
                id: s.id,
                papel: s.papel,
                nome: s.nome,
                email: s.email,
                usuarioId: null,
                linkEnviadoEm: '2026-11-02T10:00:00.000Z',
                tokenExpiraEm: '2026-11-09T10:00:00.000Z',
                assinatura: s.assinado
                  ? {
                      assinadoEm: '2026-11-03T10:00:00.000Z',
                      metodo: 'OTP',
                      nivel: 'SIMPLES',
                      hashSha256: d.hashSha256,
                    }
                  : null,
              })),
          })),
      };
    }
    if (partes.length === 4 && partes[3] === 'reenviar-links' && metodo === 'post')
      return { enviados: 1, falhas: [] };
  }

  if (partes[0] === 'assinaturas' && partes[1] === 'signatarios' && partes[3] === 'reenviar-link')
    return {};

  throw new Falha(404, { message: `rota sem servidor falso: ${metodo.toUpperCase()} ${url}` });
}

/** Liga o servidor falso no `api` (axios). Chame no beforeEach, junto com reiniciarServidorFalso(). */
export function usarServidorFalso() {
  api.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
    const metodo = (config.method ?? 'get').toLowerCase();
    let corpo: unknown = config.data;
    if (typeof corpo === 'string' && corpo !== '') corpo = JSON.parse(corpo);
    const resposta = (data: unknown, status: number): AxiosResponse => ({
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders(),
      config,
    });
    try {
      const data = await rotear(
        metodo,
        config.url ?? '',
        (config.params ?? {}) as Record<string, unknown>,
        corpo,
      );
      return resposta(structuredClone(data), metodo === 'delete' ? 204 : 200);
    } catch (e) {
      if (!(e instanceof Falha)) throw e;
      const r = resposta(e.corpo, e.status);
      throw new AxiosError(
        `Request failed with status code ${e.status}`,
        AxiosError.ERR_BAD_REQUEST,
        config,
        null,
        r,
      );
    }
  };
}
