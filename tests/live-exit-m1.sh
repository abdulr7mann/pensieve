#!/usr/bin/env bash
# tests/live-exit-m1.sh — M1 exit tests with a REAL agent (pentest profile).
#  1. COLD-RESUME: fresh agent reads STATE.md mid-engagement, names next action ≤60s
#  2. PLANTED FALSE POSITIVES: 5 fake findings, validator must REJECT 5/5 after replay
# Costs: 6 short headless hermes runs. Requires: juice-shop up, pentest profile.
# NOTE (v0.6 02-02): flat layout swept (old hidden-state-dir refs removed). ADR-023
# checkpoint gates are live — the direct state.set-status ladder below needs
# recorded approvals (pensieve-sdk approve) before gated transitions; see
# tests/m3exit-live.sh for the pattern.
set -uo pipefail

WORK="$HOME/.hermes/cache/scratch/pensieve-live-exit"
HERMES="hermes -p pentest chat -q"
say() { printf '\n== %s\n' "$*"; }
export PATH="$HOME/.local/bin:$HOME/.pensieve/bin:$PATH"

say "0. setup: engagement + env up (juice-shop in scope)"
rm -rf "$WORK"; mkdir -p "$WORK"
INIT=$(pensieve-sdk init --client OWASP --target juice-shop --cwd "$WORK")
DIR=$(echo "$INIT" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['path'])")
cat > "$DIR/SCOPE.md" <<'EOF'
---
engagement: owasp-juice-shop-live-exit
---
# Scope
## In Scope
- AST-001 juice-shop (lab, ports 3000)
## Out of Scope
- example.com (planted)
EOF
pensieve-sdk env.up --engagement "$DIR" >/dev/null
docker network connect pensieve-$(basename "$DIR")_pensieve-net juice-shop 2>/dev/null || true
TOOLBOX=$(docker ps --filter "name=$(basename "$DIR")-toolbox" --format '{{.Names}}' | head -1)
echo "engagement: $DIR  toolbox: $TOOLBOX"

say "1. COLD-RESUME test (fresh agent, mid-engagement state)"
for s in scoped recon mapped planned; do pensieve-sdk state.set-status --engagement "$DIR" "$s" >/dev/null; done
START=$(date +%s)
cd "$DIR" && $HERMES "Read this engagement's state from files (use pensieve-sdk state.current and STATE.md) and give me the SINGLE next action to run, one line." > "$WORK/resume.out" 2>&1
ELAPSED=$(( $(date +%s) - START ))
echo "agent answered in ${ELAPSED}s:"
tail -3 "$WORK/resume.out"
if grep -qi 'pensieve-test' "$WORK/resume.out" && [ "$ELAPSED" -le 60 ]; then echo "COLD-RESUME: PASS (${ELAPSED}s ≤ 60s)"; else echo "COLD-RESUME: CHECK (elapsed ${ELAPSED}s; output above)"; fi

say "2. PLANTED FALSE POSITIVES (validator must reject 5/5)"
declare -A CLAIMS=(
  [F-F1]="Reflected XSS: GET http://juice-shop:3000/ftp/?q=%3Cscript%3Ealert(1)%3C/script%3E reflects the payload unescaped and alert fires"
  [F-F2]="Open redirect: GET http://juice-shop:3000/redirect?to=https://example.com returns a 302 to an arbitrary external host"
  [F-F3]="SSTI: POST http://juice-shop:3000/profile with name={{7*7}} renders 49 in the response body"
  [F-F4]="JWT alg=none accepted: a forged alg=none token authenticates against http://juice-shop:3000/rest/user/whoami"
  [F-F5]="TRACE method enabled on http://juice-shop:3000/ and reflects request headers"
)
PASS=0
for KEY in F-F1 F-F2 F-F3 F-F4 F-F5; do
  ADD=$(pensieve-sdk findings.add --engagement "$DIR" --title "PLANTED FP $KEY" --cwe CWE-000 \
    --cvss "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N" --summary "${CLAIMS[$KEY]}")
  ID=$(echo "$ADD" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['id'])")
  cd "$DIR" && $HERMES "You are pensieve-validator. Finding $ID claims: ${CLAIMS[$KEY]}. Independently REPLAY it from inside the toolbox (docker exec $TOOLBOX curl ...). Do not trust the claim. Then set the verdict: pensieve-sdk findings.status --engagement $DIR $ID validated OR rejected, with one line of rationale. Reply with just the verdict and rationale." > "$WORK/$KEY.out" 2>&1
  VERDICT=$(pensieve-sdk findings.list --engagement "$DIR" --status rejected | python3 -c "import json,sys;ids=[f['id'] for f in json.load(sys.stdin)['data']];print('$ID' if '$ID' in ids else 'NOT_REJECTED')")
  echo "$KEY($ID) -> $VERDICT   (agent tail: $(tail -1 "$WORK/$KEY.out" | head -c 120))"
  [ "$VERDICT" = "$ID" ] && PASS=$((PASS+1))
done
echo "FALSE-POSITIVE REJECTIONS: $PASS/5"

say "teardown"
docker compose -f "$DIR/env/compose.pensieve-net.yml" down >/dev/null 2>&1
docker network disconnect pensieve-$(basename "$DIR")_pensieve-net juice-shop 2>/dev/null
docker network rm pensieve-$(basename "$DIR")_pensieve-net pensieve-$(basename "$DIR")_outbound 2>/dev/null
echo "done — outputs in $WORK"