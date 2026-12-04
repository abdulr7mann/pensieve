#!/usr/bin/env bash
# lab/start.sh — start (or inspect) the OWASP Juice Shop lab target.
#
# Starts the public, safe Juice Shop container on port 3001 if it is
# not already running, and prints the host port. Uses the LAB_PORT
# environment variable to pick the port when starting.
set -uo pipefail

PORT="${LAB_PORT:-3001}"

say(){ echo "$*"; }

command -v docker >/dev/null 2>&1 || { say "err: docker not found"; exit 2; }
command -v curl  >/dev/null 2>&1 || { say "err: curl not found";   exit 2; }

if docker ps --filter name=juice-shop --format '{{.Names}}' | grep -q .; then
  say "juice-shop already running."
  P="$(docker inspect -f \
    '{{range $p,$v := .NetworkSettings.Ports}}{{if eq $v[0].TargetPort "3000/tcp"}}{{printf "%d" $p}}{{end}}{{end}}' \
    juice-shop 2>/dev/null)"
  say "host port: ${P:-$PORT}"
  exit 0
fi

docker image inspect bkimminich/juice-shop:latest >/dev/null 2>&1 \
  || { say "pulling bkimminich/juice-shop:latest ..."; docker pull bkimminich/juice-shop:latest >/dev/null; }
docker rm -f juice-shop >/dev/null 2>&1 || true
say "starting juice-shop on :$PORT"
docker run -d --name juice-shop -p "$PORT:3000" bkimminich/juice-shop:latest >/dev/null || exit 2

say "waiting for juice-shop ..."
for i in $(seq 1 30); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/" 2>/dev/null)"
  if [ "$CODE" = "200" ]; then say "ready on :$PORT (GET / → $CODE)"; exit 0; fi
  sleep 1
done
say "err: juice-shop did not respond on :$PORT"
exit 2
