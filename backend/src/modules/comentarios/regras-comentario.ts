import { ForbiddenException } from '@nestjs/common';
import { conflito } from '../../common/conflito.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { Perfil, StatusProcesso, TipoComentario } from '../../generated/prisma/enums.js';

type Regra = { perfil: Perfil; quem: string; status: StatusProcesso[] };

// A coordenação comenta o que já foi enviado e ainda não foi aprovado (mesma regra
// do ProcessosService.analisar). Comentar não muda o status: a troca fica com a
// máquina de estados (RF-07).
const STATUS_DA_COORDENACAO: StatusProcesso[] = [
  StatusProcesso.enviado,
  StatusProcesso.em_analise,
  StatusProcesso.pendencia,
];

const DA_COORDENACAO: Omit<Regra, 'status'> = {
  perfil: Perfil.COORDENACAO_SES,
  quem: 'a coordenação SES',
};

// Quem pode escrever cada tipo, e com o processo em quais status (RF-12).
// O representante responde quando o processo voltou com pendência.
const REGRAS: Record<TipoComentario, Regra> = {
  [TipoComentario.pendencia]: { ...DA_COORDENACAO, status: STATUS_DA_COORDENACAO },
  [TipoComentario.observacao]: { ...DA_COORDENACAO, status: STATUS_DA_COORDENACAO },
  [TipoComentario.resposta]: {
    perfil: Perfil.REPRESENTANTE_UNDB,
    quem: 'o representante da UNDB',
    status: [StatusProcesso.pendencia],
  },
};

// O perfil vem antes do status: quem não pode escrever o tipo recebe 403 sem
// descobrir em que status o processo está.
export function exigirPodeComentar(perfil: Perfil, tipo: TipoComentario, status: StatusProcesso) {
  const regra = REGRAS[tipo];
  if (perfil !== regra.perfil) {
    throw new ForbiddenException(`Apenas ${regra.quem} registra comentário do tipo ${tipo}`);
  }
  if (!regra.status.includes(status)) {
    throw conflito(
      'status_invalido',
      `Processo em ${status} não aceita comentário do tipo ${tipo}`,
    );
  }
}

// Visibilidade (decisão do TL no review do #56, 23/11): a pendência só vale para a UNDB depois
// da devolução. Enquanto a coordenação analisa (enviado, em_analise), as anotações dela são
// rascunho: ela pode mudar de ideia, e o representante não deve começar a corrigir algo que
// talvez nem seja devolvido. Ele vê só as próprias respostas; a coordenação sempre vê tudo.
// Efeito aceito no MVP: depois do reenvio, durante a nova análise, o representante deixa de
// ver o histórico da rodada anterior até a próxima devolução ou aprovação.
const STATUS_ANALISE_EM_ANDAMENTO: StatusProcesso[] = [
  StatusProcesso.enviado,
  StatusProcesso.em_analise,
];

export function comentarioVisivel(perfil: Perfil, tipo: TipoComentario, status: StatusProcesso) {
  if (perfil === Perfil.COORDENACAO_SES || tipo === TipoComentario.resposta) return true;
  return !STATUS_ANALISE_EM_ANDAMENTO.includes(status);
}

// A mesma regra, como condição da consulta. O status do processo é avaliado no próprio SQL da
// listagem: ler o status numa consulta e os comentários em outra deixaria uma janela em que uma
// pendência escapa depois do reenvio (pendencia → enviado).
export function filtroDeVisibilidade(perfil: Perfil): Prisma.ComentarioWhereInput {
  if (perfil === Perfil.COORDENACAO_SES) return {};
  return {
    OR: [
      { tipo: TipoComentario.resposta },
      { processo: { status: { notIn: STATUS_ANALISE_EM_ANDAMENTO } } },
    ],
  };
}
