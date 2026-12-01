// Análise do processo pela coordenação da SES e correção pelo representante da UNDB, ligadas à API.
//
// O backend não guarda uma "decisão por documento": guarda os comentários (RF-12) e o status do
// processo (RF-07). A decisão que a tela mostra é derivada assim:
// - Rodada de análise = desde o último envio (processo.enviadoEm).
// - "Pendência": o documento tem comentário de pendência da rodada atual. Trocar o arquivo cria um
//   documento novo, e a pendência fica no histórico (o comentário perde o vínculo com o documento).
// - "Aprovado": com o processo já decidido (pendencia, aprovado, assinaturas, concluido), todo
//   documento sem pendência da rodada. Durante a análise, é a marcação da coordenação nesta sessão
//   (não vai para o servidor; aprovar o processo é que vale) ou o documento que passou intacto pela
//   rodada anterior.
// - "Não analisado": o resto.
import axios from 'axios';
import { api } from './api.ts';
import type { EnvioDeLinks } from './assinaturasProcessoService.ts';
import {
  ordenarResumos,
  podeAprovarProcesso,
  podeDecidir,
  podeDevolverProcesso,
  podeReenviar,
  podeSubstituir,
  progresso,
  documentosComPendencia,
  validarComentario,
  type Comentario,
  type DecisaoDoc,
  type DocumentoAnalise,
  type ProcessoAnalise,
  type ResumoProcesso,
  type TceDoProcesso,
  type TipoComentario,
} from '../pages/AnaliseProcesso/analise.ts';
import {
  numeroDoProcesso,
  STATUS_PROCESSO_LABEL,
  type StatusProcesso,
} from '../domain/processo.ts';
import { formatarDataCSV, gerarCSV, baixarCSV, hojeEmSaoPaulo } from '../lib/csv.ts';
import { ArquivoRepetidoError, enviarDocumento, type TipoEnvio } from './uploadService.ts';

export class ProcessoNaoEncontradoError extends Error {
  constructor() {
    super('processo não encontrado');
    this.name = 'ProcessoNaoEncontradoError';
  }
}

/** A API recusou a operação para o status atual (409). */
export class TransicaoInvalidaError extends Error {
  constructor(mensagem = 'operação não permitida no status atual') {
    super(mensagem);
    this.name = 'TransicaoInvalidaError';
  }
}

/** A API recusou por regra de negócio (400) e devolveu o que falta (`pendencias`). */
export class OperacaoRecusadaError extends Error {
  constructor(
    public readonly codigo: string | undefined,
    mensagem: string,
    public readonly pendencias: string[] = [],
  ) {
    super(mensagem);
    this.name = 'OperacaoRecusadaError';
  }
}

// --- Formatos da API ---

interface ProcessoApi {
  id: string;
  status: StatusProcesso;
  criadoPorId: string;
  criadoEm: string;
  enviadoEm: string | null;
  estagiarios: { id: string; nome: string }[];
}

interface DocumentoApi {
  id: string;
  tipo: string;
  estagiarioId: string | null;
  nomeArquivo: string;
  tamanhoBytes: number;
  hashSha256: string;
  enviadoPorId: string;
  criadoEm: string;
}

interface ComentarioApi {
  id: string;
  tipo: TipoComentario;
  texto: string;
  documentoId: string | null;
  criadoEm: string;
  autor: { id: string; nome: string; perfil: string };
}

const ROTULO_TIPO: Record<string, string> = {
  plano_atividades: 'Plano de atividades',
  apolice: 'Apólice de seguro',
  lista_indicados: 'Lista oficial de indicados',
  documento_pessoal: 'Documentos pessoais',
  declaracao: 'Declaração do responsável',
  termo_compromisso: 'Termo de Compromisso de Estágio (TCE)',
  oficio: 'Ofício',
  oficio_alteracao: 'Ofício de alteração',
  kit_estagio: 'Kit de estágio',
  anexo: 'Anexo',
};

export const rotuloDoTipo = (tipo: string) => ROTULO_TIPO[tipo] ?? tipo;

