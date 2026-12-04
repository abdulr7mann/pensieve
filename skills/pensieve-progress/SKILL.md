---
name: pensieve-progress
description: "Where are we? Reads state from files (never conversation) and outputs the exact next action."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-progress

Zero-guessing status. All truth comes from files via the sdk.

1. `pensieve-sdk state.current` → engagement + STATE.md digest (status, updated,
   next hint). No engagement → list engagements (`state.list`) and offer to
   resume one.
2. Digest the register: `pensieve-sdk findings.list --engagement <dir>` (counts
   by status) + `pensieve-sdk findings.gate --engagement <dir>`.
3. Check the environment: `pensieve-sdk env.status --engagement <dir>` (toolbox
   up/down).
4. Output, compact:
   - engagement, status, last updated
   - findings: N draft / N validated / N rejected / gate verdict
   - env: up/down
   - NEXT: the one command to run (from STATE.md's next hint, sanity-checked
     against the register — e.g. drafts remaining during 'validating' means
     next is more validation, not the report)
5. If the user says "continue": run that next workflow.

success_criteria:
  - [ ] every number came from sdk output, not memory
  - [ ] exactly one NEXT action named
