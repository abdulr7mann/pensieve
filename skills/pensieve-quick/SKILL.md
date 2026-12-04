---
name: pensieve-quick
description: "Fast lane — one ad-hoc test inside the CURRENT engagement, with full guarantees (scope, containment, evidence, validation). NOT a scope bypass."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-quick [what to test]

The fast lane for "just test this one thing, properly." Everything that makes
PENSIEVE accountable still applies — this is a compressed loop, not a loophole.

## Preconditions

- Inside an engagement directory (state ≥ scoped). No engagement → tell the
  user to /pensieve-new-engagement or /pensieve-scope first. Quick NEVER creates
  scope implicitly.
- If env is down: `pensieve-sdk env.up --engagement <dir>` + the containment
  self-check first.

## Flow

1. SCOPE GATE: `pensieve-sdk scope.check --engagement <dir> <target>` on
   everything the test touches. Anything not in-scope → stop, tell the user
   how to amend scope.
2. ONE plan: write plans/PLAN-QUICK-<slug>.md (single objective, expected
   evidence). No human checkpoint UNLESS the test is destructive, lane-B, or
   needs an uninstalled tool (then tools.check → approval per ADR-014).
3. Execute in the toolbox (lane A). Raw output → `pensieve-sdk evidence.put
   --engagement <dir>`.
4. If a vuln is found: register draft → independent replay (validator
   protocol, any tool) → validated/rejected. Findings never skip the gate.
5. RUN-LOG entry + checklist row update if a pack item matches.
6. Output: verdict + evidence ids + finding id (if any), ≤10 lines.

`--full` flag: run the standard pipeline instead (quick is the wrong tool).

success_criteria:
  - [ ] scope.check passed for every touched asset
  - [ ] raw output in evidence with E-id
  - [ ] finding (if any) reached validated/rejected, not left draft
  - [ ] RUN-LOG has the entry
