// Quantos proxies ficam na frente da API (Express "trust proxy" numérico).
// O req.ip é lido do X-Forwarded-For contando esse número de saltos da direita
// para a esquerda. Ele decide o IP da auditoria, das evidências de assinatura
// (RF-15) e do rate limit (#34):
// - baixo demais: o IP é o de um proxy interno (todo mundo parece o mesmo IP);
// - alto demais: o Express passa a acreditar num X-Forwarded-For que o próprio
//   cliente inventou (o proxy do Render acrescenta ao cabeçalho, não o limpa).
// Por isso é número exato, nunca `true`, e vem do ambiente (TRUST_PROXY_HOPS)
// para ser ajustado no Render sem mudar código.

export const SALTOS_PADRAO = 1;
export const SALTOS_MAXIMO = 10;

export function saltosDoProxy(valor: string | undefined): number {
  const texto = valor?.trim();
  if (!texto) return SALTOS_PADRAO;
  // Só inteiro: "2.5", "true" ou "2 " com lixo derrubam a subida, em vez de
  // virarem um valor que confia demais (falha fechada).
  if (!/^\d+$/.test(texto) || Number(texto) > SALTOS_MAXIMO) {
    throw new Error(
      `TRUST_PROXY_HOPS inválido: "${valor}" (use um inteiro de 0 a ${SALTOS_MAXIMO})`,
    );
  }
  return Number(texto);
}
