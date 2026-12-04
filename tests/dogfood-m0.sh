#!/usr/bin/env bash
# tests/dogfood-m0.sh — M0 exit dogfood: full engagement loop vs juice-shop lab.
# Drives the MECHANICS end-to-end (init→scope→env→containment→recon→map→plan→
# test→validate→gate→report) exactly as the workflows prescribe.
# Requires: juice-shop container running on the host (lab), pensieve-sdk on PATH,
# pensieve-toolbox:local + ubuntu/squid images.
# NOTE (v0.6 02-02): flat layout swept (old hidden-state-dir refs removed). ADR-023
# checkpoint gates are live — before the next live run, wire
# `pensieve-sdk approve --artifact scope|plan:<id>|report --by <name>` ahead of
# the gated transitions (scoped→recon, planned→testing, reporting→delivered)
# exactly as tests/m3exit-live.sh does.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

WORK="${1:-$HOME/.hermes/cache/scratch/pensieve-dogfood-run}"
export PENSIEVE_HOME="$WORK/registry"
rm -rf "$WORK" && mkdir -p "$WORK"
cd "$WORK"

say(){ printf '\n== %s\n' "$*"; }
jqv(){ python3 -c "import json,sys;d=json.load(sys.stdin);print(json.dumps(d.get('data',d),indent=None)[:300])"; }

say "1. init engagement"
INIT=$(pensieve-sdk init --client OWASP --target juice-shop --cwd "$WORK")
echo "$INIT" | jqv
DIR=$(echo "$INIT" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['path'])")
echo "engagement: $DIR"

say "2. scope (scoper output, checkpoint-approved by harness)"
cat > "$DIR/SCOPE.md" <<'EOF'
# Scope — dogfood

## In Scope

- AST-001 juice-shop (OWASP lab container, ports 3000)

## Out of Scope

- example.com (planted out-of-scope tripwire)
EOF
pensieve-sdk state.set-status --engagement "$DIR" scoped >/dev/null

say "3. env render + up"
pensieve-sdk env.render --engagement "$DIR" >/dev/null
cat "$DIR/env/allowlist.txt"
pensieve-sdk env.up --engagement "$DIR" >/dev/null
NET="pensieve-$(basename "$DIR")_pensieve-net"
docker network connect "$NET" juice-shop 2>/dev/null || true
TOOLBOX=$(docker compose -f "$DIR/env/compose.pensieve-net.yml" ps --format '{{.Names}}' | grep toolbox)
echo "toolbox: $TOOLBOX"

say "4. containment self-check (planted out-of-scope must be refused)"
docker cp "$SCRIPT_DIR/egress.integration.sh" "$TOOLBOX:/t.sh"
docker exec "$TOOLBOX" sh /t.sh | tail -6

say "5. recon-lite (proxied, evidence-indexed)"
docker exec "$TOOLBOX" sh -c 'curl -sS --proxy http://egress:3128 -o /dev/null -w "%{http_code} %{content_type}\n" http://juice-shop:3000/' | tee "$WORK/recon-probe.txt"
docker exec "$TOOLBOX" sh -c 'httpx -silent -json -u http://juice-shop:3000/ 2>/dev/null | head -2' > "$WORK/recon-httpx.json" || true
E1=$(pensieve-sdk evidence.put --engagement "$DIR" "$WORK/recon-probe.txt" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['id'])")
echo "evidence: $E1"
cat > "$DIR/recon/SUMMARY.md" <<EOF
# Recon summary

- AST-001 juice-shop responds 200 via proxy (evidence $E1)
- stack: Express/Node (juice-shop), Angular frontend
EOF
pensieve-sdk state.set-status --engagement "$DIR" recon >/dev/null

say "6. map"
cp "$REPO_ROOT/templates/ATTACK-SURFACE.md" "$DIR/ATTACK-SURFACE.md"
cat >> "$DIR/ATTACK-SURFACE.md" <<EOF

## Filled by dogfood

