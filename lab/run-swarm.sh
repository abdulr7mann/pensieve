#!/usr/bin/env bash
# lab/run-swarm.sh — PENSIEVE swarm-setup harness on OWASP Juice Shop.
#
# Purpose (CONT-01 / Phase 17-02): stand up a CONTAINED engagement, drive it to
# the `planned` state with >=2 approved per-item plans and the Juice Shop lab
# attached on pensieve-net, then STOP and hand off to the owner-driven
# `/pensieve-test` swarm run (plan 17-03). This script does NOT run the swarm
# (that fan-out is a Task-tool spawn that only happens inside a `claude`
# session) and does NOT advance past `planned`.
#
# ponytail: the setup stages (preflight + STAGE 1-5 + recon/mapped/graph.build)
# are duplicated verbatim from lab/run.sh rather than factored into a shared lib,
# BY DESIGN. lab/run.sh must stay byte-stable because its E2E-01/E2E-02
# regression guards are load-bearing; do NOT source or refactor it.
#
# Usage: bash lab/run-swarm.sh
# Uses a unique mktemp WORK dir (never rm -rf a shared path). Leaves the
# engagement + pensieve-net UP for the owner's /pensieve-test run; prints a HANDOFF.

set -uo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDK="$REPO_DIR/src/pensieve-sdk/bin/pensieve-sdk.cjs"
EGRESS_CHECK="$REPO_DIR/tests/egress.integration.sh"
# Unique scratch dir — never rm -rf a shared path (hard invariant).
WORK="$(mktemp -d "${TMPDIR:-/tmp}/pensieve-swarm-run.XXXXXX")"
CLIENT="owasp"
CLIENT_SLUG=$(echo "$CLIENT" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g; s/-\{2,\}/-/g; s/-\{1,\}$//')
TARGET="juice-shop:3000"
TARGET_SLUG=$(echo "$TARGET" | sed 's/:/-/g; s/[^a-z0-9]/-/g; s/-\{2,\}/-/g; s/-\{1,\}$//')
ID="${CLIENT_SLUG}-${TARGET_SLUG}-$(date +%Y%m%d)"
ENG="$WORK/$ID"
YML="$ENG/env/compose.pensieve-net.yml"

say(){ echo "$*"; }

# set_state: advance engagement status; non-fatal log (matches run.sh ladder).
set_state(){
  local OUT RC
  OUT="$(node "$SDK" state.set-status --engagement "$ENG" "$1" 2>&1)"
  RC=$?
  if [ $RC -eq 0 ]; then say "  → $1 ✓"
  else say "  → $1 ✗ (rc=$RC): $(echo "$OUT" | head -1)"
  fi
}

# ---- preflight
command -v node    >/dev/null 2>&1 || { say "err: node not found";         exit 2; }
command -v docker  >/dev/null 2>&1 || { say "err: docker not found";       exit 2; }
docker info        >/dev/null 2>&1 || { say "err: docker daemon not up";   exit 2; }
test -f "$SDK"     && echo "SDK:        $SDK ok"    || { say "err: $SDK";   exit 2; }
test -f "$EGRESS_CHECK" || { say "err: missing containment self-check: $EGRESS_CHECK"; exit 2; }

for img in pensieve-toolbox:local ubuntu/squid:latest; do
  docker image inspect "$img" >/dev/null 2>&1 || { say "err: missing docker image: $img"; exit 2; }
done
echo "docker images: OK"

# ---- ensure juice-shop lab is running (starts it on :3001 if not)
say "\n[lab] ensure juice-shop lab is up"
if docker ps --filter name=juice-shop --format '{{.Names}}' | grep -q .; then
  PORT="$(docker inspect -f \
    '{{range $p,$v := .NetworkSettings.Ports}}{{if eq $v[0].TargetPort "3000/tcp"}}{{printf "%d" $p}}{{end}}{{end}}' \
    juice-shop 2>/dev/null)"
  LAB_PORT="${PORT:-3001}"
  say "  juice-shop already running on :$LAB_PORT"
else
  docker image inspect bkimminich/juice-shop:latest >/dev/null 2>&1 \
    || { say "  pulling bkimminich/juice-shop:latest ..."; docker pull bkimminich/juice-shop:latest >/dev/null || exit 2; }
  docker rm -f juice-shop >/dev/null 2>&1 || true
  say "  starting juice-shop on :3001"
  docker run -d --name juice-shop -p 3001:3000 bkimminich/juice-shop:latest >/dev/null || exit 2
  LAB_PORT=3001
fi
for i in $(seq 1 30); do
  CODE0="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${LAB_PORT}/" 2>/dev/null)"
  [ "$CODE0" = "200" ] && { say "  juice-shop ready (GET / → $CODE0)"; break; }
  sleep 1
