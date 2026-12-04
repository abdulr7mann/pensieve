---
name: pensieve-recon
description: "Bring the environment up and run recon inside pensieve-net."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-recon

Agent: pensieve-reconner (agents/pensieve-reconner.md).

1. Preconditions: status=scoped, env/ rendered (env.render ran at scope
   approval).
2. `pensieve-sdk env.up --engagement <dir>`; verify with the containment self-check
   (tests/egress.integration.sh in-engagement form) BEFORE any recon traffic —
   a broken containment = stop, never "test anyway".
3. reconner protocol → recon/*.md, evidence hash-indexed; lane order per
   reference/attack-playbooks.md.
4. `pensieve-sdk state.set-status --engagement <dir> recon`.
5. Summarize for the human: assets found, notable signals, adjacency tripwires.

success_criteria:
  - `## RECON COMPLETE` marker with counts
  - recon/SUMMARY.md exists; every claim cites an E-id or recon file
  - zero out-of-scope proxy refusals unexplained
