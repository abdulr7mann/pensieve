---
name: PERIM-03 — CORS reflection with foreign Origin
item: PERIM-03
description: Foreign-Origin GET + preflight; reflection judged only on the Access-Control-* header lines, never the status.
agents: [pensieve-tester]
pack: web/unauth-perimeter
---

## Tools

curl

## Steps

Body-over-status: status codes lie — a 200/204 preflight with NO
Access-Control-Allow-Origin means blocked, and a 403 that still ECHOES ACAO
means reflected. ONLY the Access-Control-* header lines of the captures
decide; never the status, never the body's opinion.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. Simple GET with a foreign origin (evil.example is the placeholder
#    foreign origin — never a real client host):
curl -sk -x "$PROXY" -D "perim03-get-$TS.txt" -o /dev/null \
  -H 'Origin: https://evil.example' "https://$TARGET/"

# 2. Preflight with a method + a sensitive header requested:
curl -sk -x "$PROXY" -D "perim03-pre-$TS.txt" -o /dev/null -X OPTIONS \
  -H 'Origin: https://evil.example' \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: authorization' \
  "https://$TARGET/<api-route>"

# 3. Substring allow-list probe — an origin whose SUFFIX contains the target
#    host catches naive `endsWith`/substring allow-lists:
curl -sk -x "$PROXY" -D "perim03-suffix-$TS.txt" -o /dev/null \
  -H "Origin: https://$TARGET.evil.example" "https://$TARGET/"

# 4. The lines that matter, from all three captures:
grep -i '^access-control-' perim03-get-$TS.txt perim03-pre-$TS.txt perim03-suffix-$TS.txt
```

## Expected Evidence

Timestamped raw captures `perim03-get/pre/suffix-$TS.txt`. WHICH LINES MATTER:
every `Access-Control-Allow-Origin` line (does it echo `evil.example` verbatim,
the suffix-confusable host, or `*`?), the `Access-Control-Allow-Credentials:
true` line, and `Access-Control-Allow-Headers` reflecting the requested
`authorization` header.

## Pass/Fail

FINDING if ACAO reflects the foreign origin (verbatim or the suffix probe),
especially with Allow-Credentials: true; or ACAH reflects arbitrary requested
headers. PASS if no Access-Control-* lines appear for foreign origins, or a
fixed allow-list unrelated to the probes. FALSE-POSITIVE TRAP (both ways):
`ACAO: *` with `ACAC: true` is an invalid combo browsers reject — record as
misconfiguration, not exploitable reflection; and an endpoint that answers
preflight 403 but STILL sets ACAO is reflected — the 403 status is the trap,
the header line is the evidence.
