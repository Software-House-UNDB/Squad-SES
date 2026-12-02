-- Alerta "processo parado em pendência" (L67). Aditiva.
-- AlterTable
ALTER TABLE "processos" ADD COLUMN     "pendencia_em" TIMESTAMPTZ(3),
ADD COLUMN     "lembrete_pendencia_em" TIMESTAMPTZ(3),
ADD COLUMN     "lembretes_pendencia" INTEGER NOT NULL DEFAULT 0;

-- AddCheck: o contador de lembretes nunca fica negativo (como em signatarios).
ALTER TABLE "processos" ADD CONSTRAINT "processos_lembretes_pendencia_nao_negativo" CHECK ("lembretes_pendencia" >= 0);

-- Processos já em pendência: a data da devolução vem da última transição para
-- pendencia na auditoria; sem ela, a última atualização serve de aproximação.
-- auditoria.criado_em e processos.atualizado_em são TIMESTAMP sem fuso, gravados em UTC.
UPDATE "processos" AS p
SET "pendencia_em" = COALESCE(
  (
    SELECT max(a."criado_em")
    FROM "auditoria" AS a
    WHERE a."entidade" = 'processo'
      AND a."entidade_id" = p."id"::text
      AND a."acao" = 'TRANSICAO'
      AND a."dados_depois"->>'status' = 'pendencia'
  ),
  p."atualizado_em"
) AT TIME ZONE 'UTC'
WHERE p."status" = 'pendencia';
