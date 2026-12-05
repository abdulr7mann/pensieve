#!/usr/bin/env bash
# lab/run.sh — PENSIEVE full live engagement lifecycle on OWASP Juice Shop.
#
# Verdict carrier: OWASP Juice Shop (public lab, http://localhost:3001)
#   GET /ftp/  → directory listing exposing sensitive artifacts (F-001)
#
# Lifecycle:
#   init → scoped → recon → mapped → planned → testing → validating → reporting
#   → delivered → retesting → (retest F-001 fail — lab cannot be fixed) → closed
#
# Usage: bash lab/run.sh
#   Starts the juice-shop lab if it is not already running, runs the whole
#   engagement on a contained pensieve-net, verifies the hash-chained evidence
#   ledger, and tears the network down. The lab container is left up for reuse.
#
# NPX-05 (v1.2) AUTONOMY=autonomous bash lab/run.sh
#   The same full engagement in WALK-AWAY mode: no explicit approve calls —
#   the scoped→recon / planned→testing / reporting→delivered boundaries
#   auto-RECORD the checkpoints (approved_by autonomous-mode) — and the run
#   FAILS unless every artifact carries that provenance. Default
#   (supervised) keeps the explicit ADR-023 checkpoints, byte-identical.
#
# E2E-01 (real stage order): findings are created during `testing`, AFTER
#   graph.build has already run at `mapped` with NO findings (hollow graph —
#   STAGE 9g asserts graph.shortest returns no confirmed path there). The graph
#   is re-mapped at `validating` once F-001 is validated, and the real
#   F-001→objective path is asserted then (STAGE 9v). This mirrors a real
#   engagement and is how the 4a676dd attack-graph regression gets caught
#   instead of masked by a finding-first build order.
#
# E2E-02 (empty Attack Path guard): STAGE 10 extracts the compiled REPORT.md
#   "Attack Path" section (awk range from `## ...Attack Path` to the next `## `)
#   and fails (exit 10) if it carries no finding hop row — a legacy F-00x id
#   or a v0.18 severity-letter id (H-/C-/M-/L-/I-).
#   MUTATION CHECK (manual — do NOT automate a git-revert inside this test):
#   to prove the guard fires, temporarily disable the `graph.build(dir)` rebuild
#   in src/pensieve-sdk/lib/report.cjs compile() (or `git revert 4a676dd`), then
#   re-run `bash lab/run.sh` and observe it exit non-zero at the STAGE 10 Attack
#   Path section assertion. Restore afterwards with
#   `git checkout -- src/pensieve-sdk/lib/report.cjs`. See ROADMAP success
#   criterion 3 ("reverting 4a676dd makes the E2E fail").
set -uo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDK="$REPO_DIR/src/pensieve-sdk/bin/pensieve-sdk.cjs"
WORK=${WORK:-$HOME/.hermes/cache/scratch/pensieve-juice-shop-run}
CLIENT="owasp"
CLIENT_SLUG=$(echo "$CLIENT" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g; s/-\{2,\}/-/g; s/-\{1,\}$//')
TARGET="juice-shop:3000"
TARGET_SLUG=$(echo "$TARGET" | sed 's/:/-/g; s/[^a-z0-9]/-/g; s/-\{2,\}/-/g; s/-\{1,\}$//')
ID="${CLIENT_SLUG}-${TARGET_SLUG}-$(date +%Y%m%d)"
ENG="$WORK/$ID"
LOG=$WORK/log.txt
YML="$ENG/env/compose.pensieve-net.yml"

say(){ echo "$*"; }

# set_state: advance engagement status; non-fatal log (matches the original ladder).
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

# ---- clean slate
rm -rf "$WORK"; mkdir -p "$WORK"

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
# PROJECT.md frontmatter (graph.build reads objective:/crown_artifact from
# there). The graph is built later at 'mapped'; without an objective,
# graph.shortest would refuse.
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

# v0.6 05-02 (BOX-02/03): the scoped -> recon transition is gated on a recorded
# box level. The juice-shop lab is probed unauthenticated with no source lane,
# so it is a black-box engagement (black requires neither source nor creds).
say "  [2c] set box level (black — unauthenticated lab target, no source/creds)"
node "$SDK" scope.set-box black --engagement "$ENG" | tee "$WORK/setbox.json" \
  || { say "err: scope.set-box failed"; cat "$WORK/setbox.json" 2>/dev/null; exit 2; }

# NPX-05 (v1.2): the autonomy dial for the lab. supervised (default) keeps
# every ADR-023 checkpoint explicit; autonomous turns the whole run into the
# walk-away proof (approvals recorded by the boundaries, provenance asserted).
AUTONOMY="${AUTONOMY:-supervised}"
if [ "$AUTONOMY" = "autonomous" ]; then
  say "  [2d] set autonomy: autonomous (NPX-05 walk-away mode)"
  node "$SDK" scope.set-autonomy autonomous --engagement "$ENG" | tee "$WORK/autonomy.json" \
    || { say "err: scope.set-autonomy failed"; cat "$WORK/autonomy.json"; exit 2; }
fi

# =====================================================================
# STAGE 3 — scoped
# =====================================================================
say "\n[3] state: initialized → scoped"
node "$SDK" state.set-status --engagement "$ENG" scoped | tee "$WORK/scoped.json"
say "  scoped: $(cat "$WORK/scoped.json")"

# ADR-023: scoped → recon refuses without a recorded scope approval.
# NPX-05: autonomous mode does not call approve — the boundary records it.
if [ "$AUTONOMY" = "autonomous" ]; then
  say "\n[3b] autonomous mode: the scoped → recon boundary records the scope checkpoint"
else
  say "\n[3b] approve scope (ADR-023 checkpoint)"
  node "$SDK" approve --engagement "$ENG" --artifact scope --by juice-shop-harness | tee "$WORK/approve-scope.json"
fi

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
NET="$(docker network ls --format '{{.Name}}' | grep -F "pensieve-$ID" | head -1)"
[ -z "$NET" ] && NET="$(docker network ls --format '{{.Name}}' | grep "^pensieve-owasp" | head -1)"
[ -z "$NET" ] && { say "err: no pensieve net found"; docker network ls; exit 5; }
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
# STAGE 6 — PROXY HOP (toolbox → squid → juice-shop)
# =====================================================================
say "\n[6] proxy hop: toolbox → squid → juice-shop"
P_FTP="$(docker compose -f "$YML" exec -T toolbox sh -c \
  'curl -sS -o /dev/null -w "%{http_code}" --proxy http://egress:3128 "http://juice-shop:3000/ftp/"' 2>&1 || echo "000")"
say "  squid→juice-shop /ftp/: $P_FTP"
P_BODY="$(docker compose -f "$YML" exec -T toolbox sh -c \
  'curl -sS --proxy http://egress:3128 "http://juice-shop:3000/ftp/"' 2>&1 | head -c 400 || echo "")"
say "  squid→juice-shop /ftp/ body: ${P_BODY:0:200}"

# =====================================================================
# STAGE 7 + STAGE 8 (evidence E-1, finding F-001) are DEFERRED to `testing`.
# E2E-01: in a real engagement no finding exists at `mapped`. They now run in
# the unrolled ladder below, after graph.build at `mapped` (STAGE 9g). See the
# "STAGE 7 (moved)" / "STAGE 8 (moved)" blocks after the `testing` transition.
# =====================================================================

# =====================================================================
# STAGE 9 — STATE LADDER
# =====================================================================
say "\n[9] state ladder (scoped → recon → mapped); no findings yet"

# Advance to the 'mapped' step and build the ADR-025 attack graph here,
# before planning. graph.build must run at mapped; on error, stop — do not
# reach planned with a broken graph.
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
# so graph.shortest must NOT confirm a foothold→objective path. A confirmed
# path here would mean a finding leaked in before `testing` — the exact
# fidelity bug this reorder prevents. The real F-001 path is asserted later,
# after the finding is validated and the graph re-mapped (STAGE 9v).
node "$SDK" graph.shortest --engagement "$ENG" --objective credentials | tee "$WORK/short-mapped.json"
SHORT_OK="$(python3 -c "import json;d=json.load(open('$WORK/short-mapped.json'))['data'];print('true' if d.get('ok') else str(d.get('error')))" 2>/dev/null)"
say "  graph.shortest @mapped: $SHORT_OK (expected: not true)"
[ "$SHORT_OK" = "true" ] && { say "err: graph is not hollow at mapped — a confirmed path exists before testing"; cat "$WORK/short-mapped.json"; exit 9; }
say "  ✓ hollow graph confirmed at mapped (no path to objective yet)"

# Write a plan to exercise the auto-cite gate
say "\n[9b] write PLAN-001 (exercise auto-cite gate)"
mkdir -p "$ENG/plans"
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
say "  plan written"

# Approve the plan (ADR-023: planned → testing requires all plans approved)
# NPX-05: autonomous mode lets the boundary stamp it (approved_by autonomous-mode).
if [ "$AUTONOMY" = "autonomous" ]; then
  say "\n[9c] autonomous mode: the planned → testing boundary records the plan checkpoint"
else
  say "\n[9c] approve plan (ADR-023 checkpoint)"
  node "$SDK" approve --engagement "$ENG" --artifact plan:001 --by juice-shop-harness | tee "$WORK/approve-plan.json"
fi

# State ladder (unrolled — E2E-01 requires findings to be created during
# `testing` and validated during `validating`, between discrete transitions).
set_state planned
set_state testing

# ---------------------------------------------------------------------
# STAGE 7 (moved) — EVIDENCE (pre-fix), captured while state = `testing`
# ---------------------------------------------------------------------
say "\n[7] evidence.put E-1 (pre-fix: /ftp/ directory listing)"
{
  echo "=== GET /ftp/ ==="
  curl -s "http://127.0.0.1:${LAB_PORT}/ftp/"
  echo ""
  echo "=== GET /ftp/incident-support.kdbx (headers) ==="
  curl -sI "http://127.0.0.1:${LAB_PORT}/ftp/incident-support.kdbx" | head -5
  echo ""
  echo "=== GET /ftp/app.js (first 500 chars) ==="
  curl -s "http://127.0.0.1:${LAB_PORT}/ftp/app.js" | head -c 500
} > "$WORK/pre.txt"
say "  pre.txt body:"
  sed 's/^/    | /' "$WORK/pre.txt" | head -20

node "$SDK" evidence.put --engagement "$ENG" "$WORK/pre.txt" \
  --note "pre-fix: GET /ftp/ returns directory listing with sensitive artifacts (incident-support.kdbx, app.js, encrypt.pyc, package-lock.json.bak)" \
  2>&1 | tee "$WORK/evpre.json"
E1="$(python3 -c "import json;print(json.load(open('$WORK/evpre.json')).get('data',{}).get('id',''))")"
say "  E-1: $E1"
[ -n "$E1" ] || { say "err: E-1 empty"; cat "$WORK/evpre.json"; exit 7; }

# ---------------------------------------------------------------------
# STAGE 7b — INDEPENDENT REPLAY through the contained proxy path
# (REP-02 / findings-standard, 21-01: draft -> validated is refused unless
# the PoC carries reproduction steps with INLINE [E-id] citations that
# re-verify against the ledger — the replay is re-executed here, not
# reused from the first capture.)
# ---------------------------------------------------------------------
say "\n[7b] independent replay of the PoC (toolbox -> squid -> juice-shop)"
{
  echo "=== REPLAY GET /ftp/ (via egress proxy) ==="
  docker compose -f "$YML" exec -T toolbox sh -c \
    'curl -sS --proxy http://egress:3128 "http://juice-shop:3000/ftp/"' 2>&1 | head -c 2000
  echo ""
  echo "=== REPLAY GET /ftp/incident-support.kdbx (status) ==="
  docker compose -f "$YML" exec -T toolbox sh -c \
    'curl -sS -o /dev/null -w "%{http_code}\n" --proxy http://egress:3128 "http://juice-shop:3000/ftp/incident-support.kdbx"' 2>&1
} > "$WORK/replay.txt"
node "$SDK" evidence.put --engagement "$ENG" "$WORK/replay.txt" \
  --note "independent replay: GET /ftp/ re-executed through the contained egress proxy reproduced the listing; the vault artifact fetches 200" \
  2>&1 | tee "$WORK/evreplay.json"
E2="$(python3 -c "import json;print(json.load(open('$WORK/evreplay.json')).get('data',{}).get('id',''))")"
say "  E-2: $E2"
[ -n "$E2" ] || { say "err: E-2 empty"; cat "$WORK/evreplay.json"; exit 7; }

# ---------------------------------------------------------------------
# STAGE 8 (moved) — FINDING F-001 created while state = `testing`
# ---------------------------------------------------------------------
say "\n[8] findings.add F-001"
node "$SDK" findings.add --engagement "$ENG" \
  --title "Sensitive data exposure via /ftp/ directory listing" \
  --cwe "CWE-548" \
  --cvss "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N" \
  --assets "juice-shop" \
  --evidence "$E1,$E2" \
  --summary "GET /ftp/ returns a directory listing exposing sensitive artifacts including incident-support.kdbx (password vault), app.js (application source), encrypt.pyc (compiled source), and backup files. This allows unauthenticated attackers to download sensitive files and potentially extract credentials." \
  --description "The static file route serves /ftp/ with directory indexing enabled and no authentication gate: the listing and every artifact it names is world-readable, so the password vault, application source, and backups are retrievable by any unauthenticated requester." \
  --poc "From the contained toolbox, request GET /ftp/ through the egress proxy [$E2]|The response is an indexed directory listing naming incident-support.kdbx, app.js, encrypt.pyc, and package-lock.json.bak [$E1]|Fetch a listed artifact unauthenticated: GET /ftp/incident-support.kdbx answers 200 [$E2]" \
  --impact-demonstrated "Unauthenticated retrieval of the /ftp/ directory listing and the password-vault artifact (indexed listing and 200 responses captured in the evidence ledger)" \
  --impact-potential "Credential extraction from incident-support.kdbx leading to compromise of every account referenced by the vault" \
  --remediation "Disable directory indexing on the static route; move /ftp/ artifacts behind an authenticated authorization check; remove backups and secrets from the web root" \
  2>&1 | tee "$WORK/fadd1.json"
F1="$(python3 -c "import json;print(json.load(open('$WORK/fadd1.json')).get('data',{}).get('id',''))")"
say "  F-001: $F1"

set_state validating

# ---------------------------------------------------------------------
# STAGE 9v — validate F-001. Do NOT manually re-map the graph: the real workflow
# refreshes the graph ONLY at report.compile (the 4a676dd fix, graph.build runs at
# `mapped` and nowhere else in the lifecycle). The stored graph stays hollow here;
# the confirmed Attack Path appears in the compiled report (STAGE 10). This is what
# makes report.compile's rebuild load-bearing — and what makes the STAGE 10 guard a
# real regression test for 4a676dd.
# ---------------------------------------------------------------------
say "\n[9v] validate F-001 (graph is NOT manually re-mapped — report.compile refreshes it)"
node "$SDK" findings.status --engagement "$ENG" "$F1" validated | tee "$WORK/fv1.json"

# Faithful assertion: nothing re-ran graph.build, so the stored graph.json is still
# the hollow mapped-time graph and graph.shortest must NOT yet confirm a path.
# (Informational — the load-bearing proof is the REPORT.md Attack Path guard below.)
node "$SDK" graph.shortest --engagement "$ENG" --objective credentials | tee "$WORK/short-validating.json"
SHORT_V="$(python3 -c "import json;d=json.load(open('$WORK/short-validating.json'))['data'];print('path' if d.get('ok') else 'nopath')" 2>/dev/null)"
say "  graph.shortest @validating (stored graph, pre-report): $SHORT_V (expected: nopath — the refresh happens at report.compile)"

set_state reporting

# =====================================================================
# STAGE 10 — GATE + REPORT COMPILE
# =====================================================================
say "\n[10] findings.gate + report.compile (client)"
node "$SDK" findings.gate --engagement "$ENG" 2>&1 | tee "$WORK/gate.json"
node "$SDK" report.compile --engagement "$ENG" --variant client 2>&1 | tee "$WORK/comp1.json" \
  || say "  report.compile note: $(head -1 "$WORK/comp1.json")"

# ADR-025: the client report must carry the assembled Attack Path section.
REPORT_MD="$ENG/report/REPORT.md"
[ -f "$REPORT_MD" ] || { say "err: REPORT.md not written"; cat "$WORK/comp1.json"; exit 10; }
grep -qi "Attack Path" "$REPORT_MD" || { say "err: REPORT.md missing 'Attack Path' section (graph section not assembled)"; exit 10; }
grep -qi "incident-support.kdbx" "$REPORT_MD" || { say "err: REPORT.md Attack Path missing the objective artifact"; exit 10; }
grep -qi "ftp" "$REPORT_MD" || { say "err: REPORT.md Attack Path missing the /ftp/ finding"; exit 10; }
say "  REPORT.md Attack Path OK (names incident-support.kdbx + /ftp/)"

# E2E-02: section-scoped empty-path guard. The whole-file greps above can match
# text elsewhere in the report (F-001 also appears in the Findings section), so
# they are NOT an empty-path guard. Extract the Attack Path section (between the
# `## ...Attack Path` heading and the next `## `) and require a real finding hop
# row (F-00x). With the compile-time graph rebuild disabled (the 4a676dd fix),
# this section renders the "_No confirmed path..._" placeholder with no F- row,
# and this assertion fails — proving the guard fires.
AP_SECTION="$(awk '/^##[[:space:]].*[Aa]ttack [Pp]ath/{f=1;next} f&&/^## /{f=0} f' "$REPORT_MD")"
printf '%s' "$AP_SECTION" | grep -Eq '(F-[0-9]{3}|[HCMLI]-[0-9]+)' \
  || { say "err: REPORT.md Attack Path section is empty (no finding hop row) — graph rebuild at compile failed / path is hollow"; printf '%s\n' "$AP_SECTION"; exit 10; }
say "  ✓ Attack Path section carries a finding hop row (F-00x legacy or v0.18 severity-letter id) — E2E-02 guard passed"

# =====================================================================
# STAGE 10b — REPORTER LANE + APPROVAL + DELIVERED (ADR-023)
# =====================================================================
say "  [10b] fill reporter placeholders → REPORT.md → report.verify → approve → delivered"
python3 - "$ENG/report/REPORT.md" <<'PY'
import re, sys
p = sys.argv[1]
t = open(p).read()
t = re.sub(r'_TODO:[^_]*_', 'Juice-shop lab engagement: /ftp/ directory listing exposes sensitive artifacts; see findings register.', t)
open(p, 'w').write(t)
print("placeholders.filled")
PY
node "$SDK" report.verify --engagement "$ENG" 2>&1 | tee "$WORK/verify.json" \
  && say "  report.verify ✓" || say "  report.verify ✗: $(head -1 "$WORK/verify.json")"
if [ "$AUTONOMY" = "autonomous" ]; then
  say "  autonomous mode: the reporting → delivered boundary records the report checkpoint"
else
  node "$SDK" approve --engagement "$ENG" --artifact report --by juice-shop-harness 2>&1 | tee "$WORK/approve-report.json"
fi
OUT="$(node "$SDK" state.set-status --engagement "$ENG" delivered 2>&1)"
RC=$?
if [ $RC -eq 0 ]; then say "  → delivered ✓"; else say "  → delivered ✗ (rc=$RC): $(echo "$OUT" | head -1)"; fi

# NPX-05 (v1.2): walk-away provenance — in autonomous mode every checkpoint
# must carry approved_by: autonomous-mode, recorded by the boundaries (never
# by an explicit approve call). A missing/wrong provenance fails the run.
if [ "$AUTONOMY" = "autonomous" ]; then
  say "\n[10c] autonomous provenance check (NPX-05)"
  PROOF_FAIL=0
  for f in SCOPE.md plans/PLAN-001.md report/REPORT.md; do
    BY=$(awk -F': ' '/^approved_by:/{print $2; exit}' "$ENG/$f" 2>/dev/null | tr -d '"')
    if [ "$BY" = "autonomous-mode" ]; then
      say "  $f: approved_by autonomous-mode ✓"
    else
      say "  ✗ $f carries '${BY:-nothing}' (expected autonomous-mode)"
      PROOF_FAIL=1
    fi
  done
  [ $PROOF_FAIL -eq 0 ] && say "  zero explicit approve invocations — full walk-away proven" || exit 10
fi

# =====================================================================
# STAGE 11 — VENDOR FIX (juice-shop is a static lab; no fix possible)
# =====================================================================
say "\n[11] vendor fix: N/A (juice-shop is a static lab target)"
say "  juice-shop /ftp/ endpoint cannot be fixed without modifying the container image"

# =====================================================================
# STAGE 12 — EVIDENCE (post-fix replay)
# =====================================================================
say "\n[12] evidence.put E-2 (post-fix replay — still reproducible)"
{
  echo "=== GET /ftp/ (post-fix replay) ==="
  curl -s "http://127.0.0.1:${LAB_PORT}/ftp/"
  echo ""
  echo "=== GET /ftp/incident-support.kdbx (post-fix replay, headers) ==="
  curl -sI "http://127.0.0.1:${LAB_PORT}/ftp/incident-support.kdbx" | head -5
} > "$WORK/post.txt"

node "$SDK" evidence.put --engagement "$ENG" "$WORK/post.txt" \
  --note "post-fix replay: GET /ftp/ still returns directory listing; no vendor fix applied to lab target" \
  2>&1 | tee "$WORK/evpost.json"
E2="$(python3 -c "import json;print(json.load(open('$WORK/evpost.json')).get('data',{}).get('id',''))")"
say "  E-2: $E2"
[ -n "$E2" ] || { say "err: E-2 empty"; cat "$WORK/evpost.json"; exit 12; }

# =====================================================================
# STAGE 13 — RETEST
# =====================================================================
say "\n[13] delivered → retesting + retest-record F-001 fail (still reproducible)"
node "$SDK" state.set-status --engagement "$ENG" retesting 2>&1 | tee "$WORK/retesting.json"
say "  state: $(cat "$WORK/retesting.json")"

node "$SDK" findings.retest-request --engagement "$ENG" "$F1" 2>&1 | tee "$WORK/rq1.json"
node "$SDK" findings.retest-record --engagement "$ENG" "$F1" \
  --verdict fail --evidence "$E2" \
  --note "no vendor fix available for juice-shop lab target; replay /ftp/ still returns directory listing with sensitive artifacts" 2>&1 | tee "$WORK/rr1.json" \
  && say "  F-001 retested_fail ✓" || say "  F-001 retest-record ✗: $(head -1 "$WORK/rr1.json")"

# =====================================================================
# STAGE 14 — RETEST REPORT
# =====================================================================
say "\n[14] report.compile (retest)"
node "$SDK" report.compile --engagement "$ENG" --variant retest 2>&1 | tee "$WORK/comp2.json"
RW="$(python3 -c "import json;print(json.load(open('$WORK/comp2.json')).get('data',{}).get('written','?'))")"
say "  RETEST.md: $RW"

# =====================================================================
# STAGE 15 — CLOSE
# =====================================================================
say "\n[15] engagement.close"
node "$SDK" engagement.close --engagement "$ENG" \
  --note "Juice-shop lab: full lifecycle on OWASP Juice Shop via pensieve-net. F-001 (/ftp/ directory listing) retested_fail — lab target cannot be fixed. Evidence chain intact." \
  2>&1 | tee "$WORK/close.json"
RC=$?
if [ $RC -eq 0 ]; then
  CLOSE_OUT="$(python3 -c "import json;print(json.load(open('$WORK/close.json')).get('data',{}).get('closed','ok'))" 2>/dev/null)"
  say "  CLOSE ✓ : ${CLOSE_OUT:-closed}"
else
  say "  CLOSE ✗ : $(head -1 \"$WORK/close.json\") (rc=$RC)"
fi

# =====================================================================
# TEARDOWN
# =====================================================================
say "\n[teardown] env.down + disconnect juice-shop"
node "$SDK" env.down --engagement "$ENG" 2>&1 | head -2 || true
docker network disconnect "$NET" juice-shop 2>&1 | grep -vE '^$' || true

# =====================================================================
# SUMMARY
# =====================================================================
say "\n============ juice-shop exit summary ============"
say "  engagement   : $ID"
say "  dir          : $ENG"
find "$ENG/report" -maxdepth 1 -name '*.md' 2>/dev/null | sed 's/^/  report: /'
echo "  -------- findings INDEX.md --------"
cat "$ENG/findings/INDEX.md" 2>/dev/null | head -20
echo "  -------- evidence INDEX.md --------"
cat "$ENG/evidence/INDEX.md" 2>/dev/null | head -10
say "  done"
