import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, FileCheck2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useId, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Logo from '../../components/Logo.tsx';
import Badge from '../../components/ui/Badge.tsx';
import { shouldRetry } from '../../lib/queryClient.ts';
import { getErrorMessage } from '../../services/api.ts';
import { PAPEL_ROTULO, type PapelSignatario } from '../../services/assinaturasProcessoService.ts';
import {
  CodigoNaoEncontradoError,
  conferirArquivo,
  consultarValidacao,
  formatarCodigo,
  normalizarCodigo,
  type ConferenciaArquivo,
  type ResultadoValidacao,
} from '../../services/validacaoService.ts';
import '../../components/ui/ui.css';
import '../../styles/forms.css';
import './validar.css';

// Página pública de validação (RF-17, Figma #10): qualquer pessoa com o código impresso no
// documento confere quem assinou, quando e se uma cópia do PDF é idêntica à assinada. Sem login.

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  });

const METODO_ROTULO: Record<string, string> = {
  OTP: 'código enviado por e-mail',
  SENHA: 'senha do sistema',
};

const NIVEL_ROTULO: Record<string, string> = {
  SIMPLES: 'Assinatura eletrônica simples',
  AVANCADA: 'Assinatura eletrônica avançada',
  QUALIFICADA: 'Assinatura eletrônica qualificada',
};

const papel = (p: PapelSignatario) => PAPEL_ROTULO[p] ?? p;

export default function ValidarDocumento() {
  const { codigo: codigoDaUrl } = useParams();
  const codigo = codigoDaUrl ? normalizarCodigo(codigoDaUrl) : null;

  return (
    <div className="validar">
      <header className="validar__topo">
        <Logo size="md" />
      </header>

      <main className="validar__conteudo">
        <div className="validar__intro">
          <h1 className="validar__titulo">Validar documento</h1>
          <p className="validar__subtitulo">
            Confira a autenticidade de um documento assinado no SAGES pelo código de validação
            impresso nele.
          </p>
        </div>

        <FormularioCodigo key={codigoDaUrl ?? ''} inicial={codigoDaUrl ?? ''} />

        {codigoDaUrl && !codigo && (
          <Aviso icone="erro" titulo="Código inválido">
            O código tem 12 letras e números, no formato XXXX-XXXX-XXXX. Confira o que foi digitado.
          </Aviso>
        )}
        {codigo && <Resultado codigo={codigo} />}
      </main>

      <footer className="validar__rodape">
        Escola de Saúde Pública do Maranhão · Secretaria de Estado da Saúde
      </footer>
    </div>
  );
}

function FormularioCodigo({ inicial }: { inicial: string }) {
  const navigate = useNavigate();
  const idCampo = useId();
  const idErro = useId();
  const [valor, setValor] = useState(inicial);
  const [erro, setErro] = useState<string | null>(null);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const codigo = normalizarCodigo(valor);
    if (!codigo) {
      setErro('Digite os 12 caracteres do código, no formato XXXX-XXXX-XXXX.');
      return;
    }
    setErro(null);
    navigate(`/validar/${formatarCodigo(codigo)}`);
  }

  return (
    <form className="validar__cartao validar__form" onSubmit={enviar} noValidate>
      <div className={`form-field${erro ? ' has-error' : ''}`}>
        <label htmlFor={idCampo}>Código de validação</label>
        <input
          id={idCampo}
          name="codigo"
          className="validar__campo-codigo"
          value={valor}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setValor(e.target.value)}
          placeholder="XXXX-XXXX-XXXX"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={20}
          aria-invalid={Boolean(erro)}
          aria-describedby={erro ? idErro : undefined}
        />
        {erro && (
          <span id={idErro} className="form-error" role="alert">
            {erro}
          </span>
        )}
      </div>
      <button type="submit" className="btn btn-primary">
        Validar
      </button>
    </form>
  );
}

