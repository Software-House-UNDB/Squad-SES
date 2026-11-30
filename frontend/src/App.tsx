import { Routes, Route, Navigate } from 'react-router-dom';
import { Pen, User, Settings } from 'lucide-react';
import Login from './pages/Login.tsx';
import Dashboard from './pages/Dashboard.tsx';
import AcessoNegado from './pages/AcessoNegado.tsx';
import AssinaturaSignatario from './pages/Assinatura/AssinaturaSignatario.tsx';
import AppShell from './components/layout/AppShell.tsx';
import OficiosLista from './pages/Oficios/OficiosLista.tsx';
import AnaliseProcesso from './pages/AnaliseProcesso/AnaliseProcesso.tsx';
import CorrecaoProcesso from './pages/MeusProcessos/CorrecaoProcesso.tsx';
import AssinarTermo from './pages/MinhasAssinaturas/AssinarTermo.tsx';
import MinhasAssinaturas from './pages/MinhasAssinaturas/MinhasAssinaturas.tsx';
import MeusProcessos from './pages/MeusProcessos/MeusProcessos.tsx';
import NovoProcesso from './pages/NovoProcesso/NovoProcesso.tsx';
import ListaProcessos from './pages/Processos/ListaProcessos.tsx';
import Placeholder from './pages/Placeholder.tsx';
import ValidarDocumento from './pages/Validar/ValidarDocumento.tsx';
import ProtectedRoute from './routes/ProtectedRoute.tsx';
import RootRedirect from './routes/RootRedirect.tsx';
import { ACCESS } from './routes/permissions.ts';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/login" element={<Login />} />
      <Route path="/cadastro/*" element={<Navigate to="/login" replace />} />
      <Route path="/acesso-negado" element={<AcessoNegado />} />
      {/* Pública: supervisor, diretor da ESP-MA e estagiário assinam pelo link do e-mail, sem login (RF-04). */}
      <Route path="/assinar/:token" element={<AssinaturaSignatario />} />
      {/* Validação pública do documento assinado (RF-17): sem login */}
      <Route path="/validar" element={<ValidarDocumento />} />
      <Route path="/validar/:codigo" element={<ValidarDocumento />} />

      {/* Qualquer usuário autenticado */}
      <Route element={<ProtectedRoute />}>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<Dashboard />} />

          <Route element={<ProtectedRoute perfis={ACCESS.novoProcesso} />}>
            <Route path="/gerenciamento/novo-processo" element={<NovoProcesso />} />
          </Route>

          <Route element={<ProtectedRoute perfis={ACCESS.listaProcessos} />}>
            <Route path="/gerenciamento/processos" element={<ListaProcessos />} />
          </Route>

          <Route element={<ProtectedRoute perfis={ACCESS.meusProcessos} />}>
            <Route path="/gerenciamento/meus-processos" element={<MeusProcessos />} />
            <Route path="/gerenciamento/meus-processos/:id" element={<CorrecaoProcesso />} />
          </Route>

          <Route element={<ProtectedRoute perfis={ACCESS.analiseOficios} />}>
            <Route path="/gerenciamento/analise-oficios" element={<OficiosLista />} />
          </Route>

          <Route element={<ProtectedRoute perfis={ACCESS.analiseProcesso} />}>
            <Route path="/gerenciamento/processos/:id" element={<AnaliseProcesso />} />
          </Route>

          {/* O representante da UNDB assina o TCE logado, confirmando a senha (RF-04). */}
          <Route element={<ProtectedRoute perfis={ACCESS.minhasAssinaturas} />}>
            <Route path="/gerenciamento/minhas-assinaturas" element={<MinhasAssinaturas />} />
            <Route
              path="/gerenciamento/minhas-assinaturas/:processoId/:documentoId"
              element={<AssinarTermo />}
            />
          </Route>

          <Route element={<ProtectedRoute perfis={ACCESS.assinaturaTermos} />}>
            <Route
              path="/gerenciamento/assinatura-termos"
              element={
                <Placeholder
                  icon={Pen}
                  title="Assinatura de Termos"
                  breadcrumb={['Gerenciamento', 'Assinatura de Termos']}
                />
              }
            />
          </Route>

          <Route element={<ProtectedRoute perfis={ACCESS.administracao} />}>
            <Route
              path="/administracao/usuarios"
              element={
                <Placeholder
                  icon={User}
                  title="Usuários"
                  breadcrumb={['Administração', 'Usuários']}
                />
              }
            />
            <Route
              path="/administracao/configuracoes"
              element={
                <Placeholder
                  icon={Settings}
                  title="Configurações"
                  breadcrumb={['Administração', 'Configurações']}
                />
              }
            />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<RootRedirect />} />
    </Routes>
  );
}
