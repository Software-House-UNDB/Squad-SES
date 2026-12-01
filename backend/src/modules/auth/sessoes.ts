import type { Prisma } from '../../generated/prisma/client.js';

// Por que um refresh token deixou de valer (#33). Só a rotação conta como
// sinal de reuso: um token trocado que volta depois da tolerância foi copiado.
export type MotivoRevogacao = 'rotacao' | 'logout' | 'reuso' | 'troca_senha' | 'inativacao';

// Duas abas renovando juntas apresentam o mesmo refresh. Dentro desta janela,
// o segundo pedido só recebe 401, sem encerrar as outras sessões da pessoa.
export const TOLERANCIA_ROTACAO_MS = 30_000;

type Cliente = Pick<Prisma.TransactionClient, 'refreshToken'>;

// Encerra todas as sessões ainda válidas do usuário. Devolve quantas eram.
export async function revogarSessoes(
  cliente: Cliente,
  usuarioId: string,
  motivo: MotivoRevogacao,
): Promise<number> {
  const { count } = await cliente.refreshToken.updateMany({
    where: { usuarioId, revogadoEm: null, expiraEm: { gt: new Date() } },
    data: { revogadoEm: new Date(), motivoRevogacao: motivo },
  });
  return count;
}
