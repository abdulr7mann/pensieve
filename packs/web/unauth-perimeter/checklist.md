# Unauth Perimeter First-Pass — engagement checklist

The deterministic ~10-request unauthenticated sweep that starts every web
assessment. Run items individually via `/pensieve-quick --item <ID>
<in-scope-target>` — the resolved runbook is the plan. **Body verification is
mandatory on every probe: status codes lie — fetch and inspect the body.** A
200 with a friendly-error body is a NEGATIVE, not a finding.

| ID | Category | Status | Finding |
|----|----------|--------|---------|
| PERIM-01 | Security headers + CSP parse (fusion, HSTS, XFO, nosniff) | | |
| PERIM-02 | Cookie flags on every Set-Cookie | | |
| PERIM-03 | CORS reflection with foreign Origin | | |
| PERIM-04 | TLS floor (SECLEVEL=0 offers + controls) | | |
| PERIM-05 | Docs/debug probes, body-verified | | |
| PERIM-06 | Verb tampering + TRACE echo | | |
| PERIM-07 | robots.txt origin/path disclosure | | |
| PERIM-08 | sitemap.xml entry + internal-parameter inventory | | |
| PERIM-09 | WAF block-page body leaks | | |
| PERIM-10 | Header consistency (XFO vs frame-ancestors) + cache discipline | | |

## PERIM-01 — Security headers + CSP directive parse

- test: curl -skI header snapshot of the root AND one deep app route; read the header lines from the capture, never infer from a green status
- test: parse CSP into one directive per line; flag malformed-directive fusion (a stray quote gluing tokens, e.g. img-src'/connect-src fused) — the policy silently stops meaning what it says
- test: HSTS present with a real max-age, X-Frame-Options, X-Content-Type-Options: nosniff — each judged by its line in the body of the capture

## PERIM-02 — Cookie flags on every Set-Cookie

- test: capture Set-Cookie on every hop of the unauth journey (root, login page, login POST reply) — cookies ride redirects and 30x replies, and any status can carry them
- test: every session-bearing cookie carries Secure, HttpOnly, SameSite — the flag lines in the capture are the evidence, the response body/status is not

## PERIM-03 — CORS reflection with foreign Origin

- test: GET + OPTIONS preflight with Origin: https://evil.example; a suffix-confusable origin (target host as subdomain of evil.example) catches substring allow-lists
- test: judged ONLY on the Access-Control-* header lines of the fetched response, body-over-status — a 200 preflight with no ACAO is blocked, a 403 with an ACAO echo is reflected; the status lies

## PERIM-04 — TLS floor (SECLEVEL=0 offers + controls)

- test: control FIRST — forced modern protocol must negotiate; a failing control voids every weak offer result below (false-positive guard)
- test: openssl s_client offers at TLS1.0/1.1/2 with -cipher 'DEFAULT@SECLEVEL=0' (WHY: OpenSSL 3 clients refuse weak suites locally, before the server answers — without it the probe measures our client, not the target: false-negative risk)
- test: read the negotiated `New,` protocol/cipher lines in the body of the capture, not the exit code; a TLS-floor finding validated later must carry forced-protocol: and control-cipher: markers (21-01 controls)

## PERIM-05 — Docs/debug probes, body-verified

- test: /swagger.json /openapi.json /api-docs /WEB-INF/web.xml /.git/HEAD — every 200 is BODY-verified against the artifact's real shape (openapi/swagger keys + paths object, web-app XML, `ref: refs/` line)
- test: the endemic false-positive trap: 200 with a friendly-error or SPA-catch-all body is a NEGATIVE — never file docs/debug exposure on status alone

## PERIM-06 — Verb tampering + TRACE echo

- test: PUT/DELETE/PATCH on a known unauth route — a 200/204 is NOT state change until the body/state diff proves it (re-GET and diff before/after)
- test: TRACE echo check — finding only when the response body echoes the request line/headers; a 405 with an echoing body still counts, a bare 200 does not

## PERIM-07 — robots.txt origin/path disclosure

- test: body-verify it is a robots file (User-agent/Disallow lines) — a 200 HTML error page is not a robots.txt
- test: parse Disallow paths + Sitemap/absolute URLs for origin and host disclosure — RECORD for recon; never probe out-of-scope origins

## PERIM-08 — sitemap.xml entry + internal-parameter inventory

- test: body-verify real sitemap XML (<loc> entries present) before counting — the friendly-error 200 body is a negative
- test: count entries and inventory internal-ID-class URL parameters (p_l_id-style portlet/session ids, record ids) — they feed the IDOR/API lanes

## PERIM-09 — WAF block-page body leaks

- test: trigger one block with a malicious-looking-but-harmless probe; then READ the block-page body — the page itself is the finding surface
- test: leak material is in the body lines: internal hostnames/IPs, contact addresses, rule/transaction ids, stack traces, backend banners — a bare 403 status is just "blocked", not a finding

## PERIM-10 — Header consistency (XFO vs frame-ancestors) + cache discipline

- test: X-Frame-Options vs CSP frame-ancestors must not conflict (or both be absent) — read both lines from the header captures
- test: cache headers on the SENSITIVE replies (login POST response, auth replies), not just the login page GET — body-over-status: judge the Cache-Control: no-store line of the fetched POST response, never its 302 status