/**
 * L82-19: o documento do menor e o do responsável vão com o mesmo tipo. Quando o estagiário tem
 * mais de um documento pessoal, eles são numerados na ordem de envio, sem adivinhar qual é de quem.
 * Devolve o rótulo numerado por id do documento.
 */
function numerarDocumentosPessoais(documentos: DocumentoApi[]): Map<string, string> {
  const porEstagiario = new Map<string, DocumentoApi[]>();
  for (const d of documentos) {
    if (d.tipo !== 'documento_pessoal' || !d.estagiarioId) continue;
    porEstagiario.set(d.estagiarioId, [...(porEstagiario.get(d.estagiarioId) ?? []), d]);
  }
  const rotulos = new Map<string, string>();
  for (const grupo of porEstagiario.values()) {
    if (grupo.length < 2) continue;
    grupo
      .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm))
      .forEach((d, i) =>
        rotulos.set(d.id, `${rotuloDoTipo(d.tipo)} (${i + 1} de ${grupo.length})`),
      );
  }
  return rotulos;
}

// --- Erros da API → erros da tela ---

function traduzirErro(e: unknown): never {
  if (axios.isAxiosError(e) && e.response) {
    const { status, data } = e.response;
    const corpo = (typeof data === 'object' && data !== null ? data : {}) as Record<
      string,
      unknown
    >;
    const texto = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
    const mensagem = texto(corpo.motivo) ?? texto(corpo.message) ?? 'operação recusada';
    if (status === 404) throw new ProcessoNaoEncontradoError();
    if (status === 409) throw new TransicaoInvalidaError(mensagem);
    if (status === 400) {
      const pendencias = Array.isArray(corpo.pendencias)
        ? corpo.pendencias.filter((p): p is string => typeof p === 'string')
        : [];
      throw new OperacaoRecusadaError(texto(corpo.erro), mensagem, pendencias);
    }
  }
  throw e;
}

async function chamar<T>(requisicao: () => Promise<{ data: T }>): Promise<T> {
  try {
    return (await requisicao()).data;
  } catch (e) {
    traduzirErro(e);
  }
}

// --- Marcações de "aprovado" da coordenação durante a análise (só nesta aba) ---

const CHAVE_MARCACOES = 'ses:analise:aprovados';

