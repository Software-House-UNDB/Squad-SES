import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FilePlus2,
  Info,
  Mail,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import Logo from '../../components/Logo.tsx';
import Modal from '../../components/ui/Modal.tsx';
import PdfViewer from '../../components/ui/PdfViewer.tsx';
import {
  assinar,
  consultarLink,
  enviarCodigo,
  lerErroAssinatura,
  obterUrlDocumento,
  PAPEL_ROTULO,
  type AssinaturaFeita,
  type ErroAssinatura,
  type LinkAssinatura,
} from '../../services/assinaturaService.ts';
import CampoCodigo, { TAMANHO_CODIGO } from './CampoCodigo.tsx';
import './assinatura.css';

const FUSO = 'America/Fortaleza'; // Brasília (UTC-3, sem horário de verão), o mesmo fuso dos e-mails do backend.
const INTERVALO_REENVIO_S = 60; // Mesmo intervalo mínimo do backend (OTP_INTERVALO_MS).

const dataHora = (iso: string) =>
  new Date(iso)
    .toLocaleString('pt-BR', { timeZone: FUSO, dateStyle: 'short', timeStyle: 'short' })
    .replace(', ', ' às ');

const tempo = (segundos: number) =>
  `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')}`;

const ROTULO_TIPO: Record<string, string> = {
  termo_compromisso: 'Termo de Compromisso de Estágio (TCE)',
};

type Etapa = 'identificacao' | 'codigo' | 'leitura' | 'comprovante';

/** Cabeçalho e rodapé da área pública (sem login, sem menu): o signatário só chega aqui pelo link do e-mail. */
function CascaPublica({ larga = false, children }: { larga?: boolean; children: ReactNode }) {
  return (
    <div className="assinatura">
      <header className="assinatura__topo">
        <Logo size="sm" />
        <span className="assinatura__topo-divisor" aria-hidden="true" />
        <span className="assinatura__topo-titulo">Documentação de Estágio · UNDB ↔ SES-MA</span>
      </header>
      <main className={`assinatura__conteudo${larga ? ' assinatura__conteudo--larga' : ''}`}>
        {children}
      </main>
      <footer className="assinatura__rodape">
        Sistema desenvolvido pela Software House - UNDB © Todos os direitos reservados.
      </footer>
    </div>
  );
}

function Icone({
  icone: Icon,
  tom = 'primario',
}: {
  icone: LucideIcon;
  tom?: 'primario' | 'sucesso' | 'aviso';
}) {
  return (
    <div className={`assinatura__icone assinatura__icone--${tom}`} aria-hidden="true">
      <Icon size={28} />
    </div>
  );
}

function Aviso({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="assinatura__aviso assinatura__aviso--erro" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <div>
        <p className="assinatura__aviso-titulo">{titulo}</p>
        <p>{children}</p>
      </div>
    </div>
  );
}

/** Telas de "não dá para assinar por este link" (Figma Assinatura/08 e /09 e o que o backend mais devolve). */
function LinkIndisponivel({
  erro,
  onTentarDeNovo,
}: {
  erro: ErroAssinatura;
  onTentarDeNovo: () => void;
}) {
  const conteudo: Record<
    string,
    { icone: LucideIcon; tom: 'sucesso' | 'aviso'; titulo: string; texto: string }
  > = {
    link_expirado: {
      icone: Clock,
      tom: 'aviso',
      titulo: 'Este link expirou',
      texto:
        'Os links de assinatura valem por 7 dias. Peça um novo link ao responsável pelo processo na coordenação de estágio.',
    },
    ja_assinado: {
      icone: CheckCircle2,
      tom: 'sucesso',
      titulo: 'Você já assinou este documento',
      // A API não devolve o código neste caso (409), e nenhum comprovante é enviado.
      texto:
        'A sua assinatura foi registrada. Não é preciso fazer mais nada. A autenticidade do documento pode ser conferida por qualquer pessoa na página pública /validar, com o código de validação impresso nele.',
    },
    link_invalido: {
      icone: AlertCircle,
      tom: 'aviso',
      titulo: 'Link inválido',
      texto:
        'Confira se copiou o endereço inteiro do e-mail. Se o problema continuar, peça um novo link à coordenação.',
    },
    assinatura_encerrada: {
      icone: AlertCircle,
      tom: 'aviso',
      titulo: 'Assinaturas encerradas',
      texto:
        'Este processo não está mais aguardando assinaturas. Fale com a coordenação de estágio.',
    },
  };
  const c = (erro.codigo && conteudo[erro.codigo]) || {
    icone: AlertCircle,
    tom: 'aviso' as const,
    titulo: 'Não foi possível abrir o link',
    texto: erro.mensagem,
  };

  return (
    <section className="assinatura__cartao assinatura__cartao--estreito assinatura__cartao--centro">
      <Icone icone={c.icone} tom={c.tom} />
      <h1 className="assinatura__titulo">{c.titulo}</h1>
      <p className="assinatura__texto">{c.texto}</p>
      {erro.codigo && <code className="assinatura__codigo-erro">erro: {erro.codigo}</code>}
      {!erro.codigo && (
        <button type="button" className="btn-secondary" onClick={onTentarDeNovo}>
          Tentar de novo
        </button>
      )}
    </section>
  );
}