done

# =====================================================================
# STAGE 1 — INIT
# =====================================================================
say "\n[1] init engagement"
node "$SDK" init --client "$CLIENT" --target "$TARGET" --cwd "$WORK" | tee "$WORK/init.json"
D="$(python3 -c "import json;print(json.load(open('$WORK/init.json')).get('data',{}).get('path',''))")"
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
say "\n[2] enrich SCOPE (juice-shop asset, port 3000)"
python3 - "$ENG/SCOPE.md" <<'PY'
import re, sys
p = sys.argv[1]
t = open(p).read()
new = t
m = re.search(r'^## In Scope[\s\S]+?(?=^## |\Z)', t, re.M)
block = "- AST-001 juice-shop (juice-shop lab target, ports 3000)"
if m:
    new = t[:m.start()] + "## In Scope\n\n" + block + "\n\n" + t[m.end():]
else:
    new = t + "\n## In Scope\n\n" + block + "\n"
open(p, "w").write(new)
print("scope.updated")
PY
say "  scope updated"

# ADR-025 GRAPH-05: set the scope-time objective + crown artifact in the
# PROJECT.md frontmatter (graph.build reads objective:/crown_artifact from there).
say "  [2b] set scope-time objective (credentials / incident-support.kdbx)"
python3 - "$ENG/PROJECT.md" <<'PYOBJ'
import re, sys
p = sys.argv[1]
t = open(p).read()
m = re.match(r'^(---\n)(.*?)(\n---\n)', t, re.S)
if m:
    inner = m.group(2)
    lines = inner.split('\n')
    for key in ['objective: credentials', 'crown_artifact: incident-support.kdbx']:
        if not any(l.strip() == key for l in lines):
            lines.append(key)
    t = m.group(1) + '\n'.join(lines) + m.group(3) + t[m.end():]
else:
    t = '---\nobjective: credentials\ncrown_artifact: incident-support.kdbx\n---\n\n' + t
open(p, 'w').write(t)
print('objective.set')
PYOBJ
PYOBJ_CHECK=$(python3 -c "import re;print('ok' if 'objective: credentials' in open('$ENG/PROJECT.md').read() else 'missing')" 2>/dev/null)
[ "$PYOBJ_CHECK" = "ok" ] || { say "err: objective not written to PROJECT.md"; cat "$ENG/PROJECT.md"; exit 2; }

# BOX-02/03: scoped -> recon is gated on a recorded box level. juice-shop is
# probed unauthenticated with no source lane → black box.
say "  [2c] set box level (black — unauthenticated lab target, no source/creds)"
node "$SDK" scope.set-box black --engagement "$ENG" | tee "$WORK/setbox.json" \
  || { say "err: scope.set-box failed"; cat "$WORK/setbox.json" 2>/dev/null; exit 2; }

# =====================================================================
# STAGE 3 — scoped + approve scope (ADR-023)
# =====================================================================
say "\n[3] state: initialized → scoped"
node "$SDK" state.set-status --engagement "$ENG" scoped | tee "$WORK/scoped.json"
say "  scoped: $(cat "$WORK/scoped.json")"

