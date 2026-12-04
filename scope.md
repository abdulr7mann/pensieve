---
name: pensieve-scope
description: Scoping interview → scope package → HUMAN CHECKPOINT → enforcement artifacts.
---

# /pensieve-scope

Agent: pensieve-scoper (agents/pensieve-scoper.md — follow it exactly).

1. scoper interview → SCOPE.md / ROE.md / PROJECT.md / ACCOUNTS.md complete.
   Every question and the approval decision go through the runtime's built-in
   question form (Hermes: `clarify`; Claude Code: `AskUserQuestion`) — see the
   scoper contract.
2. `## SCOPE READY FOR APPROVAL` → the AI approver records the checkpoint
   (ADR-024): `pensieve-sdk ai-approve --engagement <dir> --artifact scope
   --by pensieve-scoper --confidence <0-1> --reasoning "<why the boundaries are
   sound>"`. (Scope is the first checkpoint — no evidence to cite yet.)
   - verdict `approved` (guardrails pass + confidence >= floor) → proceed to 3.
   - verdict `escalate` (low confidence / a guardrail failed) → **HUMAN
     CHECKPOINT**: HUMAN-NEEDED.md names the reason; the human reviews and
     records the checkpoint with `pensieve-sdk approve --engagement <dir>
     --artifact scope --by <name>`. Changes → scoper revises, re-present.
3. Once the checkpoint is recorded (ADR-023 — set-status refuses
   scoped → recon without it):
   - `pensieve-sdk state.set-status --engagement <dir> scoped`
   - `pensieve-sdk env.render --engagement <dir>` → writes env/ at the
     engagement root (allowlist,
     squid.conf, compose) — the enforcement artifacts DERIVED from SCOPE.md
   - run the pensieve-roe-checker (agents/pensieve-roe-checker.md); a FAILED
     check returns to the human with the blocker list
4. Report the derived containment: allowlisted hosts + safe ports.

success_criteria:
  - scope approval recorded as SCOPE.md frontmatter (approve --artifact scope)
  - env/allowlist.txt exists and matches SCOPE.md hosts
  - roe check PASSED
