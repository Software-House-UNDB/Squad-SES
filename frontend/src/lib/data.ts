/** Data no formato brasileiro, no horário de Brasília (o mesmo em todas as telas). `null` vira "—". */
export const formatarData = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—';

/** Data e hora curtas no horário de Brasília (histórico de comentários). */
export const formatarDataHora = (iso: string): string =>
  new Date(iso).toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  });
