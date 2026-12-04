#!/usr/bin/env bash
# tests/e2e-autonomy.sh — v0.6 end-to-end smoke of the autonomous loop (#1 #6 #2 #4)
#  Walks two engagements A->B over the SAME juice-shop host and verifies the four
#  autonomy features interoperate:
#    #1  monotonic checkpoint IDs (STATE_HISTORY.jsonl) on the transition ladder
#    #6  target.recognize reuses A's learned TARGET-PROFILE on B (known:true)
#    #2  pack.learn -> confirm (x2) auto-promotes into checklist; revert vetoes
#    #4  ai-approve: auto-approve in-guardrails, escalate + HUMAN-NEEDED on WAF
#  Isolated: its own PENSIEVE_HOME (mktemp) + scratch learning pack, so the real
#  ~/.pensieve and the repo packs/ are never written.  Requires: juice-shop reachable
#  at localhost:3001 (only used as the declared target; no live probing).
#
#  NOTE (E2E-01 ordering): this smoke carries NO findings.add / graph.build /
#  report.compile stages, so the "findings created during testing, after
#  graph.build at mapped" ordering rule (enforced in lab/run.sh) is not
#  applicable here — it is satisfied vacuously. Do not "fix" a non-problem by
#  adding graph/finding stages just to reorder them.
set -uo pipefail

# Resolve the SDK relative to this script (repo root -> src/pensieve-sdk/bin).
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="$ROOT/src/pensieve-sdk/bin/pensieve-sdk.cjs"

# Force isolation: no leaked env, fresh private home.
unset PENSIEVE_PACKS_DIR PENSIEVE_HOME
T="$(mktemp -d "${TMPDIR:-/home/abdulr7man/.hermes/cache/scratch}/e2e-autonomy-XXXXXX")"
export PENSIEVE_HOME="$T/home"
mkdir -p "$T/home" "$T/packs/web/demo"
printf 'name: Demo\ntier: DEFAULT\nchecklist: checklist.md\n' > "$T/packs/web/demo/pack.yaml"
printf '# Demo\n\n| ID | Test | Status |\n|---|---|---|\n| D-1 | x | |\n' > "$T/packs/web/demo/checklist.md"

step() { echo; echo "========== $* =========="; }

# ================= ENGAGEMENT A — LEARN =================
step "A1. init engagement A (target = juice-shop http://localhost:3001)"
cd "$T"
ENGA="$($SDK init --client smoke --target http://localhost:3001 --methodology web --cwd "$T" | \
  python3 -c "import sys,json;print(json.load(sys.stdin)['data']['path'])")"
echo "engagement A: $ENGA"

step "A2. #4 AI-as-approver: ai-approve SCOPE (guardrails should pass -> approved)"
$SDK ai-approve --engagement "$ENGA" --artifact scope --by pensieve-scoper --confidence 0.9 \
  --reasoning "boundaries are a single lab host, no OOS ambiguity"

step "A3. set-status scoped  (#1 checkpoint)"
$SDK state.set-status --engagement "$ENGA" scoped

step "A4. #6 target.recognize (FIRST engagement -> known:false, nothing to reuse)"
$SDK target.recognize --host http://localhost:3001

step "A5. set-status recon (gate: scope approved)"
$SDK state.set-status --engagement "$ENGA" recon

step "A6. #6 target.put — LEARN the juice-shop login flow for next time"
$SDK target.put --host http://localhost:3001 auth_method=form login_endpoint=/rest/user/login \
  session=jwt token_names=Authorization waf=none \
  login_flow="POST /rest/user/login {email,password} -> 200 token"

step "A7. mapped -> write+ai-approve PLAN-001 -> planned -> testing"
$SDK state.set-status --engagement "$ENGA" mapped
cat > "$ENGA/plans/PLAN-001.md" <<'PLAN'
---
id: PLAN-001
objective: OBJ-1
status: pending
pack: web/owasp-testing-checklist
checklist:
  - WSTG-INFO-02
  - WSTG-CONF-02
