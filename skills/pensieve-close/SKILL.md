---
name: pensieve-close
description: "Gated engagement close-out — stack down, retrospective, registry, closed."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-close

1. Gate: `pensieve-sdk engagement.close --engagement <dir>` refuses unless
   status is delivered|retesting AND the evidence chain verifies — a broken
   ledger means the engagement is not done, whatever the calendar says.
2. The sdk brings the stack down (idempotent), writes
   RETROSPECTIVE.md (engagement root), stamps the registry, sets status
   closed.
3. The human/agent fills RETROSPECTIVE.md: objectives met?, what worked,
   what did not (tooling defects!), and learnings → pack candidates —
   written as pack-ready items, the M4 learnings-loop input.
   Submit each candidate: `pensieve-sdk pack.learn --pack <slug> --item
   "<TTP/checklist row>" --source <engagement-id>`; PROMOTION to the
   checklist is the pack author's call (`pack.promote`), never automatic.

success_criteria:
  - STATE.md = closed; registry has closed_at + findings counts
  - RETROSPECTIVE.md completed (pack candidates actionable, not prose)
  - no pensieve containers left running for the engagement
