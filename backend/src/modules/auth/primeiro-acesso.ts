import { ForbiddenException, HttpStatus, SetMetadata } from '@nestjs/common';

export const LIBERADO_NO_PRIMEIRO_ACESSO = 'liberadoNoPrimeiroAcesso';

/**
 * Rota que funciona com o primeiro acesso pendente (senha provisória ou termo
 * de uso não aceito): trocar a senha e aceitar o termo. As demais respondem
 * 403 `primeiro_acesso_pendente` até a pessoa concluir os dois passos, quando
 * EXIGIR_PRIMEIRO_ACESSO=true.
 */
export const LiberadoNoPrimeiroAcesso = () => SetMetadata(LIBERADO_NO_PRIMEIRO_ACESSO, true);

export function primeiroAcessoPendente() {
  return new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    error: 'Forbidden',
    message: 'Troque a senha provisória e aceite o termo de uso para continuar',
    erro: 'primeiro_acesso_pendente',
  });
}
