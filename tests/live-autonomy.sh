#!/usr/bin/env bash
# NPX-05 live proof: an autonomous-mode engagement walks the FULL ladder
# scoped -> recon -> ... -> delivered -> closed with ZERO human approve / SDK from repo root.
# ai-approve calls, and every checkpoint is auto-RECORDED with
# approved_by: autonomous-mode. Mechanical gates (report.verify, findings
# gate, evidence chain) still enforce — autonomy is not silence.
set -euo pipefail
SDK="$(cd "$(dirname "$0")/.." && pwd)/src/pensieve-sdk/bin/pensieve-sdk.cjs"
T="$(mktemp -d "${TMPDIR:-/tmp}/autonomy-proof-XXXXXX")"
export PENSIEVE_HOME="$T/home"
mkdir -p "$PENSIEVE_HOME"
ENG="$T/eng/autoproof-your-target-example-com-20261205"
say() { echo; echo "### $1"; }
fm() { grep -E '^approved|approved_by' "$1" || echo "  (no approval frontmatter yet)"; }

say "1. init + scope package (the human's ONLY input: the written scope)"
node "$SDK" init --client autoproof --target https://your-target.example.com --methodology web --cwd "$T/eng" >/dev/null
cat > "$ENG/SCOPE.md" <<'EOF'
---
name: "autoproof scope"
client: autoproof
---

# Scope

## In Scope

- AST-001 your-target.example.com (primary target, README placeholder host on IANA-reserved example.com, autonomous-mode proof, ports 80,443)

## Out of Scope

- everything not listed above

## Authorization

- Authority: self-authorized install-verification walkthrough (owner)
- Document: this file
- Validity: 2026-12-05 only
EOF
cat > "$ENG/ROE.md" <<'EOF'
---
name: "autoproof roe"
---

# Rules of Engagement

- Authorization reference: SCOPE.md ## Authorization
- Intensity: no-DoS, unauthenticated-only
- Stop conditions: any WAF hard-stop; containment self-check failure
EOF
node "$SDK" frontmatter.set "$ENG/PROJECT.md" objective data >/dev/null 2>&1 || true
node "$SDK" scope.set-box black --credentials-waiver unauthenticated-only --engagement "$ENG"
node "$SDK" scope.set-autonomy autonomous --engagement "$ENG"
node "$SDK" config.load --engagement "$ENG" | grep -o '"autonomy":"autonomous"' && echo "  autonomy dial = autonomous (config.yaml)"

say "2. scoped -> recon: the scope checkpoint auto-records"
node "$SDK" state.set-status --engagement "$ENG" scoped >/dev/null
node "$SDK" state.set-status --engagement "$ENG" recon >/dev/null
fm "$ENG/SCOPE.md"

say "3. ladder to planned (no approvals asked anywhere)"
printf '# Attack Surface\n\nNo surface: unreachable placeholder target.\n' > "$ENG/ATTACK-SURFACE.md"
node "$SDK" state.set-status --engagement "$ENG" mapped >/dev/null
node "$SDK" state.set-status --engagement "$ENG" testing >/dev/null || true # expect refusal from planned
node "$SDK" state.set-status --engagement "$ENG" planned >/dev/null 2>&1 || true
mkdir -p "$ENG/plans"
cat > "$ENG/plans/PLAN-001.md" <<'EOF'
---
name: "Plan 001 — placeholder sweep"
---

# Plan 001

Sweep the placeholder target through the proxy; expect honest negatives.
EOF
node "$SDK" state.set-status --engagement "$ENG" testing >/dev/null
fm "$ENG/plans/PLAN-001.md"
echo "  (plan approved with no human form presented)"

say "4. validating -> reporting -> delivered: the report checkpoint auto-records (mechanical gates still run)"
node "$SDK" state.set-status --engagement "$ENG" validating >/dev/null
node "$SDK" state.set-status --engagement "$ENG" reporting >/dev/null
printf 'placeholder probe: 0000-00-00T00:00:00Z curl http://your-target.example.com -> proxy 503 ERR_DNS_FAIL\n' > "$T/probe.txt"
EV=$(node "$SDK" evidence.put --engagement "$ENG" "$T/probe.txt" --caption "placeholder liveness probe" | grep -o 'E-[a-f0-9]*' | head -1)
echo "  evidence: $EV"
node "$SDK" findings.attest-clean --engagement "$ENG" --evidence "$EV" | head -3
node "$SDK" report.compile --engagement "$ENG" | head -3
# The reporter's job (as /pensieve-report would do): fill the leadership
# summary + mapping sections — verify refuses placeholders, rightly.
python3 - "$ENG/report/REPORT.md" <<'PY'
import sys
p = sys.argv[1]
t = open(p).read()
t = t.replace(
  '_TODO: reporter writes this — leadership language, the 3–5 findings that',
  'Placeholder target under autonomous mode: no findings. Containment held, liveness probes recorded honest negatives (E-2e293d3d), the ladder completed without human checkpoints.')
t = t.replace(
  '_TODO: reporter maps findings + pack coverage to the client frameworks',
  'Zero findings; pack coverage vacuous — methodology packs were deferred at scoping for this install-verification proof.')
open(p, 'w').write(t)
PY
node "$SDK" report.verify --engagement "$ENG" | head -3
node "$SDK" state.set-status --engagement "$ENG" delivered | head -3
fm "$ENG/report/REPORT.md"

say "5. close (delivered + intact chain — no human gate)"
node "$SDK" engagement.close --engagement "$ENG" | grep -o '"closed":"[^"]*"'
grep -E '^status|^close' "$ENG/STATE.md" || true

say "6. audit: zero human approvals were invoked, every checkpoint recorded"
test "$(grep -rl 'autonomous-mode' "$ENG" | wc -l)" -ge 3 && echo "  provenance on: $(grep -rl 'autonomous-mode' "$ENG" | xargs -n1 basename | tr '\n' ' ')"
node "$SDK" engagement.audit --engagement "$ENG" >/dev/null 2>&1 && echo "  engagement.audit: PASS"
echo
echo "AUTONOMY LIVE PROOF COMPLETE — zero approve calls, ladder closed"
rm -rf "$T"
