// Endereço público do frontend, sem barra no fim. Usado nos links que saem do
// sistema: o de assinatura no e-mail e o de validação impresso no TCE.
export function urlDoFrontend(valor: string | undefined): string {
  return (valor || 'http://localhost:5173').replace(/\/+$/, '');
}
