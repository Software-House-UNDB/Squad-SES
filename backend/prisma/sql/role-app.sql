-- Role da aplicação sem ownership (#28).
--
-- Rode CONECTADO COMO A ROLE DONA DAS TABELAS (a que roda `prisma migrate deploy`;
-- no Neon, a role padrão do projeto). Idempotente: pode rodar de novo a qualquer
-- momento, por exemplo depois de uma migration que crie tabela append-only.
--
--   psql "$DATABASE_URL_MIGRATE" -v ON_ERROR_STOP=1 -f backend/prisma/sql/role-app.sql
--
-- A senha NÃO fica aqui. Depois de rodar, defina-a fora do repositório:
--   ALTER ROLE ses_app PASSWORD '...';   (ou \password ses_app no psql)
--
-- Resultado: ses_app lê e grava as tabelas do sistema, mas em `auditoria` e
-- `assinaturas` só faz SELECT e INSERT, não é dona de nenhuma tabela e por isso
-- não consegue DROP/DISABLE TRIGGER (os triggers append-only das migrations
-- 20261110120000 e 20261123120000 deixam de ser só uma barreira da aplicação).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ses_app') THEN
    -- Criada por SQL, e não pelo console do Neon: assim não herda o neon_superuser.
    CREATE ROLE ses_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

-- Banco e schema: conectar e enxergar o public, sem criar objetos.
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ses_app', current_database());
END
$$;
GRANT USAGE ON SCHEMA public TO ses_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM ses_app;

-- Tabelas que já existem: CRUD. Sem TRUNCATE, REFERENCES nem TRIGGER.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ses_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ses_app;

-- Tabelas criadas pelas próximas migrations (rodadas por esta mesma role):
-- recebem o mesmo CRUD automaticamente.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ses_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO ses_app;

-- Append-only: além dos triggers, a própria permissão já recusa.
REVOKE UPDATE, DELETE, TRUNCATE ON "auditoria" FROM ses_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "assinaturas" FROM ses_app;

-- Histórico de migrations: só a role dona mexe.
REVOKE ALL ON "_prisma_migrations" FROM ses_app;
