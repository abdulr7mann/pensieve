---
name: PERIM-01 — Security headers + CSP directive parse
item: PERIM-01
description: Unauth header snapshot (HSTS, XFO, nosniff) with a line-by-line CSP parse that catches malformed-directive fusion from stray quotes.
agents: [pensieve-tester]
pack: web/unauth-perimeter
---

## Tools

curl

## Steps

Body-over-status: status codes lie — the header LINES of the saved capture are
the evidence; a green status never implies protective headers. Snapshot at
least two routes: the CDN edge at `/` and one deep app route often differ.
PLACEHOLDER trap: `$TARGET` only, bound by the --item lane to an in-scope asset.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. Header snapshots — HEAD for the map, then GET (some stacks answer HEAD
#    with different headers; the GET capture is authoritative).
curl -skI -x "$PROXY" -D "perim01-head-$TS.txt" -o /dev/null "https://$TARGET/"
curl -sk  -x "$PROXY" -D "perim01-get-$TS.txt"  -o /dev/null \
  "https://$TARGET/<deep-app-route>"

# 2. The lines that matter:
grep -iE '^(strict-transport-security|x-frame-options|x-content-type-options|content-security-policy|referrer-policy):' "perim01-get-$TS.txt"

# 3. CSP parse — one directive per line (semicolon split):
grep -i '^content-security-policy:' "perim01-get-$TS.txt" \
  | cut -d' ' -f2- | tr ';' '\n' | sed 's/^ *//' | tee "perim01-csp-$TS.txt"

# 4. MALFORMED-DIRECTIVE FUSION — a stray quote glues tokens/directives
#    together (e.g. `img-src'/connect-src` or `default-src'none';script-src`
#    fused): the policy silently stops meaning what it says and browsers may
#    drop it wholesale. Flag any quote immediately followed by a directive
#    name/token, any `'/` or `/'` glue, or two directive names with no space:
grep -nE "[a-z]'[a-z-]|[a-z-]'|'-src|[a-z]+-src[a-z-]*src" "perim01-csp-$TS.txt"
```

## Expected Evidence

Timestamped raw captures `perim01-get-$TS.txt` (+ head/deep-route variants).
WHICH LINES MATTER: the `strict-transport-security:` line (the max-age value),
the `x-frame-options:` line, the `x-content-type-options:` line, and EVERY line
of `perim01-csp-$TS.txt` — fusion hits are cited by that file's line numbers.

## Pass/Fail

FINDING if: HSTS absent (on an HTTPS origin) or max-age < 15552000; both XFO and
CSP frame-ancestors absent (cross-check PERIM-10); nosniff absent; CSP absent;
or any directive-fusion hit in `perim01-csp-$TS.txt`. PASS if all protective
lines are present on the deep-route capture and the CSP parses clean.
FALSE-POSITIVE TRAP: clean headers on `/` prove only the edge — the deep app
route is the authoritative capture; and HEAD/GET disagreement is itself worth
recording. Cite capture filenames + line numbers in any finding.
