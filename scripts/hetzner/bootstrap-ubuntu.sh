#!/usr/bin/env bash
# Yangi Hetzner Ubuntu 24.04 — Docker + UFW (HR Hub, Coolify shart emas).
# Root: bash bootstrap-ubuntu.sh
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Root bilan ishga tushiring: sudo bash $0" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get upgrade -y
apt-get install -y ca-certificates curl git ufw jq

ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
yes | ufw enable || true

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi

systemctl enable --now docker

mkdir -p /opt/hr-hub/backups
echo
echo "Docker tayyor. Keyin: /opt/hr-hub ga kod + .env.vps, compose up."
