#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -d "node_modules" ]; then
  npm ci
fi

PG_PORT="${POSTGRES_HOST_PORT:-54329}"
export PG_PORT
STARTED_PG=0

cleanup() {
  if [ "$STARTED_PG" -eq 1 ]; then
    docker compose down --remove-orphans >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

if ! node -e "const s=require('net').connect(Number(process.env.PG_PORT),'127.0.0.1');s.on('connect',()=>{s.end();process.exit(0)});s.on('error',()=>process.exit(1));"; then
  STARTED_PG=1
  docker compose up -d --wait postgres
fi

export TEST_ADMIN_DATABASE_URL="postgresql://catraca:catraca@127.0.0.1:${PG_PORT}/postgres"
export PARTNER_API_KEY="${PARTNER_API_KEY:-catraca_partner_secret_key_2026}"

npm run gates
