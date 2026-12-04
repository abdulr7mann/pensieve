# PENSIEVE — High-Level Design (HLD)

**Status:** Current-state reference — 2026-11-19, after v0.13 close
**Companion:** PRD.md (product view) · LLD.md (module internals) · ARCHITECTURE_DIAGRAMS.md (visual) · docs/ARCHITECTURE.md (33 ADRs, the decision log)

---

## 1. Architectural idea in one page

PENSIEVE borrows the proven meta-prompting architecture of GSD (an AI development framework) and re-targets it at pentest engagements. The load-bearing idea: **LLMs are unreliable narrators, so every decision that must not be wrong is taken away from them and given to (a) deterministic code (the SDK), (b) the filesystem (engagement state), or (c) the network (containment).** Agents orchestrate, reason, and write prose; the SDK computes, refuses, and records.

Five layers, top to bottom:

```
USER             /pensieve-* slash commands
COMMAND LAYER    commands/*.md          thin arg-parsing wrappers
WORKFLOW LAYER   workflows/*.md         orchestration prompts: steps, gates,
                                          sdk calls, agent spawns, state flips
AGENT LAYER      agents/*.md            typed specialists, fresh contexts,
                                          isolated subagents (7 autonomous)
CLI BRIDGE       pensieve-sdk (Node)      ~70 deterministic verbs, 24 modules,
  + HOST TOOLS     tools/*.py (probe)   xlsx/PDF/figures lanes
FILE STATE       <engagement>/          STATE.md, SCOPE.md, findings/,
                                          evidence/, clientlist/, plans/,
                                          report/, recon/, .env vault

ENFORCEMENT (cross-cutting)
  network   pensieve-net + squid allowlist (scope-derived, default-deny,
            two-lane egress, provisioning windows)
  runtime   scope-guard hook (blocking), injection-scan hook (flag+arm)
  gates     status-ladder refusals in state.cjs (checkpoints, prerequisites,
            plan approval, report gate, retest fingerprint)
```

Why this shape (ADR-001): GSD's engine had ~200 modules and fail-open capability checks; PENSIEVE rebuilt the small, safety-relevant subset from scratch — two-layer commands, an SDK bridge, file state, a gate taxonomy — rather than forking.

## 2. Components and their responsibilities

| Component | What it is | Responsibility |
|---|---|---|
| commands/ (15) | Markdown wrappers with frontmatter | Parse args, point at workflows; deliberately thin |
| workflows/ (14) | Orchestration prompts (scope, recon, map, plan, test, validate, report, retest, quick, close, surface, progress, resume, new-engagement) | The engagement loop's step-by-step logic; every workflow ends in a state flip or a refusal |
| agents/ (10) | Typed agent contracts (scoper, reconner, mapper, planner, tester, validator, reporter, roe-checker, code-auditor, + README) | Fresh-context specialists with completion markers; the neutral contract is translated per runtime at install |
| pensieve-sdk (src/pensieve-sdk) | Node CLI, 24 lib modules, zero runtime deps | ALL deterministic computation: state machine, scope math, evidence chain, findings lifecycle, gates, CVSS, report assembly, clientlist, vault, graph |
| install.sh | Single bash orchestrator (410 lines) | Runtime detect, global/local scope, toolbox build, skills/hooks/agents wiring, PATH, backups, idempotency (ADR-033) |
| packs/ (11) | Declarative methodology (pack.yaml + checklist.md + runbooks/) | What to test and how; runbooks injected into agents by active pack |
| templates/ | Engagement skeletons | STATE/ROE/SCOPE/ACCOUNTS (with MFA columns)/FINDING/VALIDATION (with control markers)/PLAN/report |
| tools/ | Host-lane python (termshot, annotate_term, otp_watch) | Figure production + OTP code consumption; probe-and-instruct, never auto-installed |
| docker/ | pensieve-toolbox image + compose pensieve-net | Execution environment + network containment |
| hooks/ | scope-guard.py, injection-scan.py | Runtime-side blocking enforcement where the runtime supports hooks |
| lab/ + tests/ | Juice Shop harness + 52 test files (714 tests) | The proof layer: every behavior test-pinned |

## 3. The engagement lifecycle (state machine)