function lerMarcacoes(): Record<string, string[]> {
  try {
    const bruto = sessionStorage.getItem(CHAVE_MARCACOES);
    const valor: unknown = bruto ? JSON.parse(bruto) : {};
    return typeof valor === 'object' && valor !== null ? (valor as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

/** A marcação vale para a rodada: um reenvio (novo enviadoEm) recomeça do zero. */
const chaveDaRodada = (p: ProcessoApi) => `${p.id}@${p.enviadoEm ?? ''}`;

function marcados(p: ProcessoApi): Set<string> {
  return new Set(lerMarcacoes()[chaveDaRodada(p)] ?? []);
}

function marcar(p: ProcessoApi, documentoId: string) {
  const todas = lerMarcacoes();
  const chave = chaveDaRodada(p);
  todas[chave] = [...new Set([...(todas[chave] ?? []), documentoId])];
  try {
    sessionStorage.setItem(CHAVE_MARCACOES, JSON.stringify(todas));
  } catch {
    // Sem armazenamento (aba privada): a marcação vale até a próxima leitura do processo.
  }
}

/** Marcações feitas quando o armazenamento falha; o mapa vive enquanto a página estiver aberta. */
const marcacoesEmMemoria = new Map<string, Set<string>>();

/** Apaga as marcações de "aprovado" desta aba (sair da conta, testes). */
export function esquecerMarcacoes() {
  marcacoesEmMemoria.clear();
  try {
    sessionStorage.removeItem(CHAVE_MARCACOES);
  } catch {
    // sem armazenamento: só a memória tinha marcações
  }
}

// --- Montagem do processo da tela ---

const comentarioDaTela = (c: ComentarioApi): Comentario => ({
  id: c.id,
  autor: c.autor.nome,
  tipo: c.tipo,
  texto: c.texto,
  criadoEm: c.criadoEm,
});

const STATUS_DECIDIDOS: readonly StatusProcesso[] = [
  'pendencia',
  'aprovado',
  'aguardando_assinaturas',
  'concluido',
];

export function montarProcesso(
  p: ProcessoApi,
  documentos: DocumentoApi[],
  comentarios: ComentarioApi[],
  aprovadosNaSessao: Set<string> = new Set(),
): ProcessoAnalise {
  const inicioRodada = p.enviadoEm ? Date.parse(p.enviadoEm) : -Infinity;
  const nomeDoEstagiario = new Map(p.estagiarios.map((e) => [e.id, e.nome]));
  const pendenciasAntigas = comentarios.filter(
    (c) => c.tipo === 'pendencia' && Date.parse(c.criadoEm) < inicioRodada,
  );
  // Última devolução antes desta rodada: o que já existia antes dela passou intacto pela rodada anterior.
  const ultimaDevolucao = pendenciasAntigas.length
    ? Math.max(...pendenciasAntigas.map((c) => Date.parse(c.criadoEm)))
    : null;

  // Pacote da UNDB: o que o criador do processo enviou. TCEs e retorno são da SES.
  const doPacote = documentos.filter((d) => d.enviadoPorId === p.criadoPorId);
  const numerados = numerarDocumentosPessoais(doPacote);

  const docs = doPacote.map((d): DocumentoAnalise => {
    const daqui = comentarios
      .filter((c) => c.documentoId === d.id)
      .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));
    const pendenteNaRodada = daqui.some(
      (c) => c.tipo === 'pendencia' && Date.parse(c.criadoEm) >= inicioRodada,
    );
    // Com o processo devolvido, o que entrou depois do envio é a nova versão anexada na correção:
    // ainda não foi analisada pela SES.
    const novaVersao = p.status === 'pendencia' && Date.parse(d.criadoEm) > inicioRodada;
    let decisao: DecisaoDoc = 'pendente';
    if (pendenteNaRodada) decisao = 'pendencia';
    else if (novaVersao) decisao = 'pendente';
    else if (STATUS_DECIDIDOS.includes(p.status)) decisao = 'aprovado';
    else if (aprovadosNaSessao.has(d.id)) decisao = 'aprovado';
    else if (ultimaDevolucao !== null && Date.parse(d.criadoEm) < ultimaDevolucao)
      decisao = 'aprovado';

    return {
      id: d.id,
      rotulo: numerados.get(d.id) ?? rotuloDoTipo(d.tipo),
      tipo: d.tipo,
      ...(d.estagiarioId && nomeDoEstagiario.has(d.estagiarioId)
        ? { estagiario: nomeDoEstagiario.get(d.estagiarioId) }
        : {}),
      estagiarioId: d.estagiarioId,
      nomeArquivo: d.nomeArquivo,
      tamanhoBytes: d.tamanhoBytes,
      hashSha256: d.hashSha256,
      versao: 1,
      decisao,
      comentarios: daqui.map(comentarioDaTela),
    };
  });

  const tces = documentos
    .filter((d) => d.tipo === 'termo_compromisso' && d.enviadoPorId !== p.criadoPorId)
    .map((d): TceDoProcesso => ({
      id: d.id,
      estagiarioId: d.estagiarioId,
      estagiario: (d.estagiarioId && nomeDoEstagiario.get(d.estagiarioId)) || '—',
      nomeArquivo: d.nomeArquivo,
      criadoEm: d.criadoEm,
    }));

  return {
    id: p.id,
    numero: numeroDoProcesso(p.id),
    status: p.status,
    criadoPorId: p.criadoPorId,
    instituicao: 'UNDB',
    criadoEm: p.criadoEm,
    enviadoEm: p.enviadoEm,
    estagiarios: p.estagiarios.length,
    listaEstagiarios: p.estagiarios.map((e) => ({ id: e.id, nome: e.nome })),
    documentos: docs,
    historico: comentarios
      .filter((c) => c.documentoId === null)
      .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm))
      .map((c) => ({ ...comentarioDaTela(c), perfil: c.autor.perfil })),
    tces,
  };
}

