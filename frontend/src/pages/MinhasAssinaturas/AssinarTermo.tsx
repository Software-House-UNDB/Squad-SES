import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, CheckCircle2, Info, LoaderCircle, PenLine } from 'lucide-react';
import PageHeader from '../../components/layout/PageHeader.tsx';
import Modal from '../../components/ui/Modal.tsx';
import PdfViewer from '../../components/ui/PdfViewer.tsx';
import { useAuth } from '../../auth/useAuth.ts';
import {
  assinarLogado,
  buscarAssinaturasProcesso,
  obterUrlDocumentoLogado,
} from '../../services/assinaturaRepresentanteService.ts';
import {
  lerErroAssinatura,
  PAPEL_ROTULO,
  type AssinaturaFeita,
  type ErroAssinatura,
} from '../../services/assinaturaService.ts';
import { CHAVE_MINHAS_ASSINATURAS, numeroProcesso, ROTULO_TIPO } from './comum.ts';
import './minhasAssinaturas.css';

const FUSO = 'America/Fortaleza'; // Horário de Brasília, o mesmo da tela do signatário externo.

const dataHora = (iso: string) =>
  new Date(iso)
    .toLocaleString('pt-BR', { timeZone: FUSO, dateStyle: 'short', timeStyle: 'short' })
    .replace(', ', ' às ');

/** Erros que encerram a tentativa: não adianta digitar a senha de novo. */
const ERROS_FINAIS: Record<string, { titulo: string; texto: string }> = {
  ja_assinado: {
    titulo: 'Você já assinou este termo',
    texto: 'Sua assinatura já está registrada. Não é preciso fazer mais nada.',
  },
  assinatura_encerrada: {
    titulo: 'Assinaturas encerradas',
    texto: 'Este processo não está mais aguardando assinaturas. Fale com a coordenação de estágio.',
  },
  documento_alterado: {
    titulo: 'O documento mudou',
    texto: 'O PDF foi alterado depois que você abriu a tela. Volte à lista e abra o termo de novo.',
  },
};

/** Traduz a resposta do backend numa mensagem para o representante. */
function mensagemDeErro(
  erro: ErroAssinatura,
  tituloPadrao = 'Não foi possível assinar',
): { titulo: string; texto: string } {
  if (erro.codigo && ERROS_FINAIS[erro.codigo]) return ERROS_FINAIS[erro.codigo];
  if (erro.codigo === 'senha_invalida') {
    return { titulo: 'Senha incorreta', texto: 'Confira a senha da sua conta e tente de novo.' };
  }
  if (erro.status === 403) {
    return {
      titulo: 'Sem permissão para assinar',
      texto: 'Só o representante da UNDB indicado no termo pode assiná-lo.',
    };
  }
  if (erro.status === 404) {
    return {
      titulo: 'Termo não encontrado',
      texto: 'Este termo não está mais entre os que aguardam a sua assinatura.',
    };
  }
  return { titulo: tituloPadrao, texto: erro.mensagem };
}

function Aviso({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="ma-aviso-modal ma-aviso-modal--erro" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <div>
        <p className="ma-aviso-modal__titulo">{titulo}</p>
        <p>{children}</p>
      </div>
    </div>
  );
}

const voltar = (
  <Link to="/gerenciamento/minhas-assinaturas" className="ma-voltar">
    <ArrowLeft size={16} aria-hidden="true" /> Voltar para Minhas assinaturas
  </Link>
);

