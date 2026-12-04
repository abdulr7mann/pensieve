---
name: pensieve-plan
description: "Attack plan from packs + account matrix → HUMAN CHECKPOINT."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-plan

Agents: pensieve-planner, then pensieve-roe-checker.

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
5. `## PLAN READY FOR APPROVAL` → **HUMAN CHECKPOINT**. Approved → record the
   checkpoint on EVERY plan: `pensieve-sdk approve --engagement <dir>
   --artifact plan:<id> --by <name>` (ADR-023 — set-status refuses
   planned → testing while any plan is unapproved) →
   `pensieve-sdk state.set-status --engagement <dir> planned`.

success_criteria:
  - every plan cites pack items and expected evidence
  - roe check PASSED on the final plan set
  - account matrix satisfied or provisioning complete
