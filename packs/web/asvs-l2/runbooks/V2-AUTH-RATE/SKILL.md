---
name: V2-AUTH-RATE — Real-path rate limiting
item: V2-AUTH-RATE
description: ~10 rapid genuine-path logins with a NONEXISTENT username — distinct statuses, 429/403/captcha/lockout markers, timing escalation. Never a real account.
agents: [pensieve-tester]
pack: web/asvs-l2
---

## Tools

curl, jq

## Steps

PREREQUISITE: V2-AUTH-LIVE must have proven this request shape LIVE (the
auth-stage marker reproduces). A negative naive-POST burst is INVALID evidence —
crypto-gated logins silently ignore naive posts, so "10 refusals"
on a dead path proves nothing about rate limiting.

```sh
export PROXY=http://127.0.0.1:8080
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. LIVENESS GATE (V2-AUTH-LIVE) re-check — one genuine-shaped probe with a
#    NONEXISTENT username; confirm the auth-stage marker appears in the body
#    before any burst is interpreted. No marker => STOP: not a live path.
curl -sS -x "$PROXY" -o authrate-live-$TS.json \
  -w 'liveness status=%{http_code} time=%{time_total}\n' \
  -H 'Content-Type: application/json' \
  -d '{"username":"nosuchuser-0-xyz","password":"x","<crypto fields>":"<from the V2-AUTH-LIVE capture>"}' \
  https://$TARGET/login
grep -c "$AUTH_STAGE_MARKER" authrate-live-$TS.json

# 2. BURST — 10 rapid logins on the GENUINE crypto path, NONEXISTENT username
#    each time (never a real account — lockout of a real user harms the
#    client and burns the engagement window). Paced per PROJECT.md intensity:
#    measure, never DoS.
for i in $(seq 1 10); do
  curl -sS -x "$PROXY" -o authrate-$i-$TS.json \
    -w "try=$i status=%{http_code} time=%{time_total}\n" \
    -H 'Content-Type: application/json' \
    -d '{"username":"nosuchuser-'"$i"'-xyz","password":"x","<crypto fields>":"<genuine>"}' \
    https://$TARGET/login
done | tee authrate-table-$TS.txt

# 3. ESCALATION ANALYSIS — distinct statuses, lockout/captcha markers, timing:
grep -o 'status=[0-9]*' authrate-table-$TS.txt | sort | uniq -c   # distinct status counts
grep -ciE '429|403|captcha|lock|too many|throttl|delay|blocked' authrate-*-?-$TS.json authrate-10-$TS.json 2>/dev/null
awk '{print $NF}' authrate-table-$TS.txt | sort -n | head -3      # timing floor…
awk '{print $NF}' authrate-table-$TS.txt | sort -n | tail -3      # …vs tail — escalation?
```

## Expected Evidence

`authrate-table-$TS.txt` (all 10 try/status/time rows), the distinct-status
count table, the marker-grep output, and the timing floor-vs-tail numbers.
WHICH LINES MATTER: the first line where the status CHANGES (200→429/403),
any captcha/lockout marker line in a body, and a time= column that grows
across tries (server-side delay). All 10 attempts used the genuine crypto
shape recorded by V2-AUTH-LIVE — cite that capture in the notes.

## Pass/Fail

FINDING (missing rate limit) ONLY when the path was LIVE and 10 genuine-path
attempts show a single repeated same-stage failure: no distinct status
transition, no 429/403/captcha/lockout marker anywhere, flat timing. PASS
when a rate-limit control appears within the 10 attempts — a distinct
429/403 status, a captcha/lockout body marker, or clear timing escalation
(record the onset attempt number). INCONCLUSIVE — never a PASS and never a
FINDING — when liveness was not established first. GUARDRAILS: never use a
real account in the burst; when touching real credentials at all, apply the
single-attempt-then-stop rule (one try, observe, stop).
