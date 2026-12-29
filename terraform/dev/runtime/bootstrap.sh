#!/bin/bash
set -euo pipefail
cd /opt/luckplay
mountpoint -q /data
test "$(lsblk -dnro SERIAL "$(findmnt -n -o SOURCE /data)")" = vol0e6de7218018b088b
umask 077
s=/data/luckplay/secrets
install -d -m 700 "$s"
install -d -m 700 -o 10001 -g 10001 /data/luckplay/jetstream
for key in root app redis nats; do
  if [ ! -e "$s/$key" ]; then
    test ! -d /data/luckplay/mysql/mysql
    openssl rand -hex 32 >"$s/$key"
  fi
  grep -Eq '^[0-9a-f]{64}$' "$s/$key"
done
uid_mysql=$(docker run --rm --network none --entrypoint id mysql:8.4 -u mysql)
uid_redis=$(docker run --rm --network none --entrypoint id redis:7-alpine -u redis)
chown "$uid_mysql" "$s/root" "$s/app"
printf 'save ""\nappendonly no\nmaxmemory 256mb\nmaxmemory-policy allkeys-lru\nrequirepass %s\n' "$(cat "$s/redis")" > "$s/redis.conf"
chown "$uid_redis" "$s/redis.conf"
cat > "$s/nats.conf" <<EOF
port: 4222
http: "127.0.0.1:8222"
authorization { token: "$(cat "$s/nats")" }
jetstream {
  store_dir: "/data"
  max_memory_store: 128MB
  max_file_store: 4GB
}
EOF
chown 10001 "$s/nats.conf"
chmod 600 "$s"/*
chmod 644 mysql.cnf nginx.conf
docker compose config -q
docker compose up -d --wait --wait-timeout 150
docker compose ps
