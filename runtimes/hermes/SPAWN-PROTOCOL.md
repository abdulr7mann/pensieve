# Hermes Spawn Protocol — executing a pensieve wave from the host agent

Status: binding contract (Phase 27, HERM-02). This is the EXACT procedure a
Hermes host agent (the orchestrator) follows when it executes a testing wave.
The deterministic half lives in the SDK (`pensieve-sdk subagent.wave`); this
document is the spawn/merge half that only the host agent can perform.

Invariants, in one place:

- The work list comes from `subagent.wave` — never hand-rolled.
- Only approved plans run — no exceptions.
- ONE isolated subagent per unit, fresh context, brief + binding rules.
- Containment: every command via the toolbox with `--proxy http://egress:3128`.
- Each worker gets its own scratch dir: `runs/scratch/<plan-id>/`.
- Workers record discoveries to `runs/scratch/<plan-id>/discoveries.json` and
  return the path — never `recon.add-host` from a worker; the orchestrator
  ingests them scope-validated at the wave boundary.
- A worker NEVER writes the shared ledger (no `evidence.put`, ever).
- Workers RETURN evidence files + a completion marker (`## TEST RUN COMPLETE`).
- Anything a worker cannot resolve goes to `## HUMAN NEEDED`.
- The orchestrator merges SERIAL — one unit at a time — and the
  `evidence.verify-chain` tripwire STOPS the wave on ok:false.
- At each wave boundary, worker discoveries are ingested scope-validated
  (`loop.ingest-discoveries`) BEFORE `loop.candidates` derives adaptive
  follow-up candidates — surfaced to the owner, NEVER run unapproved.

## 1. Read the next wave

    pensieve-sdk subagent.wave --engagement <dir> [--json]

The response is deterministic: `data.wave` is the NEXT capped wave — approved
plans MINUS plans that already have a delegation receipt in
`runs/delegations/`, clamped to the engagement's `config.maxParallelItems`
tier ceiling. Each entry carries the plan id and the exact
`subagent.brief` command for it. `data.remaining` counts the plans deferred to
later waves; repeat this step after every merged wave until `wave` is empty.

Never widen the wave by hand. Never run a plan that is not in `data.wave`:
Only approved plans run — no exceptions.

## 2. Spawn — one ISOLATED subagent per unit

For each entry in `data.wave`, spawn a separate subagent with a FRESH context
(no shared conversation, no leftover state from other units). Its prompt is
the output of the entry's brief command:

    <entry.brief>   # pensieve-sdk subagent.brief pensieve-tester --engagement <dir> --unit <plan-id>

Append these binding rules to every spawned worker's prompt, verbatim:

1. **Containment.** Run every command inside the toolbox through the egress
   proxy — `docker compose exec toolbox … --proxy http://egress:3128`. No
   host-side or direct-to-target calls, ever.
2. **Own scratch only.** Write everything you produce under
   `runs/scratch/<plan-id>/` inside the engagement dir — nowhere else.
3. **NEVER write the shared ledger.** You MUST NOT write the shared ledger:
   no `evidence.put`, no `findings.add`, no edits to `evidence/` or
   `findings/`. You propose files; the orchestrator commits them.
4. **Return, don't publish.** At the end of your run, RETURN (in your final
   message) the list of evidence file paths under your scratch dir plus your
   completion marker line: `## TEST RUN COMPLETE plan=<plan-id> findings=<n>
   tripwires=<n>` (fill in real values). Self-reports are not evidence.
5. **No mid-run human prompts.** You are a nested subagent and cannot ask
   reliably. Anything that needs a human: stop, write a `## HUMAN NEEDED`
   section in your scratch run log explaining exactly what is needed, and
   return it as part of your result.