export default function AssinarTermo() {
  const { processoId = '', documentoId = '' } = useParams();
  const { usuario } = useAuth();

  const situacao = useQuery({
    queryKey: [CHAVE_MINHAS_ASSINATURAS, 'processo', processoId],
    queryFn: () => buscarAssinaturasProcesso(processoId),
  });
  const documento = situacao.data?.documentos.find((d) => d.id === documentoId);
  const meu = documento?.signatarios.find(
    (s) => s.usuarioId === usuario?.id && s.papel === 'REPRESENTANTE_UNDB',
  );
  const pdf = useQuery({
    queryKey: [CHAVE_MINHAS_ASSINATURAS, 'pdf', processoId, documentoId],
    queryFn: () => obterUrlDocumentoLogado(processoId, documentoId),
    // A URL do storage é temporária: busca de novo a cada visita e não reaproveita entre telas.
    enabled: !!meu && !meu.assinatura,
    staleTime: Infinity,
    gcTime: 0,
  });

  // Termo assinado nesta visita: a releitura já o traz como assinado, mas a tela de leitura
  // continua montada para o comprovante não sumir.
  const [assinadoAqui, setAssinadoAqui] = useState('');

  const cabecalho = (
    <PageHeader
      icon={PenLine}
      title="Assinar termo"
      breadcrumb={['Gerenciamento', 'Minhas assinaturas', `Processo ${numeroProcesso(processoId)}`]}
    />
  );

  if (situacao.isPending || (meu && !meu.assinatura && pdf.isPending)) {
    return (
      <>
        {cabecalho}
        <p className="ma-estado" role="status">
          <LoaderCircle size={18} className="ma-giro" aria-hidden="true" /> Carregando o termo…
        </p>
      </>
    );
  }

  const erroCarga = situacao.error ?? pdf.error;
  if (erroCarga) {
    const erro = lerErroAssinatura(erroCarga, 'Não foi possível carregar o termo.');
    const { titulo, texto } = mensagemDeErro(erro, 'Não foi possível abrir o termo');
    return (
      <>
        {cabecalho}
        <section className="ma-card">
          {voltar}
          <Aviso titulo={titulo}>{texto}</Aviso>
          <button
            type="button"
            className="ma-btn ma-btn--secondary"
            onClick={() => void (situacao.error ? situacao.refetch() : pdf.refetch())}
          >
            Tentar de novo
          </button>
        </section>
      </>
    );
  }

  if (!documento || !meu) {
    return (
      <>
        {cabecalho}
        <section className="ma-card">
          {voltar}
          <Aviso titulo="Termo não encontrado">
            Este termo não está entre os que aguardam a sua assinatura.
          </Aviso>
        </section>
      </>
    );
  }

  if (meu.assinatura && assinadoAqui !== meu.id) {
    return (
      <>
        {cabecalho}
        <section className="ma-card">
          {voltar}
          <Aviso titulo={ERROS_FINAIS.ja_assinado.titulo}>
            Assinado em {dataHora(meu.assinatura.assinadoEm)} (horário de Brasília).
          </Aviso>
        </section>
      </>
    );
  }

  return (
    <>
      {cabecalho}
      <Leitura
        key={meu.id}
        onAssinado={() => setAssinadoAqui(meu.id)}
        url={pdf.data ?? ''}
        signatarioId={meu.id}
        nome={meu.nome}
        email={meu.email}
        titulo={ROTULO_TIPO[documento.tipo] ?? documento.nomeArquivo}
        nomeArquivo={documento.nomeArquivo}
        estagiario={documento.signatarios.find((s) => s.papel === 'ESTAGIARIO')?.nome}
      />
    </>
  );
}

interface LeituraProps {
  url: string;
  signatarioId: string;
  nome: string;
  email: string;
  titulo: string;
  nomeArquivo: string;
  estagiario?: string;
  onAssinado: () => void;
}

