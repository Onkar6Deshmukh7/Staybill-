#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
host=${1:?Provide the Route 53 hostname}
[[ "$host" =~ ^[a-z0-9.-]+$ && "$host" == *.* ]] || exit 1
if ! docker compose version >/dev/null 2>&1; then
  apt-get update
  apt-get install -y ca-certificates curl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" >/etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
umask 077
if [[ ! -e .env ]]; then
  printf 'ADMIN_KEY=%s\nPOSTGRES_PASSWORD=%s\nSTAYBILL_HOST=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$host" >.env
fi
grep -Fxq "STAYBILL_HOST=$host" .env || { echo 'Existing domain differs. Check .env.'; exit 1; }
docker compose -f compose.yaml -f deploy/production.yaml up --build --wait -d
curl -fsS --retry 12 --retry-delay 10 --retry-all-errors "https://$host/api/health" | grep '"UP"'
echo "StayBill is reachable. Retrieve ADMIN_KEY privately from .env."
