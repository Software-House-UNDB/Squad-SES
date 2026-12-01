import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/useAuth.ts';
import type { Perfil } from '../types/auth.ts';

export const TERMO_USO_PATH = '/termo-de-uso';

interface ProtectedRouteProps {
  // Perfis com acesso. Omitido = qualquer usuário autenticado.
  perfis?: Perfil[];
}

export default function ProtectedRoute({ perfis }: ProtectedRouteProps) {
  const { usuario, isAuthenticated, hasPerfil } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  // Termo de uso (LGPD) pendente: nenhuma tela protegida abre antes do aceite.
  if (usuario?.termoPendente && location.pathname !== TERMO_USO_PATH) {
    return <Navigate to={TERMO_USO_PATH} replace state={{ from: location }} />;
  }

  if (!hasPerfil(perfis)) {
    return <Navigate to="/acesso-negado" replace />;
  }

  return <Outlet />;
}
