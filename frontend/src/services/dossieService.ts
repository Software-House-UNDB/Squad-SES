import { api } from './api.ts';

/** Baixa o dossiê consolidado de um processo concluído como blob PDF. */
export async function baixarDossie(processoId: string): Promise<void> {
  const resposta = await api.get(`/processos/${processoId}/dossie`, {
    responseType: 'blob',
  });

  const contentDisposition = resposta.headers['content-disposition'] as string | undefined;
  let nomeArquivo = `Dossie-${processoId.slice(0, 8).toUpperCase()}.pdf`;
  if (contentDisposition) {
    const match = contentDisposition.match(/filename\*?=(?:UTF-8'')?([^;\s]+)/i);
    if (match) nomeArquivo = decodeURIComponent(match[1]);
  }

  const blob = new Blob([resposta.data as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
