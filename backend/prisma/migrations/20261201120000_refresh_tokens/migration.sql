-- Refresh tokens registrados no banco (#33): logout que encerra a sessão de verdade,
-- rotação a cada refresh e detecção de reuso. Aditiva: a tabela começa vazia, e os
-- refresh tokens emitidos antes dela deixam de valer (cada pessoa entra de novo uma vez).
-- A role ses_app recebe CRUD pelo ALTER DEFAULT PRIVILEGES do role-app.sql (#28).

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "jti" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "revogado_em" TIMESTAMP(3),
    "motivo_revogacao" TEXT,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("jti")
);

-- CreateIndex
CREATE INDEX "refresh_tokens_usuario_id_idx" ON "refresh_tokens"("usuario_id");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
