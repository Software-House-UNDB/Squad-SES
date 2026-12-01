import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { login as loginRequest, logout as logoutRequest } from '../services/authService.ts';
import type { LoginPayload, Usuario } from '../types/auth.ts';
import { AuthContext, type AuthContextValue } from './AuthContext.ts';
import {
  clearSession,
  getRefreshToken,
  loadUsuario,
  saveSession,
  UNAUTHORIZED_EVENT,
} from './session.ts';

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [usuario, setUsuario] = useState<Usuario | null>(loadUsuario);

  const { mutateAsync: loginMutation } = useMutation({ mutationFn: loginRequest });

  const encerrar = useCallback(() => {
    clearSession();
    setUsuario(null);
    queryClient.clear();
  }, [queryClient]);

  // "Sair": avisa o servidor para revogar o refresh, sem esperar a resposta. Se a
  // chamada falhar (sem rede), a sessão local acaba igual e o refresh só vence no prazo.
  const logout = useCallback(() => {
    const refreshToken = getRefreshToken();
    encerrar();
    logoutRequest(refreshToken).catch(() => undefined);
  }, [encerrar]);

  // O interceptor do axios avisa quando a sessão expira (access e refresh token
  // inválidos): o servidor já recusou o refresh, não há o que revogar.
  useEffect(() => {
    window.addEventListener(UNAUTHORIZED_EVENT, encerrar);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, encerrar);
  }, [encerrar]);

  const login = useCallback(
    async (payload: LoginPayload) => {
      const session = await loginMutation(payload);
      saveSession(session);
      setUsuario(session.usuario);
      return session.usuario;
    },
    [loginMutation],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      usuario,
      isAuthenticated: usuario !== null,
      login,
      logout,
      hasPerfil: (perfis) =>
        !perfis || perfis.length === 0 || (usuario !== null && perfis.includes(usuario.perfil)),
    }),
    [usuario, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
