-- Critérios de aceite da #28. Rode CONECTADO COMO ses_app:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/prisma/sql/verificar-role-app.sql
--
-- Tudo roda numa transação desfeita no fim: nada fica gravado (nem a linha de
-- teste da auditoria). Cada verificação imprime "ok: ..."; qualquer falha
-- interrompe com erro.

BEGIN;

DO $$
DECLARE
  id_teste uuid := gen_random_uuid();
BEGIN
  IF current_user <> 'ses_app' THEN
    RAISE EXCEPTION 'Conecte como ses_app (conectado como %)', current_user;
  END IF;

  -- Pode inserir na auditoria.
  INSERT INTO auditoria (id, acao, entidade, entidade_id)
  VALUES (id_teste, 'VERIFICACAO_28', 'teste', 'teste');
  RAISE NOTICE 'ok: INSERT em auditoria';

  -- Não pode alterar nem apagar (sem permissão, antes mesmo do trigger).
  BEGIN
    UPDATE auditoria SET acao = 'X' WHERE id = id_teste;
    RAISE EXCEPTION 'FALHOU: UPDATE em auditoria passou';
  EXCEPTION WHEN insufficient_privilege OR restrict_violation THEN
    RAISE NOTICE 'ok: UPDATE em auditoria recusado (%)', SQLERRM;
  END;
  BEGIN
    DELETE FROM auditoria WHERE id = id_teste;
    RAISE EXCEPTION 'FALHOU: DELETE em auditoria passou';
  EXCEPTION WHEN insufficient_privilege OR restrict_violation THEN
    RAISE NOTICE 'ok: DELETE em auditoria recusado (%)', SQLERRM;
  END;
  BEGIN
    TRUNCATE auditoria;
    RAISE EXCEPTION 'FALHOU: TRUNCATE em auditoria passou';
  EXCEPTION WHEN insufficient_privilege OR restrict_violation THEN
    RAISE NOTICE 'ok: TRUNCATE em auditoria recusado (%)', SQLERRM;
  END;

  -- Não é dona: não mexe nos triggers.
  BEGIN
    DROP TRIGGER auditoria_sem_update_delete ON auditoria;
    RAISE EXCEPTION 'FALHOU: DROP TRIGGER em auditoria passou';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok: DROP TRIGGER em auditoria recusado (%)', SQLERRM;
  END;
  BEGIN
    ALTER TABLE auditoria DISABLE TRIGGER ALL;
    RAISE EXCEPTION 'FALHOU: DISABLE TRIGGER em auditoria passou';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok: DISABLE TRIGGER em auditoria recusado (%)', SQLERRM;
  END;
  BEGIN
    ALTER TABLE assinaturas DISABLE TRIGGER ALL;
    RAISE EXCEPTION 'FALHOU: DISABLE TRIGGER em assinaturas passou';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok: DISABLE TRIGGER em assinaturas recusado (%)', SQLERRM;
  END;
  BEGIN
    DELETE FROM assinaturas WHERE false;
    RAISE EXCEPTION 'FALHOU: DELETE em assinaturas passou';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok: DELETE em assinaturas recusado (%)', SQLERRM;
  END;

  -- Nem o histórico de migrations, nem criar tabela.
  BEGIN
    PERFORM 1 FROM _prisma_migrations LIMIT 1;
    RAISE EXCEPTION 'FALHOU: leitura de _prisma_migrations passou';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok: _prisma_migrations fechada (%)', SQLERRM;
  END;
  BEGIN
    CREATE TABLE verificacao_28 (id int);
    RAISE EXCEPTION 'FALHOU: CREATE TABLE passou';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok: CREATE TABLE recusado (%)', SQLERRM;
  END;

  -- Nenhuma tabela do schema é da ses_app.
  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner = 'ses_app'
  ) THEN
    RAISE EXCEPTION 'FALHOU: ses_app é dona de alguma tabela';
  END IF;
  RAISE NOTICE 'ok: ses_app não é dona de nenhuma tabela';
END
$$;

ROLLBACK;
