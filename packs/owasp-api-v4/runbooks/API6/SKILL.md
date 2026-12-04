---
name: API6 — Unrestricted Access to Sensitive Business Flows
item: API6
description: Money-moving/limited flows automatable without velocity checks; one-time flows replayable — measure within intensity, never flood.
agents: [pensieve-tester]
pack: owasp-api-v4
---

## Tools

curl, ffuf, jq

## Steps

CRITICAL invariant: **MEASURE, never DoS** — parity with API4. Pin every
volume/rate below the PROJECT.md intensity limit (reference/param-profiles.md
STEALTH/NORMAL/AGGRESSIVE; AGGRESSIVE still means "no flood"). The goal is to
state whether a velocity/anti-automation control exists, not to abuse the flow.
All traffic via the engagement proxy; placeholder targets only; tokens from the
ACCOUNTS.md matrix.

```sh
export PROXY=http://127.0.0.1:8080
export RL=5          # requests/sec ceiling — set from PROJECT.md intensity profile
export N=10          # bounded repetitions — enough to prove no velocity cap, not a flood

# 1. Automate a money-moving/limited flow (purchase/transfer/promo/vote) at a
#    paced, intensity-capped rate. Count how many the server accepts before any
#    throttle (429/Retry-After) or business cap (per-user limit) kicks in.
seq "$N" | xargs -I{} -P1 sh -c '
  curl -sS -x "$0" -X POST -H "Authorization: Bearer $1" \
    -H "Content-Type: application/json" -d "{\"amount\":1,\"to\":\"acct-test\"}" \
    -o /dev/null -w "flow #%{url_effective} status=%{http_code}\n" \
    "https://$2/api/transfer"; sleep "$3"' \
  "$PROXY" "$TOKEN_A" "$TARGET" "$(echo "scale=3; 1/$RL" | bc)"

# 2. Replay a one-time flow (coupon/OTP-verify/invite) — submit the SAME token
#    twice and record whether the second use is rejected or silently honoured.
for i in 1 2; do
  curl -sS -x "$PROXY" -X POST -H "Authorization: Bearer $TOKEN_A" \
    -H 'Content-Type: application/json' -d '{"coupon":"ONE-TIME-TEST"}' \
    -o "api6-replay-$i.json" -w "replay attempt $i status=%{http_code}\n" \
    "https://$TARGET/api/coupon/redeem"
done
jq -r '.status // .error // "see body"' api6-replay-1.json api6-replay-2.json
```

## Expected Evidence

A velocity/replay table: one row per sensitive flow with the paced request rate
used (capped to the PROJECT.md intensity profile), the count accepted before any
throttle/business cap, and — for one-time flows — the status of the first vs.
second (replayed) submission. Saved request/response pairs (`api6-replay-*.json`)
for any flow that accepted automation or a replay. Artifacts cite evidence-ledger
ids.

## Pass/Fail

FINDING if a sensitive/limited flow accepts automated repetition with no velocity
or anti-automation control within the measured (intensity-capped) window, or a
one-time flow honours a replayed token on the second submission. PASS if the flow
enforces a per-user velocity cap / anti-automation challenge and rejects the
replayed one-time token (409/422/invalid). File per templates/FINDING.md.
