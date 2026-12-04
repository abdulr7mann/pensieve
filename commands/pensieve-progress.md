---
name: pensieve-progress
description: Status from files, never memory; outputs the exact next action.
---

# /pensieve-progress

Follow workflows/progress.md exactly.

## Pending adaptive candidates (LOOP-04)

After the standard status read, surface every pending ADAPTIVE plan
candidate so the owner sees them without reading raw dirs. A pending
candidate is a `plans/PLAN-*.md` with frontmatter `origin: adaptive` and NO
recorded approval — the count rides the STATE.md digest as
`adaptive candidates awaiting approval: N` (absent when N=0). The
candidates were emitted by `pensieve-sdk loop.candidates --engagement <dir>
--emit` (the deterministic derivation over engagement state).

Report, for each pending candidate:

- the plan id (e.g. `PLAN-003`) and that it is UNAPPROVED;
- its rationale source — the plan's `rationale` frontmatter, one of
  `new-host <host>` (a newly recorded in-scope host enabled uncovered
  pack items), `objective-edge <from>-><to> (<CWE>)` (an unpursued edge on
  the shortest foothold→objective path), or
  `clientlist-row <row>` (an uncovered, now-testable client checklist row);
- the record-approval command when the owner wants it to run:
  `pensieve-sdk approve --engagement <dir> --artifact plan:<id> --by <name>`.

Pending candidates do NOT stall the swarm (owner decision 2026-11-20):
waves CONTINUE approved-only while candidates pend — no hard-stop, no
auto-approval. The approve verb is the only path into a wave; until then
the candidate stays visible here and counted in the digest.
