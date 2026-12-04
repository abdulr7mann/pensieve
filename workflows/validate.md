---
name: pensieve-validate
description: Independent replay of every draft finding → validated/rejected.
---

# /pensieve-validate

**Spawn** (isolated subagent — not inline role-play): launch `pensieve-validator` via
the Task tool with `subagent_type: pensieve-validator` (contract:
agents/pensieve-validator.md) — one validation PER FINDING, and never the same run
that produced the finding. Its prompt is the raw output of `pensieve-sdk
subagent.brief pensieve-validator --engagement <dir>`. The spawned subagent — not the
orchestrator — runs the protocol below and returns at its terminal marker; on
return, `pensieve-sdk subagent.record` the hand-back and `pensieve-sdk subagent.verify`
the declared artifacts (self-reports ≠ evidence).

1. `pensieve-sdk findings.list --engagement <dir> --status draft` → work queue.
2. Per finding: validator protocol → VALIDATION-<id>.md + status flip.
3. `## HUMAN NEEDED` items pause that finding only; continue the queue.
4. End: print the gate (`pensieve-sdk findings.gate --engagement <dir>`) —
   validated / rejected / unresolved lists.
5. Boundary verdict (LOOP-03, non-blocking): `pensieve-sdk goal.verify
   --engagement <dir>` — print the coverage verdict beside the gate. `clean`
   = objective unreachable or every shortest-path edge confirmed by a passing
   finding; `gap` names each uncovered edge (from/to/cwe + the cited finding)
   with the covering plan candidates. A gap NEVER blocks this workflow — the
   state gates are unchanged; it is follow-up signal: feed the named gaps to
   `pensieve-sdk loop.candidates --emit` and the human approve gate (LOOP-01).
6. `pensieve-sdk state.set-status --engagement <dir> validating`.

success_criteria:
  - zero findings remain `draft` OR unresolved ones are human-flagged
  - every validated finding has a VALIDATION-<id>.md with replay steps
  - template-able web/API findings carry a Nuclei artifact in evidence/
