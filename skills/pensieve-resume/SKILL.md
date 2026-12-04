---
name: pensieve-resume
description: "Reconstruct engagement state and propose the next action. Zero guessing."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-resume

1. `pensieve-sdk state.current` (walk-up) or `state.list` to find the engagement.
   If the sdk errors that STATE.md is missing its status frontmatter
   (fail-closed — STATE.md is the ground truth, never hand-edit it), repair
   with `pensieve-sdk state.sync --engagement <dir>` first; it reattaches the
   frontmatter and preserves the human body byte-for-byte.
2. `pensieve-sdk state.resume --engagement <dir>` — returns status, the digest's
   next-action hint, and continue-here.md if a pause left one. If
   continue_here is non-null, show it verbatim FIRST (the human's own note
   outranks everything else).
3. Read: STATE.md (status + phase notes), findings/INDEX.md, plans/
   checkbox states, runs/ count, report/ existence.
4. Print the honest state: where we are, what's done, what's pending, any
   `## HUMAN NEEDED` items left open in run logs.
5. Propose exactly ONE next command (the workflow matching the status) and
   wait for the human.

success_criteria:
  - state summary derived from files only (no memory, no guessing)
  - exactly one proposed next action