async function carregar(id: string) {
  const [processo, documentos, comentarios] = await Promise.all([
    chamar(() => api.get<ProcessoApi>(`/processos/${id}`)),
    chamar(() => api.get<DocumentoApi[]>(`/processos/${id}/documentos`)),
    chamar(() => api.get<ComentarioApi[]>(`/processos/${id}/comentarios`)),
  ]);
  return { processo, documentos, comentarios };
}

function aprovadosDe(p: ProcessoApi): Set<string> {
  return new Set([...marcados(p), ...(marcacoesEmMemoria.get(chaveDaRodada(p)) ?? [])]);
}

export async function buscarProcessoParaAnalise(id: string): Promise<ProcessoAnalise> {
  const { processo, documentos, comentarios } = await carregar(id);
  return montarProcesso(processo, documentos, comentarios, aprovadosDe(processo));
}

/** enviado → em_analise. */
export async function iniciarAnalise(id: string): Promise<ProcessoAnalise> {
  await chamar(() => api.post(`/processos/${id}/iniciar-analise`));
  return buscarProcessoParaAnalise(id);
}

export interface DecisaoDocumento {
  decisao: Exclude<DecisaoDoc, 'pendente'>;
  /** Obrigatório quando a decisão é `pendencia` (RF-12). */
  comentario?: string;
}

export async function decidirDocumento(
  id: string,
  docId: string,
  { decisao, comentario }: DecisaoDocumento,
): Promise<ProcessoAnalise> {
  const { processo, documentos, comentarios } = await carregar(id);
  if (!podeDecidir(processo.status)) throw new TransicaoInvalidaError();
  const atual = montarProcesso(processo, documentos, comentarios, aprovadosDe(processo));
  const alvo = atual.documentos.find((d) => d.id === docId);
  if (!alvo) throw new TransicaoInvalidaError('documento não pertence ao processo');

  if (decisao === 'pendencia') {
    const erro = validarComentario(comentario ?? '');
    if (erro) throw new TransicaoInvalidaError(erro);
    await chamar(() =>
      api.post(`/processos/${id}/documentos/${docId}/comentarios`, {
        tipo: 'pendencia',
        texto: (comentario ?? '').trim(),
      }),
    );
    return buscarProcessoParaAnalise(id);
  }

  // Pendência registrada é histórico: não volta a "aprovado" na mesma rodada.
  if (alvo.decisao === 'pendencia') {
    throw new TransicaoInvalidaError('documento já tem pendência registrada nesta rodada');
  }
  marcar(processo, docId);
  const emMemoria = marcacoesEmMemoria.get(chaveDaRodada(processo)) ?? new Set<string>();
  emMemoria.add(docId);
  marcacoesEmMemoria.set(chaveDaRodada(processo), emMemoria);
  return montarProcesso(processo, documentos, comentarios, aprovadosDe(processo));
}

/** Comentário livre: observação da coordenação ou resposta da UNDB (RF-12). */
export async function comentarDocumento(
  id: string,
  docId: string,
  tipo: Extract<TipoComentario, 'observacao' | 'resposta'>,
  texto: string,
): Promise<ProcessoAnalise> {
  const erro = validarComentario(texto);
  if (erro) throw new TransicaoInvalidaError(erro);
  await chamar(() =>
    api.post(`/processos/${id}/documentos/${docId}/comentarios`, { tipo, texto: texto.trim() }),
  );
  return buscarProcessoParaAnalise(id);
}

const LIMITE_MOTIVO = 2000;

/** Motivo geral da devolução (observacaoAnalise): a lista das pendências da rodada. */
export function motivoDaDevolucao(docs: DocumentoAnalise[]): string {
  const linhas = documentosComPendencia(docs).map((d) => {
    const texto = d.comentarios.filter((c) => c.tipo === 'pendencia').at(-1)?.texto ?? '';
    return `- ${d.rotulo}${d.estagiario ? ` (${d.estagiario})` : ''}: ${texto}`;
  });
  const motivo = `Documentos com pendência:\n${linhas.join('\n')}`;
  return motivo.length > LIMITE_MOTIVO ? `${motivo.slice(0, LIMITE_MOTIVO - 1)}…` : motivo;
}