export default function AssinaturaSignatario() {
  const { token = '' } = useParams();
  const link = useQuery({
    queryKey: ['assinatura-link', token],
    queryFn: () => consultarLink(token),
    // O link vale para um uso só: não reconsultar sozinho nem guardar entre visitas.
    staleTime: Infinity,
    gcTime: 0,
  });

  if (link.isPending) {
    return (
      <CascaPublica>
        <p className="assinatura__status" role="status">
          Carregando…
        </p>
      </CascaPublica>
    );
  }

  if (link.isError) {
    return (
      <CascaPublica>
        <LinkIndisponivel
          erro={lerErroAssinatura(link.error, 'Não foi possível carregar o link de assinatura.')}
          onTentarDeNovo={() => void link.refetch()}
        />
      </CascaPublica>
    );
  }

  return <Fluxo token={token} link={link.data} />;
}

function Fluxo({ token, link }: { token: string; link: LinkAssinatura }) {
  const [etapa, setEtapa] = useState<Etapa>('identificacao');
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState<ErroAssinatura | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [espera, setEspera] = useState(0);
  const [emailEnviado, setEmailEnviado] = useState(link.email);
  const [urlPdf, setUrlPdf] = useState('');
  const [progresso, setProgresso] = useState(0);
  const [leuTudo, setLeuTudo] = useState(false);
  const [aceite, setAceite] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [comprovante, setComprovante] = useState<AssinaturaFeita | null>(null);
  const [podeFechar, setPodeFechar] = useState(true);

  const papel = PAPEL_ROTULO[link.papel];
  const tituloDocumento = ROTULO_TIPO[link.documento.tipo] ?? link.documento.nomeArquivo;

  // Contagem do "Reenviar código em 0:42".
  useEffect(() => {
    if (espera <= 0) return;
    const id = window.setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [espera]);

  async function pedirCodigo() {
    setOcupado(true);
    setErro(null);
    try {
      const r = await enviarCodigo(token);
      setEmailEnviado(r.email);
      setCodigo('');
      setEspera(INTERVALO_REENVIO_S);
      setEtapa('codigo');
    } catch (e) {
      const err = lerErroAssinatura(
        e,
        'Não foi possível enviar o código. Tente de novo em instantes.',
      );
      if (err.codigo === 'otp_recente') {
        // Já existe um código recente no e-mail: segue para digitá-lo e espera o tempo certo para reenviar.
        setEspera(err.aguardarSegundos ?? INTERVALO_REENVIO_S);
        setEtapa('codigo');
      } else {
        setErro(err);
      }
    } finally {
      setOcupado(false);
    }
  }

  async function verificarCodigo() {
    if (codigo.length !== TAMANHO_CODIGO) return;
    setOcupado(true);
    setErro(null);
    try {
      const r = await obterUrlDocumento(token, codigo);
      setUrlPdf(r.url);
      setProgresso(0);
      setLeuTudo(false);
      setAceite(false);
      setEtapa('leitura');
    } catch (e) {
      setErro(lerErroAssinatura(e, 'Não foi possível verificar o código. Tente de novo.'));
    } finally {
      setOcupado(false);
    }
  }

  async function confirmarAssinatura() {
    setOcupado(true);
    setErro(null);
    try {
      setComprovante(await assinar(token, codigo));
      setConfirmando(false);
      setEtapa('comprovante');
    } catch (e) {
      setErro(lerErroAssinatura(e, 'Não foi possível registrar a assinatura. Tente de novo.'));
    } finally {
      setOcupado(false);
    }
  }

  function voltarAoCodigo() {
    setConfirmando(false);
    setErro(null);
    setCodigo('');
    setUrlPdf('');
    setEtapa('codigo');
  }

  // Erros sem volta: outra pessoa já assinou por este link, ele expirou ou o processo encerrou.
  if (
    erro &&
    ['ja_assinado', 'link_expirado', 'assinatura_encerrada', 'link_invalido'].includes(
      erro.codigo ?? '',
    )
  ) {
    return (
      <CascaPublica>
        <LinkIndisponivel erro={erro} onTentarDeNovo={() => setErro(null)} />
      </CascaPublica>
    );
  }

  if (etapa === 'identificacao') {
    return (
      <CascaPublica>
        <section className="assinatura__cartao" aria-labelledby="assinatura-titulo">
          <Icone icone={ShieldCheck} />
          <h1 id="assinatura-titulo" className="assinatura__titulo">
            Assinatura eletrônica de documento
          </h1>
          <p className="assinatura__texto">
            Olá, {link.nome}. Você foi indicado(a) como {papel} para assinar o documento abaixo.
          </p>

          <div className="assinatura__documento">
            <div className="assinatura__documento-icone" aria-hidden="true">
              <FilePlus2 size={22} />
            </div>
            <div className="assinatura__documento-texto">
              <p className="assinatura__documento-titulo">{tituloDocumento}</p>
              <p className="assinatura__documento-detalhe">{link.documento.nomeArquivo}</p>
            </div>
          </div>

          <p className="assinatura__validade">
            <Clock size={16} aria-hidden="true" />
            Este link vale até {dataHora(link.linkExpiraEm)}
          </p>

          <p className="assinatura__texto assinatura__texto--menor">
            Para confirmar sua identidade, vamos enviar um código de 6 dígitos para {link.email}.
          </p>

          {erro && <Aviso titulo="Não foi possível enviar o código">{erro.mensagem}</Aviso>}

          <button
            type="button"
            className="assinatura__botao"
            onClick={() => void pedirCodigo()}
            disabled={ocupado}
          >
            {ocupado ? 'Enviando código…' : 'Enviar código'}
          </button>
          {link.otpAtivo && (
            <button type="button" className="assinatura__link" onClick={() => setEtapa('codigo')}>
              Já tenho um código
            </button>
          )}
          <p className="assinatura__rodape-cartao">
            Assinatura eletrônica simples · Lei nº 14.063/2020
          </p>
        </section>
      </CascaPublica>
    );
  }

  if (etapa === 'codigo') {
    const incorreto = erro?.codigo === 'otp_invalido';
    return (
      <CascaPublica>
        <section className="assinatura__cartao" aria-labelledby="assinatura-titulo">
          <Icone icone={Mail} />
          <h1 id="assinatura-titulo" className="assinatura__titulo">
            Digite o código enviado
          </h1>
          <p className="assinatura__texto">
            Enviamos um código de 6 dígitos para {emailEnviado}. Ele vale por 10 minutos.
          </p>

          <CampoCodigo
            valor={codigo}
            onChange={(v) => {
              setCodigo(v);
              if (erro) setErro(null);
            }}
            invalido={incorreto}
            desabilitado={ocupado}
            onCompleto={() => void verificarCodigo()}
          />

          {erro && (
            <Aviso titulo={incorreto ? 'Código incorreto' : 'Não foi possível verificar'}>
              {incorreto && erro.tentativasRestantes === 0
                ? 'Tentativas esgotadas. Peça um novo código.'
                : incorreto
                  ? `Confira o e-mail e tente de novo.${
                      erro.tentativasRestantes === undefined
                        ? ''
                        : erro.tentativasRestantes === 1
                          ? ' Resta 1 tentativa.'
                          : ` Restam ${erro.tentativasRestantes} tentativas.`
                    }`
                  : erro.mensagem}
            </Aviso>
          )}

          <button
            type="button"
            className="assinatura__botao"
            onClick={() => void verificarCodigo()}
            disabled={codigo.length !== TAMANHO_CODIGO || ocupado}
          >
            {ocupado ? 'Verificando…' : 'Verificar código'}
          </button>

          <p className="assinatura__reenvio">
            <span>Não recebeu?</span>
            {espera > 0 ? (
              <span className="assinatura__reenvio-espera">Reenviar código em {tempo(espera)}</span>
            ) : (
              <button
                type="button"
                className="assinatura__link"
                onClick={() => void pedirCodigo()}
                disabled={ocupado}
              >
                Reenviar código
              </button>
            )}
          </p>
        </section>
      </CascaPublica>
    );
  }

  if (etapa === 'comprovante' && comprovante) {
    const hash = comprovante.hashSha256;
    return (
      <CascaPublica>
        <section
          className="assinatura__cartao assinatura__cartao--medio"
          aria-labelledby="assinatura-titulo"
        >
          <Icone icone={CheckCircle2} tom="sucesso" />
          <h1 id="assinatura-titulo" className="assinatura__titulo">
            Documento assinado!
          </h1>
          <p className="assinatura__texto">
            Sua assinatura foi registrada. Guarde o código de validação: qualquer pessoa pode
            conferir este documento na página pública de validação.
          </p>

          <dl className="assinatura__evidencias">
            <div>
              <dt>Assinado em</dt>
              <dd>{dataHora(comprovante.assinadoEm)} (horário de Brasília)</dd>
            </div>
            <div className="assinatura__evidencias-par">
              <div>
                <dt>Método</dt>
                <dd>OTP por e-mail</dd>
              </div>
              <div>
                <dt>Nível</dt>
                <dd>Simples (Lei 14.063/2020)</dd>
              </div>
            </div>
            {comprovante.codigoValidacao && (
              <div>
                <dt>Código de validação</dt>
                <dd className="assinatura__codigo-validacao">{comprovante.codigoValidacao}</dd>
              </div>
            )}
            <div>
              <dt>Hash SHA-256 do PDF</dt>
              <dd className="assinatura__hash" title={hash}>
                {hash.length > 24 ? `${hash.slice(0, 8)}…${hash.slice(-12)}` : hash}
              </dd>
            </div>
          </dl>

          <button
            type="button"
            className="assinatura__botao"
            onClick={() => {
              // Só abas abertas por script fecham sozinhas; nas demais, orienta a fechar à mão.
              window.close();
              setPodeFechar(false);
            }}
          >
            Fechar
          </button>
          {!podeFechar && (
            <p className="assinatura__rodape-cartao">Você já pode fechar esta página.</p>
          )}
          {comprovante.processoConcluido && (
            <p className="assinatura__rodape-cartao">
              Você foi o último signatário: o processo passou para Concluído.
            </p>
          )}
        </section>
      </CascaPublica>
    );
  }

  // Leitura obrigatória do PDF até o fim (RF-14).
  const podeAssinar = leuTudo && aceite;
  const expirouCodigo = erro?.codigo === 'otp_expirado' || erro?.codigo === 'otp_bloqueado';
  return (
    <CascaPublica larga>
      <div className="assinatura__leitura">
        <section className="assinatura__pdf" aria-label="Documento a assinar">
          <PdfViewer
            url={urlPdf}
            titulo={tituloDocumento}
            cabecalho={link.documento.nomeArquivo}
            mostrarPaginaAtual
            className="assinatura__visualizador"
            onProgresso={setProgresso}
            onChegouAoFim={() => setLeuTudo(true)}
          />
          <div className="assinatura__progresso">
            <div
              className={`assinatura__progresso-texto${leuTudo ? ' assinatura__progresso-texto--ok' : ''}`}
            >
              <span role="status">
                {leuTudo
                  ? 'Você leu o documento até o fim'
                  : 'Role até o fim do documento para liberar a assinatura'}
              </span>
              <strong>{leuTudo ? 100 : progresso}%</strong>
            </div>
            <div
              className="assinatura__barra"
              role="progressbar"
              aria-label="Progresso da leitura"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={leuTudo ? 100 : progresso}
            >
              <div
                className={`assinatura__barra-preenchida${leuTudo ? ' assinatura__barra-preenchida--ok' : ''}`}
                style={{ width: `${leuTudo ? 100 : progresso}%` }}
              />
            </div>
          </div>
        </section>

        <aside className="assinatura__lateral" aria-labelledby="assinatura-detalhes">
          <h2 id="assinatura-detalhes" className="assinatura__lateral-titulo">
            Detalhes da assinatura
          </h2>
          <dl className="assinatura__detalhes">
            <div>
              <dt>Signatário</dt>
              <dd>{link.nome}</dd>
            </div>
            <div>
              <dt>Papel</dt>
              <dd>{papel}</dd>
            </div>
            <div>
              <dt>Documento</dt>
              <dd>{tituloDocumento}</dd>
            </div>
            <div>
              <dt>Método de autenticação</dt>
              <dd>Código por e-mail (OTP)</dd>
            </div>
          </dl>

          <div className="assinatura__acao">
            <label
              className={`assinatura__aceite${leuTudo ? '' : ' assinatura__aceite--desabilitado'}`}
            >
              <input
                type="checkbox"
                checked={aceite}
                disabled={!leuTudo}
                onChange={(e) => setAceite(e.target.checked)}
              />
              Li e concordo com o documento
            </label>
            <button
              type="button"
              className="assinatura__botao"
              disabled={!podeAssinar}
              onClick={() => {
                setErro(null);
                setConfirmando(true);
              }}
            >
              Assinar documento
            </button>
            <p className="assinatura__nota">
              {podeAssinar
                ? 'Ao assinar, registramos data e hora (UTC), IP, navegador, método e o hash SHA-256 do PDF.'
                : 'O botão é liberado quando você chegar ao fim do documento e marcar "Li e concordo".'}
            </p>
          </div>
        </aside>
      </div>

      {confirmando && (
        <Modal
          title="Confirmar assinatura"
          onClose={() => {
            if (!ocupado) setConfirmando(false);
          }}
          footer={
            expirouCodigo ? (
              <button
                type="button"
                className="assinatura__botao assinatura__botao--auto"
                onClick={voltarAoCodigo}
              >
                Pedir novo código
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setConfirmando(false)}
                  disabled={ocupado}
                >
                  Voltar
                </button>
                <button
                  type="button"
                  className="assinatura__botao assinatura__botao--auto"
                  onClick={() => void confirmarAssinatura()}
                  disabled={ocupado}
                >
                  {ocupado ? 'Assinando…' : 'Confirmar e assinar'}
                </button>
              </>
            )
          }
        >
          <p className="assinatura__texto">
            Você está assinando eletronicamente o documento abaixo como {papel}.
          </p>
          <dl className="assinatura__resumo">
            <div>
              <dt>Documento</dt>
              <dd>{tituloDocumento}</dd>
            </div>
            <div>
              <dt>Signatário</dt>
              <dd>
                {link.nome} · {link.email}
              </dd>
            </div>
            <div>
              <dt>Método</dt>
              <dd>Código por e-mail (OTP) · Assinatura eletrônica simples</dd>
            </div>
          </dl>
          <div className="assinatura__aviso assinatura__aviso--info">
            <Info size={16} aria-hidden="true" />
            <div>
              <p className="assinatura__aviso-titulo">Evidências registradas</p>
              <p>
                Data e hora (UTC), endereço IP, navegador, método de autenticação, aceite "Li e
                concordo" e o hash SHA-256 do PDF.
              </p>
            </div>
          </div>
          {erro && (
            <Aviso titulo={expirouCodigo ? 'Código expirado' : 'Não foi possível assinar'}>
              {expirouCodigo
                ? `${erro.mensagem}. Você precisará ler e assinar de novo.`
                : erro.mensagem}
            </Aviso>
          )}
        </Modal>
      )}
    </CascaPublica>
  );
}
