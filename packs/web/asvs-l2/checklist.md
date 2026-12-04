# ASVS Level 2 — Verification Checklist

Status: `-` untested · `~` in progress · `x` tested-clean · `F-NNN` finding
(ASVS 4.x category ids kept for traceability; L2 = most apps with sensitive data.)

| ID | Area | Status | Notes |
|----|------|--------|-------|
| V2-AUTH-01 | Credential controls: throttling, breach-corpus denial, no default creds | - | |
| V2-AUTH-02 | MFA/step-up on sensitive functions | - | |
| V2-AUTH-LIVE | Login-path liveness gate: assert the genuine auth-stage marker before ANY auth-surface conclusion | - | |
| V2-AUTH-RATE | Real-path rate limiting: nonexistent-user burst on the genuine crypto path, distinct statuses + timing | - | |
| V2-AUTH-ENUM | User-enumeration differential: existing vs nonexistent response BYTES at the same stage | - | |
| V2-AUTH-MFA | Per-account MFA enforcement: test every ACCOUNTS row; single-account verdicts generalize wrongly | - | |
| V3-SESS-01 | Session tokens: CSPRNG entropy, rotation on login/priv-change, idle+absolute timeout | - | |
| V3-SESS-02 | Logout invalidates server-side; back-button/cache tests | - | |
| V4-ACCL-01 | Access control server-side on every function+data ref (IDOR/BOLA sweep) | - | |
| V4-ACCL-02 | Privilege escalation: vertical (user→admin) and horizontal (user→user, tenant→tenant) | - | |
| V5-VALI-01 | Input validation: server-side, allowlist; type/format/length per field | - | |
| V5-VALI-02 | Injection sweep: SQLi, NoSQLi, OS cmd, LDAP, template (SSTI), XSS (reflected/stored/DOM) | - | |
| V7-ERRL-01 | Error handling: no stack traces/secrets; consistent responses (no oracle) | - | |
| V8-DATA-01 | Sensitive data at rest: classification respected, no secrets in client code/logs | - | |
| V9-COMM-01 | Transport: TLS1.2+, HSTS, no sensitive data in URL | - | |
| V10-MALI-01 | File upload: type/content validation, storage outside webroot, AV/quarantine | - | |
| V12-FILE-01 | Path traversal/LFI/RFI on file params and download endpoints | - | |
| V13-API-01 | API: schema enforcement, content-type checks, rate limits, versioning exposure | - | |
| V14-CONF-01 | Config: headers (CSP/XFO/XCTO/Referrer-Policy), debug off, default pages removed | - | |

## Per-item guidance

- AUTH LANE RULE (V2-AUTH-LIVE..MFA): liveness first — before ANY auth-surface
  conclusion, assert the request produced a genuine auth-stage marker (the
  app's real error code / stage transition in the body). A naive POST without
  the client crypto is SILENTLY IGNORED by crypto-gated logins (the page just
  re-renders) — such a run proves nothing, and a negative naive-POST burst is
  INVALID evidence. Rate-limit and enumeration verdicts are only valid on a
  path proven LIVE.
- V2-AUTH-RATE: never a real account in the burst; single-attempt-then-stop
  when touching real credentials; obey PROJECT.md intensity.
- V2-AUTH-ENUM: the oracle is reported only with a body-quoted differential —
  response bytes, not status codes.
- V2-AUTH-MFA: MFA enforcement differs per account/role — test each row of the
  ACCOUNTS.md matrix (MFA columns) and record which accounts enforce.
- V4-ACCL-01: enumerate object ids from recon; replay cross-account (needs the account matrix, ADR-010).
- V5-VALI-02: sqlmap only with plan approval + non-destructive flags; SSTI probe with arithmetic payloads first.
- V13-API-01: diff OpenAPI vs observed endpoints; undocumented = finding candidate (CWE-1059-class).

## Engagement learnings

- test: V3-SESS-01: confirm session/token tokens carry caller-binding (IPHash / session) and are rejected when the binding claim is absent or mismatches; a missing binding that is silently skipped is a defect. Source: captcha-bound-tokens-20260929 (F-001).
- test: V8-DATA-01: confirm signing secrets are not stored as plaintext in source code, logs, or client bundles; verify rotation + external secret store. Source: captcha-bound-tokens-20260929 (F-001).
