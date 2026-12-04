---
name: API8 — Security Misconfiguration
item: API8
description: Verbose errors/debug endpoints/default creds, permissive CORS, missing security headers, GraphQL engine exposure, and fail-open auth.
agents: [pensieve-tester, pensieve-reconner]
pack: owasp-api-v4
---

## Tools

curl, httpx, nuclei, graphw00f, jq

## Steps

All traffic via the engagement proxy; placeholder targets only; tokens from the
ACCOUNTS.md matrix. The recon-flavoured part (step 4, GraphQL engine fingerprint)
is for pensieve-reconner when a GraphQL signal appears; the rest is pensieve-tester.

```sh
export PROXY=http://127.0.0.1:8080

# 1. Verbose errors / stack traces / debug endpoints — malformed input and common
#    debug paths; look for stack traces, framework banners, env dumps.
curl -sS -x "$PROXY" -H "Authorization: Bearer $TOKEN_A" \
  -o api8-err.json -w 'err status=%{http_code}\n' \
  "https://$TARGET/api/items?id[]=break"
for p in /debug /actuator/env /.env /server-status /api/__debug; do
  curl -sS -x "$PROXY" -o /dev/null -w "$p status=%{http_code}\n" "https://$TARGET$p"
done

# 2. CORS — reflected origin + wildcard-with-credentials.
curl -sS -x "$PROXY" -D - -o /dev/null \
  -H "Origin: https://example.com" "https://$TARGET/api/me" \
  | grep -i '^access-control-'

# 3. Missing security headers + TLS/config drift — httpx header + tech snapshot,
#    plus a nuclei misconfig sweep (intensity-capped tags only).
httpx -x "$PROXY" -u "https://$TARGET" -title -tech-detect -status-code -include-response \
  -o api8-httpx.txt
nuclei -proxy "$PROXY" -u "https://$TARGET" -tags misconfig,exposure -severity medium,high \
  -o api8-nuclei.txt

# 4. RECON (pensieve-reconner) — GraphQL engine fingerprint when /graphql signals.
#    Engine identity picks which later attacks apply; exposure alone is API8 material.
graphw00f -t "https://$TARGET/graphql" -o api8-graphw00f.txt || echo "no graphql signal"

# 5. Fail-open auth (Engagement learning, F-001) — send a validly-FORMATTED but
#    UNBOUND token, and the same request with the binding claim/header REMOVED.
#    Acceptance where it should be rejected = fail-open misconfiguration.
curl -sS -x "$PROXY" -o /dev/null -w 'unbound-token status=%{http_code}\n' \
  -H "Authorization: Bearer $TOKEN_UNBOUND" "https://$TARGET/api/me"
curl -sS -x "$PROXY" -o /dev/null -w 'binding-header-removed status=%{http_code}\n' \
  -H "Authorization: Bearer $TOKEN_A" "https://$TARGET/api/me"
```

## Expected Evidence

Saved error/debug responses (`api8-err.json`, debug-path status table), the CORS
header dump (reflected `Access-Control-Allow-Origin` + `-Allow-Credentials`),
`api8-httpx.txt` (header/TLS snapshot), `api8-nuclei.txt` (misconfig/exposure
hits), `api8-graphw00f.txt` (engine fingerprint, if any), and the fail-open
status pair from step 5. Artifacts cite evidence-ledger ids.

## Pass/Fail

FINDING if any of: stack traces/debug endpoints/default creds are exposed; CORS
reflects an arbitrary origin with credentials allowed; security headers are
missing or TLS config drifts; a GraphQL engine/introspection is exposed with
reachable sensitive data; or auth fails open on an unbound/binding-removed token
(200 where 401 is required). PASS if errors are generic, debug paths 404, CORS is
allow-listed without credentials, required headers are present, and auth rejects
unbound/binding-missing tokens (401). File per templates/FINDING.md.
