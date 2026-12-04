# Accounts — {{ENGAGEMENT_ID}}

Identity ledger (ADR-010). Every credential used in testing lives here.
Secrets themselves are referenced, never pasted (vault reference or env name).

| Account | Role | Tenant | MFA delivery channel | MFA code lifetime | MFA lockout policy | Source | Created by | Status | Notes |
|---------|------|--------|----------------------|-------------------|--------------------|--------|------------|--------|-------|
| | user / admin / api | | sms / ivr / email / authenticator / none | e.g. 60s | e.g. 3 fails / 15min | provided / self-provisioned | | active / disabled | |

The MFA columns drive the OTP economy (reference/otp-relay.md): the code
lifetime bounds how much of an OTP flow must be pre-chained before any code
is requested, and the lockout policy bounds how many failed submits the
account tolerates across the WHOLE engagement — budget every consumed code
and every failed attempt against them. MFA enforcement is per-account: the
per-account MFA runbook (V2-AUTH-MFA in web/asvs-l2) walks every row of
this table and records which accounts enforce step-up.

## Account matrix (derived by the planner)

| Objective | Needs | Satisfied by |
|-----------|-------|--------------|
| BOLA/IDOR | 2 same-role users + 1 cross-tenant victim | |
| AuthZ matrix | user + admin | |
| Unauthenticated baseline | none (no session) | n/a |
| Per-account MFA (V2-AUTH-MFA) | every account row above | |

## Email catch-point

_self-provisioned accounts need a mailbox the tester controls (e.g. mailpit
pattern); recorded here with the capture location_

## Cleanup

_all self-provisioned accounts are disabled/deleted at engagement end and
the cleanup is noted in the report appendix_
