import { useId, useState } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { LIMITE_COMENTARIO, validarComentario } from './analise.ts';

interface Props {
  /** Texto do botão que abre o campo (ex.: "Adicionar observação", "Responder"). */
  rotulo: string;
  placeholder: string;
  ocupado: boolean;
  /** Devolve `true` quando o comentário foi gravado (o campo fecha e limpa). */
  onEnviar: (texto: string) => Promise<boolean>;
}

/** Comentário livre num documento (RF-12): observação da coordenação ou resposta da UNDB. */
export default function NovoComentario({ rotulo, placeholder, ocupado, onEnviar }: Props) {
  const uid = useId();
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string | null>(null);

  if (!aberto) {
    return (
      <button
        type="button"
        className="ap-btn ap-btn--ghost ap-btn--sm"
        disabled={ocupado}
        onClick={() => setAberto(true)}
      >
        <MessageSquarePlus size={15} aria-hidden="true" /> {rotulo}
      </button>
    );
  }

  async function enviar() {
    const problema = validarComentario(texto);
    setErro(problema);
    if (problema) return;
    if (await onEnviar(texto.trim())) {
      setTexto('');
      setAberto(false);
    }
  }

  return (
    <div className="ap-pendencia">
      <label htmlFor={`${uid}-texto`} className="ap-label">
        {rotulo}
      </label>
      <textarea
        id={`${uid}-texto`}
        className="ap-textarea"
        rows={3}
        value={texto}
        maxLength={LIMITE_COMENTARIO + 50}
        aria-invalid={erro ? true : undefined}
        aria-describedby={erro ? `${uid}-erro` : undefined}
        placeholder={placeholder}
        onChange={(e) => {
          setTexto(e.target.value);
          if (erro) setErro(null);
        }}
        autoFocus
      />
      {erro && (
        <p id={`${uid}-erro`} role="alert" className="ap-erro">
          {erro}
        </p>
      )}
      <div className="ap-acoes">
        <button type="button" className="ap-btn ap-btn--primary" disabled={ocupado} onClick={() => void enviar()}>
          Enviar
        </button>
        <button
          type="button"
          className="ap-btn ap-btn--ghost"
          disabled={ocupado}
          onClick={() => {
            setAberto(false);
            setTexto('');
            setErro(null);
          }}
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
