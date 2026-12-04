# Engagement learnings — candidate pool

_appended by pensieve-sdk pack.learn; promoted into the checklist by the pack author (ADR-022)_

- L-001 [promoted] (2026-09-30) White-box: verify whether a token/JWT verify path accepts any correctly-signed token and skips caller-binding checks (IPHash / source-IP / User-Agent) when the claim is absent or the request omits it — forge a token with a known/plaintext secret and confirm acceptance with no binding. Source: captcha-bound-tokens-20260929 (F-001, verified).
- L-002 [promoted] (2026-09-30) White-box: locate the token-signing secret in source (env / config / literal) and confirm it is NOT rotated, hashed, KMS-held, or loaded at runtime from a secret store — plaintext in-repo secret is a critical CWE-330 candidate. Source: captcha-bound-tokens-20260929 (F-001).