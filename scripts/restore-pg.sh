#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 1 || ! -s "$1" ]]; then
  printf 'Usage: %s /absolute/path/to/backup.dump\n' "$0" >&2
  exit 2
fi
backup_file="$(realpath -- "$1")"
cd "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
docker compose exec -T postgres pg_restore --list < "$backup_file" > /dev/null
docker compose stop api
docker compose exec -T postgres sh -c 'exec pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --exit-on-error --single-transaction' < "$backup_file"
docker compose start api
printf 'Restore OK: %s\n' "$backup_file"
