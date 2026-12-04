---
name: pensieve-scope
description: "Scoping interview → scope package → HUMAN CHECKPOINT → enforcement artifacts."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-scope

Agent: pensieve-scoper (agents/pensieve-scoper.md — follow it exactly).

1. scoper interview → SCOPE.md / ROE.md / PROJECT.md / ACCOUNTS.md complete.
2. `## SCOPE READY FOR APPROVAL` → **HUMAN CHECKPOINT**: the human reads and
   explicitly approves. Changes → scoper revises, re-present.
3. On approval:
   - record the checkpoint: `pensieve-sdk approve --engagement <dir>
     --artifact scope --by <name>` (ADR-023 — set-status refuses
     scoped → recon without it)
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