```
initialized → scoped → recon → mapped → planned → testing → validated
   → reporting → delivered → retesting → closed
```

Movement between states is SDK-enforced with side conditions (LLD §4 has the full transition table): checkpoints as artifact frontmatter (ADR-023), box prerequisites (ADR-026), plan approval + auto-cite gate, report gate, chain integrity. The ladder is the product's spine: an engagement literally cannot progress past a gate the protocol says a human or a replay must unlock.

## 4. Deployment architecture

Single-operator, single-host, fully local:

```
HOST (operator's machine)
 ├─ Hermes Agent (or Claude Code)  ← runs the orchestrator + spawns agents
 │    └─ pensieve skills/commands/agents installed per profile (install.sh)
 ├─ pensieve-sdk on PATH (~/.pensieve/bin)
 ├─ per-ENGAGEMENT docker stack (compose, project per engagement)
 │    ├─ pensieve-toolbox container (Kali-class tools; unprivileged,
 │    │   cap_drop ALL, no-new-privs — ADR-015)
 │    │   on network: pensieve-net ONLY (no default route)
 │    └─ squid egress sidecar (read-only conf; writable dstdomain files)
 │         lane 1: target allowlist (SCOPE.md-derived, scoped ports only)
 │         lane 2: provision lane (registries, only during ADR-014 windows)
 └─ engagement dirs (workspace, git repos) — the only durable state
```

