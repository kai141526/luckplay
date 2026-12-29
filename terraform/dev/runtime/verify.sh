#!/bin/bash
set -euo pipefail
cd /opt/luckplay
docker compose exec -T --interactive=false mysql sh -ec 'MYSQL_PWD=$(cat /run/secrets/app) mysql -uluckplay -h127.0.0.1 luckplay_dev -Nse "SELECT VERSION(),DATABASE(),@@time_zone,@@innodb_flush_log_at_trx_commit"'
docker compose exec -T --interactive=false redis sh -ec 'export REDISCLI_AUTH=$(grep ^requirepass /run/redis.conf | cut -c13-); redis-cli ping; redis-cli config get appendonly save maxmemory'
docker compose exec -T --interactive=false nats wget -qO- http://127.0.0.1:8222/jsz | python3 -c 'import json,sys;j=json.load(sys.stdin);print("JetStream",j["streams"],j["messages"])'
docker compose exec -T --interactive=false edge nginx -t
curl -fsS http://127.0.0.1:8088/healthz
for path in / /admin /internal /payment/callback; do test "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8088$path")" = 403; done
echo '4/4 routes denied'
ss -lnt
df -h / /data
docker info --format '{{.LoggingDriver}}'
docker compose images
systemctl is-active luckplay-backup.timer
findmnt --verify --tab-file /etc/fstab
