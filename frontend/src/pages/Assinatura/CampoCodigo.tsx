import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';

export const TAMANHO_CODIGO = 6;

interface CampoCodigoProps {
  /** Só dígitos, até 6. */
  valor: string;
  onChange: (valor: string) => void;
  /** Pinta as caixas de vermelho (código incorreto). */
  invalido?: boolean;
  desabilitado?: boolean;
  /** Enter com o código completo. */
  onCompleto?: () => void;
}

/** Código de 6 dígitos em caixas separadas, com avanço automático, Backspace e colar o código inteiro. */
export default function CampoCodigo({
  valor,
  onChange,
  invalido = false,
  desabilitado = false,
  onCompleto,
}: CampoCodigoProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digitos = Array.from({ length: TAMANHO_CODIGO }, (_, i) => valor[i] ?? '');

  function focar(indice: number) {
    refs.current[Math.min(Math.max(indice, 0), TAMANHO_CODIGO - 1)]?.focus();
  }

  function definirDigito(indice: number, texto: string) {
    const novos = texto.replace(/\D/g, '');
    if (!novos) return;
    // Vários dígitos de uma vez (colar, preenchimento automático do celular): espalha a partir da caixa atual.
    const proximo = (valor.slice(0, indice) + novos + valor.slice(indice + novos.length)).slice(
      0,
      TAMANHO_CODIGO,
    );
    onChange(proximo);
    focar(indice + novos.length);
  }

  function aoTeclar(indice: number, evento: KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'Backspace') {
      evento.preventDefault();
      if (digitos[indice]) {
        onChange(valor.slice(0, indice) + valor.slice(indice + 1));
      } else if (indice > 0) {
        onChange(valor.slice(0, indice - 1) + valor.slice(indice));
        focar(indice - 1);
      }
    } else if (evento.key === 'ArrowLeft') {
      focar(indice - 1);
    } else if (evento.key === 'ArrowRight') {
      focar(indice + 1);
    } else if (evento.key === 'Enter' && valor.length === TAMANHO_CODIGO) {
      onCompleto?.();
    }
  }

  function aoColar(indice: number, evento: ClipboardEvent<HTMLInputElement>) {
    evento.preventDefault();
    definirDigito(indice, evento.clipboardData.getData('text'));
  }

  return (
    <div className="otp" role="group" aria-label="Código de 6 dígitos">
      {digitos.map((digito, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className={`otp__digito${invalido ? ' otp__digito--erro' : ''}`}
          type="text"
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Dígito ${i + 1} de ${TAMANHO_CODIGO}`}
          aria-invalid={invalido || undefined}
          value={digito}
          disabled={desabilitado}
          // Caixa já preenchida: o valor chega com 2 caracteres e vale o último (o digitado agora).
          // Mais que isso é o preenchimento automático do código inteiro.
          onChange={(e) => {
            const v = e.target.value;
            definirDigito(i, v.length > 2 ? v : v.slice(-1));
          }}
          onKeyDown={(e) => aoTeclar(i, e)}
          onPaste={(e) => aoColar(i, e)}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}
