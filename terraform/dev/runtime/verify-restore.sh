#!/bin/bash
set -euo pipefail
cd /opt/luckplay
latest=$(ls -d /data/luckplay/backups/20* | sort | tail -1)
c=$(docker run -d --network none -v /data/luckplay/secrets/root:/run/secrets/root:ro -e MYSQL_ROOT_PASSWORD_FILE=/run/secrets/root -e MYSQL_ROOT_HOST=localhost mysql:8.4)
trap 'docker rm -fv "$c" >/dev/null' EXIT
for i in {1..28}; do
 if ! test "$(docker inspect -f '{{.State.Running}}' "$c")" = true; then docker logs "$c" 2>&1 | grep -i 'error' | tail -5; exit 3; fi
 if docker exec "$c" sh -c 'test "$(cat /proc/1/comm)" = mysqld && mysqladmin ping --silent' 2>/dev/null; then break; fi
 sleep 2
done
gzip -dc "$latest/mysql.sql.gz" | docker exec -i "$c" sh -c 'MYSQL_PWD=$(cat /run/secrets/root) mysql -uroot'
docker exec "$c" sh -c 'MYSQL_PWD=$(cat /run/secrets/root) mysql -uroot luckplay_dev -Nse "SELECT DATABASE(),VERSION()"'
echo 'isolated restore OK'
