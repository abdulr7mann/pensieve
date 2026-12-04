---
name: pensieve-test
description: "Execute approved plans (one agent run per plan) → draft findings with evidence."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-test

Agent: pensieve-tester (agents/pensieve-tester.md) — one run PER PLAN.

1. Preconditions: status=planned, env up (re-check containment self-check);
   tester maps PROJECT.md intensity to a reference/param-profiles.md profile
   before the first command.
2. For each approved plan, in plan order:
   - spawn a fresh tester run with the plan as its contract (fresh context
     per plan — tester reads only what its contract lists)
   - collect `## TEST RUN COMPLETE` markers; tripwires → surface to human
2b. WAF watch (ADR-017): after EACH plan run, `pensieve-sdk monitor.scan
    --engagement <dir>`. Any alert → throttle (lower concurrency, add delay),
    note it in the run log; a `waf_blocking` alert → pause that lane and
    surface to the human (continuing burns the source IP and poisons results).
3. After all plans: `pensieve-sdk state.set-status --engagement <dir> testing` →
   print the draft findings list (`pensieve-sdk findings.list --engagement <dir>
   --status draft`).

success_criteria:
  - every plan has a runs/RUN-*.md with complete log + marked checklist
  - every registered finding has ≥1 evidence id
  - tripwires surfaced, none silently expanded