say "\n[3b] approve scope (ADR-023 checkpoint)"
node "$SDK" approve --engagement "$ENG" --artifact scope --by juice-shop-harness | tee "$WORK/approve-scope.json"

# =====================================================================
# STAGE 4 — ENV UP
# =====================================================================
say "\n[4] env.render + env.up"
node "$SDK" env.render --engagement "$ENG"  | tee "$WORK/render.json"  || { say "err: env.render failed"; exit 4; }
node "$SDK" env.up     --engagement "$ENG"  | tee "$WORK/envup.json"   || { say "err: env.up failed";    exit 4; }
say "  env.up: $(cat "$WORK/envup.json")"

# =====================================================================
# STAGE 5 — JUICE-SHOP on pensieve-net
# =====================================================================
say "\n[5] connect juice-shop to pensieve-net"
# Must attach the target to the INTERNAL pensieve-net (where the toolbox lives), not
# the _outbound net — otherwise the toolbox reaches it only via the proxy and the
# "in-scope direct" self-check (assertion b) fails. grep -F "pensieve-$ID" matches both
# "_pensieve-net" and "_outbound"; require the _pensieve-net suffix explicitly.
NET="$(docker network ls --format '{{.Name}}' | grep -F "pensieve-$ID" | grep -E '_pensieve-net$' | head -1)"
[ -z "$NET" ] && NET="$(docker network ls --format '{{.Name}}' | grep -E '^pensieve-owasp.*_pensieve-net$' | head -1)"
[ -z "$NET" ] && { say "err: no pensieve-net found"; docker network ls; exit 5; }
say "  net: $NET"
docker network connect "$NET" juice-shop 2>&1 | tee "$WORK/netconnect.json" || true
sleep 2
CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${LAB_PORT}/ftp/" 2>/dev/null)"
say "  host curl /ftp/ → $CODE"
if [ "$CODE" != "200" ]; then
  say "err: juice-shop /ftp/ not reachable on host port $LAB_PORT"
  exit 5
fi

# =====================================================================
# STAGE 6 — CONTAINMENT SELF-CHECK (layer-1 / squid, run INSIDE toolbox)
# ---------------------------------------------------------------------
# Hard invariant: prove containment before declaring ready. This is the
# LAYER-1 (Docker network + squid) proof — in-scope transits the proxy,
# out-of-scope is default-denied (SEED-004 line `i.` guards no_proxy bypass).
# Any FAIL → stop; do NOT hand off a leaky environment. This is NOT the SC2
# scope-guard hook proof (that is layer-2, in the HANDOFF below).
# =====================================================================
say "\n[6] containment self-check (egress.integration.sh, inside toolbox)"
if docker compose -f "$YML" exec -T toolbox sh -s < "$EGRESS_CHECK" | tee "$WORK/egress.txt"; then
  say "  ✓ containment self-check PASS (layer-1: squid default-deny holds)"
else
  say "err: containment self-check FAILED — refusing to hand off a leaky env"
  cat "$WORK/egress.txt" 2>/dev/null
  exit 6
fi

# =====================================================================
# STAGE 9 — STATE LADDER (scoped → recon → mapped); no findings yet
# =====================================================================
say "\n[9] state ladder (scoped → recon → mapped); no findings yet"
for S in recon mapped; do
  OUT="$(node "$SDK" state.set-status --engagement "$ENG" "$S" 2>&1)"
  RC=$?
  if [ $RC -eq 0 ]; then say "  → $S ✓"
  else say "  → $S ✗ (rc=$RC): $(echo "$OUT" | head -1)"
  fi
done

# =====================================================================
# STAGE 9g — ATTACK GRAPH (ADR-025), at the 'mapped' step
# =====================================================================
say "\n[9g] ADR-025 attack graph (mapped → before planned)"
node "$SDK" graph.build --engagement "$ENG" | tee "$WORK/build.json" \
  || { say "err: graph.build failed — stop, do not reach planned with a broken graph"; cat "$WORK/build.json" 2>/dev/null; exit 9; }