---
# Plan 001 — juice-shop auth surface
## Objective
Map the login flow and session handling.
PLAN
$SDK ai-approve --engagement "$ENGA" --artifact plan:001 --by pensieve-planner --confidence 0.9 \
  --reasoning "standard OWASP web plan, in scope, low risk" --evidence E-1
$SDK state.set-status --engagement "$ENGA" planned
$SDK state.set-status --engagement "$ENGA" testing

step "A8. #2 learning: pack.learn a candidate + confirm once (no promote yet)"
PENSIEVE_PACKS_DIR="$T/packs" $SDK pack.learn --pack web/demo \
  --item "juice-shop: /rest/user/login leaks whether the email exists via response shape" \
  --source "$(basename $ENGA)"
PENSIEVE_PACKS_DIR="$T/packs" $SDK pack.confirm web/demo L-001 --by "$(basename $ENGA)"

step "A9. #1 state.history — monotonic checkpoints"
$SDK state.history --engagement "$ENGA"

# ================= ENGAGEMENT B — REUSE =================
step "B1. init engagement B (distinct client id, SAME target host -> REUSE)"
ENGB="$($SDK init --client smoke-b --target http://localhost:3001 --methodology web --cwd "$T" | \
  python3 -c "import sys,json;print(json.load(sys.stdin)['data']['path'])")"
echo "engagement B: $ENGB"

step "B2. #4 ai-approve SCOPE for B -> scoped"
$SDK ai-approve --engagement "$ENGB" --artifact scope --by pensieve-scoper --confidence 0.9 \
  --reasoning "same lab host, known boundaries"
$SDK state.set-status --engagement "$ENGB" scoped

step "B3. #6 target.recognize — SECOND engagement -> known:true (REUSED)"
$SDK target.recognize --host http://localhost:3001

step "B4. #2 learning: B confirms -> 2nd confirmation -> AUTO-PROMOTE"
PENSIEVE_PACKS_DIR="$T/packs" $SDK pack.confirm web/demo L-001 --by "$(basename $ENGB)"
echo "--- demo checklist after auto-promote ---"; cat "$T/packs/web/demo/checklist.md"

step "B5. #4 escalate path: inject WAF block, ai-approve B's plan -> escalate + HUMAN-NEEDED"
mkdir -p "$ENGB/env" "$ENGB/plans"
printf '%s [waf_blocking] 65%% 403 over window\n' "$(date -Iseconds)" > "$ENGB/env/waf-alerts.log"
cat > "$ENGB/plans/PLAN-001.md" <<'PLAN'
---
id: PLAN-001
objective: OBJ-1
status: pending
---
# Plan 001
PLAN
$SDK ai-approve --engagement "$ENGB" --artifact plan:001 --by pensieve-planner --confidence 0.9 \
  --reasoning "plan ready" --evidence E-2
echo "--- HUMAN-NEEDED.md (B) ---"; cat "$ENGB/HUMAN-NEEDED.md"

step "B6. #2 human veto: pack.revert the auto-promoted learning"
PENSIEVE_PACKS_DIR="$T/packs" $SDK pack.revert web/demo L-001
echo "--- demo checklist after revert ---"; cat "$T/packs/web/demo/checklist.md"

# ================= ARTIFACTS =================
step "ARTIFACTS: target profile (shared across A+B; host normalized to 'localhost')"
cat "$T/home/targets/localhost/TARGET-PROFILE.md"
step "ARTIFACTS: learnings.md (candidate pool with provenance)"
cat "$T/packs/web/demo/learnings.md"
step "ARTIFACTS: STATE_HISTORY.jsonl (engagement A checkpoints)"
cat "$ENGA/STATE_HISTORY.jsonl"
echo
echo "SCRATCH (kept for inspection): $T"
