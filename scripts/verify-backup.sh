#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 1 || ! -s "$1" ]]; then
  printf 'Usage: %s /absolute/path/to/backup.dump\n' "$0" >&2
  exit 2
fi
backup_file="$(realpath -- "$1")"
cd "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
restore_db="cw_restore_$(date +%s)_$RANDOM"
[[ "$restore_db" =~ ^cw_restore_[0-9]+_[0-9]+$ ]] || exit 3
cleanup() {
  docker compose exec -T -e RESTORE_DB="$restore_db" postgres sh -c 'exec dropdb -U "$POSTGRES_USER" --if-exists "$RESTORE_DB"' >/dev/null
}
trap cleanup EXIT
docker compose exec -T -e RESTORE_DB="$restore_db" postgres sh -c 'exec createdb -U "$POSTGRES_USER" "$RESTORE_DB"'
docker compose exec -T -e RESTORE_DB="$restore_db" postgres sh -c 'exec pg_restore -U "$POSTGRES_USER" -d "$RESTORE_DB" --exit-on-error --single-transaction' < "$backup_file"
tables='schema_migrations players player_saves market_listings player_mail market_transactions save_audit'
for table in $tables; do
  source_count="$(docker compose exec -T -e TABLE_NAME="$table" postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT count(*) FROM $TABLE_NAME"')"
  restored_count="$(docker compose exec -T -e RESTORE_DB="$restore_db" -e TABLE_NAME="$table" postgres sh -c 'psql -U "$POSTGRES_USER" -d "$RESTORE_DB" -Atc "SELECT count(*) FROM $TABLE_NAME"')"
  [[ "$source_count" == "$restored_count" ]] || { printf 'Count mismatch: %s\n' "$table" >&2; exit 1; }
  printf '%s: %s rows restored\n' "$table" "$restored_count"
done
printf 'Backup restore rehearsal: PASS (isolated database; source untouched)\n'
