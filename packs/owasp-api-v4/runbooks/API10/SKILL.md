---
name: API10 — Unsafe Consumption of APIs
item: API10
description: Downstream/third-party data trusted without validation — webhook signatures unverified, partner API responses accepted blindly.
agents: [pensieve-tester]
pack: owasp-api-v4
---

## Tools

curl, httpie, jq

## Steps

All traffic via the engagement proxy; placeholder targets only; tokens from the
ACCOUNTS.md matrix. API10 is about what the target TRUSTS from upstream/third
parties: inbound webhooks and partner/downstream API responses it integrates
without validating. Probe the target's ingestion endpoints — do not attack the
third party.

```sh
export PROXY=http://127.0.0.1:8080

# 1. Webhook signature not verified — POST a forged webhook event with NO
#    signature header, then with a WRONG signature. Acceptance = unsafe trust.
curl -sS -x "$PROXY" -X POST -H 'Content-Type: application/json' \
  -d '{"event":"payment.succeeded","amount":1,"status":"paid"}' \
  -o /dev/null -w "no-signature status=%{http_code}\n" \
  "https://$TARGET/api/webhooks/payment"
curl -sS -x "$PROXY" -X POST -H 'Content-Type: application/json' \
  -H 'X-Signature: sha256=0000000000000000000000000000000000000000000000000000000000000000' \
  -d '{"event":"payment.succeeded","amount":1,"status":"paid"}' \
  -o /dev/null -w "wrong-signature status=%{http_code}\n" \
  "https://$TARGET/api/webhooks/payment"

# 2. Partner/downstream response trusted without validation — drive a flow that
#    consumes a third-party response (e.g. an enrichment/lookup) with malformed or
#    boundary-pushing input and check whether unvalidated upstream data flows back.
http -b --proxy https:"$PROXY" POST "https://$TARGET/api/enrich" \
  Authorization:"Bearer $TOKEN_A" \
  partner_id='../../etc/passwd' lookup='{"inject":"<script>"}' \
  | jq '.' > api10-enrich.json

# 3. Redirect/content-type trust — confirm whether the target follows an upstream
#    redirect or accepts an unexpected content-type from a downstream response it
#    integrates (observe the consumed result reflected in the target's response).
curl -sS -x "$PROXY" -H "Authorization: Bearer $TOKEN_A" \
  -o api10-consume.json -w "consume status=%{http_code} type=%{content_type}\n" \
  "https://$TARGET/api/import/from-partner?source=partner-feed"
```

## Expected Evidence

Saved request/response pairs for the forged-webhook probes (no-signature and
wrong-signature status), `api10-enrich.json` showing whether malformed/boundary
input to a downstream-consuming flow is validated or reflected, and
`api10-consume.json` with the status/content-type of a consumed partner response.
Each row states whether the target validated the upstream/third-party data.
Artifacts cite evidence-ledger ids.

## Pass/Fail

FINDING if the target accepts an unsigned or wrongly-signed webhook, or ingests
downstream/third-party data (redirects, content-types, response bodies) without
validation (malformed input reflected or acted on). PASS if webhook signatures
are verified (rejected on missing/wrong signature) and downstream data is
validated/sanitised before use. File per templates/FINDING.md.
