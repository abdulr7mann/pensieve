---
name: pensieve-report
description: "Gate → assemble report/REPORT.md → HUMAN CHECKPOINT."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-report

Agent: pensieve-reporter (agents/pensieve-reporter.md).

1. Gate: `pensieve-sdk findings.gate --engagement <dir>` must be report_ready
   (or the human explicitly accepts the unresolved list — record that in
   STATE.md). A genuinely CLEAN engagement (zero findings) is not report_ready
   until the clean verdict is attested with evidence:
   `pensieve-sdk findings.attest-clean --engagement <dir> --evidence E-id[,E-id]`
   (brief 1.3 ATTESTATION stamp on findings/INDEX.md; every cited id must
   verify). Never hand-edit findings/INDEX.md to force the gate — if the
   command refuses, fix the cause it names.
   Chain: `pensieve-sdk evidence.verify-chain --engagement <dir>` must be ok — a
   broken ledger stops the report exactly like a broken finding would (ADR-016).
2. reporter protocol → report/REPORT.md (structure: executive summary /
   scope & methodology / prioritized findings / compliance mapping / appendix).
3. `## REPORT READY` → reporter clears every `_TODO_` placeholder, then
   `pensieve-sdk report.verify --engagement <dir>` must PASS (placeholders and
   findings-table/register divergence are refused) → **HUMAN CHECKPOINT**:
   the human reviews; edits go through the finding files (never hand-edit
   severity numbers — fix the vector and let the sdk recompute).
4. On human approval record the checkpoint: `pensieve-sdk approve
   --engagement <dir> --artifact report --by <name>` (ADR-023 — set-status
   refuses reporting → delivered without it, and without gate pass +
   report.verify). Optional formal export: `pensieve-sdk report.pdf
   --engagement <dir>` renders the approved report to a styled PDF (lane-B
   host tool; gated on report.verify + the recorded approval).
   Delivery + `pensieve-sdk state.set-status --engagement <dir> delivered` are
   the human's call. Retest later = /pensieve-retest on retest_pending findings.

success_criteria:
  - report contains validated findings only
  - every severity traces to an sdk-computed score
  - coverage limitations stated verbatim from SCOPE.md
