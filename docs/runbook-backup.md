# Runbook — backup e restauração (L85)

O que é copiado, onde fica e como voltar. Vale para o staging de hoje e para a
produção da SES, quando houver (troque os nomes dos buckets e o prefixo).

## Resumo

| O quê | Como | Onde fica | Quanto tempo |
|---|---|---|---|
| Banco (Neon) | `pg_dump` diário às 03:00 (São Luís), criptografado com GPG AES-256 | bucket de backup no B2: `staging/db/AAAA/MM/ses-AAAA-MM-DD-HHMMSS.dump.gpg` | 30 dias (regra do bucket) |
| Banco (Neon) | histórico do próprio Neon (point-in-time restore) | console do Neon | janela do plano (conferir no console) |
| Documentos (B2) | cópia incremental diária, sem apagar o que sumiu da origem | bucket de backup: `staging/storage/` | enquanto o processo existir |
| Documentos (B2) | versionamento do bucket dos documentos | o próprio bucket | regra do bucket |

A cada execução o workflow **restaura o dump num Postgres descartável e compara
a contagem de linhas de todas as tabelas com a origem**. Se não bater, o job
falha e o GitHub avisa por e-mail quem acompanha o repositório. Um backup que
não restaura não conta como backup.

Arquivos: `scripts/backup/backup.sh` (o script) e
`.github/workflows/backup.yml` (agendamento e ensaio nos PRs).

## Configuração (uma vez, por quem tem acesso ao Neon e ao B2)

### B2

1. Criar o bucket **privado** `ses-backup-staging` (nome sugerido), separado do
   bucket dos documentos.
2. Regra de ciclo de vida do bucket de backup: prefixo `staging/db/`, ocultar
   depois de **30 dias** e apagar 1 dia depois de oculto. Sem regra para
   `staging/storage/`.
3. No bucket dos documentos (`ses-docs-staging-undb`): ligar **manter todas as
   versões** (ou uma regra que mantenha as versões antigas por 30 dias). Assim,
   um arquivo sobrescrito ou apagado por engano volta pelo próprio B2.
4. Criar uma **application key** só para o backup, com leitura e escrita no
   bucket de backup e leitura no bucket dos documentos (no B2, uma chave de
   "todos os buckets" com permissão de leitura e escrita resolve; o ideal é
   restringir aos dois).

### Neon

5. Copiar a connection string **direta** (host sem `-pooler`) da role **dona**
   do banco, a mesma do `DATABASE_URL_MIGRATE` no Render. A `ses_app` não
   serve: ela não lê tudo o que o `pg_dump` precisa.

### GitHub (Settings → Secrets and variables → Actions → New repository secret)

| Secret | Valor |
|---|---|
| `BACKUP_DATABASE_URL` | connection string do passo 5 |
| `BACKUP_PASSPHRASE` | senha longa e aleatória (ex.: `openssl rand -base64 32`) |
| `BACKUP_S3_ENDPOINT` | `https://s3.us-east-005.backblazeb2.com` (o do bucket) |
| `BACKUP_S3_REGION` | `us-east-005` |
| `BACKUP_S3_BUCKET` | `ses-backup-staging` |
| `BACKUP_S3_KEY_ID` | keyID da chave do passo 4 |
| `BACKUP_S3_SECRET` | applicationKey da chave do passo 4 |
| `DOCS_S3_BUCKET` | `ses-docs-staging-undb` |

**Guarde a `BACKUP_PASSPHRASE` também fora do GitHub** (gerenciador de senhas
de duas pessoas do time). O GitHub não mostra o valor de um secret depois de
salvo; sem a senha, os backups não abrem.

6. Rodar uma vez à mão: Actions → **Backup diário** → Run workflow. Conferir no
   resumo do job: versão do Postgres, número de tabelas e linhas, caminho do
   arquivo e contagem dos documentos.

## Restauração do banco

**Primeiro, veja se o histórico do Neon resolve.** Se o problema aconteceu
dentro da janela do plano, crie uma branch no Neon a partir do momento anterior
ao problema (console → Branches → Create branch → Past data), confira os dados
nela e só então aponte a aplicação ou copie o que faltou. É mais rápido e não
precisa de senha de backup.

