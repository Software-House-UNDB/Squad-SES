import { ConflictException, HttpStatus } from '@nestjs/common';

// Códigos estáveis dos 409 de processos, documentos e contas. A tela decide pelo
// `erro`; o `message` continua com o mesmo texto para quem ainda o lê.
export type ErroConflito =
  | 'status_invalido'
  | 'transicao_invalida'
  | 'arquivo_repetido'
  | 'documento_em_assinatura'
  | 'processo_nao_concluido'
  // Contas (LGPD): termo de uso trocou de versão; coordenação tentou se desativar.
  | 'termo_desatualizado'
  | 'auto_inativacao';

// Mesmo corpo padrão do Nest (statusCode, error, message), com o `erro` a mais.
export function conflito(erro: ErroConflito, message: string) {
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    message,
    erro,
  });
}
