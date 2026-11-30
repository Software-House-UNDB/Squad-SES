-- Último envio à coordenação: marca o início da rodada de análise (aditiva, sem backfill obrigatório).
ALTER TABLE "processos" ADD COLUMN "enviado_em" TIMESTAMP(3);

-- Processos já enviados antes desta migration: usa a última atualização como aproximação.
UPDATE "processos" SET "enviado_em" = "atualizado_em" WHERE "status" <> 'rascunho';
