#!/usr/bin/env bash
# Backup diário do banco (Neon) e dos documentos (bucket do B2). L85.
#
# O que faz, nesta ordem:
#   1. pg_dump do banco no formato custom (-Fc), com o pg_dump da mesma versão
#      principal do servidor (instalado na hora, se faltar).
#   2. Restaura o dump num Postgres descartável (Docker) e compara a contagem de
#      linhas de cada tabela com a origem. Se não bater, o backup FALHA: um
#      backup que não restaura não é backup.
#   3. Criptografa o dump com GPG (AES-256, senha simétrica). O banco tem dados
#      pessoais (LGPD): o arquivo nunca sai daqui sem criptografia.
#   4. Envia para o bucket de backup: db/AAAA/MM/ses-AAAA-MM-DD-HHMMSS.dump.gpg
#   5. Copia os documentos do bucket da aplicação para storage/ no bucket de
#      backup (incremental, sem --delete: o que foi apagado na origem fica).
#
# Variáveis (no GitHub Actions vêm dos secrets; ver docs/runbook-backup.md):
#   BACKUP_DATABASE_URL   conexão DIRETA (sem -pooler) com a role dona do banco
#   BACKUP_PASSPHRASE     senha da criptografia (guardar também fora do GitHub)
#   BACKUP_S3_ENDPOINT    ex.: https://s3.us-east-005.backblazeb2.com
#   BACKUP_S3_REGION      ex.: us-east-005
#   BACKUP_S3_BUCKET      bucket só de backup (privado)
#   BACKUP_S3_KEY_ID      chave com escrita no bucket de backup
#   BACKUP_S3_SECRET        e leitura no bucket dos documentos
#   DOCS_S3_BUCKET        (opcional) bucket dos documentos; vazio = pula o passo 5
#   BACKUP_PREFIXO        (opcional) prefixo dentro do bucket, padrão "staging"
#   BACKUP_RESTAURAR_IMAGEM (opcional) imagem do Postgres da restauração; padrão
#                         postgres:<versão do servidor>-alpine
set -euo pipefail

log() { printf '\n== %s\n' "$*"; }
falha() { printf '::error::%s\n' "$*" >&2; exit 1; }

for v in BACKUP_DATABASE_URL BACKUP_PASSPHRASE BACKUP_S3_ENDPOINT BACKUP_S3_REGION \
  BACKUP_S3_BUCKET BACKUP_S3_KEY_ID BACKUP_S3_SECRET; do
  [ -n "${!v:-}" ] || falha "variável $v não definida"
done

PREFIXO="${BACKUP_PREFIXO:-staging}"
TRAB="$(mktemp -d)"
RESTAURO="backup-restauro-$$"
trap 'docker rm -f "$RESTAURO" >/dev/null 2>&1 || true; rm -rf "$TRAB"' EXIT

export AWS_ACCESS_KEY_ID="$BACKUP_S3_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET"
export AWS_DEFAULT_REGION="$BACKUP_S3_REGION"
# O AWS CLI novo manda checksums que nem todo S3 compatível aceita.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
s3() { aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 "$@"; }

# --- 1. Dump -----------------------------------------------------------------
log "Versão do servidor"
VERSAO_NUM="$(psql "$BACKUP_DATABASE_URL" -XAtc 'SHOW server_version_num')"
MAJOR=$((VERSAO_NUM / 10000))
echo "Postgres $MAJOR ($VERSAO_NUM)"

PG_BIN="/usr/lib/postgresql/$MAJOR/bin"
if [ ! -x "$PG_BIN/pg_dump" ]; then
  log "Instalando postgresql-client-$MAJOR (PGDG)"
  sudo apt-get install -y -qq postgresql-common >/dev/null
  sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null
  sudo apt-get install -y -qq "postgresql-client-$MAJOR" >/dev/null
fi