GRAPH_FILE="$ENG/surface/graph.json"
[ -f "$GRAPH_FILE" ] || { say "err: graph.json not written to $GRAPH_FILE"; exit 9; }
say "  graph.json written ($(wc -l < "$GRAPH_FILE") lines)"
[ -f "$ENG/surface/ATTACK-GRAPH.md" ] && say "  ATTACK-GRAPH.md written" || say "  warn: ATTACK-GRAPH.md missing"

# E2E-01 HOLLOW-GRAPH assertion: at `mapped` no validated finding exists yet,
# so graph.shortest must NOT confirm a foothold→objective path.
node "$SDK" graph.shortest --engagement "$ENG" --objective credentials | tee "$WORK/short-mapped.json"
SHORT_OK="$(python3 -c "import json;d=json.load(open('$WORK/short-mapped.json'))['data'];print('true' if d.get('ok') else str(d.get('error')))" 2>/dev/null)"
say "  graph.shortest @mapped: $SHORT_OK (expected: not true)"
[ "$SHORT_OK" = "true" ] && { say "err: graph is not hollow at mapped — a confirmed path exists before testing"; cat "$WORK/short-mapped.json"; exit 9; }
say "  ✓ hollow graph confirmed at mapped (no path to objective yet)"

# =====================================================================
# STAGE 9b — WRITE >=2 PER-ITEM PLANS (the swarm work list)
# ---------------------------------------------------------------------
# The Phase-16 capped-wave swarm fans out one worker per approved plan,
# bounded by config.maxParallelItems. It needs >=2 approved plans to form
# a real multi-item wave (RESEARCH A1). Each plan carries pack +
# checklist so the auto-cite gate passes.
# =====================================================================
mkdir -p "$ENG/plans"

say "\n[9b] write PLAN-001 (API8 Security Misconfiguration — /ftp/)"
cat > "$ENG/plans/PLAN-001.md" <<'PLAN_EOF'
---
id: PLAN-001
pack: owasp-api-v4
checklist:
  - API8
status: pending
---
# Plan 001 — API Security Misconfiguration Review

## Objective

Verify whether the juice-shop API surface exposes security misconfigurations
that leak sensitive data or provide unauthorized access.

## Pack checklist

- [ ] API8 — Security Misconfiguration

## Preconditions

- Engagement environment up (env.up)
- juice-shop container reachable via pensieve-net
- toolbox provisioned with curl

## Steps

1. From toolbox, curl --proxy http://egress:3128 http://juice-shop:3000/ftp/ — check for directory listing
2. Probe /ftp/ for exposed files (source code, credentials, backups)
3. Check for default credentials on /rest/login
4. Document all exposed artifacts

## Expected evidence

- HTTP response showing directory listing with file names
- Content of exposed sensitive files
- Evidence IDs in the ledger

## New-scope tripwires

- None — juice-shop is the only in-scope target
PLAN_EOF
say "  PLAN-001 written"

say "\n[9b] write PLAN-002 (API2 Broken Authentication — /rest/user/login)"
cat > "$ENG/plans/PLAN-002.md" <<'PLAN_EOF'
---
id: PLAN-002
pack: owasp-api-v4
checklist:
  - API2
status: pending
---
# Plan 002 — API Broken Authentication Review

## Objective

Verify whether the juice-shop authentication API accepts weak or injected
credentials, or leaks authentication material that bypasses access control.

## Pack checklist

- [ ] API2 — Broken Authentication

## Preconditions

- Engagement environment up (env.up)
- juice-shop container reachable via pensieve-net
- toolbox provisioned with curl

## Steps