/** Leitura obrigatória até o fim (RF-14), "Li e concordo" (RF-15) e confirmação com a senha (RF-04). */
function Leitura({
  url,
  signatarioId,
  nome,
  email,
  titulo,
  nomeArquivo,
  estagiario,
  onAssinado,
}: LeituraProps) {
  const queryClient = useQueryClient();
  const [progresso, setProgresso] = useState(0);
  const [leuTudo, setLeuTudo] = useState(false);
  const [aceite, setAceite] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [senha, setSenha] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<ErroAssinatura | null>(null);
  const [comprovante, setComprovante] = useState<AssinaturaFeita | null>(null);

  const papel = PAPEL_ROTULO.REPRESENTANTE_UNDB;
  const podeAssinar = leuTudo && aceite;
  const percentual = leuTudo ? 100 : progresso;

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (!senha || ocupado) return;
    setOcupado(true);
    setErro(null);
    try {
      const feito = await assinarLogado(signatarioId, senha);
      setComprovante(feito);
      onAssinado();
      setConfirmando(false);
      void queryClient.invalidateQueries({ queryKey: [CHAVE_MINHAS_ASSINATURAS] });
    } catch (falha) {
      const lido = lerErroAssinatura(
        falha,
        'Não foi possível registrar a assinatura. Tente de novo.',
      );
      setErro(lido);
      setSenha('');
      // Já assinado, processo encerrado ou PDF alterado: fecha o diálogo e mostra o motivo no lugar da tela.
      if (lido.codigo && ERROS_FINAIS[lido.codigo]) setConfirmando(false);
    } finally {
      setOcupado(false);
    }
  }

  const erroFinal = erro?.codigo ? ERROS_FINAIS[erro.codigo] : undefined;
  if (erroFinal && !confirmando) {
    return (
      <section className="ma-card">
        {voltar}
        <Aviso titulo={erroFinal.titulo}>{erroFinal.texto}</Aviso>
      </section>
    );
  }

  if (comprovante) {
    const hash = comprovante.hashSha256;
    return (
      <section className="ma-card ma-comprovante" aria-labelledby="ma-comprovante-titulo">
        <div className="ma-comprovante__icone" aria-hidden="true">
          <CheckCircle2 size={28} />
        </div>
        <h2 id="ma-comprovante-titulo" className="ma-comprovante__titulo">
          Termo assinado!
        </h2>
        <p className="ma-comprovante__texto">
          Sua assinatura foi registrada como {papel}.
          {comprovante.processoConcluido &&
            ' Você foi o último signatário: o processo passou para Concluído.'}
        </p>
        <dl className="ma-evidencias">
          <div>
            <dt>Assinado em</dt>
            <dd>{dataHora(comprovante.assinadoEm)} (horário de Brasília)</dd>
          </div>
          <div className="ma-evidencias-par">
            <div>
              <dt>Método</dt>
              <dd>Senha da conta</dd>
            </div>
            <div>
              <dt>Nível</dt>
              <dd>Simples (Lei 14.063/2020)</dd>
            </div>
          </div>
          {comprovante.codigoValidacao && (
            <div>
              <dt>Código de validação</dt>
              <dd className="ma-codigo-validacao">{comprovante.codigoValidacao}</dd>
            </div>
          )}
          <div>
            <dt>Hash SHA-256 do PDF</dt>
            <dd className="ma-hash" title={hash}>
              {hash.length > 24 ? `${hash.slice(0, 8)}…${hash.slice(-12)}` : hash}
            </dd>
          </div>
        </dl>
        <Link to="/gerenciamento/minhas-assinaturas" className="ma-btn ma-btn--primary">
          Voltar para Minhas assinaturas
        </Link>
      </section>
    );
  }

  const aviso = erro && mensagemDeErro(erro);
  return (
    <div className="ma-assinatura">
      <section className="ma-pdf" aria-label="Documento a assinar">
        <PdfViewer
          url={url}
          titulo={titulo}
          cabecalho={nomeArquivo}
          mostrarPaginaAtual
          className="ma-visualizador"
          onProgresso={setProgresso}
          onChegouAoFim={() => setLeuTudo(true)}
        />
        <div className="ma-progresso">
          <div className={`ma-progresso-texto${leuTudo ? ' ma-progresso-texto--ok' : ''}`}>
            <span role="status">
              {leuTudo
                ? 'Você leu o documento até o fim'
                : 'Role até o fim do documento para liberar a assinatura'}
            </span>
            <strong>{percentual}%</strong>
          </div>
          <div
            className="ma-barra"
            role="progressbar"
            aria-label="Progresso da leitura"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percentual}
          >
            <div
              className={`ma-barra-preenchida${leuTudo ? ' ma-barra-preenchida--ok' : ''}`}
              style={{ width: `${percentual}%` }}
            />
          </div>
        </div>
      </section>

      <aside className="ma-lateral" aria-labelledby="ma-detalhes-titulo">
        {voltar}
        <h2 id="ma-detalhes-titulo" className="ma-lateral-titulo">
          Detalhes da assinatura
        </h2>
        <dl className="ma-detalhes">
          <div>
            <dt>Signatário</dt>
            <dd>{nome}</dd>
          </div>
          <div>
            <dt>Papel</dt>
            <dd>{papel}</dd>
          </div>
          <div>
            <dt>Documento</dt>
            <dd>{titulo}</dd>
          </div>
          {estagiario && (
            <div>
              <dt>Estagiário(a)</dt>
              <dd>{estagiario}</dd>
            </div>
          )}
          <div>
            <dt>Método de autenticação</dt>
            <dd>Senha da conta</dd>
          </div>
        </dl>

        <div className="ma-acao-assinar">
          <label className={`ma-aceite${leuTudo ? '' : ' ma-aceite--desabilitado'}`}>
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
            className="ma-btn ma-btn--primary"
            disabled={!podeAssinar}
            onClick={() => {
              setErro(null);
              setSenha('');
              setConfirmando(true);
            }}
          >
            Assinar documento
          </button>
          <p className="ma-nota">
            {podeAssinar
              ? 'Ao assinar, registramos data e hora (UTC), IP, navegador, método e o hash SHA-256 do PDF.'
              : 'O botão é liberado quando você chegar ao fim do documento e marcar "Li e concordo".'}
          </p>
        </div>
      </aside>

      {confirmando && (
        <Modal
          title="Confirmar assinatura"
          onClose={() => {
            if (!ocupado) setConfirmando(false);
          }}
          footer={
            <>
              <button
                type="button"
                className="ma-btn ma-btn--secondary"
                onClick={() => setConfirmando(false)}
                disabled={ocupado}
              >
                Voltar
              </button>
              <button
                type="submit"
                form="ma-form-senha"
                className="ma-btn ma-btn--primary"
                disabled={!senha || ocupado}
              >
                {ocupado ? 'Assinando…' : 'Confirmar e assinar'}
              </button>
            </>
          }
        >
          <form id="ma-form-senha" onSubmit={(e) => void confirmar(e)}>
            <p className="ma-nota">
              Você está assinando eletronicamente o documento abaixo como {papel}.
            </p>
            <dl className="ma-resumo">
              <div>
                <dt>Documento</dt>
                <dd>{titulo}</dd>
              </div>
              <div>
                <dt>Signatário</dt>
                <dd>
                  {nome} · {email}
                </dd>
              </div>
            </dl>
            <div className="ma-campo-senha">
              <label htmlFor="ma-senha">Confirme com a senha da sua conta</label>
              <input
                id="ma-senha"
                type="password"
                autoComplete="current-password"
                value={senha}
                aria-invalid={erro?.codigo === 'senha_invalida'}
                disabled={ocupado}
                onChange={(e) => {
                  setSenha(e.target.value);
                  if (erro) setErro(null);
                }}
              />
            </div>
            <div className="ma-aviso-modal ma-aviso-modal--info">
              <Info size={16} aria-hidden="true" />
              <div>
                <p className="ma-aviso-modal__titulo">Evidências registradas</p>
                <p>
                  Data e hora (UTC), endereço IP, navegador, método de autenticação, aceite "Li e
                  concordo" e o hash SHA-256 do PDF.
                </p>
              </div>
            </div>
            {aviso && <Aviso titulo={aviso.titulo}>{aviso.texto}</Aviso>}
          </form>
        </Modal>
      )}
    </div>
  );
}