6. **Record discoveries, never publish them.** Append every host/service you
   discover to `runs/scratch/<plan-id>/discoveries.json` — a JSON array of
   `{host, port, source}` entries (`source` = your plan id / provenance) —
   and RETURN the file path in your final message. NEVER call
   `pensieve-sdk recon.add-host` (or write `recon/surface.json`) yourself:
   the orchestrator ingests discoveries at the wave boundary,
   scope-validated at the door — an out-of-scope host is refused there,
   named, recorded nowhere.

## 3. Merge — SERIAL, one unit at a time

Workers run concurrently within the wave; the MERGE never does. For each
returned worker result, in plan order, the orchestrator:

1. Commits the worker's returned evidence files one at a time via
   `pensieve-sdk evidence.put --engagement <dir> <runs/scratch/<plan-id>/...>`
   (this is the ONLY code path that ever touches the ledger).
2. Records the delegation receipt:
   `pensieve-sdk subagent.record pensieve-tester --engagement <dir> --unit <plan-id>
   --marker "<the worker's completion marker>" --summary "<one line>"`.
   The receipt is what excludes the plan from the next wave.
3. Verifies the delegation independently:
   `pensieve-sdk subagent.verify pensieve-tester --engagement <dir>` — declared
   artifacts must exist (self-reports are NOT evidence). A `fail` verdict is
   a merge refusal for that unit, not a wave stopper: quarantine the unit,
   do not re-spawn it inside this wave.

## 4. Tripwire — the chain gate between waves

After every wave's merges complete:

    pensieve-sdk evidence.verify-chain --engagement <dir>

`ok:false` STOPS the wave — do not merge anything further, do not spawn the
next wave. A forked hash chain means a concurrent-write race or tampering;
surface it to the human and resolve it before continuing. Only once the chain
verifies does the next wave start (back at step 1).

## 5. Wave boundary — ingest worker discoveries, then adaptive candidates

After the serial merge + `subagent.record`/`subagent.verify` + the verify-chain
tripwire of a wave comes the adaptive half of the loop (v0.16 LOOP-01/02).

FIRST, ingest every worker's returned discovery file — BEFORE deriving
candidates, so the newly recorded in-scope hosts feed the derivation:

    pensieve-sdk loop.ingest-discoveries --engagement <dir> --file runs/scratch/<plan-id>/discoveries.json

The ingest is scope-validated at the DOOR: every `{host, port, source}` entry
is checked against scope BEFORE any write. In-scope entries are recorded into
the recon surface; out-of-scope entries are REFUSED per-entry — the host is
named in the result and recorded nowhere — and a malformed file refuses
atomically (nothing recorded at all). Surface the refusals with the wave
report; never widen scope to accommodate a refused host.

THEN derive the adaptive follow-up candidates:

    pensieve-sdk loop.candidates --engagement <dir> [--json]

The derivation is deterministic — it diffs the CURRENT surface and coverage
against every existing plan (approved or not) and reports follow-up candidates
from three sources: checklist items newly enabled by recorded in-scope hosts,
unpursued edges on the shortest foothold→objective path, and clientlist rows
newly testable. Candidates are SURFACED TO THE OWNER, never run: `--emit`
writes them as `plans/PLAN-<next>.md` carrying `origin: adaptive` and NO
approval.

Adaptive candidates NEVER run unapproved — the `approve` verb is the ONLY path
into a wave. `subagent.wave` keeps taking approved-only plans while candidates
pend (owner decision: continue, no hard stop), so emitting candidates changes
nothing until the owner approves one; the next wave then picks it up through
step 1 as usual.

## 6. Escalation

A worker's `## HUMAN NEEDED` return stops THAT unit's merge (steps 3.1–3.2
still run for its evidence already in scratch, but the unit is reported to
the human, not retried). The orchestrator itself escalates to the human when:
the verify-chain tripwire fires, `subagent.verify` fails for the same unit on
two consecutive waves, or a containment/tripwire alert appears
(`monitor.scan`). Never silently expand scope, concurrency, or the wave cap.
