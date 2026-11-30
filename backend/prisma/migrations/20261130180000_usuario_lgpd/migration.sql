-- LGPD ampliada (aditiva): conta ativa/inativa (RF-24), senha provisória do primeiro
-- acesso (L92) e aceite do termo de uso. Contas existentes ficam ativas, sem senha
-- provisória e sem termo aceito: o aceite só vale se a própria pessoa aceitar.
ALTER TABLE "usuarios" ADD COLUMN "ativo" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "senha_temporaria" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "termo_versao" TEXT,
ADD COLUMN "termo_aceito_em" TIMESTAMP(3);
