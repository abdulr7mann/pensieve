---
name: pensieve-test
description: Fan out approved per-item plans as a capped-wave swarm of isolated pensieve-tester workers → draft findings with evidence.
---

# /pensieve-test

**Spawn** (capped-wave swarm — not inline role-play): each approved plan runs as
its OWN isolated `pensieve-tester` subagent via the Task tool with
`subagent_type: pensieve-tester` (contract: agents/pensieve-tester.md). Workers run in
parallel within a wave, each bounded to ONE plan; the orchestrator assigns work and
merges results — it never tests inline.

1. Preconditions: status=planned; env up and the containment self-check
   (tests/egress.integration.sh in-engagement form, incl. the `i. target transits
   proxy` line) GREEN before any traffic — any FAIL stops, never "test anyway".
2. Work list: `pensieve-sdk plans.approved --engagement <dir>` → its `approved` ids.
   ONLY approved plans run — the swarm fans out over `plans.approved`, never over
   all plans (the planned->testing state gate independently refuses while any plan
   is unapproved). Wave cap: `pensieve-sdk config.load --engagement <dir>` then the
   SDK clamp `config.maxParallelItems(cfg)` — ALWAYS take the cap from this clamped
   helper, never the raw config value, so a hand-edit cannot exceed the intensity
   tier ceiling (ROE no-DoS).
3. Batch the approved plans into waves of the clamped size. For each wave, spawn up
   to that many isolated `pensieve-tester` workers via the Task tool
   (`subagent_type: pensieve-tester`), each briefed with ONE plan by
   `pensieve-sdk subagent.brief pensieve-tester --engagement <dir> --unit <plan-id>`
   (carries that item's `<agent_skills>` runbook). Hermes host agents follow
   runtimes/hermes/SPAWN-PROTOCOL.md for the whole wave procedure — derive the
   next wave with `pensieve-sdk subagent.wave --engagement <dir>`, spawn ONE
   isolated worker per entry with the binding rules (containment, own scratch,
   never the shared ledger, return evidence + completion marker, HUMAN NEEDED
   escalation), and merge per that protocol. Each worker:
   - runs every command CONTAINED — `docker compose exec toolbox … --proxy
     http://egress:3128`; no host/direct calls;
   - writes evidence to its OWN scratch dir (`runs/scratch/<plan-id>/`) and RETURNS
     its evidence files + a `## TEST RUN COMPLETE` marker; a worker NEVER writes
     the shared ledger (never calls evidence.store);
   - records every discovered host/service in
     `runs/scratch/<plan-id>/discoveries.json` — a JSON array of
     `{host, port, source}` entries (`source` = plan id / provenance) — and
     returns the file path with its result; a worker NEVER records hosts
     itself (`recon.add-host` is orchestrator-side only — discoveries are
     scope-checked at ingest, refused hosts never reach the surface);
   - is fully autonomous — no mid-run human prompts (a nested subagent cannot ask
     reliably); anything needing a human goes to `## HUMAN NEEDED` and independent
     /pensieve-validate.
4. After each wave the orchestrator SERIAL-merges every worker's returned evidence
   ONE AT A TIME via `pensieve-sdk evidence.put --engagement <dir>`, then
   `pensieve-sdk subagent.record` + `pensieve-sdk subagent.verify` each delegation
   (self-reports ≠ evidence), then runs `pensieve-sdk evidence.verify-chain
   --engagement <dir>` as the tripwire — `ok:false` STOPS the swarm (a forked hash
   chain means a concurrent-write race; resolve before continuing). Only once the
   chain verifies does the next wave start.
4b. WAF watch (ADR-017): after each wave, `pensieve-sdk monitor.scan --engagement
    <dir>`. Any alert → throttle (drop one wave of concurrency, add delay), note it
    in the run log; a `waf_blocking` alert → pause and surface to the human
    (continuing burns the source IP and poisons results).
4c. Learning reuse (automatic, v0.6 05-03): a plan's pack may carry candidate
    learnings (`pensieve-sdk pack.learnings <slug>`) — proven techniques not yet
    promoted. Apply the relevant ones; when one WORKS (evidence-backed in the run
    log), record the proof `pensieve-sdk pack.confirm <slug> <L-NNN> --by
    <engagement-id>`. Enough independent confirmations auto-promote it — no human
    pick (veto: `pensieve-sdk pack.revert <slug> <L-NNN>`).
4d. Client checklist rows (when the engagement carries an imported clientlist):
    a plan's CR-<sheet>-<position> cites are client rows, verified by the same
    auto-cite gate as pack ids. After testing one, record the verdict — never
    fabricate coverage — `pensieve-sdk clientlist.write --engagement <dir>
    --slug <s> --id CR-<sheet>-<pos> --tier no_done|no_na|yes` (with --done /
    --reason / --finding-id), or a blocked row with `--tier "" --blocker-note`;
    progress rides STATE.md.
4e. Wave boundary — ingest discoveries, then adaptive candidates (v0.16
    LOOP-01/02): once the tripwire verifies, ingest each worker's returned
    discovery file with `pensieve-sdk loop.ingest-discoveries --engagement
    <dir> --file runs/scratch/<plan-id>/discoveries.json` — scope-validated
    at the door: in-scope entries join the recon surface, out-of-scope
    entries are refused per-entry (host named, recorded nowhere), and a
    malformed file refuses atomically. THEN derive follow-up work with
    `pensieve-sdk loop.candidates --engagement <dir>` (deterministic: items
    newly enabled by recorded in-scope hosts, unpursued objective-path
    edges, newly testable clientlist rows — see
    runtimes/hermes/SPAWN-PROTOCOL.md step 5). Surface the candidates to the
    owner; with `--emit` they land as UNAPPROVED plans (`origin: adaptive`).
    Adaptive candidates NEVER run unapproved — the approve gate is the only
    path into a wave, and waves keep flowing approved-only while candidates
    pend.
5. After all waves: `pensieve-sdk state.set-status --engagement <dir> testing` →
   print the draft findings list (`pensieve-sdk findings.list --engagement <dir>
   --status draft`). Findings stay DRAFT — independent /pensieve-validate gates them
   (producer ≠ checker); the swarm never promotes its own findings.

success_criteria:
  - every approved plan ran as its own pensieve-tester worker with a complete log + marked checklist item
  - every registered finding has ≥1 evidence id; the hash chain verifies after every wave
  - waves never exceed config.maxParallelItems; tripwires surfaced, none silently expanded
