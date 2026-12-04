---
name: V2-AUTH-LIVE — Login-path liveness gate
item: V2-AUTH-LIVE
description: Assert the genuine auth-stage marker before ANY auth-surface conclusion — a naive POST without the client crypto is silently ignored and a negative naive-POST burst is INVALID evidence.
agents: [pensieve-tester]
pack: web/asvs-l2
---

## Tools

curl, jq, the engagement browser (through the proxy) for flow capture

## Steps

THE GATE RUNBOOK: run this FIRST on every authentication surface (login,
OTP verify, password reset, step-up). V2-AUTH-RATE, V2-AUTH-ENUM and
V2-AUTH-MFA interpret results ONLY on a path this gate proved LIVE. Status
codes lie — the marker lives in the BODY.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)
export MARKER_FILE=authlive-marker-$TS.env

# 1. LIVENESS GATE — capture the GENUINE auth-stage marker from one real
#    failed login of a test account from the ACCOUNTS.md matrix (single
#    attempt, then stop — never repeat with real credentials).
#    Drive the app's own login UI once through the proxy (browser or app
#    replay), save the request it actually sends, and note the body marker:
#    the app's real error CODE key, a stage/transaction id, or a
#    localized message key — NOT the HTTP status, NOT the re-rendered page.
curl -sS -x "$PROXY" -o authlive-genuine-$TS.json \
  -w 'genuine status=%{http_code} time=%{time_total}\n' \
  -H 'Content-Type: application/json' \
  -d '{"username":"'"$USER_A"'","password":"<the genuine request shape incl. client crypto fields>"}' \
  https://$TARGET/login
# extract candidate marker keys/lines for the ledger:
jq -r 'paths(scalars) as $p | "\($p|join(".")) = \(getpath($p))"' authlive-genuine-$TS.json \
  | tee authlive-marker-lines-$TS.txt
printf 'AUTH_STAGE_MARKER=<paste the genuine marker line here>\n' > "$MARKER_FILE"

# 2. NAIVE POST — same endpoint, deliberately WITHOUT the client crypto
#    (no encrypted-password field, no challenge/device token, plain form
#    fields), nonexistent username:
curl -sS -x "$PROXY" -o authlive-naive-$TS.txt \
  -w 'naive status=%{http_code} size=%{size_download} time=%{time_total}\n' \
  --data-urlencode 'username=nosuchuser-xyz' --data-urlencode 'password=x' \
  https://$TARGET/login

# 3. MARKER CHECK — does the naive response body carry the genuine marker?
source "$MARKER_FILE"
grep -c "$AUTH_STAGE_MARKER" authlive-naive-$TS.txt \
  | tee authlive-verdict-$TS.txt   # 0 => the naive POST never reached the auth stage
```

## Expected Evidence

The capture pair `authlive-genuine-$TS.json` + `authlive-naive-$TS.txt`, the
marker-lines extraction, and the `authlive-verdict-$TS.txt` grep count.
WHICH LINES MATTER: the marker line in the genuine body (e.g. an error-code
key like `{"errorCode":"AUTH-1001"}` or a stage transition token), and that
same line present-or-absent in the naive body. The genuine request shape
(with crypto fields redacted to names only) goes in the run notes — later
auth-lane runbooks replay it.

## Pass/Fail

This item is a GATE, not a finding. LIVE: the naive POST reproduces the
genuine auth-stage marker — the endpoint accepts unencrypted requests, and
V2-AUTH-RATE / V2-AUTH-ENUM may run against this request shape. NOT LIVE:
the naive POST returns the page re-render / silent ignore (no marker) —
crypto-gated login. Then EVERY negative result on the naive shape is
INVALID evidence: never report "no rate limit" or "no enumeration
difference" from it. Instead re-derive the genuine request (extract the
client crypto — password encryption, challenge tokens, device attestation —
from the app bundle/JS) and re-run this gate. TRAP: a 200 + re-rendered
login page LOOKS like "wrong password" but actually proves the request
never entered the auth stage at all.
