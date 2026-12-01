// Perfis com login no piloto (RF-01, RF-02). Os signatários pontuais (supervisor, diretor da ESP-MA, estagiário)
// não têm perfil: acessam por link único (RF-04), ver rota /assinar/:token.
export type Perfil = 'COORDENACAO_SES' | 'REPRESENTANTE_UNDB';

export interface Usuario {
  id: string;
  email: string;
  perfil: Perfil;
  instituicao: string | null;
  // Termo de uso (LGPD) ainda não aceito na versão vigente: o login devolve o flag e a sessão o guarda,
  // porque o refresh não o devolve. Ausente (sessões antigas, mock) = já aceito.
  termoPendente?: boolean;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

export interface LoginPayload {
  email: string;
  senha: string;
}

export interface LoginResponse extends Tokens {
  usuario: Usuario;
}

// GET /auth/termo-uso: versão vigente, devolvida no aceite.
export interface TermoUso {
  versao: string;
}