Se o histórico não alcança, use o dump do B2:

```bash
# 1. Baixar o arquivo (no B2 pelo navegador, ou com o AWS CLI):
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 ls --recursive s3://ses-backup-staging/staging/db/ | tail
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp s3://ses-backup-staging/staging/db/2026/12/ses-....dump.gpg .

# 2. Abrir (pede a BACKUP_PASSPHRASE):
gpg --decrypt --output backup.dump ses-....dump.gpg

# 3. Conferir o conteúdo antes de restaurar:
pg_restore --list backup.dump | head -50

# 4. Restaurar NUMA BASE NOVA, nunca por cima da que está no ar.
#    No Neon: criar uma branch vazia (ou um banco novo) e usar a connection
#    string DIRETA da role dona. O pg_restore precisa ser da mesma versão
#    principal do servidor, ou mais nova.
pg_restore --no-owner --exit-on-error --dbname "<url da base nova>" backup.dump

# 5. Recriar a role da aplicação e as permissões (#28), e definir a senha dela:
psql "<url da base nova>" -v ON_ERROR_STOP=1 -f backend/prisma/sql/role-app.sql
psql "<url da base nova>" -v ON_ERROR_STOP=1 -f backend/prisma/sql/verificar-role-app.sql
```

6. Conferir: `SELECT count(*) FROM processos;`, `SELECT max(criado_em) FROM auditoria;`
   e a tabela `_prisma_migrations` (a última migration tem de ser a do código
   que está no ar).
7. Trocar `DATABASE_URL` (ses_app) e `DATABASE_URL_MIGRATE` (dona) no Render
   para a base nova e fazer o deploy. Rollback: voltar as duas variáveis.
8. Registrar na auditoria do projeto (ata ou issue): quando, por quê, qual
   arquivo, quem fez e o que ficou de fora (tudo o que foi gravado depois do
   horário do backup se perde).

As tabelas `auditoria` e `assinaturas` têm triggers que recusam UPDATE, DELETE
e TRUNCATE. O `pg_restore` só faz INSERT (COPY), então eles não atrapalham.

## Restauração de documentos

Os arquivos ficam no B2 com a mesma chave (`storageKey`) gravada na tabela
`documentos`.

- **Um arquivo apagado ou trocado por engano:** no bucket dos documentos, mostrar
  as versões ocultas e restaurar a versão anterior (versionamento, passo 3).
- **O bucket inteiro:** copiar de volta da cópia do backup:

```bash
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 sync \
  s3://ses-backup-staging/staging/storage/ s3://ses-docs-staging-undb/
```

Depois de restaurar o banco a partir de um dump antigo, os documentos enviados
depois do dump continuam no bucket, mas sem linha no banco: não aparecem para
ninguém e podem ficar lá.

## Ensaio mensal

Uma vez por mês (sugestão: primeiro dia útil), alguém do time faz os passos 1 a
6 da restauração do banco numa branch descartável do Neon e anota no Tracker:
data, arquivo usado, tempo gasto e o que deu errado. O workflow já testa a
restauração todos os dias; o ensaio testa a senha guardada fora do GitHub e as
pessoas.

## Problemas conhecidos

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| `aborting because of server version mismatch` | `pg_dump` mais velho que o servidor | o script instala o cliente da versão do servidor; se o PGDG falhar, rodar de novo |
| erro de conexão com `-pooler` no host | pg_dump pelo pooler do Neon | usar a connection string direta |
| `permission denied for table ...` | URL da `ses_app` | usar a role dona |
| `contagem de linhas da restauração não confere` | escrita fora do normal durante o backup, ou dump corrompido | rodar de novo à mão; se repetir, investigar antes do próximo dia |
| `InvalidArgument`/checksum no envio ao B2 | AWS CLI novo com checksum que o B2 não aceita | o script já usa `when_required`; conferir a versão do CLI |
| job verde mas com aviso "não configurado" | secrets ainda não cadastrados | fazer a configuração acima |
