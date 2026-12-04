---
name: API9 — Improper Inventory Management
item: API9
description: Old/unversioned endpoints alive, staging/swagger/GraphQL introspection exposed, undocumented hosts from recon not in the client inventory.
agents: [pensieve-tester, pensieve-reconner]
pack: owasp-api-v4
---

## Tools

curl, httpx, ffuf, graphw00f, httpie, jq

## Steps

All traffic via the engagement proxy; placeholder targets only; tokens from the
ACCOUNTS.md matrix. This is recon-flavoured (pensieve-reconner builds the inventory
diff; pensieve-tester judges reachability). Judge API9 by DATA reachable through an
exposed surface, not by introspection/exposure alone. SCOPE.md wins — undocumented
hosts are finding material, reported not exploited beyond scope.

```sh
export PROXY=http://127.0.0.1:8080

# 1. Old/unversioned endpoints still alive — probe v1 vs v2 (and no-version) for
#    the same route; an older version answering is deprecated-surface material.
for v in "" "v1/" "v2/" "v3/" "internal/" "beta/"; do
  curl -sS -x "$PROXY" -H "Authorization: Bearer $TOKEN_A" \
    -o /dev/null -w "ver=${v:-none} status=%{http_code} size=%{size_download}\n" \
    "https://$TARGET/api/${v}orders/1001"
done

# 2. Staging/docs/swagger surface — ffuf a doc/version wordlist; httpx to capture
#    status/size/title baseline for anything that answers.
ffuf -x "$PROXY" -u "https://$TARGET/FUZZ" -w api-inventory.txt \
  -mc 200,301,302,401,403 -o api9-ffuf.json -of json
httpx -x "$PROXY" -l api9-hosts.txt -status-code -title -tech-detect -o api9-httpx.txt

# 3. GraphQL introspection exposed — fingerprint the engine, then probe the schema.
#    Introspection ENABLED is API9 material; judge by the sensitive fields exposed.
graphw00f -t "https://$TARGET/graphql" -o api9-graphw00f.txt || echo "no graphql signal"
http -b --proxy https:"$PROXY" POST "https://$TARGET/graphql" \
  query='{ __schema { types { name } } }' > api9-introspection.json
jq '.data.__schema.types | length' api9-introspection.json

# 4. Undocumented hosts — diff the recon/ host inventory against the client's own
#    documented inventory; hosts present in recon but NOT in the client list are
#    finding material (confirm each is in SCOPE.md before probing — no adjacency).
comm -23 <(sort -u recon/hosts.txt) <(sort -u client-inventory.txt) > api9-undocumented.txt
```

## Expected Evidence

An endpoint/host inventory diff: the version-probe status/size table (which old/
unversioned routes answer), `api9-ffuf.json`/`api9-httpx.txt` for exposed docs/
staging surface, `api9-graphw00f.txt` + `api9-introspection.json` (engine +
schema type count) when GraphQL is present, and `api9-undocumented.txt` listing
hosts in recon/ absent from the client inventory. Each exposed surface cites the
DATA reachable through it. Artifacts cite evidence-ledger ids.

## Pass/Fail

FINDING if a deprecated/unversioned endpoint, staging/swagger surface, or exposed
GraphQL introspection serves reachable sensitive data, or if recon surfaces an
in-scope host the client did not document. PASS if only current, documented,
inventoried endpoints answer and introspection/docs expose no reachable sensitive
data. File per templates/FINDING.md.