/**
 * em_analise → aprovado ou → pendencia.
 * Em `aprovado` a coordenação gera os TCEs e inicia as assinaturas (POST /assinaturas/processos/:id/iniciar).
 */
export async function concluirAnalise(
  id: string,
  resultado: Extract<StatusProcesso, 'aprovado' | 'pendencia'>,
): Promise<ProcessoAnalise> {
  const atual = await buscarProcessoParaAnalise(id);
  const permitido =
    resultado === 'aprovado'
      ? podeAprovarProcesso(atual.status, atual.documentos)
      : podeDevolverProcesso(atual.status, atual.documentos);
  if (!permitido) throw new TransicaoInvalidaError();
  if (resultado === 'aprovado') {
    await chamar(() => api.post(`/processos/${id}/aprovar`));
  } else {
    await chamar(() =>
      api.post(`/processos/${id}/pendencia`, { motivo: motivoDaDevolucao(atual.documentos) }),
    );
  }
  return buscarProcessoParaAnalise(id);
}

// --- TCEs e assinaturas (L83) ---

/** Gera (ou regera) um TCE por estagiário. Processo em `aprovado`. */
export async function gerarTces(id: string): Promise<ProcessoAnalise> {
  await chamar(() => api.post(`/processos/${id}/tces`));
  return buscarProcessoParaAnalise(id);
}

/**
 * aprovado → aguardando_assinaturas: cria os signatários e envia os links (#70). Um link que não
 * sai não desfaz a transição: `linksComFalha` diz quantos ficaram para reenviar.
 */
export async function iniciarAssinaturas(
  id: string,
): Promise<{ processo: ProcessoAnalise; linksComFalha: number }> {
  const envio = await chamar(() =>
    api.post<Partial<EnvioDeLinks> | undefined>(`/assinaturas/processos/${id}/iniciar`),
  );
  return {
    processo: await buscarProcessoParaAnalise(id),
    linksComFalha: envio?.falhas?.length ?? 0,
  };
}

// --- Visão do representante ---

/** Item de GET /processos: os campos do processo, a contagem do lote e o nome de quem criou. */
export interface ProcessoListadoApi extends Omit<ProcessoApi, 'estagiarios'> {
  _count: { estagiarios: number };
  criadoPor?: { nome: string };
  atualizadoEm: string;
}

export interface ListaApi {
  itens: ProcessoListadoApi[];
  total: number;
  pagina: number;
  limite: number;
}

/** Painel da coordenação (L43): uma página de GET /processos, com filtro opcional de status. */
export async function listarProcessos(filtro: {
  status?: StatusProcesso;
  pagina?: number;
  limite?: number;
}): Promise<ListaApi> {
  const dados = await chamar(() =>
    api.get<ListaApi>('/processos', {
      params: {
        pagina: filtro.pagina ?? 1,
        limite: filtro.limite ?? 20,
        ...(filtro.status ? { status: filtro.status } : {}),
      },
    }),
  );
  // Resposta fora do formato (proxy, versão antiga da API): vira erro de carga, não tela quebrada.
  if (!dados || !Array.isArray(dados.itens) || typeof dados.total !== 'number') {
    throw new Error('resposta inesperada de GET /processos');
  }
  return dados;
}

const LIMITE_EXPORT = 100;

const CABECALHO_CSV = [
  'Número',
  'Status',
  'IES / Autor',
  'Criado em',
  'Enviado em',
  'Última atualização',
  'Estagiários',
];

function linhaDoProcesso(p: ProcessoListadoApi): string[] {
  return [
    numeroDoProcesso(p.id),
    STATUS_PROCESSO_LABEL[p.status] ?? p.status,
    p.criadoPor?.nome ?? '',
    formatarDataCSV(p.criadoEm),
    formatarDataCSV(p.enviadoEm),
    formatarDataCSV(p.atualizadoEm),
    String(p._count.estagiarios),
  ];
}

/**
 * Busca TODOS os processos que atendem ao filtro (percorrendo as páginas da API)
 * e gera o CSV. O nome do arquivo é processos-AAAA-MM-DD.csv.
 */
