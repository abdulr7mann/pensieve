#!/bin/sh
# waf-monitor.integration.sh — M2 exit test: monitor catches a PLANTED 429
# rate-limiter through the egress proxy (ADR-017).
set -eu
export PATH="$HOME/.local/bin:$HOME/.pensieve/bin:$PATH"
export PENSIEVE_HOME="${TMPDIR:-/tmp}/pensieve-waf-home-$$"
WORK="${TMPDIR:-/tmp}/pensieve-waf-$$"
rm -rf "$WORK"; mkdir -p "$WORK"

say() { printf '\n== %s ==\n' "$*"; }
cleanup() {
  docker rm -f waf-mock >/dev/null 2>&1 || true
  [ -n "${DIR:-}" ] && pensieve-sdk env.down --engagement "$DIR" >/dev/null 2>&1 || true
  for n in $(docker network ls --format '{{.Name}}' | grep 'pensieve-waf' || true); do docker network rm "$n" >/dev/null 2>&1 || true; done
}
trap cleanup EXIT

say "0. engagement scoped to waf-mock + env up"
DIR=$(pensieve-sdk init --client WAF --target waf-mock --cwd "$WORK" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['path'])")
# declare the mock's port — squid's Safe_ports derives from SCOPE.md (M0 lesson)
sed -i 's/AST-001 waf-mock (primary target)/AST-001 waf-mock (primary target, ports 8080)/' "$DIR/SCOPE.md"
grep -q 'ports 8080' "$DIR/SCOPE.md" || sed -i 's/AST-001 waf-mock.*/AST-001 waf-mock (primary target, ports 8080)/' "$DIR/SCOPE.md"
pensieve-sdk env.up --engagement "$DIR" >/dev/null
NET=$(docker network ls --format '{{.Name}}' | grep "$(basename "$DIR" | tr 'A-Z' 'a-z')" | grep pensieve-net)
BOX=$(docker ps --format '{{.Names}}' | grep "$(basename "$DIR" | tr 'A-Z' 'a-z')-toolbox" | head -1)
echo "engagement: $DIR  net: $NET  toolbox: $BOX"

say "1. plant a 429-only origin on the engagement net"
docker run -d --name waf-mock --network "$NET" --network-alias waf-mock pensieve-toolbox:local >/dev/null
docker exec -d waf-mock python3 -c "
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(429); self.send_header('Retry-After','30'); self.end_headers(); self.wfile.write(b'slow down')
    def log_message(self, *a): pass
HTTPServer(('0.0.0.0', 8080), H).serve_forever()"
sleep 2

say "2. drive traffic through the proxy (plant the signal)"
for i in 1 2 3; do
  docker exec "$BOX" curl -s -o /dev/null -w "%{http_code}\n" -x http://egress:3128 http://waf-mock:8080/
done

say "3. monitor.scan must catch it"
OUT=$(pensieve-sdk monitor.scan --engagement "$DIR")
echo "$OUT" | python3 -m json.tool | head -20
echo "$OUT" | python3 -c "
import json, sys
d = json.load(sys.stdin)['data']
alerts = [a for a in d['alerts'] if a['host'] == 'waf-mock' and a['signal'] == 'rate_limited']
assert alerts, f'no rate_limited alert for waf-mock: {d}'
assert alerts[0]['count'] >= 3, alerts
print(f\"PLANTED RATE-LIMIT CAUGHT: {alerts[0]['detail']}\")"
test -f "$DIR/env/waf-alerts.log" && echo "alert ledger: $(wc -l < "$DIR/env/waf-alerts.log") line(s)"

say "WAF MONITOR EXIT TEST: PASS"
