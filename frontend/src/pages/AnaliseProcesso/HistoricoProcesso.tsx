import { useId } from 'react';
import { formatarDataHora } from '../../lib/data.ts';
import { PERFIL_LABEL } from '../../routes/navigation.ts';
import type { Perfil } from '../../types/auth.ts';
import { TIPO_COMENTARIO_LABEL, type ComentarioHistorico } from './analise.ts';

/**
 * Comentários que perderam o documento quando o arquivo foi substituído ou removido (RF-12).
 * Só leitura, nas telas da coordenação e do representante; sem comentários, a seção não aparece.
 */
export default function HistoricoProcesso({ comentarios }: { comentarios: ComentarioHistorico[] }) {
  const titulo = useId();
  if (comentarios.length === 0) return null;
  return (
    <section className="ap-card" aria-labelledby={titulo}>
      <h2 id={titulo} className="ap-subtitulo">
        Histórico do processo
      </h2>
      <p className="ap-vazio ap-historico__dica">
        Comentários de arquivos que foram substituídos ou removidos. Somente para consulta.
      </p>
      <ol className="ap-comentarios__lista">
        {comentarios.map((c) => (
          <li key={c.id} className={`ap-comentario ap-comentario--${c.tipo}`}>
            <p className="ap-comentario__cab">
              <strong>{TIPO_COMENTARIO_LABEL[c.tipo]}</strong> · {c.autor} (
              {PERFIL_LABEL[c.perfil as Perfil] ?? c.perfil}) · {formatarDataHora(c.criadoEm)}
            </p>
            <p className="ap-comentario__texto">{c.texto}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