export async function exportarProcessosCSV(filtro: { status?: StatusProcesso }): Promise<void> {
  const todos: ProcessoListadoApi[] = [];
  let pagina = 1;
  let total = Infinity;
  while (todos.length < total) {
    const dados = await listarProcessos({ ...filtro, pagina, limite: LIMITE_EXPORT });
    total = dados.total;
    todos.push(...dados.itens);
    pagina++;
    if (dados.itens.length === 0) break;
  }
  const linhas = todos.map(linhaDoProcesso);
  const conteudo = gerarCSV(CABECALHO_CSV, linhas);
  const hoje = hojeEmSaoPaulo();
  baixarCSV(conteudo, `processos-${hoje}.csv`);
}

/** Visão do representante: os processos da instituição, com os devolvidos primeiro. */
export async function listarMeusProcessos(): Promise<ResumoProcesso[]> {
  const { itens } = await chamar(() =>
    api.get<ListaApi>('/processos', { params: { limite: 100 } }),
  );
  const resumos = await Promise.all(
    itens.map(async (item): Promise<ResumoProcesso> => {
      const [documentos, comentarios] = await Promise.all([
        chamar(() => api.get<DocumentoApi[]>(`/processos/${item.id}/documentos`)),
        chamar(() => api.get<ComentarioApi[]>(`/processos/${item.id}/comentarios`)),
      ]);
      const p = montarProcesso({ ...item, estagiarios: [] }, documentos, comentarios);
      const { analisados } = progresso(p.documentos);
      return {
        id: p.id,
        numero: p.numero,
        status: p.status,
        criadoEm: p.criadoEm,
        enviadoEm: p.enviadoEm,
        estagiarios: item._count.estagiarios,
        totalDocumentos: p.documentos.length,
        analisados,
        pendencias: p.status === 'pendencia' ? documentosComPendencia(p.documentos).length : 0,
      };
    }),
  );
  return ordenarResumos(resumos);
}

/**
 * Troca o arquivo de um documento em pendência por uma nova versão (RF-11): envia o novo e só
 * depois remove o antigo, para uma falha no meio nunca deixar o processo sem o documento. A
 * pendência antiga fica no histórico do processo.
 */
export async function substituirDocumento(
  id: string,
  docId: string,
  arquivo: File,
): Promise<ProcessoAnalise> {
  const atual = await buscarProcessoParaAnalise(id);
  const alvo = atual.documentos.find((d) => d.id === docId);
  if (!alvo) throw new TransicaoInvalidaError('documento não pertence ao processo');
  if (!podeSubstituir(atual.status, alvo)) throw new TransicaoInvalidaError();

  await enviarDocumento(id, {
    arquivo,
    tipo: alvo.tipo as TipoEnvio,
    ...(alvo.estagiarioId ? { estagiarioId: alvo.estagiarioId } : {}),
  });
  await chamar(() => api.delete(`/processos/${id}/documentos/${docId}`));
  return buscarProcessoParaAnalise(id);
}

/** pendencia → enviado: a coordenação volta a analisar (RF-07). */
export async function reenviarProcesso(id: string): Promise<ProcessoAnalise> {
  const atual = await buscarProcessoParaAnalise(id);
  if (!podeReenviar(atual.status, atual.documentos)) throw new TransicaoInvalidaError();
  await chamar(() => api.post(`/processos/${id}/enviar`));
  return buscarProcessoParaAnalise(id);
}

/**
 * Exclui um rascunho (L82-16). A API só apaga processo sem documentos, então eles saem antes. O
 * status é conferido aqui porque a API deixa remover documento também de processo em pendência. Se
 * algo falhar no meio, o rascunho continua lá e tentar de novo termina a exclusão.
 */
export async function excluirRascunho(id: string): Promise<void> {
  const { status } = await chamar(() => api.get<ProcessoApi>(`/processos/${id}`));
  if (status !== 'rascunho') throw new TransicaoInvalidaError();
  const documentos = await chamar(() => api.get<DocumentoApi[]>(`/processos/${id}/documentos`));
  for (const d of documentos) {
    await chamar(() => api.delete(`/processos/${id}/documentos/${d.id}`));
  }
  await chamar(() => api.delete(`/processos/${id}`));
}

export { ArquivoRepetidoError };
