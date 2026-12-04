# White-box Code Audit Core — Checklist

Source lives in `.pentest/source/` (ingested at scope time, ADR-012).
Status: `-` untested · `~` in progress · `x` tested-clean · `F-NNN` finding

| ID | Audit item | Status | Notes |
|----|-----------|--------|-------|
| AUD-INJ-01 | Injection sinks: SQL/NoSQL/cmd/LDAP built from input (semgrep taint rules) | - | |
| AUD-INJ-02 | Template rendering: SSTI-prone patterns, autoescape disabled | - | |
| AUD-AUTH-01 | AuthN: custom crypto, weak hashing (md5/sha1 on passwords), timing-unsafe compares | - | |
| AUD-AUTH-02 | AuthZ decorators/middleware: coverage gaps (routes WITHOUT checks) | - | |
| AUD-OBJ-01 | Object access: queries by user-controlled id without ownership predicate (BOLA patterns) | - | |
| AUD-SEC-01 | Secrets: hardcoded keys/tokens/connection strings (semgrep secrets rules) | - | |
| AUD-CRY-01 | Crypto: ECB, static IVs, weak RNG for security tokens, custom JWT verify | - | |
| AUD-DES-01 | Deserialization: pickle/yaml.load/Java readObject/.NET BinaryFormatter | - | |
| AUD-FILE-01 | Path handling: traversal-prone joins on user input; upload validation gaps | - | |
| AUD-SSRF-01 | Outbound requests built from user-controlled URLs (SSRF patterns) | - | |
| AUD-RACE-01 | Check-then-act on balances/limits without transactions/locks (fintech) | - | |
| AUD-LOG-01 | Sensitive data in logs; error handlers leaking internals | - | |

## Protocol (pensieve-code-auditor)

1. Run semgrep (auto-config + pack rules) inside toolbox over .pentest/source/;
   store raw output as evidence (SARIF preferred — feeds the M1 ingest lane).
2. Triage candidates: assume every mitigation ABSENT until the code proves it
   (gsd-security-auditor stance). Framework defaults are not evidence.
3. Confirm reachability: a finding needs a call path from an exposed entry
   point — dead code is a note, not a finding.
4. File draft findings with file:line evidence refs. Verdicts:
   - running target exists → dynamic replay (validated)
   - no runtime → independent code-path re-review by a fresh agent (validated-static)

## Engagement learnings

- test: White-box: verify whether a token/JWT verify path accepts any correctly-signed token and skips caller-binding checks (IPHash / source-IP / User-Agent) when the claim is absent or the request omits it — forge a token with a known/plaintext secret and confirm acceptance with no binding. Source: captcha-bound-tokens-20260929 (F-001, verified).
- test: White-box: locate the token-signing secret in source (env / config / literal) and confirm it is NOT rotated, hashed, KMS-held, or loaded at runtime from a secret store — plaintext in-repo secret is a critical CWE-330 candidate. Source: captcha-bound-tokens-20260929 (F-001).
