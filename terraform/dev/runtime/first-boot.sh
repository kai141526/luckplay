#!/bin/bash
# Fresh DEV volume only. Never run to update an existing server.
set -euo pipefail
test ! -e /etc/docker/daemon.json
test ! -e /etc/fstab.pre-luckplay
d=/dev/nvme1n1
test "$(lsblk -dnro SERIAL "$d")" = vol0e6de7218018b088b
test "$(blockdev --getsize64 "$d")" = 107374182400
test "$(lsblk -nro NAME "$d" | wc -l)" = 1
signatures=$(wipefs -n "$d")
test -z "$signatures"
test ! -e /data
mkfs.ext4 -q -m 1 -L luckplay-dev "$d"
mkdir /data
cp -a /etc/fstab /etc/fstab.pre-luckplay
echo "UUID=$(blkid -s UUID -o value "$d") /data ext4 defaults,nofail,nodev,nosuid 0 2" >> /etc/fstab
systemctl daemon-reload
mount /data
findmnt /data
install -d -m 700 /data/luckplay/{secrets,backups,releases} /opt/luckplay /etc/docker /etc/systemd/system/docker.service.d
printf '[Unit]\nRequiresMountsFor=/data\nConditionPathIsMountPoint=/data\n' >/etc/systemd/system/docker.service.d/data.conf
echo '{"data-root":"/data/docker","log-driver":"local","log-opts":{"max-size":"10m","max-file":"5"}}' >/etc/docker/daemon.json
systemctl daemon-reload
sed -i 's|^URIs: http://|URIs: https://|' /etc/apt/sources.list.d/ubuntu.sources
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=1 -o Acquire::https::Timeout=12 update -qq >/var/log/luckplay-apt.log
apt-get -y -qq --no-install-recommends install docker.io docker-compose-v2 >>/var/log/luckplay-apt.log
systemctl enable --now docker
docker info --format '{{.DockerRootDir}} {{.ServerVersion}}'
docker compose version
for img in mysql:8.4 redis:7-alpine nats:2-alpine nginx:stable-alpine; do docker pull "$img" | tail -2; done
docker pull natsio/nats-box:latest
docker image inspect --format '{{.Id}}' natsio/nats-box:latest >/opt/luckplay/nats-box.id
