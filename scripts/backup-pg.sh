#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
backup_dir="${BACKUP_DIR:-/var/backups/create-world}"
mkdir -p "$backup_dir"
backup_file="$backup_dir/create_world_$(date +%Y%m%d_%H%M%S).dump"
trap 'rm -f -- "$backup_file.partial"' EXIT
docker compose exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$backup_file.partial"
test -s "$backup_file.partial"
docker compose exec -T postgres pg_restore --list < "$backup_file.partial" > /dev/null
mv -- "$backup_file.partial" "$backup_file"
find "$backup_dir" -maxdepth 1 -type f -name 'create_world_*.dump' -mtime +14 -delete
printf 'Backup OK: %s (%s bytes)\n' "$backup_file" "$(wc -c < "$backup_file")"
