import axios from 'axios';
import { api } from './api.ts';
import { ArquivoRepetidoError, enviarDocumento } from './uploadService.ts';
import { apenasDigitos, type EstagiarioForm, type ProcessoForm } from '../pages/NovoProcesso/validacao.ts';
import {
  DOCS_DO_PROCESSO,
  docsDoEstagiario,
  hashDoArquivo,
  type SlotDoc,
} from '../pages/NovoProcesso/pacote.ts';

export { ArquivoRepetidoError } from './uploadService.ts';

/** Algum arquivo não subiu. O motivo de cada um aparece no próprio slot; os já enviados ficam guardados. */
export class UploadsIncompletosError extends Error {
  constructor() {
    super('nem todos os arquivos foram enviados');
    this.name = 'UploadsIncompletosError';
  }
}

/** O servidor recusou o envio (400 `pacote_incompleto`): `pendencias` são os motivos devolvidos pela API. */
export class PacoteIncompletoError extends Error {
  constructor(public readonly pendencias: string[]) {
    super('pacote incompleto');
    this.name = 'PacoteIncompletoError';
  }
}

/**
 * O que já existe no servidor. Guardado entre tentativas para uma falha no meio não refazer nem perder nada,
 * e para a nova tentativa alinhar o servidor com o que está na tela (editar, trocar, remover).
 */
export interface RetomadaEnvio {
  processoId?: string;
  /** Corpo do processo como foi enviado pela última vez; se mudar, a nova tentativa faz PATCH. */
  processoCorpo?: string;
  /** CPF (só dígitos) → estagiário já criado e o corpo enviado por último. */
  estagiarios: Record<string, { id: string; corpo: string }>;
  /** Slots cujo arquivo já subiu: chave do slot → id do documento no servidor. */
  enviados: Map<string, string>;
  /** Documentos que a tela abandonou (arquivo trocado ou removido) e ainda precisam sair do servidor. */
  aApagar: Set<string>;
}

export const novaRetomada = (): RetomadaEnvio => ({
  estagiarios: {},
  enviados: new Map(),
  aApagar: new Set(),
});

/** O arquivo do slot mudou ou saiu da tela: o documento dele no servidor é apagado antes do próximo envio. */
export function esquecerDocumento(retomada: RetomadaEnvio, chave: string) {
  const id = retomada.enviados.get(chave);
  if (id) retomada.aApagar.add(id);
  retomada.enviados.delete(chave);
}

type Opcoes = { onProgresso: (percentual: number) => void; signal: AbortSignal };

/** Executa um upload com progresso e cancelamento por slot; devolve `false` se ele falhou ou foi cancelado. */
export type ExecutarUpload = (chave: string, envio: (opcoes: Opcoes) => Promise<unknown>) => Promise<boolean>;

export interface DadosEnvio {
  processo: ProcessoForm;
  estagiarios: EstagiarioForm[];
  /** Arquivo escolhido em cada slot, pela chave do slot. */
  arquivos: Record<string, File>;
}

/** Corpo do POST/PATCH /processos/:id/estagiarios, nos nomes e tipos do DTO do backend. */
export function corpoDoEstagiario(e: EstagiarioForm) {
  return {
    nome: e.nome.trim(),
    cpf: apenasDigitos(e.cpf),
    matricula: e.matricula.trim(),
    curso: e.curso.trim(),
    email: e.email.trim().toLowerCase(),
    menorIdade: e.menor,
    ...(e.menor ? { responsavelNome: e.responsavel.trim() } : {}),
    cidade: e.cidade.trim(),
    uf: e.uf,
    cep: apenasDigitos(e.cep),
    periodo: Number(e.periodo),
    dataInicio: e.dataInicio,
    dataTermino: e.dataTermino,
    horasPorDia: Number(e.horasPorDia),
    diasSemana: e.diasSemana,
    horarioInicio: e.horarioInicio,
    horarioFim: e.horarioFim,
  };
}

/** Corpo do POST/PATCH /processos, nos nomes do DTO. */
export function corpoDoProcesso(p: ProcessoForm) {
  return {
    tipoEstagio: p.tipoEstagio,
    supervisorNome: p.supervisorNome.trim(),
    supervisorEmail: p.supervisorEmail.trim().toLowerCase(),
  };
}

const NAO_ENCONTRADO = 404;

/** Executa uma remoção; se o item já não existe no servidor, o objetivo está cumprido. */
async function removerNoServidor(url: string) {
  try {
    await api.delete(url);
  } catch (e) {
    if (!(axios.isAxiosError(e) && e.response?.status === NAO_ENCONTRADO)) throw e;
  }
}

interface DocumentoDoServidor {
  id: string;
  hashSha256: string;
  estagiarioId: string | null;
}

async function listarDocumentos(processoId: string): Promise<DocumentoDoServidor[]> {
  const { data } = await api.get<DocumentoDoServidor[]>(`/processos/${processoId}/documentos`);
  return data;
}

