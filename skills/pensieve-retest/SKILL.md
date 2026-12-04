---
name: pensieve-retest
description: "Re-run validated findings' reproduction plans against fixes → evidence-bound verdicts."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-retest

Agent: pensieve-validator (independent replay — same bar as validation).

1. Preconditions: status=delivered, client reports fixes landed; env up.
2. `pensieve-sdk findings.retest-request --engagement <dir>` — moves every
   validated finding to retest_pending (or pass an id for a single lane).
3. Per finding: read its validation reproduction plan (finding file Evidence
   section + linked run log), re-run it against the fixed target INSIDE the
   toolbox at STEALTH unless the human says otherwise.
4. Capture the replay output → `pensieve-sdk evidence.put --engagement <dir>`,
   then record the verdict: `pensieve-sdk findings.retest-record --engagement
   <dir> <F-id> --verdict pass|fail --evidence E-id[,E-id] [--note ...]`. A
   verdict without replay evidence is refused — same bar as the original finding.
5. `pensieve-sdk state.set-status --engagement <dir> retesting` on entry; when
   all verdicts are in: `pensieve-sdk report.compile --engagement <dir>
   --variant retest` → verdict table for the client; surface any
   STILL-REPRODUCIBLE findings to the human.

success_criteria:
  - every retest_pending finding has a recorded verdict with ≥1 E-id
  - report/RETEST.md exists with the full verdict table
  - failed fixes are surfaced, not quietly re-queued
