---
name: PERIM-10 — Header consistency (XFO vs frame-ancestors) + cache discipline
item: PERIM-10
description: X-Frame-Options vs CSP frame-ancestors consistency check and Cache-Control on the sensitive replies (login POST, auth responses).
agents: [pensieve-tester]
pack: web/unauth-perimeter
---

## Tools

curl

## Steps

Body-over-status: status codes lie — read the header LINES of the fetched
sensitive RESPONSES (the login POST reply especially; its 302 status says
nothing about its Cache-Control line). Reuses PERIM-01's captures when
available; otherwise snapshot fresh.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. Framing-consistency pair — BOTH lines from the same capture:
curl -sk -x "$PROXY" -D "perim10-page-$TS.txt" -o /dev/null "https://$TARGET/<login-or-auth-page>"
grep -iE '^(x-frame-options|content-security-policy):' "perim10-page-$TS.txt" \
  | tee "perim10-framing-$TS.txt"
# extract just the frame-ancestors directive for the comparison:
grep -i '^content-security-policy:' "perim10-page-$TS.txt" | tr ';' '\n' | grep -i 'frame-ancestors'

# 2. Cache discipline on the SENSITIVE replies — the login POST reply and an
#    auth-error reply, not just the login page GET:
curl -sk -x "$PROXY" -X POST -d 'username=probe&password=probe' \
  -D "perim10-post-$TS.txt" -o "perim10-post-body-$TS.txt" -w 'post status=%{http_code}\n' \
  "https://$TARGET/<login-route>"
curl -sk -x "$PROXY" -H 'Authorization: Bearer invalid-probe' \
  -D "perim10-auth-$TS.txt" -o /dev/null -w 'auth status=%{http_code}\n' \
  "https://$TARGET/<api-route>"
grep -iE '^(cache-control|pragma|expires):' "perim10-post-$TS.txt" "perim10-auth-$TS.txt"
```

## Expected Evidence

Timestamped raw captures `perim10-page/post/auth-$TS.txt` (+ the consolidated
`perim10-framing-$TS.txt`). WHICH LINES MATTER: the XFO line AND the
frame-ancestors directive from the SAME response (the pair, not one of them),
and the `Cache-Control:` lines of the POST and auth replies specifically —
`no-store` missing there is the finding; the GET page's line is context.

## Pass/Fail

FINDING if (a) XFO and frame-ancestors CONFLICT (e.g. `X-Frame-Options: DENY`
beside `frame-ancestors *` — the weaker one wins in mixed stacks), or BOTH are
absent; or (b) a sensitive reply (login POST, auth response bearing tokens or
PII) lacks `Cache-Control: no-store` (or equivalent) — cite that reply's
capture line. PASS if the pair is consistent (or one present and sane) and
every sensitive reply carries no-store. FALSE-POSITIVE TRAPS: judging cache
safety from the login page GET only (the POST reply is the cacheable one); and
treating an absent frame-ancestors as a conflict — absence is only a finding
when XFO is absent too (a lone XFO: DENY is fine).
