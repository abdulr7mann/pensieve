---
name: pensieve-retest
description: Re-run validated findings' reproduction plans against fixes → evidence-bound verdicts.
---

# /pensieve-retest

Agent: pensieve-validator (independent replay — same bar as validation).

1. Preconditions: status=delivered, client reports fixes landed; env up.
2. **Fingerprint gate — FIRST, before any replay.** Collect the live markers
   from the CURRENT surface (the same keys recon baselined: server/build
   headers, cookie names, version strings) and run `pensieve-sdk
   recon.fingerprint-diff --engagement <dir> 'key=value' ...` (or `--live
   '<json>'`).
   - `same:true` → same build recon saw; proceed.
   - Drift (`same:false`) → the surface changed since recon; verdicts measured
     against a different build are VOID. STOP: surface the drift lines to the
     human, re-fingerprint the new surface (`pensieve-sdk
     recon.fingerprint --engagement <dir> 'key=value' ...` — the prior
     baseline moves to `## History`), and redo from recon: refresh the
     attack-surface map and re-validate affected findings against the new
     build before re-entering retest. Never record verdicts across drift.
3. `pensieve-sdk findings.retest-request --engagement <dir>` — moves every
   validated finding to retest_pending (or pass an id for a single lane).
4. Per finding: read its validation reproduction plan (finding file Evidence
   section + linked run log), re-run it against the fixed target INSIDE the
   toolbox at STEALTH unless the human says otherwise.
5. Capture the replay output → `pensieve-sdk evidence.put --engagement <dir>`,
   then record the verdict: `pensieve-sdk findings.retest-record --engagement
   <dir> <F-id> --verdict pass|fail --evidence E-id[,E-id] [--note ...]`. A
   verdict without replay evidence is refused — same bar as the original finding.
   Outcome names → SDK statuses:
   - **fixed** — reproduction no longer holds → `--verdict pass` →
     `retested_pass`
   - **retained** — still reproducible → `--verdict fail` → `retested_fail`
   - **worse** — deeper or more severe after the change → NEVER overwrite the
     original: register it as a NEW finding (`pensieve-sdk findings.add`,
     citing the original F-id) and validate it on its own evidence.
6. `pensieve-sdk state.set-status --engagement <dir> retesting` on entry; when
   all verdicts are in: `pensieve-sdk report.compile --engagement <dir>
   --variant retest` → verdict table for the client; the compiled report
   also renders the Retest Verdict Flips section (fixed AND retained lists
   with counts — verdicts flip BOTH ways on upgrades) automatically when
   retested_* findings exist. Surface any STILL-REPRODUCIBLE findings to the
   human.

success_criteria:
  - fingerprint diff ran FIRST: same:true before any replay (drift = stop, re-fingerprint, redo — never verdicts across drift)
  - every retest_pending finding has a recorded verdict with ≥1 E-id
  - worse outcomes are new findings.add registrations, never overwrites
  - report/RETEST.md exists with the full verdict table
  - failed fixes are surfaced, not quietly re-queued
