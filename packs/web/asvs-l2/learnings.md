# Engagement learnings — candidate pool

_appended by pensieve-sdk pack.learn; promoted into the checklist by the pack author (ADR-022)_

- L-001 [promoted] (2026-09-30) V3-SESS-01: confirm session/token tokens carry caller-binding (IPHash / session) and are rejected when the binding claim is absent or mismatches; a missing binding that is silently skipped is a defect. Source: captcha-bound-tokens-20260929 (F-001).
- L-002 [promoted] (2026-09-30) V8-DATA-01: confirm signing secrets are not stored as plaintext in source code, logs, or client bundles; verify rotation + external secret store. Source: captcha-bound-tokens-20260929 (F-001).