import type { Perfil } from '../../generated/prisma/enums.js';

// O que vai dentro dos dois tokens. "sub" (subject) é o nome padrão do JWT para o id do usuário.
export type TokenPayload = {
  sub: string;
  perfil: Perfil;
  // Instituição do usuário (escopo ABAC). Opcional: tokens emitidos antes desta mudança não a trazem,
  // e aí o representante não enxerga nada até renovar o token (falha fechada).
  instituicao?: string | null;
  // Senha provisória ou termo de uso pendente. Com EXIGIR_PRIMEIRO_ACESSO=true, o
  // JwtAuthGuard só libera as rotas @LiberadoNoPrimeiroAcesso().
  primeiroAcesso?: boolean;
  // Só no refresh token: identifica a linha em refresh_tokens (#33).
  jti?: string;
};

export type Tokens = {
  accessToken: string;
  refreshToken: string;
};
