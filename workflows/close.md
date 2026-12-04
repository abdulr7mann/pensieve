---
name: pensieve-close
description: Gated engagement close-out — stack down, retrospective, registry, closed.
---

# /pensieve-close

1. Gate: `pensieve-sdk engagement.close --engagement <dir>` refuses unless
   status is delivered|retesting AND the evidence chain verifies — a broken
   ledger means the engagement is not done, whatever the calendar says.
   REACH-03 (v1.1) — early close: `--reason unreachable|withdrawn|owner-abort
   --by <name> --note <why>` closes from ANY status (owner-gated, the
   risk_accepted precedent; the `unreachable` reason additionally requires a
   recon/LIVENESS.md verdict from `scope.liveness` whose evidence ids
   verify — no closing "unreachable" without the probe record). The default
   (no --reason) keeps the delivered|retesting gate byte-identical, and the
   registry + STATE.md carry close_reason so closed-unreachable is
   distinguishable from closed-complete.
2. The sdk brings the stack down (idempotent), writes
   RETROSPECTIVE.md (engagement root), stamps the registry, sets status
   closed.
3. The human/agent fills RETROSPECTIVE.md: objectives met?, what worked,
   what did not (tooling defects!), and learnings → pack candidates —
   written as pack-ready items, the M4 learnings-loop input.
   Submit each candidate: `pensieve-sdk pack.learn --pack <slug> --item
   "<TTP/checklist row>" --source <engagement-id>`. Promotion is AUTONOMOUS
   (v0.6 05-03): a candidate that later proves itself in enough independent
   engagements (pack.confirm) promotes itself into the checklist — no human
   pick. The human veto is `pensieve-sdk pack.revert <slug> <L-NNN>`.

success_criteria:
  - STATE.md = closed; registry has closed_at + findings counts
  - RETROSPECTIVE.md completed (pack candidates actionable, not prose)
  - no pensieve containers left running for the engagement
