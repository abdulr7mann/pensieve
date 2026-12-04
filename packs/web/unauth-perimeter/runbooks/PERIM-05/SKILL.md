---
name: PERIM-05 — Docs/debug probes, body-verified
item: PERIM-05
description: swagger/openapi/api-docs/WEB-INF/web.xml/.git HEAD probes where every 200 is body-verified — 200 with a friendly-error body is a NEGATIVE.
agents: [pensieve-tester]
pack: web/unauth-perimeter
---

## Tools

curl, jq

## Steps

Body-over-status: status codes lie — fetch and inspect the body. THE ENDEMIC
FALSE-POSITIVE TRAP of this item: SPA/router catch-alls answer **200 with a
friendly-error body** (`{"error":"not found"}`, the app's index.html) for ANY
path. A 200 here is a NEGATIVE until the body proves the artifact's real
shape. Never file docs/debug exposure on status alone.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. Fetch the probe set — body saved per path:
for p in swagger.json openapi.json api-docs WEB-INF/web.xml .git/HEAD; do
  out="perim05-$(echo "$p" | tr '/.' '__')-$TS.txt"
  curl -sk -x "$PROXY" -o "$out" -w "$p status=%{http_code} size=%{size_download}\n" \
    "https://$TARGET/$p"
done

# 2. BODY VERIFICATION per artifact — the shape, not the status:
# openapi/swagger must be a real document: version key + a populated paths object
jq -e '(.openapi or .swagger) and (.paths | length > 0)' perim05_openapi*"$TS".txt 2>/dev/null \
  || jq -e '(.openapi or .swagger) and (.paths | length > 0)' perim05_swagger*"$TS".txt 2>/dev/null \
  || echo 'NO real openapi/swagger body'
# api-docs must render a docs UI or listing, not the SPA shell
grep -ciE 'swagger-ui|redoc|api-doc|<title>.*api' perim05_api_docs*"$TS".txt
# web.xml must be servlet XML
grep -cm1 '<web-app' perim05_WEB_INF_web_xml*"$TS".txt
# .git/HEAD must literally be a ref pointer
grep -m1 'ref: refs/' perim05__git_HEAD*"$TS".txt

# 3. The one-liner discriminator for the friendly-error trap (any probe):
#   head -c 200 <capture>  — JSON error / HTML shell => NEGATIVE
head -c 200 perim05_*"$TS".txt
```

## Expected Evidence

Timestamped raw captures `perim05_<path>-$TS.txt` (one per probe) + the
status/size table from step 1. WHICH LINES MATTER: for openapi/swagger, the
`"openapi"`/`"swagger"` key line and ≥1 entry under `"paths"` (jq pass = body
proof); for api-docs, the swagger-ui/redoc marker line; for web.xml, the
`<web-app` line; for .git/HEAD, the `ref: refs/heads/...` line.

## Pass/Fail

FINDING only when the BODY proves the artifact: a real OpenAPI document with
paths, a docs UI that lists endpoints, servlet XML, or a git HEAD ref (then
`.git/config`, `/index` follow up in the same lane). PASS (negative) when each
probe returns 404/403, OR 200 whose body is a friendly-error/SPA shell — the
trap — with the head-of-body recorded as proof of the negative. Any finding
later validated as disclosure (CWE 200/209) must quote the actual body in a
fenced ```body-quote block per the 21-01 controls — the status alone proves
nothing there either.
