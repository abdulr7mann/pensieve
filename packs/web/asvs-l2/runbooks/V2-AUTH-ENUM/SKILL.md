---
name: V2-AUTH-ENUM — User-enumeration differential
item: V2-AUTH-ENUM
description: Existing vs nonexistent username at the SAME auth stage — compare response BYTES, not status codes; report the oracle only with a body-quoted differential.
agents: [pensieve-tester]
pack: web/asvs-l2
---

## Tools

curl, jq, cmp/diff

## Steps

PREREQUISITE: V2-AUTH-LIVE proved the request shape LIVE. Enumeration
evidence is a BODY differential at the same auth stage — status codes are
deliberately uniform in most hardened apps while the bodies still leak. On
a not-live path any negative is INVALID evidence (the naive POST never
reached the auth stage), so no differential can be read at all.

```sh
export PROXY=http://127.0.0.1:8080
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. LIVENESS GATE (V2-AUTH-LIVE) — confirm BOTH probe requests below land at
#    the same auth stage: the genuine auth-stage marker must appear in each
#    body before any differential is read. A differential between two
#    DIFFERENT stages is noise, not an oracle.

# 2. DIFFERENTIAL PAIR — identical request shape, existing vs nonexistent
#    username. Existing account: ONE wrong-password attempt only
#    (single-attempt-then-stop; never the real password, never a repeat).
curl -sS -x "$PROXY" -o authenum-exists-$TS.json \
  -w 'exists  status=%{http_code} bytes=%{size_download} time=%{time_total}\n' \
  -H 'Content-Type: application/json' \
  -d '{"username":"'"$USER_A"'","password":"<wrong-once>","<crypto fields>":"<genuine>"}' \
  https://$TARGET/login
curl -sS -x "$PROXY" -o authenum-nosuch-$TS.json \
  -w 'nosuch  status=%{http_code} bytes=%{size_download} time=%{time_total}\n' \
  -H 'Content-Type: application/json' \
  -d '{"username":"nosuchuser-xyz","password":"<wrong-once>","<crypto fields>":"<genuine>"}' \
  https://$TARGET/login

# 3. BYTE-LEVEL DIFFERENTIAL — bytes first (not status codes), then body diff:
cmp -l authenum-exists-$TS.json authenum-nosuch-$TS.json | wc -l   # differing byte count
diff <(jq -S . authenum-exists-$TS.json) <(jq -S . authenum-nosuch-$TS.json) \
  | tee authenum-diff-$TS.txt
# nonce/echo fields (request ids, timestamps) must be excluded before the
# verdict — re-diff with them stripped if the ONLY differences look echoed:
diff <(jq -S 'del(.requestId,.timestamp,.nonce)' authenum-exists-$TS.json) \
     <(jq -S 'del(.requestId,.timestamp,.nonce)' authenum-nosuch-$TS.json)
```

## Expected Evidence

The `authenum-exists-$TS.json` / `authenum-nosuch-$TS.json` pair, the
`-w` bytes/status/time line for each, and `authenum-diff-$TS.txt`.
WHICH LINES MATTER: the byte counts (`bytes=`), and any diff line whose
left/right values differ in MESSAGE CONTENT — a different error code, a
different message key, an extra field (e.g. a password-stage prompt that
only appears for real accounts), or a meaningful timing gap (existing users
often take measurably longer — password hashing runs only for them).
Echoed nonce fields explain away a diff; strip and re-diff before deciding.

## Pass/Fail

FINDING (enumeration oracle, CWE-204/203) only with a BODY-QUOTED
differential at the same auth stage: the finding quotes both bodies (the
```body-quote convention per the 21-01 controls) and names the exact marker
that distinguishes existing from nonexistent. A status-code difference
ALONE is not sufficient evidence. PASS when the bodies are byte-identical
after nonce-stripping AND no timing gap — but only on a path V2-AUTH-LIVE
proved LIVE; on a not-live path the verdict is INCONCLUSIVE, never PASS.
GUARDRAILS: one attempt per username; the existing-account attempt uses a
wrong password exactly once and stops.
