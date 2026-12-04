# Engagement learnings — candidate pool

_appended by pensieve-sdk pack.learn; promoted into the checklist by the pack author (ADR-022)_

- L-001 [candidate] (2026-09-27, edge-origin-probe-20260924) Enumerate direct-origin ports bypassing the edge: nmap -p- against the origin IP (not just 80/443); app servers often answer directly (F-001 pattern, 20260924).
- L-002 [candidate] (2026-09-27, edge-origin-probe-20260924) Probe unauthenticated health/version routes (/health, /ready, /status, /metrics, version) and diff against authenticated responses — disclosure primitives.

## Row-title audit (2026-12-03, 36-01 TD-04)

Every row's Title was checked against the official OWASP WSTG v4.2 catalog (the v4.2
category test listings under document/4-Web_Application_Security_Testing at the v4.2
tag of OWASP/wstg). All 33 rows carried paraphrased or substance-mismatched titles;
each row now carries the official v4.2 title for its ID — titles only, NO id changes,
NO renumbering. Beyond WSTG-INFO-02 (the full-lab flag: "Fingerprint web
server/framework" -> "Fingerprint Web Server", framework fingerprinting is INFO-08),
the substantive mismatches were:

- WSTG-INFO-05 "Enumerate leaked content (robots, sitemaps, comments)" ->
  "Review Webpage Content for Information Leakage" (robots/sitemaps are webserver
  metafiles, INFO-03).
- WSTG-CONF-11 "CSP and security headers" -> "Test Cloud Storage" (v4.2 CONF has no
  CSP test; the id maps to Cloud Storage).
- WSTG-CONF-08 "Cross-domain policies (CORS, crossdomain.xml)" -> "Test RIA Cross
  Domain Policy" (CORS is CLNT-07).
- WSTG-ATHN-06 "Remember-me / session token weaknesses" -> "Testing for Browser
  Cache Weaknesses" (remember-me is ATHN-05).
- WSTG-ATHZ-02/WSTG-ATHZ-04 were substance-swapped: the IDOR row is ATHZ-04
  "Testing for Insecure Direct Object References" and ATHZ-02 is "Testing for
  Bypassing Authorization Schema"; the IDOR execution-detail section moved with its
  substance (header WSTG-ATHZ-02 -> WSTG-ATHZ-04 — parseChecklist headings enrich
  their row and override its title, so the heading had to follow the row it
  describes; no table-row id changed).
- WSTG-SESS-04 "Session fixation" -> "Testing for Exposed Session Variables"
  (fixation is SESS-03).
- WSTG-INPV-15 "HTTP parameter pollution" -> "Testing for HTTP Splitting Smuggling"
  (HPP is INPV-04); WSTG-INPV-17 "File upload (type, content, path, size)" ->
  "Testing for Host Header Injection" (file upload lives in BUSL-08/09).
- WSTG-ATHN-09 "Password reset poisoning / token flaws" -> "Testing for Weak
  Password Change or Reset Functionalities" (the 4.4.9 substance, official wording).

Operational hints that lived in row-title parentheses (sqlmap options, cookie-flag
names, verb-tamper lists) were dropped per the titles-only rule; the sqlmap guidance
survives in the WSTG-INPV-05 execution detail below.

- L-003 [candidate] (2026-12-04, external-release-test-20261204) Edge-rate-limited targets: recovery-probe-first on every unit, single-digit request budgets, >=2s spacing — a 157-request sweep earned a 1h+ persistent block
- L-004 [candidate] (2026-12-04, external-release-test-20261204) Byte-identity baseline-vs-probe comparison as the standard negative technique: response invariance across parameter values proves no sink without output scanning
- L-005 [candidate] (2026-12-04, external-release-test-20261204) Feature-disabled routes still run server actions: POST-liveness check verifies the feature flag fails closed (unroute or 404 the action, not just the page)