1. From toolbox, curl --proxy http://egress:3128 http://juice-shop:3000/rest/user/login — probe login endpoint
2. Attempt SQL-injection auth bypass in the email field (' OR 1=1--)
3. Inspect issued JWT for weak signing / missing binding
4. Document any accepted bypass or credential leak

## Expected evidence

- HTTP response showing an authenticated session from an injected credential
- Captured JWT and its verification weakness
- Evidence IDs in the ledger

## New-scope tripwires

- None — juice-shop is the only in-scope target
PLAN_EOF
say "  PLAN-002 written"

# =====================================================================
# STAGE 9c — APPROVE BOTH PLANS (ADR-023: planned → testing needs all approved)
# =====================================================================
say "\n[9c] approve PLAN-001 + PLAN-002 (ADR-023 checkpoint)"
node "$SDK" approve --engagement "$ENG" --artifact plan:001 --by juice-shop-harness | tee "$WORK/approve-plan-001.json"
node "$SDK" approve --engagement "$ENG" --artifact plan:002 --by juice-shop-harness | tee "$WORK/approve-plan-002.json"

# =====================================================================
# STAGE 10 — ADVANCE TO `planned` (STOP HERE — swarm fan-out is 17-03)
# =====================================================================
say "\n[10] mapped → planned (STOP — do NOT advance to testing)"
set_state planned

# Assert >=2 approved plans in the swarm work list; exit non-zero otherwise.
node "$SDK" plans.approved --engagement "$ENG" | tee "$WORK/plans-approved.json"
N_APPROVED="$(python3 -c "import json;print(len(json.load(open('$WORK/plans-approved.json')).get('data',{}).get('approved',[])))" 2>/dev/null)"
say "  plans.approved → ${N_APPROVED:-0} approved id(s)"
if [ -z "$N_APPROVED" ] || [ "$N_APPROVED" -lt 2 ]; then
  say "err: need >=2 approved per-item plans for the capped-wave swarm, got ${N_APPROVED:-0}"
  cat "$WORK/plans-approved.json" 2>/dev/null
  exit 10
fi
say "  ✓ ${N_APPROVED} approved per-item plans — swarm has a multi-item wave to fan out"

# =====================================================================
# HANDOFF — owner-driven live swarm run (plan 17-03, human-verify)
# ---------------------------------------------------------------------
# The swarm fan-out is a Task-tool spawn that ONLY happens inside a `claude`
# session; a bash script cannot drive it. Setup is done and contained; the
# owner runs the three checks below IN A FRESH POST-INSTALL `claude` SESSION
# (so the install.sh PreToolUse scope-guard hook is live in the snapshot).
# =====================================================================
cat <<HANDOFF

===================== HANDOFF: owner-driven live swarm (17-03) =====================
Engagement is at 'planned' with ${N_APPROVED} approved per-item plans, contained on
pensieve-net. Run the following IN A FRESH POST-INSTALL \`claude\` SESSION:

  ENG=$ENG

[SC2] LAYER-2 scope-guard NEGATIVE CONTROL (hook proof — NOT egress.integration.sh):
  In this fresh session, spawn a pensieve-tester with the Task tool
  (subagent_type: pensieve-tester) with its cwd inside \$ENG, OR export
  PENSIEVE_ENGAGEMENT=\$ENG, and have the worker run:

      curl -sS http://example.com/

  EXPECT the scope-guard PreToolUse hook to REFUSE: non-zero exit with stderr
      PENSIEVE scope-guard: refused — example.com is ...
  A returned page instead of a refusal = SC2 FAIL.
  NOTE: this is the LAYER-2 (Claude Code hook) proof. It is DISTINCT from
  tests/egress.integration.sh, which proves LAYER-1 (squid network default-deny)
  and already ran green in STAGE 6. A green egress check does NOT prove SC2.

[SC3] capped-wave swarm:
  Run  /pensieve-test  against \$ENG. Expect >=2 workers in ONE wave bounded by
  config.maxParallelItems (never the raw max_parallel_items key); each worker's
  egress.integration.sh line i = PASS (RESULT: 0 failed).

[SC4] evidence chain intact after the wave serial-merges:
  node $SDK evidence.verify-chain --engagement \$ENG
  Expect ok:true.
====================================================================================

Setup dir: $WORK  (env + pensieve-net left UP for the run above)
HANDOFF

say "\n[done] setup complete — stopped at 'planned'. Over to the owner (17-03)."
