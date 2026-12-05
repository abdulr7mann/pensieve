---
name: pensieve-recon
description: Bring the environment up and run recon inside pensieve-net.
---

# /pensieve-recon

**Spawn** (isolated subagent — not inline role-play): launch `pensieve-reconner` via
the Task tool with `subagent_type: pensieve-reconner` (contract:
agents/pensieve-reconner.md). Its prompt is the raw output of `pensieve-sdk
subagent.brief pensieve-reconner --engagement <dir>` (carries the pack-selected
`<agent_skills>` runbook block). The spawned subagent — not the orchestrator — runs
the protocol below and returns at its terminal marker; on return, `pensieve-sdk
subagent.record` the hand-back and `pensieve-sdk subagent.verify` the declared
artifacts (self-reports ≠ evidence).

1. Preconditions: status=scoped, env/ rendered (env.render ran at scope
   approval).
2. `pensieve-sdk env.up --engagement <dir>`; verify with the containment self-check
   (tests/egress.integration.sh in-engagement form) BEFORE any recon traffic —
   a broken containment = stop, never "test anyway". The self-check now emits an
   explicit `i. target transits proxy` PASS/FAIL line (SEED-004/HARDEN-04): it
   FAILs if the in-scope target is reached directly via the toolbox's no_proxy
   exemption instead of transiting squid. Any FAIL = stop.

   **Pointing at a local service (lab-attach):** a loopback target (`localhost`,
   `127.0.0.1`, `::1`, any `127.0.0.0/8`) is rejected fail-closed at scope time —
   under containment it resolves to the toolbox itself, not the real target. To
   scope a local service, join its container to `pensieve-net` and scope it by its
   service name + internal port (as `lab/run.sh` does), e.g. `juice-shop:3000`.
   The `no_proxy` loopback exemption stays (toolbox-local tool chatter must not
   wedge on the proxy); the `i.` self-check is the belt-and-braces guard proving a
   scoped target never rides it.
2b. REACH-01 (v1.1) — liveness before depth: run
   `pensieve-sdk scope.liveness --engagement <dir>` right after the
   self-check, BEFORE any deep probing. It probes every in-scope host
   through the proxy, writes the raw exchanges to the evidence ledger, and
   records the verdict in recon/LIVENESS.md. If the verdict is
   `unreachable` (no in-scope host answered): STOP and present the
   unreachable checkpoint through the runtime's built-in question form
   (Hermes: `clarify`; Claude Code: `AskUserQuestion`):
     - Amend target — guided SCOPE.md correction, env re-render, re-run liveness
     - Close early — `pensieve-sdk engagement.close --engagement <dir>
       --reason unreachable --by <name> --note <why>` (owner-gated; the
       verdict's evidence ids must verify — no closing "unreachable"
       without the probe record)
     - Continue anyway — record the override:
       `pensieve-sdk approve --engagement <dir> --artifact liveness --by <name>`
   NPX-05 (v1.2) — autonomy: autonomous mode does NOT present this form to
   the human. The agent decides and records: close early with
   `--reason unreachable --by autonomous-mode --note "unreachable under
   autonomous mode"` (the evidence-id verification requirement is
   UNCHANGED — the probe record is a mechanical gate, not a checkpoint),
   or continue if the engagement has other live assets. The decision and
   its provenance land in the close registry / LIVENESS.md either way;
   a WAF hard-stop or account gap is a blocker and still surfaces.
   Probing past an unreachable verdict without the recorded override is a
   contract violation — same class as "never test anyway" on a failed
   containment self-check.
3. Fingerprint the surface at recon start: as soon as the first in-scope
   responses arrive, record the build markers observed — server/build
   headers, cookie names, version strings — via `pensieve-sdk
   recon.fingerprint --engagement <dir> 'key=value' ...` → the
   recon/FINGERPRINT.md baseline. /pensieve-retest diffs this baseline FIRST;
   no baseline = the retest gate cannot run.
4. Target-profile reuse (automatic, no human pick): for each in-scope host run
   `pensieve-sdk target.recognize --host <host>`. A known profile (known:true) is
   auto-loaded — reuse its login flow, auth method, session/token names and WAF
   signature; do NOT rediscover the login. Record each hit in recon/SUMMARY.md
   ("profile: reused <host>"). A miss (known:false) = new asset — proceed with
   discovery; /pensieve-map saves what you learn for next time.
5. The spawned `pensieve-reconner` (see **Spawn** above) runs the reconner protocol →
   recon/*.md, evidence hash-indexed; lane order per
   reference/attack-playbooks.md.
6. `pensieve-sdk state.set-status --engagement <dir> recon`.
7. Summarize for the human: assets found, notable signals, adjacency tripwires,
   target profiles reused.

success_criteria:
  - `## RECON COMPLETE` marker with counts
  - recon/SUMMARY.md exists; every claim cites an E-id or recon file
  - recon/FINGERPRINT.md exists with the observed build markers
  - target.recognize ran for every in-scope host; reused profiles named
  - liveness ran before deep recon; an unreachable verdict surfaced the
    checkpoint (amend / early close / recorded override) — never probed
    past silently
  - zero out-of-scope proxy refusals unexplained
