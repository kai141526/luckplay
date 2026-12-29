#!/bin/bash
set -euo pipefail
umask 077
cd /opt/luckplay
mountpoint -q /data
exec 9>/run/luckplay-backup.lock
flock -n 9
base=/data/luckplay/backups
day=$(date -u +%Y%m%dT%H%M%SZ)
tmp=$(mktemp -d "$base/.partial.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
docker compose exec -T --interactive=false mysql sh -ec 'export MYSQL_PWD=$(cat /run/secrets/root); exec mysqldump -uroot --single-transaction --quick --routines --events --triggers --no-tablespaces --set-gtid-purged=OFF --databases luckplay_dev' | gzip > "$tmp/mysql.sql.gz"
gzip -t "$tmp/mysql.sql.gz"
zgrep -q 'Dump completed' "$tmp/mysql.sql.gz"
box=$(cat /opt/luckplay/nats-box.id)
run_nats() {
  docker run --rm --user 0:0 --cap-drop=ALL --security-opt=no-new-privileges --network luckplay-dev_bridge \
    -v /data/luckplay/secrets/nats:/token:ro -v "$tmp:/backup" --entrypoint sh "$box" \
    -ec 'export NATS_TOKEN=$(cat /token); exec nats --server=nats://nats:4222 "$@"' sh "$@"
}
run_nats stream ls --names > "$tmp/streams.txt"
if [ -s "$tmp/streams.txt" ]; then
  run_nats backup account --consumers --force --check /backup/jetstream
fi
tar czf "$tmp/runtime.tar.gz" compose.yaml mysql.cnf nginx.conf nats-box.id
docker compose images > "$tmp/images.txt"
(cd "$tmp"; find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS; sha256sum -c SHA256SUMS)
mv -T "$tmp" "$base/$day"
trap - EXIT
find "$base" -mindepth 1 -maxdepth 1 -type d -name '20??????T??????Z' -mmin +10080 -exec rm -rf -- {} +
echo "backup completed $day"
