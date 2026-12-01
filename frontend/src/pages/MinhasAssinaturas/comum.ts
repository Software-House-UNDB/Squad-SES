// Compartilhado entre a lista (MinhasAssinaturas) e a tela de assinatura (AssinarTermo).

/** Chaves do React Query desta área: a tela de assinatura invalida todas depois de assinar. */
export const CHAVE_MINHAS_ASSINATURAS = 'minhas-assinaturas';

/** Nº do processo exibido nas telas: o mesmo das listas da coordenação e do representante. */
export { numeroDoProcesso as numeroProcesso } from '../../domain/processo.ts';

export const ROTULO_TIPO: Record<string, string> = {
  termo_compromisso: 'Termo de Compromisso de Estágio (TCE)',
};