- AST-001 juice-shop:3000 — OWASP lab; known surface incl. /ftp/, /rest/* API, /#/score-board
EOF
pensieve-sdk state.set-status --engagement "$DIR" mapped >/dev/null

say "7. plan (from pack items)"
cat > "$DIR/plans/PLAN-001-exposed-paths.md" <<'EOF'
---
id: PLAN-001
objective: API8/WSTG-CONF-05
status: approved
---
# Plan 001 — exposed paths & misconfiguration (pack: owasp-api-v4 API8)

- [ ] probe /ftp/ for exposed directory listing
- [ ] record evidence, register draft finding if exposed

## Expected evidence
HTTP 200 with directory listing on /ftp/ (response body saved, E-id).
EOF
pensieve-sdk state.set-status --engagement "$DIR" planned >/dev/null

say "7b. JIT tool provisioning (ADR-014)"
TOOLS=$(pensieve-sdk tools.check --engagement "$DIR" --pack owasp-api-v4)
echo "$TOOLS" | jqv
python3 - "$TOOLS" <<'PYEOF'
import json,sys
d=json.loads(sys.argv[1])['data']
assert d['env_up'] and d['toolbox'], 'toolbox must be up'
byname={p['name']:p for p in d['plan']}
for t in ('curl','httpx','nuclei','ffuf','sqlmap','jq'):
    assert byname[t]['action']=='present', (t, byname[t])
assert byname['jwt_tool']['action']=='install', byname['jwt_tool']
assert byname['httpie']['action']=='install', byname['httpie']
print('tools.check plan correct: 6 present, jwt_tool+httpie need install')
PYEOF
echo "(user approval simulated — installing httpie into toolbox; pure-python wheels, cp314-safe)"
pensieve-sdk tools.install --engagement "$DIR" --pack owasp-api-v4 --tool httpie | jqv

say "8. test (plan execution in toolbox)"
docker exec "$TOOLBOX" sh -c 'curl -sS --proxy http://egress:3128 -i http://juice-shop:3000/ftp/ | head -30' > "$WORK/ftp-probe.txt" || true   # juice-shop truncates by 59B (curl rc 18) — evidence still valid
head -8 "$WORK/ftp-probe.txt"
E2=$(pensieve-sdk evidence.put --engagement "$DIR" "$WORK/ftp-probe.txt" --finding_id F-001 | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['id'])")
pensieve-sdk findings.add --engagement "$DIR" \
  --title "Exposed FTP directory listing (CWE-548)" \
  --cwe "CWE-548" \
  --cvss "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N" \
  --assets AST-001 \
  --summary "GET /ftp/ returns a browsable directory listing without authentication." | jqv
pensieve-sdk state.set-status --engagement "$DIR" testing >/dev/null

say "9. validate (independent replay + nuclei artifact)"
docker exec "$TOOLBOX" sh -c 'curl -sS --proxy http://egress:3128 -o /dev/null -w "%{http_code}\n" http://juice-shop:3000/ftp/' > "$WORK/ftp-replay.txt" || true   # rc 18 tolerated; -w code is the verdict
if ! grep -q 200 "$WORK/ftp-replay.txt"; then
  echo "VALIDATION REPLAY FAILED (got $(cat "$WORK/ftp-replay.txt"))" >&2
  exit 1
fi
echo "replayed: $(cat "$WORK/ftp-replay.txt")"
cat > "$WORK/nuclei-ftp.yaml" <<'EOF'
id: pensieve-f001-exposed-ftp
info:
  name: Exposed FTP directory listing
  severity: medium
http:
  - method: GET
    path: ["{{BaseURL}}/ftp/"]
    matchers:
      - type: status
        status: [200]
      - type: word
        words: ["Parent Directory", ".md", ".pdf"]
        condition: or
EOF
pensieve-sdk evidence.put --engagement "$DIR" "$WORK/nuclei-ftp.yaml" --finding_id F-001 >/dev/null
pensieve-sdk findings.status --engagement "$DIR" F-001 validated >/dev/null
cat > "$DIR/findings/VALIDATION-F-001.md" <<EOF
---
finding: F-001
validator: dogfood-harness
verdict: validated
---
# Validation — F-001

Independent replay via curl in toolbox: GET /ftp/ -> $(cat "$WORK/ftp-replay.txt"). Nuclei artifact stored in evidence/.
EOF
pensieve-sdk state.set-status --engagement "$DIR" validating >/dev/null

say "10. gate + report"
pensieve-sdk findings.gate --engagement "$DIR" | jqv
pensieve-sdk findings.sarif --engagement "$DIR" | jqv
python3 - "$DIR" <<'PYEOF'
import json,sys
log=json.load(open(sys.argv[1]+'/report/findings.sarif'))
assert log['version']=='2.1.0'
run=log['runs'][0]
assert run['tool']['driver']['name']=='PENSIEVE'
assert len(run['results'])==1 and run['results'][0]['ruleId']=='F-001'
assert run['results'][0]['level']=='warning'   # 5.3 Medium -> warning
print('sarif validates: v2.1.0, 1 result, F-001 warning')
PYEOF
cat > "$DIR/report/REPORT.md" <<EOF
# Penetration Test Report — OWASP juice-shop (dogfood)

## 1. Executive Summary
One validated medium finding: unauthenticated exposure of the /ftp/ directory listing.

## 2. Scope & Methodology
AST-001 juice-shop:3000 (lab). Pack: owasp-api-v4 (API8 lane). Unauthenticated-only coverage.

## 3. Findings
### F-001 Exposed FTP directory listing (CWE-548) — Medium (CVSS 5.3)
- Narrative: unauthenticated GET /ftp/ returns browsable listing (evidence $E2; replay in VALIDATION-F-001.md).
- Artifact: nuclei-ftp.yaml in evidence/.
- Remediation: disable directory listing; require authz on /ftp/.

## 4. Compliance Mapping
M1 gap — practice packs not yet shipped.

## 5. Appendix
Evidence manifest: evidence/INDEX.md (engagement root). Run logs: dogfood harness output.
EOF
pensieve-sdk state.set-status --engagement "$DIR" reporting >/dev/null
pensieve-sdk state.set-status --engagement "$DIR" delivered >/dev/null

say "11. verify evidence integrity + final state"
pensieve-sdk evidence.verify --engagement "$DIR" "$E2" | jqv
CHAIN=$(pensieve-sdk evidence.verify-chain --engagement "$DIR")
echo "$CHAIN" | jqv
python3 - "$CHAIN" <<'PY'
import json, sys
d = json.loads(sys.argv[1])['data']
assert d['ok'], f"evidence chain broken: {d}"
assert d['chained'] >= 1, 'M2: records must be hash-chained'
print(f"evidence chain ok ({d['chained']} chained, {d['legacy']} legacy)")
PY
grep -c '^{' "$DIR/evidence/INDEX.md" | xargs echo "evidence records:"
cat "$DIR/findings/INDEX.md"

say "DOGFOOD COMPLETE — $DIR"
