#!/usr/bin/env bash
# Dump ni HR Hub VPS Postgres ga tiklash.
#   DUMP=/opt/hr-hub/backups/xxx.dump bash scripts/hetzner/restore-pg.sh
set -euo pipefail

ROOT="${ROOT:-/opt/hr-hub}"
DUMP="${DUMP:?set DUMP=/path/to/file.dump}"
ENV_FILE="${ENV_FILE:-$ROOT/.env.vps}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Env yoq: $ENV_FILE" >&2
  exit 1
fi
if [[ ! -f "$DUMP" ]]; then
  echo "Dump yoq: $DUMP" >&2
  exit 1
fi

cd "$ROOT"
# shellcheck disable=SC1090
set -a
# parse simple KEY=VAL (no export spam)
source <(grep -E '^(POSTGRES_USER|POSTGRES_PASSWORD|POSTGRES_DB)=' "$ENV_FILE" | sed 's/\r$//')
set +a

echo "Restore → ${POSTGRES_DB:-hrhub} (container hr-hub-postgres-1 yoki compose service postgres)"
CID="$(docker compose -f infra/docker-compose.vps.yml --env-file "$ENV_FILE" ps -q postgres)"
if [[ -z "$CID" ]]; then
  echo "postgres konteyner topilmadi — avval compose up" >&2
  exit 1
fi

docker cp "$DUMP" "$CID:/tmp/restore.dump"
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" "$CID" \
  pg_restore -U "$POSTGRES_USER" -d "${POSTGRES_DB:-hrhub}" --clean --if-exists --no-owner --no-acl /tmp/restore.dump \
  || echo "pg_restore exit $? (ba'zi NOTICE/ERROR normal bo'lishi mumkin — counts tekshiring)"
docker exec "$CID" rm -f /tmp/restore.dump
echo "Restore buyruq tugadi."
