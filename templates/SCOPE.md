# Scope — {{ENGAGEMENT_ID}}

This file is the enforcement source of truth. The egress allowlist
(pensieve-net) and the scope-guard hook are GENERATED from it. If it is not
written here, it is not in scope.

## In Scope

<!-- one asset per line: - AST-NNN <host|CIDR> (<description>, ports <n,n>) -->

## Out of Scope

<!-- explicit exclusions; an asset here NEVER tests, even if it overlaps -->

## Authority

| | |
|---|---|
| Authorized by | {{NAME}}, {{TITLE}}, {{ORG}} |
| Authorization document | {{DOC_REF}} (contract / SOW / signed email) |
| Valid from → to | {{START}} → {{END}} |
| Emergency contact | {{CONTACT}} |

## Accounts

see ACCOUNTS.md — provided credentials and self-provisioned test accounts (ADR-010).

## Coverage notes

- Authentication: credentialed / self-provisioned / unauthenticated-only
- Coverage limitations to state in the report: _e.g. no raw-socket lanes (M2),
  unauthenticated-only if no creds, black-box only if no source provided_
