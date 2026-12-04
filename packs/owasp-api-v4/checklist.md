# OWASP API Security Top 10 — engagement checklist

| ID | Category | Status | Finding |
|----|----------|--------|---------|
| API1 | Broken Object Level Authorization | | |
| API2 | Broken Authentication | | |
| API3 | Broken Object Property Level Authorization | | |
| API4 | Unrestricted Resource Consumption | | |
| API5 | Broken Function Level Authorization | | |
| API6 | Unrestricted Access to Sensitive Business Flows | | |
| API7 | Server Side Request Forgery | | |
| API8 | Security Misconfiguration | | |
| API9 | Improper Inventory Management | | |
| API10 | Unsafe Consumption of APIs | | |

## API1 — Broken Object Level Authorization

- test: with two same-role accounts (ACCOUNTS.md matrix), read/modify user A's object id with user B's token on every parameterized GET/PUT/PATCH/DELETE
- test: enumerate object ids (sequential, UUIDv1, predictable patterns) — ffuf over id ranges, compare response sizes/statuses
- test: cross-tenant access with the victim account from the matrix
- test: encoded/traversal object references (base64 ids, ../, composite keys)

## API2 — Broken Authentication

- test: login-path liveness FIRST — assert the genuine auth-stage marker (real error code / stage transition in the body) before ANY auth-surface conclusion; a naive POST without the client crypto is silently ignored, and a negative naive-POST burst is INVALID evidence
- test: credential stuffing / rate limiting on the GENUINE path — ~10 rapid logins with a nonexistent username (never a real account; single-attempt-then-stop on real credentials), distinct statuses + timing escalation (respect engagement intensity limits in PROJECT.md)
- test: user-enumeration differential — existing vs nonexistent username response BYTES at the same auth stage, not status codes; report the oracle only with a body-quoted differential
- test: per-account MFA — walk the login for EVERY ACCOUNTS.md row (MFA columns); enforcement differs per account/role and a single-account verdict generalizes wrongly
- test: JWT weaknesses — alg=none, weak secret (local wordlist), kid injection, missing expiry, token accepted after logout
- test: password reset / OTP flows — token entropy, reuse, brute-force window (fintech pack has the extended OTP lane)
- test: API key in URL / leaked keys; auth header accepted on wrong audience

## API3 — Broken Object Property Level Authorization

- test: mass assignment — add role/admin/isVerified/price fields to POST/PUT bodies
- test: excessive data exposure — responses returning fields the UI never shows (PII, internal ids, hashes)

## API4 — Unrestricted Resource Consumption

- test: missing pagination limits (?limit=100000), oversized payload acceptance
- test: rate limits absent on expensive operations (search, export, OTP send) — measure, don't DoS (intensity limits)

## API5 — Broken Function Level Authorization

- test: call admin/function endpoints with a plain user token (GET/POST/PUT/DELETE verb tampering)
- test: hidden/unlinked routes from JS bundles, docs, or ffuf route lists

## API6 — Sensitive Business Flows

- test: automation of the money-moving/limited flows (purchase, transfer, promo, vote) without velocity checks
- test: replay of one-time flows (coupons, OTP-verify, invites)

## API7 — Server Side Request Forgery

- test: URL-taking parameters (webhooks, import, avatar-from-url, preview) → internal metadata service, RFC1918, out-of-scope tripwire check FIRST
- test: blind SSRF via collaborator-style canary the engagement controls

## API8 — Security Misconfiguration

- test: verbose errors/stack traces, debug endpoints, default creds on supporting services
- test: CORS — wildcard with credentials, reflected origin
- test: missing security headers on API responses; TLS/config drift between environments

## API9 — Improper Inventory Management

- test: old/unversioned endpoints alive (v1 vs v2), staging/swagger/graphql introspection exposed
- test: undocumented hosts from recon/ not in the client's own inventory → finding material

## API10 — Unsafe Consumption of APIs

- test: downstream/third-party data trusted without validation (webhook signature checks, partner API responses)

## GraphQL lane (when an endpoint is detected — maps onto API1/3/4/5/9)

Run the reference/attack-playbooks.md graphql lane; core tests:

- test: introspection + field suggestions exposed (API9/API8) — judge by data reachable, not by introspection alone
- test: BOLA via node/global ids — relay-style `node(id:"<base64>")` queries with cross-account ids (API1)
- test: batching/alias abuse and query-depth attacks on expensive resolvers — measure within intensity limits, never DoS (API4)
- test: mutations replayed across the ACCOUNTS.md role matrix (API5); mass-assignment equivalents in mutation input objects (API3)

## Engagement learnings

- test: API2: test token-forger path — obtain/forge the signing key and submit a forged token to the verify/accept endpoint; confirm acceptance and measure whether binding (IP/User-Agent/session) is enforced or skipped. Source: captcha-bound-tokens-20260929 (F-001).
- test: API8: check for fail-open auth — endpoints that accept a validly-formatted-but-unbound token, or skip verification when a binding claim/header is missing. Source: captcha-bound-tokens-20260929 (F-001).
