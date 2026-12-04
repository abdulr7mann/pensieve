---
name: pensieve-plan
description: Attack plan from packs + account matrix → HUMAN CHECKPOINT.
---

# /pensieve-plan

**Spawn** (isolated subagents — not inline role-play): this command spawns TWO
subagents via the Task tool — `subagent_type: pensieve-planner` (step 1, contract:
agents/pensieve-planner.md) and then `subagent_type: pensieve-roe-checker` (step 4,
contract: agents/pensieve-roe-checker.md). Each prompt is the raw output of
`pensieve-sdk subagent.brief pensieve-<role> --engagement <dir>`. The spawned subagents
— not the orchestrator — run their protocols and return at their terminal markers;
on return, `pensieve-sdk subagent.record` each hand-back and `pensieve-sdk
subagent.verify` the declared artifacts (self-reports ≠ evidence).

1. planner protocol → plans/PLAN-*.md + ACCOUNTS.md matrix.
   Per-asset streams (M4 workstreams): a plan MAY cover an asset subset
   (e.g. AST-002 only) — keep objectives atomic and name the assets in the
   plan header; parallel testers then run plans, never one mega-plan.
2. Account gaps → provisioning per ADR-010 (self-provision if allowed, else
   `## HUMAN NEEDED accounts` and wait).
3. TOOL PROVISIONING (ADR-014): `pensieve-sdk tools.check --engagement <dir>
   --pack <slug>` for every pack used → present the plan (present/install/
   manual) → user approves explicitly → lane-A:
   `pensieve-sdk tools.install --engagement <dir> --pack <slug> --tool <name>`;
   lane-B: instructions only, never auto-installed.
4. roe-checker rules on the plan set. FAILED → planner revises once;
   still failing → human decides.
5. `## PLAN READY FOR APPROVAL` → the AI approver records the checkpoint on
   EVERY plan (ADR-024): `pensieve-sdk ai-approve --engagement <dir>
   --artifact plan:<id> --by pensieve-planner --confidence <0-1> --reasoning
   "<why this plan is safe + in scope>" --evidence <E-id>`.
   - verdict `approved` on every plan → `pensieve-sdk state.set-status
     --engagement <dir> planned`.
   - verdict `escalate` on any plan → **HUMAN CHECKPOINT**: HUMAN-NEEDED.md
     names the reason; the human records the checkpoint with `pensieve-sdk
     approve --engagement <dir> --artifact plan:<id> --by <name>`.
   (ADR-023 — set-status refuses planned → testing while any plan is
   unapproved.)

success_criteria:
  - every plan cites pack items and expected evidence
  - roe check PASSED on the final plan set
  - account matrix satisfied or provisioning complete