- **No server, no DB, no telemetry.** PENSIEVE is files + containers + the operator's runtime. "Deployment" = `./install.sh` + `env.up` per engagement.
- **Host-lane exceptions** (ADR-008): tools that cannot containerize (e.g. Android emulators) run on the host behind the hook layer + ROE review — declared, not silent.
- **Environments:** one environment class (the operator's host); lab/ provides a self-contained Juice Shop environment for exercising the full loop; tests/ provides live-exit harnesses.
- **Scalability/availability [judgment]:** designed for one operator, one-to-few concurrent engagements (verified: per-engagement compose projects and networks isolate cleanly). Concurrency inside an engagement is bounded by the tier-clamped swarm. There is no HA story — by design; an engagement's availability is the operator's machine plus git.

## 5. Security architecture (the product's differentiator)

1. **Containment (network-first, ADR-003/030/031):** the toolbox has no route out except squid; the allowlist is GENERATED from SCOPE.md; target lane = scoped ports only; provision lane = registry domains in time-boxed windows; loopback in-scope targets refused at scope time; recon self-check asserts proxy transit (PASS/FAIL, not silence).
2. **Runtime hooks (defense-in-depth):** scope-guard parses host-side network-touching tool calls and hard-refuses out-of-scope hosts; injection-scan (ADR-018) flags prompt-injection-shaped TARGET CONTENT and arms against it — never silently filters evidence.
3. **Protocol gates (deterministic):** the status ladder refuses unlawful progress; findings gates refuse unvalidated reporting; validation controls refuse slop-class evidence; clientlist refuses coverage fabrication; the planner gate refuses invented checklist cites.
4. **Secrets hygiene:** vault (masked-only, stdin-only, rotation-preserving); sanitize output scrubbing; evidence warnings on vault key names; credentials never in the repo (guard-enforced).
5. **Supply chain:** SDK zero-dep (nothing to pull); toolbox tools pinned + hash-verified at build (httpx flavor case documented); host tools probe-and-instruct.

Residual risks (documented in ADR-003 and templates): DNS rebinding, CDN-shared IPs, redirect chains leaving scope — checked by the ROE-checker at plan approval, not silently "solved".

## 6. Data flow: input → output

**The testing data path (per checklist item):**
approved plan → isolated worker spawns (context: neutral contract + injected runbooks + plan) → commands execute INSIDE the toolbox through squid (in-scope only) → raw captures land in per-worker scratch → orchestrator merges serially into the evidence ledger (sha256 + hash chain, figures copied to evidence/figures/) → worker registers a DRAFT finding (CWE + vector; SDK computes severity) → independent validator replays from the writeup (controls enforced) → validated/rejected → report compiler assembles the deterministic skeleton; reporter writes only prose gaps; gate checks; human approves → deliverable folder / PDF / workbook export.

**The tracker data path (client checklist):**
client xlsx/csv → clientlist.import (position-keyed snapshot + pristine copy) → per-row verdicts via clientlist.write (validated tiers) → STATE digest progress → planner cites rows through the same gate → clientlist.export (drift-refused, byte-identical scenarios) → deliverable workbook.

**The state data path:** every workflow ends in state.set-status; the SDK writes STATE.md frontmatter + digest (next-action hints, clientlist progress); anything unreadable refuses fail-closed; git commits seal checkpoints (ADR-004).

## 7. Technology choices and why

| Choice | Why | Alternative rejected |
|---|---|---|
| Node.js (CommonJS) SDK, zero-dep | Deterministic, ubiquitous, nothing to install/upgrade; gates must not have a dependency failure mode | Python SDK (host python is env-managed, PEP 668 friction — proven on this host); Go (build toolchain for contributors) |
| Markdown prompt layer (commands/workflows/agents) | Runtime-portable (Hermes + Claude Code), git-diffable, LLM-legible; the GSD-proven pattern | Code-defined orchestration (runtime lock-in) |
| File state over DB | Resumability, auditability, git seal-ability; engagements are weeks long | SQLite (opaque to operator, merge-hostile) |
| Docker + squid for containment | Enforcement at the only layer an LLM cannot talk its way past | Prompt-advised scope (the industry default PENSIEVE exists to replace) |
| Declarative packs (pack.yaml + markdown) | Methodology changes without code; frozen format v1.0; authoring guide | Hardcoded methodology (stale, unreviewable) |
| Host-lane python with probe-and-instruct | xlsx/PDF/OCR need real libraries; keeping them OUT of the SDK preserves zero-dep; the operator stays in control of installs | Bundling deps (supply-chain + packaging burden) |
| AGPL-3.0-only (ADR-024) | Network-copyleft protects the practice's edge if hosted by others | MIT (free-riding risk on a services differentiator) |
| GSD lineage, not fork (ADR-001) | Rebuild the safety-relevant 5%; GSD's engine is dev-domain and fail-open | Forking 200 modules of someone else's cadence |

## 8. External integrations

- **Operator runtime (Hermes / Claude Code):** the only hard external dependency for agent execution; install.sh translates the neutral agent contracts per runtime (tool-name + model mapping); Hermes currently drives agents via the profile's delegation mechanism (first-class isolated spawn is the pending Hermes adapter).
- **Docker daemon:** toolbox + squid lifecycle (env.up/down/status).
- **Host python (probed):** openpyxl (xlsx), Pillow (figures), ReportLab (PDF), tesseract + xvfb + xterm (terminal figures).
- **Git:** evidence/state sealing; per-session commits are the engagement's checkpoint log.
- **NO cloud integrations, NO telemetry, NO LLM-API dependency in the SDK** (agents use whatever model their runtime provides; model choice is a runtime concern, ADR-006).

## 9. Failure model (what happens when X breaks)

| Failure | Behavior (by design) |
|---|---|
| Agent produces a wrong/out-of-scope command | Network layer refuses (in-scope only); hook layer refuses host-side; either way it's evidence, not damage |
| Agent claims a finding without proof | Draft stays draft; report gate refuses; validator replay decides |
| Validation evidence is weak (status-only) | SDK refuses the validated transition, naming the missing control |
| Evidence tampered after the fact | verify-chain fails (hash chain) |
| Client edits the workbook's scenario text mid-engagement | clientlist export refuses on hash drift |
| Target upgraded mid-engagement | Fingerprint diff voids retest verdicts; redo guidance |
| Corrupt/missing state file | SDK refuses fail-closed with the path named; never defaults |
| Wrong CLI flag | Refused with the accepted set (new verbs) |
| Toolbox image missing | install.sh builds it; missing base image = clear failure |
| Host python library missing | Probe-and-instruct: exact install command printed; no partial state |

## 10. Design invariants (the non-negotiables, all test-enforced)

1. SDK zero runtime dependencies. 2. Containment only ever tightens (every phase since v0.10 carried a tighten-only security review). 3. Checkpoints stay human-driven — no automated approvals. 4. Producer≠checker — the tester never validates its own finding. 5. Severities SDK-computed from vectors. 6. The OTP relay is never automated. 7. Client identifiers never enter this repo. 8. File state is truth; conversation is not.
