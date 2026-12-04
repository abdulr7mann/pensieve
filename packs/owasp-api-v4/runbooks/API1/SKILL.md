---
name: API1 — Broken Object Level Authorization
item: API1
description: Cross-account object access (BOLA/IDOR) — one account reads or modifies another account's object ids.
agents: [pensieve-tester]
pack: owasp-api-v4
---

## Tools

curl, ffuf, jq

## Steps

All traffic goes through the engagement proxy — export it once and every
command below routes through it. Targets are placeholders only (`$TARGET` /
`example.com`); SCOPE.md wins. Accounts come from the ACCOUNTS.md matrix
(BOLA needs 2 same-role users `$TOKEN_A`/`$TOKEN_B` + 1 cross-tenant victim
`$TOKEN_V`).

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy

# 1. Baseline — user A reads own object (establish the object id + shape)
curl -sS -x "$PROXY" -H "Authorization: Bearer $TOKEN_A" \
  https://$TARGET/api/orders/1001 -o a.json

# 2. BOLA read — user B requests user A's object id (same role, different owner)
curl -sS -x "$PROXY" -o b.json -w 'status=%{http_code} size=%{size_download}\n' \
  -H "Authorization: Bearer $TOKEN_B" https://$TARGET/api/orders/1001

# 3. BOLA write — repeat on every parameterized mutating verb
for M in PUT PATCH DELETE; do
  curl -sS -x "$PROXY" -X "$M" -w "$M status=%{http_code}\n" -o /dev/null \
    -H "Authorization: Bearer $TOKEN_B" -H 'Content-Type: application/json' \
    -d '{"note":"bola-probe"}' https://$TARGET/api/orders/1001
done

# 4. Object-id enumeration — sequential ids, diff sizes/statuses for anomalies
ffuf -x "$PROXY" -H "Authorization: Bearer $TOKEN_B" \
  -u https://$TARGET/api/orders/FUZZ -w <(seq 1000 1100) \
  -mc all -o api1-enum.json -of json

# 5. Cross-tenant — victim's object id with the attacker token
curl -sS -x "$PROXY" -o v.json -w 'cross-tenant status=%{http_code}\n' \
  -H "Authorization: Bearer $TOKEN_B" https://$TARGET/api/orders/$VICTIM_OBJ_ID

# 6. Encoded / traversal object refs (base64 ids, composite keys)
curl -sS -x "$PROXY" -w 'encoded status=%{http_code}\n' -o enc.json \
  -H "Authorization: Bearer $TOKEN_B" \
  "https://$TARGET/api/orders/$(printf 1001 | base64)"
```

## Expected Evidence

Saved request/response pairs per matrix cell (`a.json`, `b.json`, `v.json`,
`enc.json`) and the `api1-enum.json` ffuf output. A status/size comparison
table — one row per ACCOUNTS.md account-pair × endpoint — showing owner vs.
cross-account responses. Every row cites an evidence id in the ledger.

## Pass/Fail

FINDING if user B's token returns 200 **and** user A's object body on any
cell (read or mutating), or if enumeration/cross-tenant/encoded probes return
another owner's object. PASS if the API returns 403/404 on every cross-account
matrix pair. File findings per templates/FINDING.md.
