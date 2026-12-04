# Engagement learnings — candidate pool

_appended by pensieve-sdk pack.learn; promoted into the checklist by the pack author (ADR-022)_

- L-001 [promoted] (2026-09-30) API2: test token-forger path — obtain/forge the signing key and submit a forged token to the verify/accept endpoint; confirm acceptance and measure whether binding (IP/User-Agent/session) is enforced or skipped. Source: captcha-bound-tokens-20260929 (F-001).
- L-002 [promoted] (2026-09-30) API8: check for fail-open auth — endpoints that accept a validly-formatted-but-unbound token, or skip verification when a binding claim/header is missing. Source: captcha-bound-tokens-20260929 (F-001).