#!/usr/bin/env bash
set -euo pipefail
cd "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
failed=0
for service in postgres api web; do
  container="$(docker compose ps -q "$service")"
  status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container" 2>/dev/null || true)"
  printf '%s: %s\n' "$service" "$status"
  [[ "$status" == healthy ]] || failed=1
done
# Probe from inside the web container, independent of the configured host port.
for attempt in 1 2; do
  if docker compose exec -T web wget -qO- http://127.0.0.1/ready; then break; fi
  [[ "$attempt" == 1 ]] && sleep 2 || failed=1
done
connections="$(docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"')"
printf 'PostgreSQL connections: %s/100\n' "$connections"
(( connections < 80 )) || failed=1
docker_root="$(docker info --format '{{.DockerRootDir}}')"
disk_use="$(df -P "$docker_root" | awk 'NR==2 {gsub(/%/, "", $5); print $5}')"
printf 'Docker disk usage: %s%%\n' "$disk_use"
(( disk_use < 85 )) || failed=1
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT code, count(*) FROM save_audit WHERE created_at > (extract(epoch FROM now()) * 1000)::bigint - 86400000 GROUP BY code ORDER BY count(*) DESC"'
exit "$failed"