/** Cria o que falta, atualiza o que mudou e remove o que saiu da tela: o servidor passa a espelhar a tela. */
async function alinharComATela(dados: DadosEnvio, retomada: RetomadaEnvio): Promise<string> {
  const corpo = corpoDoProcesso(dados.processo);
  const corpoJson = JSON.stringify(corpo);
  if (!retomada.processoId) {
    const { data } = await api.post<{ id: string }>('/processos', corpo);
    retomada.processoId = data.id;
    retomada.processoCorpo = corpoJson;
  } else if (retomada.processoCorpo !== corpoJson) {
    await api.patch(`/processos/${retomada.processoId}`, corpo);
    retomada.processoCorpo = corpoJson;
  }
  const processoId = retomada.processoId;

  // Documentos de arquivos trocados ou removidos saem antes de qualquer envio novo (o mesmo PDF pode voltar).
  for (const id of [...retomada.aApagar]) {
    await removerNoServidor(`/processos/${processoId}/documentos/${id}`);
    retomada.aApagar.delete(id);
  }

  // Estagiário que saiu da tela: apaga o que sobrou de documentos dele e depois ele (senão a API responde 409).
  // Trocar o CPF é remover um estagiário e adicionar outro na tela, então cai neste caso e no de criar.
  const naTela = new Set(dados.estagiarios.map((e) => apenasDigitos(e.cpf)));
  const removidos = Object.entries(retomada.estagiarios).filter(([cpf]) => !naTela.has(cpf));
  if (removidos.length > 0) {
    const doServidor = await listarDocumentos(processoId);
    for (const [cpf, { id }] of removidos) {
      for (const doc of doServidor.filter((d) => d.estagiarioId === id)) {
        await removerNoServidor(`/processos/${processoId}/documentos/${doc.id}`);
      }
      await removerNoServidor(`/processos/${processoId}/estagiarios/${id}`);
      delete retomada.estagiarios[cpf];
    }
  }

  for (const e of dados.estagiarios) {
    const cpf = apenasDigitos(e.cpf);
    const corpoEstagiario = corpoDoEstagiario(e);
    const json = JSON.stringify(corpoEstagiario);
    const existente = retomada.estagiarios[cpf];
    if (!existente) {
      const { data } = await api.post<{ id: string }>(`/processos/${processoId}/estagiarios`, corpoEstagiario);
      retomada.estagiarios[cpf] = { id: data.id, corpo: json };
    } else if (existente.corpo !== json) {
      await api.patch(`/processos/${processoId}/estagiarios/${existente.id}`, corpoEstagiario);
      existente.corpo = json;
    }
  }
  return processoId;
}

/** Slots do pacote, na ordem da tela, com o CPF do dono (se for de estagiário). */
function slotsDoPacote(estagiarios: EstagiarioForm[]): { slot: SlotDoc; cpf?: string }[] {
  return [
    ...DOCS_DO_PROCESSO.map((slot) => ({ slot })),
    ...estagiarios.flatMap((e) =>
      docsDoEstagiario(e.cpf, e.menor).map((slot) => ({ slot, cpf: apenasDigitos(e.cpf) })),
    ),
  ];
}

/**
 * Envia o processo à coordenação: alinha o servidor com a tela (cria, atualiza, remove), sobe cada PDF (com
 * progresso por arquivo) e muda o status para "enviado". Pode ser chamado de novo depois de uma falha:
 * só faz o que falta e leva as edições feitas no meio.
 */
export async function enviarProcesso(
  dados: DadosEnvio,
  retomada: RetomadaEnvio,
  executar: ExecutarUpload,
): Promise<void> {
  const processoId = await alinharComATela(dados, retomada);

  let todosEnviados = true;
  for (const { slot, cpf } of slotsDoPacote(dados.estagiarios)) {
    if (retomada.enviados.has(slot.chave)) continue;
    const arquivo = dados.arquivos[slot.chave];
    if (!arquivo) throw new Error(`falta o arquivo do slot ${slot.chave}`);
    const ok = await executar(slot.chave, (opcoes) =>
      enviarArquivoDoSlot(processoId, retomada, slot, arquivo, cpf, opcoes),
    );
    if (!ok) todosEnviados = false;
  }
  if (!todosEnviados) throw new UploadsIncompletosError();

  try {
    await api.post(`/processos/${processoId}/enviar`);
  } catch (e) {
    const resposta = axios.isAxiosError(e) && e.response?.status === 400 ? e.response.data : undefined;
    if (resposta?.erro === 'pacote_incompleto' && Array.isArray(resposta.pendencias)) {
      throw new PacoteIncompletoError(
        resposta.pendencias.map((p: { motivo?: unknown }) => String(p?.motivo ?? '')).filter(Boolean),
      );
    }
    throw e;
  }
}

/** Sobe o arquivo de um slot e o registra como enviado; também serve para o "Tentar de novo" do slot. */
export async function enviarArquivoDoSlot(
  processoId: string,
  retomada: RetomadaEnvio,
  slot: SlotDoc,
  arquivo: File,
  cpf: string | undefined,
  opcoes: Opcoes,
) {
  const estagiarioId = cpf ? retomada.estagiarios[cpf]?.id : undefined;
  try {
    const resposta = await enviarDocumento(processoId, { arquivo, tipo: slot.tipo, estagiarioId }, opcoes);
    retomada.enviados.set(slot.chave, resposta.id);
    return resposta;
  } catch (e) {
    if (!(e instanceof ArquivoRepetidoError)) throw e;
    // 409: o arquivo já chegou ao servidor e só a resposta se perdeu (a tela impede o mesmo PDF em dois slots).
    // Conta como enviado e guarda o id, para o documento poder ser trocado ou removido depois.
    const hash = await hashDoArquivo(arquivo);
    const doc = hash ? (await listarDocumentos(processoId)).find((d) => d.hashSha256 === hash) : undefined;
    if (!doc) throw e;
    retomada.enviados.set(slot.chave, doc.id);
    return { id: doc.id, hashSha256: doc.hashSha256 };
  }
}
