---
name: pensieve-map
description: "Synthesize recon into the attack-surface model."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-map

Agent: pensieve-mapper (agents/pensieve-mapper.md).

1. mapper protocol → ATTACK-SURFACE.md.
2. `pensieve-sdk state.set-status --engagement <dir> mapped`.
3. Present the surface to the human in 10 lines: assets, entry points, data
   sensitivity, pack recommendation.

success_criteria:
  - `## SURFACE MAPPED` marker
  - every entry traces to a recon file/E-id
  - out-of-scope adjacency copied verbatim from recon
