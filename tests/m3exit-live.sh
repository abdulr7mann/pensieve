#!/usr/bin/env bash
# tests/m3exit-live.sh — PENSIEVE M3 exit: full live engagement lifecycle.
#
# Verdict carrier: deterministic lab-client container (stdlib python 3.11)
#   GET /info/leak?token=X  → reflects the token   (F-001: leak)
#   GET /info/version       → discloses 17.2.1     (F-002: version)
#
# Lifecycle:
#   init → scoped → recon → mapped → planned → testing → validating → reporting
#   → delivered → retesting → (retest F-001 pass, F-002 fail) → closed
#
# Retest verdicts are bound to fresh evidence (replay captures) so close()'s
# unbroken-ledger gate is satisfied.
#
# Usage: bash tests/m3exit-live.sh
#
# v0.6 02-02 bit-rot fix: SDK path → ~/projects/pensieve; lab-client →
# tests/lab-client.py; flat engagement layout (the old hidden state dir is gone).
# ADR-023 (v0.6 01-03): the state ladder now REFUSES boundary transitions
# without recorded approvals — this harness records them deterministically
# (scope approval after scoped; report approval after a placeholder-filled
# REPORT.md + report.verify) via `approve --by m3exit-harness`.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SDK="$HOME/projects/pensieve/src/pensieve-sdk/bin/pensieve-sdk.cjs"
LAB_PY="$SCRIPT_DIR/lab-client.py"
WORK=${WORK:-$HOME/.hermes/cache/scratch/m3exit-final}
LAB_PORT=7000
CLIENT="m3lab"
CLIENT_SLUG=$(echo "$CLIENT" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g; s/-\{2,\}/-/g; s/-\{1,\}$//')
TARGET="labclient:7000"
TARGET_SLUG=$(echo "$TARGET" | sed 's/:/-/g; s/[^a-z0-9]/-/g; s/-\{2,\}/-/g; s/-\{1,\}$//')
ID="${CLIENT_SLUG}-${TARGET_SLUG}-$(date +%Y%m%d)"
ENG="$WORK/$ID"
LOG=$WORK/log.txt
YML="$ENG/env/compose.pensieve-net.yml"

say(){ echo "$*"; }

# ---- preflight
command -v node    >/dev/null 2>&1 || { say "err: node not found";         exit 2; }
command -v docker  >/dev/null 2>&1 || { say "err: docker not found";       exit 2; }
docker info        >/dev/null 2>&1 || { say "err: docker daemon not up";   exit 2; }
test -f "$LAB_PY"  && echo "lab-client: $LAB_PY ok" || { say "err: $LAB_PY"; exit 2; }
test -f "$SDK"     && echo "SDK:        $SDK ok"    || { say "err: $SDK";   exit 2; }

for img in pensieve-toolbox:local ubuntu/squid:latest; do
  docker image inspect "$img" >/dev/null 2>&1 || { say "err: missing docker image: $img"; exit 2; }
done
echo "docker images: OK"

# ---- clean slate
rm -rf "$WORK"; mkdir -p "$WORK"
docker rm -f labclient          >/dev/null 2>&1 || true
docker network prune -f        >/dev/null 2>&1 || true

# =====================================================================
# STAGE 1 — INIT
# =====================================================================
say "\n[1] init engagement"
node "$SDK" init --client "$CLIENT" --target "$TARGET" --cwd "$WORK" | tee "$WORK/init.json"
D=$(python3 -c "import json;print(json.load(open('$WORK/init.json')).get('data',{}).get('path',''))")
say "  dir: $D"
if [ -z "$D" ] || [ ! -f "$D/STATE.md" ]; then
  if [ -f "$ENG/STATE.md" ]; then D=$ENG; say "  (fallback) dir: $D";
  else say "err: engagement dir not found"; cat "$WORK/init.json"; exit 3; fi
fi
[ "$D" != "$ENG" ] && ENG="$D"
YML="$ENG/env/compose.pensieve-net.yml"
say "  ENG=$ENG"

# =====================================================================
# STAGE 2 — SCOPE deterministically
# =====================================================================
say "\n[2] enrich SCOPE (deterministic labclient asset, port 7000)"
python3 - "$ENG/SCOPE.md" <<'PY'
import re, sys
p = sys.argv[1]
t = open(p).read()
new = t
m = re.search(r'^## In Scope[\s\S]+?(?=^## |\Z)', t, re.M)
block = "- AST-001 labclient (lab verdict carrier, ports 7000)"
if m:
    new = t[:m.start()] + "## In Scope\n\n" + block + "\n\n" + t[m.end():]
else:
    new = t + "\n## In Scope\n\n" + block + "\n"
open(p, "w").write(new)
print("scope.updated")
PY
say "  scope updated"

# =====================================================================
# STAGE 3 — scoped
# =====================================================================
say "\n[3] state: initialized → scoped"
node "$SDK" state.set-status --engagement "$ENG" scoped | tee "$WORK/scoped.json"
say "  scoped: $(cat "$WORK/scoped.json")"

# ADR-023: scoped → recon refuses without a recorded scope approval.
say "\n[3b] approve scope (ADR-023 checkpoint)"
node "$SDK" approve --engagement "$ENG" --artifact scope --by m3exit-harness | tee "$WORK/approve-scope.json"

# =====================================================================
# STAGE 4 — ENV UP
# =====================================================================
say "\n[4] env.render + env.up"
node "$SDK" env.render --engagement "$ENG"  | tee "$WORK/render.json"  || { say "err: env.render failed"; exit 4; }
node "$SDK" env.up     --engagement "$ENG"  | tee "$WORK/envup.json"   || { say "err: env.up failed";    exit 4; }
say "  env.up: $(cat "$WORK/envup.json")"

# =====================================================================
# STAGE 5 — LAB-CLIENT on pensieve-net
# =====================================================================
say "\n[5] lab-client up on pensieve-net"
NET=$(docker network ls --format '{{.Name}}' | grep -F "pensieve-$ID" | head -1)
[ -z "$NET" ] && NET=$(docker network ls --format '{{.Name}}' | grep "^pensieve-m3lab" | head -1)
[ -z "$NET" ] && { say "err: no pensieve net found"; docker network ls; exit 5; }
say "  net: $NET"
docker run -d --name labclient \
  --network "$NET" \
  --network-alias labclient \
  -p ${LAB_PORT}:${LAB_PORT} \
  -v "$(dirname "$LAB_PY"):/lab:ro" \
  --entrypoint /bin/sh \
  pensieve-toolbox:local -c "python3 /lab/lab-client.py $LAB_PORT" 2>&1 | tee "$WORK/labup.json"
LB=$(cat "$WORK/labup.json" | head -1)
sleep 2
CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${LAB_PORT}/info/version" 2>/dev/null)
say "  host curl /info/version → $CODE"
if [ "$CODE" != "200" ]; then
  echo "  docker logs: $(docker logs labclient 2>&1 | head -8)"
  echo "  state:       $(docker ps -a --filter name=labclient --format '{{.Status}}' | head -1)"
  say "err: lab-client not reachable on host port $LAB_PORT"
  exit 5
fi

# =====================================================================
# STAGE 6 — PROXY HOP (toolbox → squid → labclient)
# =====================================================================
say "\n[6] proxy hop: toolbox → squid → labclient"
P_VER=$(docker compose -f "$YML" exec -T toolbox sh -c \
  'curl -sS -o /dev/null -w "%{http_code}" --proxy http://egress:3128 "http://labclient:7000/info/version"' 2>&1 || echo "000")
say "  squid→labclient /info/version: $P_VER"
P_LEAK=$(docker compose -f "$YML" exec -T toolbox sh -c \
  'curl -sS --proxy http://egress:3128 "http://labclient:7000/info/leak?token=S3CRET1"' 2>&1 || echo "")
say "  squid→labclient /info/leak  : $P_LEAK"

# =====================================================================
# STAGE 7 — EVIDENCE (pre-fix)
# =====================================================================
say "\n[7] evidence.put E-1 (pre-fix: leak + version)"
{
  echo "=== GET /info/leak?token=S3CRET1 ==="
  curl -s "http://127.0.0.1:${LAB_PORT}/info/leak?token=S3CRET1"
  echo "=== GET /info/version ==="
  curl -s "http://127.0.0.1:${LAB_PORT}/info/version"
} > "$WORK/pre.txt"
say "  pre.txt body:"
  sed 's/^/    | /' "$WORK/pre.txt"

node "$SDK" evidence.put --engagement "$ENG" "$WORK/pre.txt" \
  --note "pre-fix: GET /info/leak token=S3CRET1 (reflected) + GET /info/version 17.2.1 (disclosed)" \
  2>&1 | tee "$WORK/evpre.json"
E1=$(python3 -c "import json;print(json.load(open('$WORK/evpre.json')).get('data',{}).get('id',''))")
say "  E-1: $E1"
[ -n "$E1" ] || { say "err: E-1 empty"; cat "$WORK/evpre.json"; exit 7; }

# =====================================================================
# STAGE 8 — FINDINGS F-001, F-002
# =====================================================================
say "\n[8] findings.add F-001 + F-002"
node "$SDK" findings.add --engagement "$ENG" \
  --title "Sensitive data reflected in /info/leak response" \
  --cwe "CWE-200" \
  --cvss "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N" \
  --assets "labclient" \
  --evidence "$E1" \
  --summary "GET /info/leak returns the client-supplied token verbatim, allowing bearer-token leakage into logs, proxies, and referer headers." \
  2>&1 | tee "$WORK/fadd1.json"
F1=$(python3 -c "import json;print(json.load(open('$WORK/fadd1.json')).get('data',{}).get('id',''))")
say "  F-001: $F1"

node "$SDK" findings.add --engagement "$ENG" \
  --title "Application version disclosed in /info/version" \
  --cwe "CWE-200" \
  --cvss "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N" \
  --assets "labclient" \
  --evidence "$E1" \
  --summary "GET /info/version returns labclient version=17.2.1 on every call, enabling version-based attack-surface targeting." \
  2>&1 | tee "$WORK/fadd2.json"
F2=$(python3 -c "import json;print(json.load(open('$WORK/fadd2.json')).get('data',{}).get('id',''))")
say "  F-002: $F2"

# =====================================================================
# STAGE 9 — STATE LADDER
# =====================================================================
say "\n[9] validate findings + state ladder (scoped → … → reporting)"
node "$SDK" findings.status --engagement "$ENG" "$F1" validated | tee "$WORK/fv1.json"
node "$SDK" findings.status --engagement "$ENG" "$F2" validated | tee "$WORK/fv2.json"

# ADR-023: reporting → delivered is gated (findings gate + report.verify +
# recorded report approval) — 'delivered' is set in stage 10b, after the
# report is compiled, placeholder-filled, verified, and approved.
for S in recon mapped planned testing validating reporting; do
  OUT=$(node "$SDK" state.set-status --engagement "$ENG" "$S" 2>&1)
  RC=$?
  if [ $RC -eq 0 ]; then
    say "  → $S ✓"
  else
    say "  → $S ✗ (rc=$RC): $(echo "$OUT" | head -1)"
  fi
done

# =====================================================================
# STAGE 10 — GATE + REPORT COMPILE
# =====================================================================
say "\n[10] findings.gate + report.compile (client)"
node "$SDK" findings.gate --engagement "$ENG" 2>&1 | tee "$WORK/gate.json"
node "$SDK" report.compile --engagement "$ENG" --variant client 2>&1 | tee "$WORK/comp1.json" \
  || say "  report.compile note: $(head -1 "$WORK/comp1.json")"

# =====================================================================
# STAGE 10b — REPORTER LANE + APPROVAL + DELIVERED (ADR-023)
# =====================================================================
# compile() deliberately leaves _TODO prose placeholders for the reporter;
# this harness stands in for the reporter deterministically (lab report).
say "  [10b] fill reporter placeholders → REPORT.md → report.verify → approve → delivered"
python3 - "$ENG/report/REPORT.md" <<'PY'
import re, sys
p = sys.argv[1]
t = open(p).read()
# replace every reporter TODO placeholder block with lab filler prose
t = re.sub(r'_TODO:[^_]*_', 'Lab engagement: deterministic verdict carrier; see findings register.', t)
open(p, 'w').write(t)
print("placeholders.filled")
PY
node "$SDK" report.verify --engagement "$ENG" 2>&1 | tee "$WORK/verify.json" \
  && say "  report.verify ✓" || say "  report.verify ✗: $(head -1 "$WORK/verify.json")"
node "$SDK" approve --engagement "$ENG" --artifact report --by m3exit-harness 2>&1 | tee "$WORK/approve-report.json"
OUT=$(node "$SDK" state.set-status --engagement "$ENG" delivered 2>&1)
RC=$?
if [ $RC -eq 0 ]; then say "  → delivered ✓"; else say "  → delivered ✗ (rc=$RC): $(echo "$OUT" | head -1)"; fi

# =====================================================================
# STAGE 11 — VENDOR FIX
# =====================================================================
say "\n[11] vendor applies partial fix (touch FIX_LEAK)"
docker exec labclient touch /FIX_LEAK 2>/dev/null || \
  docker cp /dev/null labclient:/FIX_LEAK 2>/dev/null || true
sleep 1
POST_LEAK=$(curl -s "http://127.0.0.1:${LAB_PORT}/info/leak?token=S3CRET2")
POST_VER=$(curl -s "http://127.0.0.1:${LAB_PORT}/info/version")
say "  post-fix /info/leak: $POST_LEAK"
say "  post-fix /info/version: $POST_VER"

# =====================================================================
# STAGE 12 — EVIDENCE (post-fix)
# =====================================================================
say "\n[12] evidence.put E-2 (post-fix replay)"
{
  echo "=== GET /info/leak?token=S3CRET2 (post-fix) ==="
  echo "$POST_LEAK"
  echo "=== GET /info/version (post-fix) ==="
  echo "$POST_VER"
} > "$WORK/post.txt"

node "$SDK" evidence.put --engagement "$ENG" "$WORK/post.txt" \
  --note "post-fix: GET /info/leak token=[REDACTED] (fix verified) + GET /info/version still 17.2.1 (fix not applied)" \
  2>&1 | tee "$WORK/evpost.json"
E2=$(python3 -c "import json;print(json.load(open('$WORK/evpost.json')).get('data',{}).get('id',''))")
say "  E-2: $E2"
[ -n "$E2" ] || { say "err: E-2 empty"; cat "$WORK/evpost.json"; exit 12; }

# =====================================================================
# STAGE 13 — RETEST
# =====================================================================
say "\n[13] delivered → retesting + retest-record F-001 pass / F-002 fail"
node "$SDK" state.set-status --engagement "$ENG" retesting 2>&1 | tee "$WORK/retesting.json"
say "  state: $(cat "$WORK/retesting.json")"

node "$SDK" findings.retest-request --engagement "$ENG" "$F1" 2>&1 | tee "$WORK/rq1.json"
node "$SDK" findings.retest-record --engagement "$ENG" "$F1" \
  --verdict pass --evidence "$E2" \
  --note "vendor applied leak filter; replay /info/leak token=S3CRET2 → token=[REDACTED]" 2>&1 | tee "$WORK/rr1.json" \
  && say "  F-001 retested_pass ✓" || say "  F-001 retest-record ✗: $(head -1 "$WORK/rr1.json")"

node "$SDK" findings.retest-request --engagement "$ENG" "$F2" 2>&1 | tee "$WORK/rq2.json"
node "$SDK" findings.retest-record --engagement "$ENG" "$F2" \
  --verdict fail --evidence "$E2" \
  --note "no vendor fix for version disclosure; replay /info/version still returns 17.2.1" 2>&1 | tee "$WORK/rr2.json" \
  && say "  F-002 retested_fail ✓" || say "  F-002 retest-record ✗: $(head -1 "$WORK/rr2.json")"

# =====================================================================
# STAGE 14 — RETEST REPORT
# =====================================================================
say "\n[14] report.compile (retest)"
node "$SDK" report.compile --engagement "$ENG" --variant retest 2>&1 | tee "$WORK/comp2.json" \
  && say "  RETEST.md: $(python3 -c "import json;print(json.load(open('$WORK/comp2.json')).get('data',{}).get('written','?'))")" \
  || say "  report.compile(retest): $(head -1 "$WORK/comp2.json")"

# =====================================================================
# STAGE 15 — CLOSE
# =====================================================================
say "\n[15] engagement.close"
node "$SDK" engagement.close --engagement "$ENG" \
  --note "M3 exit: full lifecycle on deterministic lab-client verdict carrier via pensieve-net. F-001 (leak) retested_pass, F-002 (version) retested_fail. Evidence chain intact." \
  2>&1 | tee "$WORK/close.json"
RC=$?
if [ $RC -eq 0 ]; then
  say "  CLOSE ✓ : $(python3 -c "import json;print(json.load(open('$WORK/close.json')).get('data',{}).get('closed','ok'))" 2>/dev/null)"
else
  say "  CLOSE ✗ : $(head -1 "$WORK/close.json") (rc=$RC)"
fi

# =====================================================================
# TEARDOWN
# =====================================================================
say "\n[teardown] env.down + docker rm labclient"
node "$SDK" env.down --engagement "$ENG" 2>&1 | head -2 || true
docker rm -f labclient 2>&1 | grep -vE '^labclient$' || true

# =====================================================================
# SUMMARY
# =====================================================================
say "\n============ M3 exit summary ============"
say "  engagement   : $ID"
say "  dir          : $ENG"
find "$ENG/report" -maxdepth 1 -name '*.md' 2>/dev/null | sed 's/^/  report: /'
echo "  -------- findings INDEX.md --------"
cat "$ENG/findings/INDEX.md" 2>/dev/null | sed 's/^/    | /'
echo "  -------- RETEST.md --------"
cat "$ENG/report/RETEST.md" 2>/dev/null | sed 's/^/    | /'
echo "  -------- STATE.md (head) --------"
head -8 "$ENG/STATE.md" 2>/dev/null | sed 's/^/    | /'
say "==========================================="
