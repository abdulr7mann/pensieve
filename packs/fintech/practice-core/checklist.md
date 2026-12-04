# Fintech Practice Core — Checklist

Status: `-` untested · `~` in progress · `x` tested-clean · `F-NNN` finding

| ID | Test | Status | Notes |
|----|------|--------|-------|
| FIN-OTP-01 | OTP brute-force: no rate limit / lockout on verify | - | |
| FIN-OTP-02 | OTP predictability: sequential, short, time-window reuse | - | |
| FIN-OTP-03 | OTP bypass: response manipulation, empty/null OTP, type juggling | - | |
| FIN-OTP-04 | OTP enumeration via differential responses/timing | - | |
| FIN-TXN-01 | Amount tampering: negative, zero, overflow, currency confusion | - | |
| FIN-TXN-02 | Beneficiary tampering: BOLA on accounts/cards/wallets | - | |
| FIN-TXN-03 | Race condition: double-spend / limit bypass via parallel requests | - | |
| FIN-TXN-04 | Idempotency-key reuse/replay across transactions | - | |
| FIN-TXN-05 | Balance/limit checks enforced server-side (not client) | - | |
| FIN-AUTH-01 | Password reset token: entropy, expiry, single-use, host injection | - | |
| FIN-AUTH-02 | Session: fixation, no rotation on auth/priv change, concurrent rules | - | |
| FIN-AUTH-03 | Step-up auth missing on sensitive ops (payout, beneficiary add) | - | |
| FIN-FRAUD-01 | Velocity rules absent: card testing, credential stuffing tolerance | - | |
| FIN-FRAUD-02 | Anti-fraud signals client-controlled (device id, geo header spoof) | - | |
| FIN-API-01 | Mass assignment on KYC/profile fields (role, limits, verified) | - | |
| FIN-API-02 | Webhook signature: missing/weak/replayable on payment callbacks | - | |

## Per-item guidance

- FIN-TXN-03: ≥20 parallel identical requests; check balance invariant after.
- FIN-TXN-04: replay same idempotency key with DIFFERENT payload; must reject.
- FIN-OTP-03: try `"000000"`, `null`, `true`, array, float — type confusion.
- FIN-API-02: unsigned/mis-signed webhook must be rejected; replay valid one twice.

## Engagement learnings

- test: Fintech captcha lane: treat captcha/OTP tokens as a money-flow control — verify the token is bound to the originating session/IP, has a short TTL, and cannot be replayed or forged from a leaked signing key. Source: captcha-bound-tokens-20260929 (F-001).
