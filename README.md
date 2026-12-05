<p align="center">
  <img src="assets/logo/pensieve-logo.png" width="380" alt="PENSIEVE" />
</p>

# PENSIEVE

[![CI](https://github.com/abdulr7mann/pensieve/actions/workflows/ci.yml/badge.svg)](https://github.com/abdulr7mann/pensieve/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@abdulr7man/pensieve)](https://www.npmjs.com/package/@abdulr7man/pensieve)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A520-informational)
[![X](https://img.shields.io/badge/follow-%40abdulr7man-black?logo=x)](https://x.com/abdulr7mann)

AI agents run penetration tests. PENSIEVE keeps them in scope and makes them prove what they claim. Built for security engineers who want the AI help without the hallucinated findings.

## What you get

- The testing toolbox runs on an isolated Docker network. The egress proxy's allowlist comes from your written scope, so out-of-scope action can't happen, and a fail-closed runtime hook refuses out-of-scope commands as a second layer.
- A finding stays `draft` until a *different* agent replays its PoC. The report gate drops anything unvalidated.
- Scope verdicts, CVSS math, evidence hashing, and state transitions all live in `pensieve-sdk`, a zero-dependency Node core with 981 tests. The AI proposes; the SDK decides.
- Run engagements against your client's scenario workbook (xlsx). Every row comes back with a verdict, evidence figure, and POC, exported byte-exact.
- Scope, plans, and report each end at a gate you approve. The state machine refuses to skip one.
- All engagement state lives on disk. Any run resumes from where it stopped, even after a cold start.

## Overview

PENSIEVE turns a security-testing objective into an engagement: written scope, enforced containment, agents doing the work, humans at the checkpoints, and a report where every claim carries hashed evidence. The name is the pensieve, the basin that stores extracted memories for later replay. That is what the evidence ledger does.

It borrows its structure from [GSD](https://github.com/gsd-build/get-shit-done), a spec-driven execution system, and applies it to pentesting.

## Authorized testing only

Every engagement starts by recording who authorized it in `SCOPE.md` and `ROE.md`. PENSIEVE refuses to proceed without it, and you are responsible for that authorization.

## Usage

One command per phase. The gates are real: register a finding without an independent validation record and validation refuses it, naming what's missing.

Install once (below), then run `/pensieve-new-engagement` in your agent session. Hermes: start it anywhere and run the command — the scoping interview and every checkpoint come through the built-in question form. Claude Code, from a fresh working directory:

```bash
cd ~/engagements/acme-api     # a new, empty directory per engagement
claude                        # start Claude Code here, then inside the session:
#   /pensieve-new-engagement
#   /pensieve-scope        ← you approve the written scope before anything runs
#   /pensieve-recon … /pensieve-map … /pensieve-plan … /pensieve-test … /pensieve-report
```

**Stay in the loop as much — or as little — as you want.** The scoping
interview asks for the autonomy level, and it is a real dial, not prose:

- `supervised` — every checkpoint (scope, plans, report) comes back to you. The default.
- `semi-autonomous` — plan approvals are handled by the AI approver (guardrails + confidence floor); scope and report stay yours.
- `autonomous` — full walk-away: you provide the scope, then nothing is asked. Checkpoints are auto-RECORDED with `approved_by: autonomous-mode` provenance — recorded, never skipped — while the mechanical gates (evidence chain, report verify, containment, liveness) and real blockers (missing credentials, WAF, unreachable target) still stop and surface. Autonomy is not silence.

`pensieve-sdk scope.set-autonomy <level> --engagement <dir>` sets it directly.

**Or watch the whole loop on a safe lab**, nothing of your own needed:

```bash
bash lab/run.sh     # full engagement vs OWASP Juice Shop — contained, then torn down
AUTONOMY=autonomous bash lab/run.sh   # the SAME engagement, full walk-away: the state
                                      # machine auto-records every checkpoint
                                      # (approved_by: autonomous-mode) and the run
                                      # fails unless the provenance is on the artifacts
```

It runs init, scope, recon, map, plan, test, validate, report, retest, close. It finds a real unauthenticated flaw (`/ftp/` exposes a password vault and backups), writes a report, verifies the hash-chained evidence ledger, then removes the network. The annotated walkthrough is [`lab/CASE-STUDY.md`](lab/CASE-STUDY.md).

## Installation

The one-liner — it asks which agent(s) you run (Hermes, Claude Code, Codex, OpenCode, Cursor, Gemini, or all detected) and wires each one: skills and `/pensieve-*` commands, the scope-guard and injection-scan hooks, and the config/settings surgery. Self-contained: the SDK and skills are COPIED into `~/.pensieve`, so nothing references the npx cache.

```bash
npx @abdulr7man/pensieve
```

Flags when you do not want the picker: `--hermes --claude --codex --opencode --cursor --gemini`, or `--all` for every runtime detected. Scope with `-g/--global` (default) or `-l/--local` (this project's config only). For Hermes profiles: the installer ASKS which home(s) to wire — the default home, specific profiles, or all detected (your sessions run a profile; wiring only the default home is how `/pensieve-*` commands go missing). Pin it with `--profile <name>` or `--all-profiles`.

Markdown-only side path: `npx skills add abdulr7mann/pensieve` drops the skill into any skills-compatible agent — markdown only, no SDK, toolbox, or hooks; run the installer above for those.

From a git clone (contributors — same wiring, the scripts stay in the repo):

```bash
git clone https://github.com/abdulr7mann/pensieve.git && cd pensieve
./install.sh
```

## Uninstall

The exact inverse, in the same tool:

```bash
npx @abdulr7man/pensieve --uninstall
```

It sweeps both runtimes by default (every Hermes profile plus the Claude Code home), removing the home, skill symlinks, hooks, settings hook entries, and PATH lines. It only deletes what the installer recorded (an `INSTALL-MANIFEST.json` owns the removal list — plus the pre-manifest sweep for older installs): a dev skill you added yourself survives, and foreign hooks and settings entries stay. The registry, configs, and settings are backed up before anything is touched, `--legacy-strike` also clears STRIKE-era leftovers, and `--dry-run` prints every action first. Narrow the sweep with `--claude`, `--hermes`, or `--profile <name>`; `./uninstall.sh` from a clone does the same.

The installer auto-detects your runtime (the `claude` or `hermes` CLI on your `PATH`), or force one with a flag:

| Flag | Meaning |
|---|---|
| `--claude` | install for Claude Code (full wiring; home: `~/.claude`) |
| `--hermes` | install for Hermes (full wiring; home: `~/.hermes`) |
| `--codex` | install for OpenAI Codex (markdown wiring; `~/.codex/prompts`) |
| `--opencode` | install for OpenCode (markdown wiring; `~/.config/opencode/command`) |
| `--cursor` | install for Cursor (markdown wiring; `~/.cursor/commands`) |
| `--gemini` | install for Gemini CLI (TOML command wrappers; `~/.gemini/commands`) |
| `--all` | every runtime detected on the machine |
| `--global` | user-home install (default) |
| `--local` | this project only (`./.claude` or `./.hermes`) |
| `--profile <name>` | Hermes only: install into `<hermes-home>/profiles/<name>`; no default profile is assumed |

Markdown wiring is honestly labeled: the thin runtimes get the commands and the shared `~/.pensieve` SDK but no runtime-layer guard hooks — containment stays enforced by the SDK and the toolbox network for every runtime.

You need docker, Node.js ≥ 22, python3, and one runtime CLI. The contained `pensieve-toolbox:local` image builds automatically from your `pentest-toolbox:full` base image (`docker/Dockerfile.pensieve-toolbox`; bring your own base or edit the `FROM` line) and is reused on later runs. The installer is idempotent, backs up anything it touches, and puts `pensieve-sdk` on your `PATH` at `~/.pensieve/bin`.

The scope-guard hook only enforces inside an engagement directory, so your normal shells are untouched. Remove the whole install any time with `npx @abdulr7man/pensieve --uninstall`.

## The engagement loop

![PENSIEVE architecture & workflow](docs/pensieve-architecture.svg)

```
/pensieve-new-engagement → /pensieve-scope ──► you approve the written scope
/pensieve-recon → /pensieve-map → /pensieve-plan ──► you approve the plan
/pensieve-test (contained) → /pensieve-validate (independent replay)
/pensieve-report ──► you approve → delivered
/pensieve-retest (evidence-bound) → /pensieve-close (retrospective → learnings)
```

Each phase is one AI agent run. Every claim is bound to hashed evidence, and any run can resume from disk.

## Commands

| Command | What it does |
|---|---|
| `/pensieve-new-engagement` | scaffold an engagement |
| `/pensieve-scope` | interactive scoping → `SCOPE.md` / `ROE.md` (human-approved) |
| `/pensieve-recon` · `/pensieve-map` | contained recon → attack surface |
| `/pensieve-plan` | attack plans from methodology packs (human-approved) |
| `/pensieve-test` | contained testing; every claim → hashed evidence |
| `/pensieve-validate` | a *different* agent replays each finding |
| `/pensieve-report` | validated findings only → report (human-approved) |
| `/pensieve-retest` · `/pensieve-close` | evidence-bound retest; gated close-out → learnings |
| `/pensieve-quick` | one ad-hoc in-scope test, full guarantees |
| `/pensieve-progress` · `/pensieve-resume` · `/pensieve-pause` | status / resume / park, all from file-truth |

## How it works

Four design choices do the work. The full rationale is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (33 ADRs).

1. **Containment by construction.** The testing toolbox runs on an isolated Docker network with no route out. A squid egress proxy enforces an allowlist generated from `SCOPE.md`, and a fail-closed runtime hook refuses out-of-scope commands as an independent second layer.
2. **Files over conversation.** All engagement truth lives on disk at the engagement root: SCOPE, ROE, attack surface, plans, runs, findings, evidence. Agents read and write through contracts, so any run cold-resumes from files.
3. **Determinism over cleverness.** `pensieve-sdk` owns scope verdicts, CVSS math, evidence hashing, the findings gate, and state transitions. The agents never get to decide these.
4. **Proof or it didn't happen.** A finding is `draft` until a different agent replays its PoC. The report gate drops anything unvalidated, and retest verdicts bind to re-verified evidence the same way.

## Repository layout

| Path | What |
|---|---|
| `src/pensieve-sdk/` | the deterministic core: 34 lib modules, 92 CLI verbs, 981 tests (TDD) |
| `agents/` | 9 agent contracts (reconner, mapper, planner, tester, validator, reporter, roe-checker, scoper, code-auditor) |
| `workflows/` | 14 `/pensieve-*` workflows with checkpoints and success criteria |
| `packs/` | 10 methodology packs (OWASP WSTG, OWASP API, ASVS-L2, PTES, MASVS, CIS, AD, …) — see [`docs/PACK-FORMAT.md`](docs/PACK-FORMAT.md) |
| `runtimes/` | Hermes skill and scope-guard hooks, Claude Code settings snippet; runtime `install.sh` entrypoints are thin delegates to the one `install.sh` |
| `tests/` · `spikes/` · `lab/` | SDK suite and containment self-check; feasibility proofs; first-engagement demo |
| `docs/` | ARCHITECTURE (33 ADRs), ROADMAP, PACK-FORMAT, RUNBOOK-FORMAT, PRD, RISKS |

## Status

v1.0.0. `pensieve-sdk` passes 942 tests and the whole loop has run live, end to end, on a real authorized target. History and what's next: [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Feedback and contributing

Questions, ideas, and field reports go in [Discussions](https://github.com/abdulr7mann/pensieve/discussions); bugs and feature requests in [Issues](https://github.com/abdulr7mann/pensieve/issues). For PRs: the SDK is strict TDD, so add a failing test first and keep `cd src/pensieve-sdk && npm test` green. New engagement logic belongs in the SDK, not in agent prose. See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

GNU AGPL-3.0-only (see [LICENSE](LICENSE)). The network-copyleft clause is deliberate: a modified PENSIEVE offered as a network service must publish its changes, so improvements stay in the open.

Built on, with attribution: agent-contract patterns adapted from [GSD](https://github.com/gsd-build/get-shit-done) (MIT); CVSS v4.0 from FIRST.ORG (BSD-2-Clause, in `src/pensieve-sdk/lib/vendor/`); checklist content from OWASP WSTG and the OWASP API Security Top 10 (CC-BY-SA-4.0).
