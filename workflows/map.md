---
name: pensieve-map
description: Synthesize recon into the attack-surface model.
---

# /pensieve-map

**Spawn** (isolated subagent — not inline role-play): launch `pensieve-mapper` via
the Task tool with `subagent_type: pensieve-mapper` (contract:
agents/pensieve-mapper.md). Its prompt is the raw output of `pensieve-sdk
subagent.brief pensieve-mapper --engagement <dir>`. The spawned subagent — not the
orchestrator — runs the protocol below and returns at its terminal marker; on
return, `pensieve-sdk subagent.record` the hand-back and `pensieve-sdk subagent.verify`
the declared artifacts (self-reports ≠ evidence).

1. mapper protocol → ATTACK-SURFACE.md.
2. Target-profile learning (automatic): for each asset whose auth/login flow the
   mapper has now worked out, save it so the NEXT engagement reuses it instead of
   re-deriving it:
   `pensieve-sdk target.put --host <host> auth_method=<password|sso|mfa|...>
    login_endpoint=<path> session=<cookie|bearer|none> token_names=<a,b>
    waf=<signature> login_flow="<the working steps>"`.
   This is the store that recon's `target.recognize` reads on the next run —
   e.g. a hard-won example-gate.test login is saved once and reused, not rebuilt.
3. Build the ADR-025 attack graph: `pensieve-sdk graph.build --engagement <dir>`
   after `ATTACK-SURFACE.md` is written. On error → stop; do not reach
   `mapped`/`planned` with a broken graph. Emits `surface/graph.json` +
   `surface/ATTACK-GRAPH.md`.
4. `pensieve-sdk state.set-status --engagement <dir> mapped`.
5. Present the surface to the human in 10 lines: assets, entry points, data
   sensitivity, pack recommendation, target profiles saved, and the shortest
   path to the objective.

success_criteria:
  - `## SURFACE MAPPED` marker
  - every entry traces to a recon file/E-id
  - a TARGET-PROFILE.md written (target.put) for every asset with an auth flow
  - out-of-scope adjacency copied verbatim from recon
  - `surface/graph.json` + `surface/ATTACK-GRAPH.md` written (graph.build ok)
