---
name: pensieve-surface
description: "List, enable, or disable methodology packs for this engagement."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# Surface — methodology pack management (per engagement)

Packs are per-engagement (ADR-014): enabling one never reinstalls PENSIEVE and
never touches other engagements. All state lives in the engagement's
config.yaml (`enabled_packs`).

## Steps

1. SHOW the current surface — run:
   - `pensieve-sdk pack.enabled --engagement <dir>`
   - `pensieve-sdk pack.list`
   Present: enabled packs, available packs (one line each: slug — name).

2. APPLY the user's instruction:
   - enable: `pensieve-sdk pack.enable --engagement <dir> <slug>`
     (invalid slug → sdk errors; show pack.list again and stop)
   - disable: `pensieve-sdk pack.disable --engagement <dir> <slug>`
   - bare /pensieve-surface with no instruction → stop after step 1.

3. TOOL DELTA on enable — run `pensieve-sdk tools.check --engagement <dir>
   --pack <slug>`. If it returns tools needing install, present the plan and
   defer to the plan workflow's provisioning gate (never install here).

4. CONFIRM — re-run pack.enabled and print the new surface in one line.
