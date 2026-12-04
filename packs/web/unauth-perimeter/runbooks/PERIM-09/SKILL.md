---
name: PERIM-09 — WAF block-page body leaks
item: PERIM-09
description: Trigger one WAF block with a harmless malicious-looking probe, then read the BLOCK PAGE BODY — the page itself is the finding surface.
agents: [pensieve-tester]
pack: web/unauth-perimeter
---

## Tools

curl

## Steps

Body-over-status: status codes lie — a bare 403 only says "blocked". The
finding surface is the BLOCK PAGE BODY: internal hostnames, contact addresses,
rule/transaction ids, stack traces, backend banners. Fetch the block page and
READ it, line by line.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. Trigger any block — malicious-LOOKING but harmless payloads only:
curl -sk -x "$PROXY" -o "perim09-block-$TS.txt" -D "perim09-block-hdr-$TS.txt" \
  -w 'xss-probe status=%{http_code} size=%{size_download}\n' \
  'https://$TARGET/?q=%3Cscript%3Ealert%281%29%3C%2Fscript%3E'
curl -sk -x "$PROXY" -o "perim09-sqli-$TS.txt" \
  -w 'sqli-probe status=%{http_code} size=%{size_download}\n' \
  'https://$TARGET/?q=%27%20OR%201%3D1--'

# 2. Read the block-page BODY for leaks (the finding surface):
#    contact addresses / mailto / URLs:
grep -oiE '([a-z0-9._%+-]+@[a-z0-9.-]+|mailto:|https?://[a-z0-9.-]+)' "perim09-block-$TS.txt" | sort -u
#    rule/transaction ids and internal detail:
grep -iE 'rule|ray-id|correlation|transaction|support|contact|internal|backend|server|stack|exception|nginx|apache|iis|cloudflare|akamai|imperva|f5' \
  "perim09-block-$TS.txt" | head -30

# 3. Record the block SIGNATURE (status + body fingerprint) for the engagement:
grep -iE '^(HTTP/|server:|x-)' "perim09-block-hdr-$TS.txt"
md5sum "perim09-block-$TS.txt"
```

## Expected Evidence

Timestamped raw captures `perim09-block-$TS.txt` (+ sqli variant) with
`perim09-block-hdr-$TS.txt`. WHICH LINES MATTER: every line the step-2 greps
surface — emails/URLs that are internal, rule ids, transaction/correlation
ids, stack traces, backend/WAF product banners; plus the block signature lines
(status, Server:, product headers) used to calibrate later probes.

## Pass/Fail

FINDING if the block page leaks internal detail: internal hostnames/IPs,
internal contact addresses, rule or transaction ids with stack detail, backend
server versions. PASS (negative) if the block page is a generic, detail-free
page — record its signature anyway (it calibrates every later probe: what a
"blocked" answer looks like on THIS target). TRAP: a 200/403 with the normal
app body means the probe did NOT trigger a block — that is a different record
("no WAF reaction observed"), not a leak finding; also compare the two probe
bodies: identical shell bodies are the friendly-error pattern, not a block
page.