# Contagem por tabela (todas as tabelas do schema public).
contar() {
  psql "$1" -XAt -F' ' -v ON_ERROR_STOP=1 <<'SQL'
SELECT table_name,
       (xpath('/row/n/text()',
         query_to_xml(format('SELECT count(*) AS n FROM public.%I', table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;
SQL
}

CARIMBO="$(date -u +%Y-%m-%d-%H%M%S)"
DUMP="$TRAB/ses-$CARIMBO.dump"
contar "$BACKUP_DATABASE_URL" > "$TRAB/antes.txt"
log "pg_dump"
"$PG_BIN/pg_dump" --format=custom --compress=9 --no-password \
  --dbname="$BACKUP_DATABASE_URL" --file="$DUMP"
echo "dump: $(du -h "$DUMP" | cut -f1)"
"$PG_BIN/pg_restore" --list "$DUMP" >/dev/null || falha "dump ilegível"

contar "$BACKUP_DATABASE_URL" > "$TRAB/depois.txt"

# --- 2. Restauração de verificação ------------------------------------------
log "Restaurando num Postgres descartável"
IMAGEM="${BACKUP_RESTAURAR_IMAGEM:-postgres:$MAJOR-alpine}"
docker run -d --name "$RESTAURO" -e POSTGRES_PASSWORD=restauro -p 127.0.0.1:55432:5432 "$IMAGEM" >/dev/null
URL_RESTAURO="postgresql://postgres:restauro@127.0.0.1:55432/postgres"
# A imagem oficial sobe um servidor temporário para o initdb e reinicia:
# esperar a conexão de fora do contêiner, não só o pg_isready de dentro.
PRONTO=0
for _ in $(seq 1 90); do
  if psql "$URL_RESTAURO" -XAtc 'SELECT 1' >/dev/null 2>&1; then PRONTO=$((PRONTO + 1)); else PRONTO=0; fi
  [ "$PRONTO" -ge 3 ] && break
  sleep 1
done
[ "$PRONTO" -ge 3 ] || falha "Postgres de restauração não subiu"
# Sem dono e sem GRANTs: as roles do Neon (ses_app etc.) não existem aqui.
# Isso só vale para a verificação; a restauração de verdade segue o runbook.
"$PG_BIN/pg_restore" --no-owner --no-privileges --exit-on-error \
  --dbname="$URL_RESTAURO" "$DUMP"
contar "$URL_RESTAURO" > "$TRAB/restaurado.txt"

# O dump é uma foto consistente tirada entre as duas contagens da origem. Se
# alguém gravou nesse meio-tempo, a contagem restaurada de cada tabela fica
# entre "antes" e "depois"; fora disso, faltou ou sobrou linha.
if ! awk '
  FILENAME == ARGV[1] { a[$1] = $2; next }
  FILENAME == ARGV[2] { d[$1] = $2; next }
  {
    vistos[$1] = 1
    if (!($1 in a) || !($1 in d)) { printf "tabela %s não existe na origem\n", $1; erro = 1; next }
    lo = a[$1] + 0; hi = d[$1] + 0
    if (lo > hi) { x = lo; lo = hi; hi = x }
    if ($2 + 0 < lo || $2 + 0 > hi) { printf "tabela %s: restaurado=%s origem=%s..%s\n", $1, $2, a[$1], d[$1]; erro = 1 }
  }
  END { for (t in a) if (!(t in vistos)) { printf "tabela %s ausente na restauração\n", t; erro = 1 }; exit erro }
' "$TRAB/antes.txt" "$TRAB/depois.txt" "$TRAB/restaurado.txt"; then
  falha "contagem de linhas da restauração não confere com a origem"
fi
cmp -s "$TRAB/antes.txt" "$TRAB/depois.txt" || echo "aviso: houve escrita durante o dump (contagens dentro da faixa)"
cp "$TRAB/restaurado.txt" "$TRAB/origem.txt"
TABELAS="$(wc -l < "$TRAB/origem.txt")"
LINHAS="$(awk '{s+=$2} END {print s+0}' "$TRAB/origem.txt")"
echo "restauração ok: $TABELAS tabelas, $LINHAS linhas"
column -t "$TRAB/origem.txt"

# --- 3. Criptografia -----------------------------------------------------------
log "Criptografando (GPG AES-256)"
printf '%s' "$BACKUP_PASSPHRASE" > "$TRAB/senha"
chmod 600 "$TRAB/senha"
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$TRAB/senha" \
  --symmetric --cipher-algo AES256 --output "$DUMP.gpg" "$DUMP"
rm -f "$DUMP" "$TRAB/senha"

# --- 4. Envio ------------------------------------------------------------------
DESTINO="s3://$BACKUP_S3_BUCKET/$PREFIXO/db/${CARIMBO:0:4}/${CARIMBO:5:2}/$(basename "$DUMP").gpg"
log "Enviando para $DESTINO"
s3 cp --only-show-errors "$DUMP.gpg" "$DESTINO"
s3 ls "$DESTINO" >/dev/null || falha "arquivo não apareceu no bucket de backup"

# --- 5. Documentos -------------------------------------------------------------
if [ -n "${DOCS_S3_BUCKET:-}" ]; then
  log "Copiando documentos de s3://$DOCS_S3_BUCKET para storage/"
  s3 sync --only-show-errors "s3://$DOCS_S3_BUCKET" "s3://$BACKUP_S3_BUCKET/$PREFIXO/storage/"
  ORIGEM_N="$(s3 ls --recursive "s3://$DOCS_S3_BUCKET" | wc -l)"
  COPIA_N="$(s3 ls --recursive "s3://$BACKUP_S3_BUCKET/$PREFIXO/storage/" | wc -l)"
  echo "documentos: origem=$ORIGEM_N cópia=$COPIA_N"
  [ "$COPIA_N" -ge "$ORIGEM_N" ] || falha "cópia dos documentos incompleta"
else
  echo "DOCS_S3_BUCKET vazio: documentos não copiados"
fi

{
  echo "### Backup $CARIMBO"
  echo "- Postgres $MAJOR; $TABELAS tabelas, $LINHAS linhas; restauração conferida"
  echo "- Arquivo: \`$DESTINO\`"
  [ -n "${DOCS_S3_BUCKET:-}" ] && echo "- Documentos: $ORIGEM_N na origem, $COPIA_N na cópia"
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
log "Backup concluído"
