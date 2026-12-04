# Engagement learnings — candidate pool

_appended by pensieve-sdk pack.learn; promoted into the checklist by the pack author (ADR-022)_

- L-001 [promoted] (2026-09-30) Fintech captcha lane: treat captcha/OTP tokens as a money-flow control — verify the token is bound to the originating session/IP, has a short TTL, and cannot be replayed or forged from a leaked signing key. Source: captcha-bound-tokens-20260929 (F-001).