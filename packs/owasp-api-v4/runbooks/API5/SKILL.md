---
name: API5 — Broken Function Level Authorization
item: API5
description: Plain-user token reaching admin/privileged functions — verb tampering, hidden routes, role-diff matrix.
agents: [pensieve-tester]
pack: owasp-api-v4
---

## Tools

curl, ffuf, jq

## Steps

All traffic via the engagement proxy; placeholder targets only. Accounts from
the ACCOUNTS.md matrix: a plain `user` token `$TOKEN_A` and an `admin` token
`$TOKEN_ADMIN` for the role-diff baseline.

```sh
export PROXY=http://127.0.0.1:8080

# 1. Verb tampering — hit admin/function endpoints with a PLAIN USER token on
#    every verb. A privileged action succeeding = broken function-level authz.
for M in GET POST PUT DELETE; do
  curl -sS -x "$PROXY" -X "$M" -o /dev/null -w "$M admin-users status=%{http_code}\n" \
    -H "Authorization: Bearer $TOKEN_A" -H 'Content-Type: application/json' \
    -d '{}' https://$TARGET/api/admin/users
done

# 2. Hidden / unlinked routes — fuzz an admin/route wordlist (built from JS
#    bundles + docs) with the plain user token.
ffuf -x "$PROXY" -H "Authorization: Bearer $TOKEN_A" \
  -u https://$TARGET/api/FUZZ -w admin-routes.txt \
  -mc 200,201,204,301,302 -o api5-routes.json -of json

# 3. Role-diff matrix — replay the SAME route set as each identity, diff
#    statuses. A route the user can reach that behaves like the admin = finding.
for R in admin/users admin/config reports/export settings/billing; do
  u=$(curl -sS -x "$PROXY" -o /dev/null -w '%{http_code}' \
        -H "Authorization: Bearer $TOKEN_A" https://$TARGET/api/$R)
  a=$(curl -sS -x "$PROXY" -o /dev/null -w '%{http_code}' \
        -H "Authorization: Bearer $TOKEN_ADMIN" https://$TARGET/api/$R)
  echo "$R user=$u admin=$a"
done
```

## Expected Evidence

Per-verb status output for the admin endpoint, the ffuf `api5-routes.json`
hidden-route results, and the role-diff table (route × user-status ×
admin-status) from step 3. Saved request/response pairs for any route where the
user token returned a success status. Artifacts cite evidence-ledger ids.

## Pass/Fail

FINDING if the plain user token reaches any admin/privileged function (2xx on a
verb-tampered admin endpoint, a hidden admin route, or a role-diff row where
user-status matches the admin success instead of 401/403). PASS if every
admin/function route is denied (401/403) to the user token across the matrix.
File per templates/FINDING.md.
