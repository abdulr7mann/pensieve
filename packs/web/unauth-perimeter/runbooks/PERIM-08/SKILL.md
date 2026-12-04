---
name: PERIM-08 — sitemap.xml entry + internal-parameter inventory
item: PERIM-08
description: Body-verified sitemap parse — entry count and an inventory of internal-ID-class URL parameters that feed the IDOR/API lanes.
agents: [pensieve-tester, pensieve-reconner]
pack: web/unauth-perimeter
---

## Tools

curl

## Steps

Body-over-status: status codes lie — verify the BODY is sitemap XML (`<loc>`
entries) before counting anything; a 200 serving the SPA shell or a
friendly-error body is the endemic negative.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. Fetch + BODY-verify real sitemap XML:
curl -sk -x "$PROXY" -o "perim08-sitemap-$TS.txt" -w 'sitemap status=%{http_code} size=%{size_download}\n' \
  "https://$TARGET/sitemap.xml"
grep -c '<loc>' "perim08-sitemap-$TS.txt"

# 2. URL extraction + entry count:
grep -oE '<loc>[^<]+' "perim08-sitemap-$TS.txt" | sed 's/<loc>//' \
  | sort -u | tee "perim08-urls-$TS.txt"
wc -l "perim08-urls-$TS.txt"

# 3. Internal-parameter inventory — internal-ID-class parameters (p_l_id-style
#    portlet/session ids, record ids, internal numeric params) leak the app's
#    object-reference scheme and feed the IDOR/API lanes:
grep -oE '[?&][a-z_0-9]+=[^&<]+' "perim08-urls-$TS.txt" | sort | uniq -c | sort -rn \
  | tee "perim08-params-$TS.txt"

# 4. Flag entries pointing at non-public-looking surfaces (admin/internal paths):
grep -iE '(admin|internal|staging|test|backend|manager)' "perim08-urls-$TS.txt"
```

## Expected Evidence

Timestamped raw capture `perim08-sitemap-$TS.txt` plus `perim08-urls-$TS.txt`
and `perim08-params-$TS.txt`. WHICH LINES MATTER: the `<loc>` count line
(step 1 — 0 means the negative trap fired), the total in `wc -l`, and every
row of the parameter frequency table (the internal-ID inventory).

## Pass/Fail

RECORD-first: a verified sitemap yields the entry count + parameter inventory
for the recon notes and the IDOR/API lanes. Finding material if it leaks
internal/admin URLs, or internal-ID-class parameters that enumerate private
objects (p_l_id-class params on public URLs are exactly that signal).
NEGATIVE if 404/403, or 200 with zero `<loc>` entries — keep the head of that
body as proof of the negative (the friendly-error trap).