function Resultado({ codigo }: { codigo: string }) {
  const consulta = useQuery({
    queryKey: ['validacao', codigo],
    queryFn: () => consultarValidacao(codigo),
    retry: (falhas, erro) =>
      !(erro instanceof CodigoNaoEncontradoError) && shouldRetry(falhas, erro),
  });

  if (consulta.isPending) {
    return (
      <p className="validar__carregando" role="status">
        Consultando o documento…
      </p>
    );
  }

  if (consulta.isError) {
    return consulta.error instanceof CodigoNaoEncontradoError ? (
      <Aviso icone="erro" titulo="Documento não encontrado">
        Nenhum documento assinado tem o código {formatarCodigo(codigo)}. Confira se ele foi digitado
        como está impresso no documento.
      </Aviso>
    ) : (
      <Aviso icone="erro" titulo="Não foi possível consultar">
        {getErrorMessage(consulta.error, 'Tente novamente em alguns instantes.')}
      </Aviso>
    );
  }

  return <Documento resultado={consulta.data} />;
}

function Documento({ resultado }: { resultado: ResultadoValidacao }) {
  const assinado = resultado.situacao === 'assinado';

  return (
    <>
      <section className="validar__cartao" aria-labelledby="validar-doc-titulo">
        <div className={`validar__selo validar__selo--${assinado ? 'ok' : 'pendente'}`}>
          {assinado ? <ShieldCheck aria-hidden size={28} /> : <Clock aria-hidden size={28} />}
          <div>
            <strong>{assinado ? 'Documento válido' : 'Assinaturas em andamento'}</strong>
            <span>
              {assinado
                ? 'Todas as partes assinaram este documento.'
                : 'O documento existe, mas ainda faltam assinaturas.'}
            </span>
          </div>
        </div>

        <h2 id="validar-doc-titulo" className="validar__doc-titulo">
          {resultado.documento.descricao}
        </h2>
        <dl className="validar__dados">
          <div>
            <dt>Código de validação</dt>
            <dd className="validar__mono">{resultado.codigo}</dd>
          </div>
          <div>
            <dt>Situação</dt>
            <dd>
              <Badge variant={assinado ? 'approved' : 'pending'}>
                {assinado ? 'Assinado' : 'Assinatura pendente'}
              </Badge>
            </dd>
          </div>
          <div className="validar__dados-largo">
            <dt>Impressão digital (SHA-256)</dt>
            <dd className="validar__mono validar__hash">{resultado.documento.hashSha256}</dd>
          </div>
        </dl>
      </section>

      <section className="validar__cartao" aria-labelledby="validar-assinaturas-titulo">
        <h2 id="validar-assinaturas-titulo" className="validar__secao-titulo">
          Assinaturas
        </h2>
        {resultado.assinaturas.length === 0 && resultado.pendentes.length === 0 && (
          <p className="validar__vazio">Nenhum signatário registrado.</p>
        )}
        <ul className="validar__lista">
          {resultado.assinaturas.map((a) => (
            <li key={`${a.papel}-${a.nome}-${a.assinadoEm}`} className="validar__parte">
              <CheckCircle2 aria-hidden className="validar__icone-ok" size={20} />
              <div>
                <span className="validar__papel">{papel(a.papel)}</span>
                <strong className="validar__nome">{a.nome}</strong>
                <span className="validar__detalhe">
                  Assinou em {dataHora(a.assinadoEm)} · {METODO_ROTULO[a.metodo] ?? a.metodo}
                </span>
                <span className="validar__detalhe">{NIVEL_ROTULO[a.nivel] ?? a.nivel}</span>
              </div>
            </li>
          ))}
          {resultado.pendentes.map((p, i) => (
            <li key={`pendente-${p.papel}-${i}`} className="validar__parte">
              <Clock aria-hidden className="validar__icone-pendente" size={20} />
              <div>
                <span className="validar__papel">{papel(p.papel)}</span>
                <span className="validar__detalhe">Ainda não assinou</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* key: outro documento na mesma tela começa sem o resultado da conferência anterior */}
      <ConferirCopia
        key={resultado.codigo}
        codigo={resultado.codigo}
        hashDocumento={resultado.documento.hashSha256}
        descricao={resultado.documento.descricao}
      />
    </>
  );
}

type EstadoConferencia =
  | { fase: 'parado' }
  | { fase: 'conferindo' }
  | { fase: 'pronto'; nome: string; resultado: ConferenciaArquivo }
  | { fase: 'erro'; mensagem: string };

function ConferirCopia({
  codigo,
  hashDocumento,
  descricao,
}: {
  codigo: string;
  hashDocumento: string;
  descricao: string;
}) {
  const idCampo = useId();
  const idAjuda = useId();
  const [estado, setEstado] = useState<EstadoConferencia>({ fase: 'parado' });

  async function escolher(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.target.files?.[0];
    evento.target.value = '';
    if (!arquivo) return;
    setEstado({ fase: 'conferindo' });
    try {
      const resultado = await conferirArquivo(codigo, hashDocumento, arquivo);
      setEstado({ fase: 'pronto', nome: arquivo.name, resultado });
    } catch (erro) {
      setEstado({
        fase: 'erro',
        mensagem: getErrorMessage(erro, 'Não foi possível conferir o arquivo.'),
      });
    }
  }

  return (
    <section className="validar__cartao" aria-labelledby="validar-copia-titulo">
      <h2 id="validar-copia-titulo" className="validar__secao-titulo">
        Conferir uma cópia
      </h2>
      <p className="validar__texto">
        Selecione o PDF que você recebeu para saber se ele é idêntico ao documento assinado. A
        conferência é feita no seu navegador e o arquivo não é enviado.
      </p>
      {/* L105: o dossiê do processo (#100) traz capa e evidências em volta do
          documento; é outro arquivo, e o hash nunca bate com o do assinado. */}
      <p id={idAjuda} className="validar__texto validar__ajuda">
        Envie o PDF do próprio {descricao}, e não o dossiê do processo: o dossiê junta capa e página
        de evidências ao documento, é outro arquivo e não confere aqui.
      </p>
      <label htmlFor={idCampo} className="validar__arquivo">
        <FileCheck2 aria-hidden size={18} />
        {estado.fase === 'conferindo' ? 'Conferindo…' : 'Selecionar PDF'}
      </label>
      <input
        id={idCampo}
        type="file"
        accept="application/pdf,.pdf"
        className="validar__arquivo-input"
        onChange={escolher}
        disabled={estado.fase === 'conferindo'}
        aria-describedby={idAjuda}
      />

      <div aria-live="polite">
        {estado.fase === 'pronto' &&
          (estado.resultado.confere ? (
            <Aviso icone="ok" titulo="A cópia confere">
              {estado.nome} é idêntico ao documento assinado.
            </Aviso>
          ) : (
            <Aviso icone="erro" titulo="A cópia não confere">
              {estado.nome} é diferente do documento assinado: pode ter sido alterado ou ser outro
              arquivo. Se você enviou o dossiê do processo, ele é outro arquivo (capa, documento
              assinado e evidências) e por isso não confere: envie o PDF do {descricao} no lugar
              dele.
              <span className="validar__mono validar__hash validar__hash--pequeno">
                SHA-256 do arquivo: {estado.resultado.hashArquivo}
              </span>
            </Aviso>
          ))}
        {estado.fase === 'erro' && (
          <Aviso icone="erro" titulo="Não foi possível conferir">
            {estado.mensagem}
          </Aviso>
        )}
      </div>
    </section>
  );
}

function Aviso({
  icone,
  titulo,
  children,
}: {
  icone: 'ok' | 'erro';
  titulo: string;
  children: ReactNode;
}) {
  const Icone = icone === 'ok' ? ShieldCheck : ShieldAlert;
  return (
    <div
      className={`validar__aviso validar__aviso--${icone}`}
      role={icone === 'erro' ? 'alert' : 'status'}
    >
      <Icone aria-hidden size={20} />
      <div>
        <strong>{titulo}</strong>
        <p>{children}</p>
      </div>
    </div>
  );
}
