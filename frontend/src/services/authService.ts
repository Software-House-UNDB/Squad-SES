import type { LoginPayload, LoginResponse, TermoUso, Usuario } from '../types/auth.ts';
import { api } from './api.ts';

// Enquanto o backend de autenticação não existe (o módulo auth ainda é só um esqueleto), a demonstração
// aos stakeholders usa a credencial fixa abaixo. Ativado com VITE_AUTH_MOCK=true; remover junto com o
// mock quando POST /auth/login estiver disponível.
export const DEMO_USER = {
  email: 'coordenacao@espma.edu.br',
  senha: 'Espma@2026',
};

// Segundo acesso de demonstração: o representante da UNDB é quem cria processos (RF-06).
export const DEMO_USER_IES = {
  email: 'representante@undb.edu.br',
  senha: 'Undb@2026',
};

export function isAuthMock(): boolean {
  return import.meta.env.VITE_AUTH_MOCK === 'true';
}

async function loginMock({ email, senha }: LoginPayload): Promise<LoginResponse> {
  await new Promise((resolve) => setTimeout(resolve, 500));

  const ehCoordenacao = email.toLowerCase() === DEMO_USER.email && senha === DEMO_USER.senha;
  const ehRepresentante =
    email.toLowerCase() === DEMO_USER_IES.email && senha === DEMO_USER_IES.senha;
  if (!ehCoordenacao && !ehRepresentante) {
    throw new Error('Credenciais inválidas.');
  }

  return {
    accessToken: 'demo-access-token',
    refreshToken: 'demo-refresh-token',
    usuario: ehCoordenacao
      ? { id: 'demo', email: DEMO_USER.email, perfil: 'COORDENACAO_SES', instituicao: 'SES-MA' }
      : {
          id: 'demo-ies',
          email: DEMO_USER_IES.email,
          perfil: 'REPRESENTANTE_UNDB',
          instituicao: 'UNDB',
        },
  };
}

export async function login(payload: LoginPayload): Promise<LoginResponse> {
  if (isAuthMock()) return loginMock(payload);

  const { data } = await api.post<LoginResponse>('/auth/login', payload);
  return data;
}

// Versão que o mock mostra; no backend real ela vem de GET /auth/termo-uso.
const TERMO_USO_VERSAO_MOCK = '2026-11-30';

export async function buscarTermoUso(): Promise<TermoUso> {
  if (isAuthMock()) return { versao: TERMO_USO_VERSAO_MOCK };

  const { data } = await api.get<TermoUso>('/auth/termo-uso');
  return data;
}

// Grava o aceite e devolve uma sessão nova (mesmo formato do login, com termoPendente=false).
// 409 `termo_desatualizado`: a versão mudou; a tela recarrega o termo e pede o aceite de novo.
export async function aceitarTermo(versao: string, usuarioAtual: Usuario): Promise<LoginResponse> {
  if (isAuthMock()) {
    return {
      accessToken: 'demo-access-token',
      refreshToken: 'demo-refresh-token',
      usuario: { ...usuarioAtual, termoPendente: false },
    };
  }

  const { data } = await api.post<LoginResponse>('/auth/aceitar-termo', { versao });
  return data;
}
