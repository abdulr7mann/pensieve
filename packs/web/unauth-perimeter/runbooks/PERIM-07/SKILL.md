---
name: PERIM-07 — robots.txt origin/path disclosure
item: PERIM-07
description: Body-verified robots.txt parse for Disallow paths, Sitemap and absolute-URL origin/host disclosure — recorded for recon, never probed out of scope.
agents: [pensieve-tester, pensieve-reconner]
pack: web/unauth-perimeter
---

## Tools

curl

## Steps

Body-over-status: status codes lie — most stacks 200 ANY unknown path, so a
200 for /robots.txt proves nothing. Verify the BODY is actually a robots file
(User-agent/Disallow directives) before parsing anything.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. Fetch + BODY-verify it is a robots file (the friendly-error trap):
curl -sk -x "$PROXY" -o "perim07-robots-$TS.txt" -w 'robots status=%{http_code} size=%{size_download}\n' \
  "https://$TARGET/robots.txt"
grep -icE '^(user-agent|disallow|allow|sitemap|crawl-delay):' "perim07-robots-$TS.txt"

# 2. Parse the directives — Disallow paths are hidden-surface intel:
grep -iE '^(disallow|allow|crawl-delay):' "perim07-robots-$TS.txt"

# 3. Origin/host disclosure — every absolute URL (Sitemap lines especially):
grep -oiE 'https?://[a-z0-9.-]+' "perim07-robots-$TS.txt" | sort -u | tee "perim07-origins-$TS.txt"

# 4. Cross-check each disclosed host against engagement scope:
#   in-scope  -> add to the recon target list
#   out-of-scope -> RECORD ONLY (see below) — do NOT probe
```

## Expected Evidence

Timestamped raw capture `perim07-robots-$TS.txt` plus
`perim07-origins-$TS.txt`. WHICH LINES MATTER: the count of directive lines
(step 1 — 0 directives means the 200 was the friendly-error trap and the item
is a NEGATIVE), every `Disallow:` line (hidden paths), and every line of
`perim07-origins-$TS.txt` (disclosed origins/hosts).

## Pass/Fail

This item is RECORD-first (recon feed), not usually a standalone finding.
Finding material arises when robots discloses origins/hosts NOT in the client's
own inventory (feeds the inventory-management item) or hidden admin paths.
NEGATIVE if 404/403, or a 200 body with zero robots directives — that body is
the friendly-error/SPA-shell trap again; keep it as proof of the negative.
HARD RULE: never probe a disclosed origin that is out of engagement scope —
record it in the RUN-LOG/recon notes and surface it to the operator for a
scope decision.
