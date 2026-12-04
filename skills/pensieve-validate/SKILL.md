---
name: pensieve-validate
description: "Independent replay of every draft finding → validated/rejected."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-validate

Agent: pensieve-validator (agents/pensieve-validator.md) — one validation PER
FINDING, and never the same run that produced the finding.

1. `pensieve-sdk findings.list --engagement <dir> --status draft` → work queue.
2. Per finding: validator protocol → VALIDATION-<id>.md + status flip.
3. `## HUMAN NEEDED` items pause that finding only; continue the queue.
4. End: print the gate (`pensieve-sdk findings.gate --engagement <dir>`) —
   validated / rejected / unresolved lists.
5. `pensieve-sdk state.set-status --engagement <dir> validating`.

success_criteria:
  - zero findings remain `draft` OR unresolved ones are human-flagged
  - every validated finding has a VALIDATION-<id>.md with replay steps
  - template-able web/API findings carry a Nuclei artifact in evidence/
