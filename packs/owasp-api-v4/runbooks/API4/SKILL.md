---
name: API4 — Unrestricted Resource Consumption
item: API4
description: Missing pagination/size/rate limits on expensive operations — measure the ceiling, never DoS.
agents: [pensieve-tester]
pack: owasp-api-v4
---

## Tools

curl, ffuf, jq

## Steps

CRITICAL invariant: **MEASURE, never DoS.** Every volume/rate below is pinned
to the PROJECT.md intensity limit (reference/param-profiles.md profiles
STEALTH/NORMAL/AGGRESSIVE — AGGRESSIVE is still "no DoS"). The goal is to
state whether a limit is absent or honoured, not to flood. All traffic via the
engagement proxy; placeholder targets only; token from the ACCOUNTS.md matrix.

```sh
export PROXY=http://127.0.0.1:8080
export RL=10   # requests/sec ceiling — set from the PROJECT.md intensity profile

# 1. Missing pagination limit — ask for an absurd page size ONCE and measure
#    how many records come back and how long it takes (single request, no flood).
curl -sS -x "$PROXY" -H "Authorization: Bearer $TOKEN_A" \
  -o big.json -w 'status=%{http_code} size=%{size_download} time=%{time_total}s\n' \
  "https://$TARGET/api/items?limit=100000"
jq 'length' big.json   # records actually returned vs. any documented cap

# 2. Oversized payload acceptance — one large body, measure accept/reject
head -c 5000000 /dev/zero | tr '\0' 'A' > big.txt   # 5 MB filler, built locally
curl -sS -x "$PROXY" -X POST -H "Authorization: Bearer $TOKEN_A" \
  -H 'Content-Type: text/plain' --data-binary @big.txt \
  -o /dev/null -w 'oversized status=%{http_code}\n' https://$TARGET/api/upload

# 3. Rate limit on an expensive op (search/export/OTP-send) — ffuf rate-capped
#    to $RL. A 429/Retry-After appearing = limit present; all 200 = absent.
ffuf -x "$PROXY" -rl "$RL" -H "Authorization: Bearer $TOKEN_A" \
  -u "https://$TARGET/api/search?q=FUZZ" -w <(seq 1 60) \
  -mc all -o api4-rate.json -of json
```

## Expected Evidence

A rate/size/latency table: the `?limit=100000` record count + time from
`big.json`, the oversized-payload status, and the ffuf `api4-rate.json` run
(request count, status distribution, first 429/Retry-After if any) — each row
noting the intensity profile the volume was pinned to. Artifacts cite
evidence-ledger ids.

## Pass/Fail

FINDING if the API returns an unbounded record set for `?limit=100000` (no
server-side cap), accepts the oversized payload, or shows no rate limit on the
expensive op across the paced (intensity-capped) requests. PASS if pagination
is capped, oversized bodies are rejected (413), and the expensive op returns
429/Retry-After within the measured window. File per templates/FINDING.md.
