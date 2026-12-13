#!/usr/bin/env bash
# AnyRouter (sk-ar-v1-...) kalitini VPS .env.vps + API ga ulash.
#   KEY='sk-ar-v1-...' bash scripts/hetzner/set-anyrouter-key.sh
set -euo pipefail
ROOT="${ROOT:-/opt/hr-hub}"
KEY="${KEY:?set KEY=sk-ar-v1-...}"
MODEL="${MODEL:-anyrouter/auto}"
ENV_FILE="${ENV_FILE:-$ROOT/.env.vps}"

cd "$ROOT"
touch "$ENV_FILE"
# strip old lines then append
grep -vE '^(ANYROUTER_API_KEY|ANYROUTER_MODEL)=' "$ENV_FILE" > "${ENV_FILE}.tmp" || true
mv "${ENV_FILE}.tmp" "$ENV_FILE"
printf 'ANYROUTER_API_KEY=%s\nANYROUTER_MODEL=%s\n' "$KEY" "$MODEL" >> "$ENV_FILE"

docker compose -f infra/docker-compose.vps.yml -f infra/docker-compose.vps.ip.yml --env-file .env.vps up -d api --force-recreate
echo "API recreate done. Server provider: AnyRouter (env)."
echo "Note: credits=0 yoki BYOK yo‘q bo‘lsa chat hali xato beradi — anyrouter.dev/dashboard/credits"
