# Design: True Subagent Isolation + Per-Item Test Swarm (Claude Code first)

**Date:** 2026-10-09
**Status:** design — awaiting review before planning
**Source:** SEED-006; brainstorm 2026-10-09 (owner-driven)
**Milestone target:** v0.11 (Claude Code); Hermes adapter deferred to a later milestone

## Intent

Make PENSIEVE's autonomous agents run as **real isolated subagents** (own context,
own tools) instead of being role-played inline by the orchestrator, and use that
to run `/pensieve-test` as a **swarm**: one isolated worker per in-scope checklist
item, fanned out in capped waves.

**Why:**
1. **Speed** — items tested in parallel instead of one long serial pass.
2. **Orchestrator context hygiene** — each worker's heavy tool output stays in its
   own context; the orchestrator only assigns work and collects results.
3. **Blast-radius** — a confused/compromised worker is bounded to its one-item brief.

**Non-negotiable invariant:** isolation is a *context* boundary, never a
containment relaxation. Every worker acts **only** inside the engagement toolbox
through the egress proxy; scope-guard + squid default-deny stay intact.

## Confirmed decisions (brainstorm)

| # | Decision |
|---|---|
| Delivery | Claude Code **first**, Hermes in a later milestone. |
| Which agents | Isolate the **7 autonomous** agents (reconner, mapper, planner, tester, validator, reporter, roe-checker). **`pensieve-scoper` stays inline** — it runs an interactive human interview, which a nested subagent can't do reliably. |
| Swarm unit | **One plan per in-scope checklist item → one worker per approved plan.** Keeps the ROE approval gate intact (only approved plans run). |
| Wave sizing | A **capped wave** from `config.yaml max_parallel_items` (default ~3), **bounded by the engagement intensity tier**. A ROE safety cap, not just a speed knob. |
| Contract strategy | **Approach 1** — neutral agent source; the installer translates per runtime. Neither runtime privileged. |
| Evidence | Hash-chained ledger: workers write to **own scratch and return** evidence; the orchestrator **merges serially** (workers propose, orchestrator commits). |
| Discipline | **Producer ≠ checker** — the swarm produces *draft* findings; independent `/pensieve-validate` still gates them before they count. |

## Architecture

### Units and interfaces

1. **Neutral agent contract** — `agents/pensieve-*.md` (the 7). Role, `files_to_read`,
   output marker, declared artifacts for `subagent.verify`. Runtime-neutral tool
   vocabulary (`read_file/write_file/terminal/patch`) stays the single source of
   truth. Unchanged shape; only guaranteed to be translatable.
   - *Interface:* a parseable agent file (frontmatter + body) + declared artifacts.

2. **Installer translator** — in `bin/pensieve`. Pure function
   *(neutral agent, runtime) → installed agent*. For Claude Code: map tool names
   (`read_file→Read`, `write_file→Write`, `terminal→Bash`, `patch→Edit`), inject a
   `model`, write to `~/.claude/agents/pensieve-*.md`. For Hermes (later): the Hermes
   equivalent. Idempotent; part of the existing install manifest.
   - *Interface:* `install(runtime)` now also emits the 7 agent files.
   - *Depends on:* the neutral contract; the per-runtime tool-name map.

3. **SDK support** — `src/pensieve-sdk/lib/subagent.cjs` (+ one new query).
   - `brief(agent, unit)` — already exists; composes a worker's delegation brief
     (the one plan + the item's runbook ref via `agent-skills` + scope + toolbox
     exec instructions).
   - **New:** `plans.approved --engagement <dir>` — lists the approved per-item
     plans (the swarm's work list). Deterministic, zero-dep.
   - `record(runId, …)` / `verify(declaredPaths)` — already exist; receipts under
     `runs/delegations/<runId>`, artifact-existence gate (self-reports ≠ evidence).

4. **Orchestrator spawn** — the `/pensieve-*` commands + `workflows/*.md`. The main
   session spawns via the runtime mechanism (Claude Code Task tool,
   `subagent_type: pensieve-<role>`). Six commands → a single spawn. `/pensieve-test`
   → the swarm (below).

### The test swarm (`/pensieve-test`)

1. Precondition: status `planned`, plans approved (ROE gate already passed).
2. `plans.approved` → the list of per-item plans.
3. Read `max_parallel_items` (config, bounded by intensity tier) → batch into waves.
4. Per wave: spawn up to N isolated `pensieve-tester` workers **in parallel**, each
   briefed with **one plan + that item's runbook**. Each worker:
   - runs every command inside the toolbox via the egress proxy;
   - writes evidence to its **own scratch dir**; returns draft findings + evidence
     manifest; does **not** touch the shared ledger.
5. Orchestrator collects the wave, **serially merges** evidence into the
   hash-chained ledger and records draft findings, `record()`s each delegation,
   `verify()`s declared artifacts, then starts the next wave.
6. After all waves: status → `validating`; `/pensieve-validate` independently gates
   the drafts (unchanged producer≠checker flow).

**Planner change:** `pensieve-planner` emits **one plan per in-scope checklist item**
(from the active pack's checklist), so the swarm has per-item granularity and the
ROE gate stays per-item.

### Containment + safety (invariant across all of the above)

- A worker's brief mandates the `docker compose exec toolbox …` + `--proxy
  http://egress:3128` pattern; no host/direct calls. `tests/egress.integration.sh`
  (incl. the SEED-004 `i. target transits proxy` line) is the gate — any FAIL stops.
- `max_parallel_items`: config scalar, default 3, **clamped by the intensity tier**
  so a higher config value can't exceed what the tier permits. Prevents a swarm
  from DoS-ing one target (ROE).
- Parallel workers share one toolbox (separate `exec` processes) with **per-worker
  scratch dirs**; the **serial ledger merge** prevents hash-chain races.
- A **tighten-only security review** (mirroring Phases 13/14) gates milestone
  completion: confirm isolation opened no containment path and the scope-guard hook
  loads in spawned children.

## Milestone v0.11 phasing (Claude Code first)

- **Phase A** — installer translator + neutral contract + install the 7 CC agents +
  update the six single-agent commands to spawn (recon, map, plan, validate, report,
  roe-check).
- **Phase B** — per-item planner + `/pensieve-test` swarm (waves, `brief`,
  `plans.approved`, serial evidence merge) + `max_parallel_items` config (schema +
  intensity clamp).
- **Phase C** — containment + security gate + **live dogfood proof**: run the swarm
  against the Juice Shop lab, show per-item workers, capped waves, intact evidence
  chain, containment self-check green.

Each phase: TDD (independent `test-author`), scoped commits, zero new SDK dep,
checkpoints human-driven.

## Out of scope (this milestone)

- **Hermes spawn adapter** — later milestone (the translator leaves a clean seam).
- **`pensieve-scoper` isolation** — stays inline (interactive interview).
- **Swarming recon or validation** — `/pensieve-test` only for now; recon/validate
  stay single isolated spawns (revisit once the test swarm is proven).
- **Changing the containment architecture** — strictly reused, never weakened.

## Open risks / notes

- Claude Code AskUserQuestion is unreliable in nested subagents (#1009) — confirms
  the scoper-stays-inline decision; isolated workers must be fully autonomous (no
  mid-run human prompts).
- Intensity clamp must be enforced in the SDK, not just documented, so a
  hand-edited `max_parallel_items` cannot exceed the tier.
- Per-worker scratch + serial merge is the correctness crux; the plan must test a
  concurrent-wave evidence merge keeps the chain valid.
