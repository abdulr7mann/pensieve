---
name: V2-AUTH-MFA — Per-account MFA enforcement
item: V2-AUTH-MFA
description: MFA enforcement differs per account/role — walk the login for EVERY ACCOUNTS.md row and record which accounts enforce step-up; a single-account verdict generalizes wrongly.
agents: [pensieve-tester]
pack: web/asvs-l2
---

## Tools

curl, jq, the ACCOUNTS.md matrix (MFA columns), tools/otp_watch.py for
code entry on device/X targets

## Steps

MFA enforcement is PER ACCOUNT/ROLE, not a property of the app. A
single-account verdict generalizes wrongly: the admin lane may enforce
step-up while the plain-user lane does not (or the reverse). Test every
row. And every lane is gated first: without the auth-stage marker the walk
is INVALID evidence (a naive POST that never entered the auth stage proves
nothing about its MFA either). OTP codes are a scarce, client-costed
resource — plan the OTP economy per reference/otp-relay.md (chain before
you ask, one code consumed once).

```sh
export PROXY=http://127.0.0.1:8080
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. LIVENESS GATE (V2-AUTH-LIVE) — each account lane's login path is proven
#    LIVE (auth-stage marker present) before its MFA verdict is recorded.
#    Per-account lanes can even hit DIFFERENT endpoints; gate each one.

# 2. PER-ACCOUNT WALK — for EVERY row of ACCOUNTS.md (read the MFA columns:
#    channel, code lifetime, lockout policy), one genuine login walk; the
#    credentials come from the vault (never pasted into the transcript):
for acct in <every account/role row in the ACCOUNTS.md matrix>; do
  curl -sS -x "$PROXY" -o "authmfa-$acct-$TS.json" \
    -w "acct=$acct status=%{http_code} time=%{time_total}\n" \
    -H 'Content-Type: application/json' \
    -d '{"username":"<from vault>","password":"<from vault>","<crypto fields>":"<genuine>"}' \
    https://$TARGET/login
  # does the response carry an MFA/step-up stage marker BEFORE any session
  # token is issued? grep the stage-transition keys:
  jq -r '.. | objects | to_entries[]? | select(.key|test("otp|mfa|challenge|step|verify";"i")) | "\(.key)=\(.value)"' \
    "authmfa-$acct-$TS.json" | tee -a authmfa-stage-$TS.txt
done

# 3. VERDICT TABLE — record per account: MFA enforced? channel? code
#    lifetime? lockout policy (from the ACCOUNTS.md MFA columns)? plus the
#    stage-marker line that proves it. One row per ACCOUNTS.md account.
column -t -s'|' ACCOUNTS.md | tee authmfa-input-matrix-$TS.txt
```

## Expected Evidence

One capture per account (`authmfa-<acct>-$TS.json`), the accumulated
`authmfa-stage-$TS.txt` stage-marker lines, and the verdict table mapping
every ACCOUNTS.md row → {enforced?, channel, lifetime, lockout}. WHICH
LINES MATTER: per account, the presence or absence of a step-up marker
before session issuance, and — where a code IS required — the OTP economy
notes (how many codes were consumed: they must equal the number of stages
tested; every code consumed exactly once).

## Pass/Fail

The deliverable is the PER-ACCOUNT TABLE — a verdict for every row, never
one verdict for "the app". FINDING when an account whose role touches
sensitive functions (per V2-AUTH-02: admin, money movement, profile/PAN
changes) reaches an authenticated session with NO step-up marker, or when
enforcement differs between roles in a way the design docs do not explain
(silent partial enforcement is itself reportable). PASS when every role
that should enforce does, with the marker lines quoted per account.
GUARDRAILS: consume each OTP exactly once; never burn a second code on a
re-prompt (reference/otp-relay.md); stop a lane the moment lockout policy
(from the ACCOUNTS.md MFA columns) says further attempts would lock the
account.
