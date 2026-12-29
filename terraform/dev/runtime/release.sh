#!/bin/bash
# Only administrator-reviewed, root-owned release manifests may be staged.
set -euo pipefail
umask 077
mountpoint -q /data
cd /data/luckplay/releases
exec 9>/run/luckplay-release.lock
flock -n 9
action=${1:-check}
version=${2:-}
if [[ $action == rollback ]]; then version=$(readlink previous); fi
[[ $version =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$ ]]
test -f "$version/compose.yaml"
dc() { docker compose -p luckplay-app -f "$1/compose.yaml" "${@:2}"; }
dc "$version" config --format json | python3 -c '
import re,sys,json
config=json.load(sys.stdin)
services=config["services"]
if not services: sys.exit("empty release")
for name,s in services.items():
    if name not in {"core","hub","web","admin","worker"}: sys.exit("unknown service")
    if any(s.get(k) for k in ("ports","privileged","build","devices","network_mode","cap_add","pid","volumes")): sys.exit("unsafe service")
    if not re.search(r"@sha256:[a-f0-9]{64}$",s.get("image","")): sys.exit("pin an image digest")
    test=s.get("healthcheck",{}).get("test")
    if not test or test[0]=="NONE" or s["healthcheck"].get("disable"): sys.exit("healthcheck required")
    nets={config["networks"][n]["name"] for n in s.get("networks",{})}
    allowed={"core":{"core","bridge"},"worker":{"core","bridge"},"hub":{"bridge","edge"},"web":{"edge"},"admin":{"edge"}}
    if not nets or not nets <= {"luckplay-dev_"+n for n in allowed[name]}: sys.exit("unexpected network")
'
if [[ $action == check ]]; then echo "validated $version"; exit 0; fi
[[ $action == deploy || $action == rollback ]]
old=$(readlink current || true)
if [[ $old == "$version" ]]; then exit 0; fi
dc "$version" pull
if ! dc "$version" up --no-build -d --remove-orphans --wait --wait-timeout 120; then
  if [[ -n $old ]]; then
    dc "$old" up --no-build --pull never -d --remove-orphans --wait --wait-timeout 120
  else
    dc "$version" down
  fi
  exit 1
fi
if [[ -n $old ]]; then ln -sfnT "$old" previous; fi
ln -sfnT "$version" current
logger -t luckplay-release -- "$action $version from $old"
