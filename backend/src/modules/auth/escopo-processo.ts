import type { Prisma } from '../../generated/prisma/client.js';
import { Perfil, StatusProcesso } from '../../generated/prisma/enums.js';
import type { UsuarioAutenticado } from './usuario-atual.decorator.js';

/**
 * Escopo de leitura de processos (RBAC + ABAC):
 * - coordenação SES vê todos os processos já enviados; o rascunho ainda é só de quem preenche
 *   (dados pessoais que a UNDB não entregou à SES: LGPD);
 * - representante UNDB vê os processos criados por qualquer representante da mesma instituição.
 *
 * Quem usa o escopo não pode sobrescrever a chave `status` do where: filtro adicional entra
 * em `AND`.
 *
 * Falha fechada: representante sem instituição não vê nada. A resposta para processo fora do
 * escopo continua sendo 404 (quem chama usa findFirst), para não revelar que o processo existe.
 */
export function escopoProcesso(usuario: UsuarioAutenticado): Prisma.ProcessoWhereInput {
  if (usuario.perfil === Perfil.COORDENACAO_SES) {
    return { status: { not: StatusProcesso.rascunho } };
  }
  if (!usuario.instituicao) return { id: { in: [] } };
  return { criadoPor: { instituicao: usuario.instituicao } };
}
