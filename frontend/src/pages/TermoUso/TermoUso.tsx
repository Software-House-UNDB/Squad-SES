import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/useAuth.ts';
import Logo from '../../components/Logo.tsx';
import { homeFor } from '../../routes/permissions.ts';
import { codigoDoErro, getErrorMessage } from '../../services/api.ts';
import { buscarTermoUso } from '../../services/authService.ts';
import '../../styles/forms.css';
import './TermoUso.css';

const TERMO_USO_QUERY_KEY = ['auth', 'termo-uso'] as const;

interface LocationState {
  from?: { pathname: string; search?: string };
}

// Texto do Figma #16 (Acesso/02). Ao mudar o texto, suba TERMO_USO_VERSAO no backend
// (backend/src/modules/auth/termo-uso.ts) para que todos aceitem de novo.
const SECOES = [
  {
    titulo: '1. Finalidade',
    texto:
      'O sistema é usado exclusivamente para a gestão da documentação de estágio entre a UNDB e a SES-MA. Nesta fase (MVP), o acesso é feito com contas de demonstração.',
  },
  {
    titulo: '2. Dados tratados',
    texto:
      'Nome, CPF, matrícula, curso, e-mail e documentos pessoais dos estagiários, inclusive menores de idade, com consentimento do responsável, e os dados de identificação dos usuários do sistema (coordenação da SES-MA e representantes da UNDB).',
  },
  {
    titulo: '3. Acesso e auditoria',
    texto:
      'O acesso é restrito ao perfil de cada usuário. Cada acesso, alteração, assinatura e download fica registrado na trilha de auditoria.',
  },
  {
    titulo: '4. Retenção',
    texto:
      'Documentos e registros são mantidos por 5 anos. Depois desse prazo, são anonimizados (exclusão lógica, sem apagar a trilha de auditoria).',
  },
  {
    titulo: '5. Contato',
    texto:
      'Dúvidas ou pedidos sobre seus dados pessoais devem ser encaminhados à coordenação de estágios da SES-MA (Escola de Saúde Pública do Maranhão).',
  },
];

export default function TermoUso() {
  const { usuario, aceitarTermo, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const [aceito, setAceito] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const termo = useQuery({ queryKey: TERMO_USO_QUERY_KEY, queryFn: buscarTermoUso });

  // Foco inicial no título: leitor de tela anuncia a tela nova logo de cara.
  useEffect(() => {
    tituloRef.current?.focus();
  }, []);

  const state = location.state as LocationState | null;
  const destino = state?.from
    ? `${state.from.pathname}${state.from.search ?? ''}`
    : usuario
      ? homeFor(usuario.perfil)
      : '/login';

  // Termo já aceito (ou aceito agora): segue para onde a pessoa ia.
  if (usuario && !usuario.termoPendente) return <Navigate to={destino} replace />;

  async function handleAceitar() {
    const versao = termo.data?.versao;
    if (!aceito || !versao) return;

    setEnviando(true);
    setErro(null);
    setAviso(null);
    try {
      // Sucesso troca a sessão (termoPendente=false) e o retorno acima redireciona.
      await aceitarTermo(versao);
    } catch (error) {
      if (codigoDoErro(error) === 'termo_desatualizado') {
        setAceito(false);
        setAviso('O termo de uso foi atualizado. Leia a nova versão e aceite novamente.');
        await queryClient.invalidateQueries({ queryKey: TERMO_USO_QUERY_KEY });
      } else {
        setErro(getErrorMessage(error, 'Não foi possível registrar o aceite. Tente novamente.'));
      }
      setEnviando(false);
    }
  }

  function handleSair() {
    navigate('/login', { replace: true });
    logout();
  }

  const versao = termo.data?.versao;

  return (
    <div className="termo-uso">
      <header className="termo-uso__header">
        <Logo size="sm" />
        <span className="termo-uso__divisor" aria-hidden="true" />
        <span className="termo-uso__contexto">Documentação de Estágio · UNDB ↔ SES-MA</span>
      </header>

      <main className="termo-uso__conteudo">
        <section className="termo-uso__card" aria-labelledby="termo-uso-titulo">
          <div className="termo-uso__icone" aria-hidden="true">
            <ShieldCheck size={24} />
          </div>

          <h1 id="termo-uso-titulo" className="termo-uso__titulo" ref={tituloRef} tabIndex={-1}>
            Termo de uso e política de privacidade
          </h1>
          <p className="termo-uso__subtitulo">
            Antes de usar o sistema, leia e aceite como seus dados e os dados dos estagiários são
            tratados (LGPD).
          </p>
          {versao && <p className="termo-uso__versao">Versão {versao}</p>}

          {aviso && (
            <p className="termo-uso__aviso" role="alert">
              {aviso}
            </p>
          )}
          {erro && (
            <p className="form-error form-error--general" role="alert">
              {erro}
            </p>
          )}
          {termo.isError && (
            <p className="form-error form-error--general" role="alert">
              Não foi possível carregar a versão do termo de uso.{' '}
              <button type="button" className="termo-uso__link" onClick={() => termo.refetch()}>
                Tentar de novo
              </button>
            </p>
          )}

          {/* Rolagem com o teclado: a caixa recebe foco. */}
          <div
            className="termo-uso__texto"
            role="region"
            aria-label="Texto do termo de uso"
            tabIndex={0}
          >
            {SECOES.map((secao) => (
              <div key={secao.titulo}>
                <h2 className="termo-uso__secao">{secao.titulo}</h2>
                <p>{secao.texto}</p>
              </div>
            ))}
          </div>

          <label className="termo-uso__aceite">
            <input
              type="checkbox"
              checked={aceito}
              onChange={(event) => setAceito(event.target.checked)}
            />
            <span>Li e aceito o termo de uso e a política de privacidade</span>
          </label>

          <div className="termo-uso__acoes">
            <button type="button" className="termo-uso__botao" onClick={handleSair}>
              Sair
            </button>
            <button
              type="button"
              className="termo-uso__botao termo-uso__botao--primario"
              onClick={handleAceitar}
              disabled={!aceito || !versao || enviando}
            >
              {enviando ? 'Registrando...' : 'Aceitar e continuar'}
            </button>
          </div>
        </section>
      </main>

      <footer className="termo-uso__rodape">
        Sistema desenvolvido pela Software House - UNDB © Todos os direitos reservados.
      </footer>
    </div>
  );
}
