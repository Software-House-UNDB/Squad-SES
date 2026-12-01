import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  aceitarTermo as aceitarTermoRequest,
  login as loginRequest,
} from '../services/authService.ts';
import type { LoginPayload, Usuario } from '../types/auth.ts';
import { AuthContext, type AuthContextValue } from './AuthContext.ts';
import {
  clearSession,
  loadUsuario,
  saveSession,
  TERMO_PENDENTE_EVENT,
  UNAUTHORIZED_EVENT,
} from './session.ts';

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [usuario, setUsuario] = useState<Usuario | null>(loadUsuario);

  const { mutateAsync: loginMutation } = useMutation({ mutationFn: loginRequest });

  const logout = useCallback(() => {
    clearSession();
    setUsuario(null);
    queryClient.clear();
  }, [queryClient]);

  // O interceptor do axios avisa quando a sessão expira (access e refresh token inválidos).
  useEffect(() => {
    window.addEventListener(UNAUTHORIZED_EVENT, logout);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, logout);
  }, [logout]);

  // 403 primeiro_acesso_pendente: o interceptor já marcou a sessão; relê para o guarda levar ao termo.
  useEffect(() => {
    const recarregar = () => setUsuario(loadUsuario());
    window.addEventListener(TERMO_PENDENTE_EVENT, recarregar);
    return () => window.removeEventListener(TERMO_PENDENTE_EVENT, recarregar);
  }, []);

  const login = useCallback(
    async (payload: LoginPayload) => {
      const session = await loginMutation(payload);
      saveSession(session);
      setUsuario(session.usuario);
      return session.usuario;
    },
    [loginMutation],
  );

  const aceitarTermo = useCallback(
    async (versao: string) => {
      if (!usuario) throw new Error('Sessão expirada.');
      const session = await aceitarTermoRequest(versao, usuario);
      saveSession(session);
      setUsuario(session.usuario);
      return session.usuario;
    },
    [usuario],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      usuario,
      isAuthenticated: usuario !== null,
      login,
      logout,
      aceitarTermo,
      hasPerfil: (perfis) =>
        !perfis || perfis.length === 0 || (usuario !== null && perfis.includes(usuario.perfil)),
    }),
    [usuario, login, logout, aceitarTermo],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
