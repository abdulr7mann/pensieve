> **Provenance:** copied verbatim into the PENSIEVE repo on 2026-09-27 from
> `~/workspace/default/gsd-pentest-teardown.md` (author's working copy,
> dated 2026-09-20). This is the design-lineage study behind ADR-001 —
> the GSD v1.43.0-rc2 architectural teardown PENSIEVE's command/workflow/
> agent/sdk layers were adapted from (MIT © 2025 Lex Christopherson,
> attribution per README "License & lineage"). Referenced by
> docs/ROADMAP.md M0 exit evidence.

---

# GSD → Pentest: Architectural Teardown and Component Mapping

**Date:** 2026-09-20
**Sources (both cloned and read directly):**
- `gsd-build/get-shit-done` @ tag `v1.43.0-rc2` (commit f970c09, archived repo)
- `open-gsd/gsd-core` @ HEAD (v1.14.0, commit a839471, the active successor — "Open GSD")

---

## PART A — What GSD actually is (v1.43.0-rc2 teardown)

GSD is not a workflow checklist. It is a **meta-prompting operating system** that sits
between the user and any AI coding runtime, and turns one ambiguous goal into a
disciplined, stateful, verified pipeline of fresh-context subagent executions.

Verified surface at v1.43.0-rc2:
- 67 commands (`commands/gsd/*.md`)
- 88 workflow orchestrators (`get-shit-done/workflows/*.md`)
- 33 typed subagent definitions (`agents/*.md`)
- 61 shared reference docs, 35 artifact templates
- 13 runtime hooks, 71 Node CLI modules (`get-shit-done/bin/lib/*.cjs`)
- 89-file TypeScript SDK (`sdk/src/`), the `gsd-sdk query` bridge
- One installer that transforms all of the above into 15 different runtimes
  (Claude Code, Codex, Copilot, Cursor, Windsurf, Gemini, OpenCode, Kilo,
  Antigravity, Augment, Trae, Qwen, Hermes, CodeBuddy, Cline)

### A.1 The five design principles (the actual philosophy)

1. **Fresh context per agent.** Every subagent starts with a clean ~200k window
   containing exactly what it needs. Context rot is the enemy; the orchestrator
   stays at 30–40% while workers run clean.
2. **Thin orchestrators.** Workflow files never do work. They load context,
   spawn agents, route results, update state. "The orchestrator routes, it
   doesn't execute."
3. **File-based state.** Everything lives in `.planning/` as Markdown + JSON.
   No DB, no server. State survives `/clear`, is human-inspectable, and can be
   committed to git.
4. **Absent = enabled.** Missing config keys default to true. Users disable,
   never enable.
5. **Defense in depth.** Plans are checked before execution; execution is
   atomic per task; a verifier checks results against goals; a human UAT gate
   closes the loop.

### A.2 The layer architecture

```
USER  /gsd-command [args]
  │
COMMAND LAYER    commands/gsd/*.md     thin prompt wrappers: YAML frontmatter
  │                                     (name, allowed-tools), arg parsing,
  │                                     subcommands, security notes
  ▼
WORKFLOW LAYER   get-shit-done/workflows/*.md   fat XML orchestration prompts:
  │              <purpose> <process> <success_criteria>, inline bash, Agent()
  │              spawn specs, gate logic, state updates
  ▼
AGENT LAYER      agents/gsd-*.md        typed specialists, each fresh-context,
  │                                     completion markers (## PLANNING COMPLETE)
  ▼
CLI BRIDGE       gsd-sdk query <domain.verb>    deterministic compute that LLMs
  │              (89 TS modules ← 71 .cjs)      shouldn't do in-prompt: init
  │                                     compound-context loaders, config
  │                                     resolution, frontmatter CRUD, state
  │                                     mutation with lockfiles, slug/date
  │                                     generation, wave analysis, commits
  ▼
FILE STATE       .planning/             PROJECT/REQUIREMENTS/ROADMAP/STATE/
                 config.json + phases/ + quick/ + research/ + codebase/ ...
```

The CLI bridge is the most underrated piece. Every workflow starts with
`gsd-sdk query init.<workflow>` which returns one JSON blob with models
resolved, paths computed, config merged, IDs generated. This keeps the prompts
declarative and the behavior deterministic — and it's what makes the same
markdown runnable on 15 runtimes.

### A.3 The state model (`.planning/`)

| Artifact | Role | Pentest-relevant property |
|---|---|---|
| `PROJECT.md` | Vision, core value, validated/active/out-of-scope requirements, key decisions table | "Core value" = the ONE thing that must not fail; out-of-scope items carry *reasons* |
| `REQUIREMENTS.md` | Scoped REQ-IDs (v1/v2/out-of-scope) | Traceability: every plan must cite REQ-IDs |
| `ROADMAP.md` | Milestones → phases with status | Decimal phases (2.1) for inserted work |
| `STATE.md` | <100-line living digest: position, status, decisions digest, blockers, session continuity | Read first by every workflow; lockfile-guarded writes |
| `config.json` | mode (interactive/yolo), model profiles, workflow toggles, gates, safety, parallelization | Whole pipeline reconfigurable per project |
| `phases/XX-name/` | Per-phase: CONTEXT (user decisions), RESEARCH, PLAN(s), SUMMARY(s), VERIFICATION, UAT | One directory = full audit trail of a unit of work |
| `quick/YYMMDD-xxx-slug/` | Ad-hoc tasks with the same guarantees | PLAN + SUMMARY, tracked in STATE.md |
| `codebase/` | Brownfield map with `last_mapped_commit` frontmatter | Drift gate detects structural change post-execute |
| `todos/`, `threads/`, `seeds/`, `debug/`, `continue-here.md` | Capture, persistence, pause/resume | Pause/resume across sessions is first-class |

### A.4 The phase loop

```
Milestone (version cycle: named, requirements-bound)
  └─ Phase (bounded unit: one sentence goal, REQ-IDs, 1-N plans)
       Discuss → (UI spec) → Plan → Execute → Verify → Ship
```

Why each step exists (GSD's own reasoning):
- **Discuss** captures implementation decisions into CONTEXT.md before planning,
  so the planner doesn't guess "plausibly but wrongly."
- **Plan** = researcher → planner → plan-checker revision loop (max 3), plus
  requirement-coverage and decision-coverage gates. Plans are sized to fit one
  fresh context ("plans are prompts, not documents that become prompts").
- **Execute** = dependency-wave parallel executors, atomic commits per task,
  per-plan SUMMARY.md with self-check.
- **Verify** = verifier checks must_haves / REQ coverage / decision coverage →
  VERIFICATION.md; gaps generate targeted fix plans, not manual debugging.
- **Ship** = PR + archive + state transition, then the milestone closes.

### A.5 The agent model

- 33 typed agents in categories: researchers (4 parallel: stack, features,
  architecture, pitfalls), synthesizer, planner, roadmapper, plan-checker,
  integration-checker, executor, verifier, codebase-mapper, debugger, auditors
  (UI/security/nyquist), doc writers, profilers, analyzers.
- **Completion markers** as H2 ALL-CAPS strings (`## PLANNING COMPLETE`,
  `## ISSUES FOUND`, `## RESEARCH BLOCKED`) — the orchestrator regex-matches
  these to route. Formal handoff contracts: PLAN.md frontmatter must carry
  `wave`, `depends_on`, `files_modified`, `must_haves`; SUMMARY.md must carry
  commits table, deviations, self-check.
- **Wave execution:** plans grouped by `depends_on` into parallel waves;
  conflict prevention via `--no-verify` commits + `STATE.md.lock` (O_EXCL,
  stale-lock detection).
- **Model profiles:** quality/balanced/budget tiers resolved per agent type via
  `gsd-sdk query resolve-model`; per-runtime overrides; `inherit` defers to the
  runtime. Adaptive enrichment: on 1M-context models, executors/verifiers get
  extra cross-plan artifacts that wouldn't fit 200k.

### A.6 Context engineering machinery (the "context rot" solution)

- **Context budget rules:** orchestrator never reads agent bodies — frontmatter
  and status fields only at <500k window; full bodies permitted at ≥500k.
- **Degradation tiers:** PEAK/GOOD/DEGRADING/POOR with behavior changes;
  explicit warning signs (silent partial completion, increasing vagueness,
  skipped steps).
- **Two-stage namespace routing:** 6 meta-skills route to 86 concrete skills;
  the eager per-turn listing drops from ~2,150 to ~120 tokens.
- **Progressive disclosure:** workflows have enforced size budgets (XL 1700 /
  LARGE 1500 / DEFAULT 1000 lines, tested in CI); over-budget workflows get
  decomposed into dispatcher + modes/ + templates/ (see `discuss-phase/`).
- **MCP schema audit** as a documented pre-phase checklist (per-turn token tax).

### A.7 Gates, verification, security

- **Four canonical gate types:** pre-flight (block entry), revision (bounded
  loop back to producer, with stall detection), escalation (human decision),
  abort (stop, preserve state). A gate matrix assigns them per workflow step.
- **Verification chain:** plan-checker (pre-execution) → executor self-check →
  verifier (goal-backward against must_haves) → UAT (human) → ship.
- **Built-in security capability** (directly relevant to us):
  `workflow.security_enforcement` requires a `<threat_model>` block in every
  PLAN.md (STRIDE rows), an ASVS level, and `security_block_on` severity; the
  `ship:pre` gate halts if `SECURITY.md` has `threats_open != 0`.
- **Package legitimacy gate:** anti-slopsquatting pipeline — researcher runs
  `slopcheck`, tags packages `[VERIFIED]/[ASSUMED]/[SUS]/[SLOP]`; planner
  inserts `checkpoint:human-verify` before any non-verified install; executor
  never substitutes a failed package with a similarly-named one.
- **Prompt-injection defenses:** `gsd-prompt-guard` scans `.planning/` writes,
  `gsd-read-injection-scanner` scans Read-tool output for injected instructions
  in untrusted content, slug sanitization, `DATA_START/DATA_END` boundaries for
  artifact content interpolated into prompts.

### A.8 Hooks (advisory pattern)

statusline, context-monitor (warns at 35%/25% remaining), prompt-guard,
read-injection-scanner, read-guard (no edit before read), workflow-guard
(opt-in), update checks, session-state, validate-commit, phase-boundary.
All hooks fail silently, never block, never override the user — except where
safety demands it (worktree guards abort loudly).

---

## PART B — What Open GSD (gsd-core 1.14.0) changes

Same system, matured. The deltas that matter for us:

### B.1 The Capabilities framework — the key evolution

A capability is a **declarative extension pack**: one `capability.json` +
prompt fragments, declaring what it adds, when it activates, and what it gates.
45 ship in-tree (research, security, tdd, graphify, audit, ui, vscode, ollama,
llama-cpp, lm-studio, claude-orchestration, external-job…). Anatomy (verified
against `capabilities/security/capability.json`):

```json
{
  "id": "security",
  "skills": ["secure-phase"], "agents": ["gsd-security-auditor"],
  "config": { "workflow.security_enforcement": {"type":"boolean","default":true}, ... },
  "steps":        [{ "point": "verify:post", "ref": {"skill":"secure-phase"},
                     "produces": ["SECURITY.md"], "consumes": ["SUMMARY.md"],
                     "when": "workflow.security_enforcement", "onError": "halt" }],
  "contributions":[{ "point": "plan:pre", "into": "planner",
                     "fragment": {"inline": "Each PLAN.md must include a <threat_model> block…"},
                     "when": "workflow.security_enforcement" }],
  "gates":        [{ "point": "ship:pre",
                     "check": {"predicate": {"kind":"artifact-frontmatter-equals",
                               "artifact":"SECURITY.md","field":"threats_open","equals":0}},
                     "blocking": true, "onError": "halt" }]
}
```

Three injection mechanisms, three concepts:
- **steps** — run this skill/agent at lifecycle point X, producing artifact Y
- **contributions** — inject this prompt fragment into agent Z at point X
- **gates** — evaluate this predicate at point X; block on failure

Lifecycle point vocabulary (verified in src + capabilities):
`discuss:pre/post`, `plan:pre/post`, `execute:post`, `verify:pre/post`,
`ship:pre/post` (plus `execute:pre` in the engine).

Capabilities fail **open with a loud warning** if broken (#2009), and there's
a **Community Capability Registry** for third-party packs
(`gsd capability install`).

### B.2 EoS — Embeddable Orchestration System

A public, versioned Host-Integration Interface: six interface points
(command, dispatch, model, hooks, state, artifact), a `PROTOCOL_VERSION`
handshake, and imperative/declarative adapters. 14 runtimes now run through it
instead of bespoke wiring. New hosts: Kimi, ZCode, pi, VS Code extension.
Gemini CLI removed (discontinued upstream). A companion **`gsd-mcp-server`**
exposes the command/state interface points over stdio JSON-RPC.

### B.3 Other deltas

- Agent **`.compact.md` variants** (token-optimized twins) — 64 agent files.
- Skills-first installs (72 skills); hooks grew to 28 (per-runtime dialects for
  Cursor/Windsurf, secret-read-guard, write-guard, agent-isolation-guard).
- The engine (`src/`) is now 209 TypeScript modules: capability loader/
  lifecycle/trust/consent/ledger, hook-bus, install engine, runtime adapters,
  model catalog/resolver, state transitions, planning snapshots.
- Diátaxis docs (tutorials / how-to / reference / explanation).

### B.4 Which base to study

**Base on gsd-core's architecture, not the archived snapshot.** The v1.43
snapshot is the clearest read of the *concepts* (flatter, prose-documented);
gsd-core is the same concepts with the extension model formalized. For a new
system, the capability.json model (steps/contributions/gates at named
lifecycle points) is the single most valuable thing to steal — it is exactly
how you package *methodologies*.

---

## PART C — Component mapping: GSD → pentest system

The critical insight: **the lifecycle must be replaced, not reskinned.** The dev
loop (Discuss→Plan→Execute→Verify→Ship) is not the engagement loop. Everything
else — state model, agent model, context engineering, gates, bridge, hooks,
capabilities — maps.

### C.1 The engagement loop (replaces the phase loop)

```
Engagement (was: milestone — scoped, time-boxed, authorized)
  └─ Objective (was: phase — one attack surface / test class)
       Scope → Recon → Map → Plan → Test → Validate → Report → Retest
```

| Loop step | What happens | GSD analog |
|---|---|---|
| **Scope** | RoE interview: assets, exclusions, auth handling, data limits, DoS, third parties, emergency contacts → `ROE.md` + `SCOPE.md` | Discuss-phase (gray areas → locked decisions) |
| **Recon** | Passive + active discovery by parallel recon agents → `RECON/` artifacts | Research (4 parallel researchers) |
| **Map** | Attack-surface model: assets, endpoints, auth flows, trust boundaries → `ATTACK-SURFACE.md` + asset graph | map-codebase + graphify |
| **Plan** | Methodology-driven test plans per objective (checklists → tasks, tools, expected evidence, safety class) → `PLAN.md` | Plan-phase (planner + checker loop) |
| **Test** | Testing agents execute plans, capture evidence, log every action | Execute-phase (waves, atomic commits) |
| **Validate** | False-positive elimination: reproduce, prove impact, assign CWE + severity → `FINDINGS.md` | Verify (verifier vs must_haves) |
| **Report** | Draft → review → client-ready report; gate: no unverified findings | Ship + UAT |
| **Retest** | Re-run finding reproduction against fixes; close or reopen | Gap-closure replanning |

### C.2 Component-by-component

| GSD component | Pentest equivalent | Notes |
|---|---|---|
| Milestone | **Engagement** | Has signed authorization, not just requirements |
| Phase | **Objective** (e.g. "API authz / BOLA on /v1/accounts") | Same sizing rule: one sentence goal, bounded, verifiable |
| PROJECT.md | `ENGAGEMENT.md` — client, app, business context, **crown jewels** (the "core value" inversion: what must not be harmed/exposed) | Same evolution rules |
| REQUIREMENTS.md | `SCOPE.md` — in-scope assets with IDs (AST-xxx), out-of-scope **with reasons** | Out-of-scope-with-reasons is already GSD's pattern — it IS a RoE exclusion list |
| ROADMAP.md | `TEST-PLAN.md` — objectives with status | Decimal objectives for inserted findings-driven pivots |
| STATE.md | `STATE.md` — position, decisions, blockers, session continuity | Multi-day engagements make this MORE critical than in dev |
| config.json | `config.json` + `ROE` limits: mode (supervised/autonomous), allowed action classes, rate limits, evidence settings, model routing | yolo mode → autonomous mode is a **signed-authorization** question, not a toggle |
| Discuss-phase | **Scoping interview** — gray areas become: credentialed? data exfil limits? DoS allowed? business-logic abuse depth? | GSD's domain-probes heuristics become pentest probes (SEE/CALL/RUN/READ → users/data/money flows) |
| Researchers (stack/features/arch/pitfalls) | **Recon agents**: passive OSINT, infra/DNS, web surface, API schema, tech fingerprint + **methodology researcher** (which checklists apply: WSTG, API Top 10, ASVS, PTES) | Same parallel-then-synthesize pattern |
| Research synthesizer | **Attack-surface synthesizer** → ATTACK-SURFACE.md | |
| Planner | **Test planner** — plans cite AST-IDs + checklist IDs, declare tools, safety class, expected evidence (`must_haves` = "evidence of X") | "Plans are prompts" holds perfectly |
| Plan-checker | **ROE/safety checker** — does any task violate scope/action classes? + quality checker | Revision loop with iteration cap, same gates |
| Executor | **Testing agents** (recon runner, vuln tester, business-logic tester) | Worktree isolation → tool-run isolation (each run in own dir + burp project) |
| Atomic commits | **Atomic evidence commits** — every action logged: command, target, timestamp, raw output hash | Git becomes the activity log + chain of custody |
| SUMMARY.md | `RUN-LOG.md` per test run: actions, evidence links, deviations, self-check | Same frontmatter contract |
| Verifier / VERIFICATION.md | **Finding validator** / `VALIDATION.md` — reproduce independently, kill false positives, justify severity | GSD's "code that runs isn't code that works" → "a tool hit isn't a finding" |
| UAT (human gate) | **Authorization checkpoints** (exploit confirmation, data access depth) + client sign-off | Human gates are legally REQUIRED here, not optional |
| ship:pre gate (threats_open==0) | **report:pre gate** — every finding has: evidence, reproduction, CWE, severity rationale; zero unverified "criticals" | Same artifact-frontmatter predicate machinery |
| Security capability (threat_model in plans) | **Safety capability** — every test PLAN must include `<roe_check>` block (scope refs, action class, data handling, rollback) | Direct steal of capabilities/security |
| Package legitimacy gate | **PoC legitimacy gate** — verify public exploit/PoC provenance before execution (fake-PoC malware is a real attack vector); `[VERIFIED]/[ASSUMED]` tags, human checkpoint | Same threat model, different supply chain |
| prompt-guard + read-injection-scanner | **Target-content injection scanner** — a target app can prompt-inject the testing agent through responses. This defense is *more* necessary against adversarial targets | Escalate from advisory to blocking for agent actions |
| workflow-guard / read-guard hooks | **Scope guard hook (BLOCKING)** — tool calls targeting out-of-scope hosts are refused, not advised | The one place we break GSD's advisory-hook convention |
| context-monitor hook | Same + **rate-limit/WAF monitor** — detect blocking, backoff, alert | |
| gsd-sdk query bridge | `pt-sdk query` — init loaders, scope resolution, asset/graph queries, evidence hashing, finding frontmatter CRUD, state mutation | Same reasons: determinism, thin prompts |
| Two-stage namespace routing | Same (`pt-recon`, `pt-test`, `pt-report`… meta-skills) | Token economics identical |
| Context budget tiers | Same + harsher: security tool output is enormous (nmap/ffuf/nuclei) → raw output to disk, agents read digests only | |
| Model profiles | **Model routing incl. local** — quality/balanced/budget + `local` profile (llama.cpp on the 4090) for client-confidential engagements where data cannot leave the machine | gsd-core already ships ollama/llama-cpp/lm-studio capabilities — the pattern exists |
| Workstreams | **Concurrent engagements / per-asset streams** | Same inheritance model |
| pause-work / continue-here | Engagement pause/resume across days | Killer feature for week-long tests |
| extract-learnings / retrospective | **Methodology learning loop** — post-engagement, feed new TTPs/checks back into methodology capabilities | Compounding institutional knowledge |
| codebase/ + drift gate | `attack-surface/` + **surface drift gate** — new endpoints/hosts discovered mid-test → prompt re-map | Direct analog of last_mapped_commit |
| Installer (15 runtimes) | Same — install into Claude Code, Codex, Hermes, etc. | Reuse EoS adapter concept |
| Capability framework | **Methodology packs** — `owasp-api`, `wstg-l2`, `asvs-l2`, `ptes-infra`, `ad-enum`… each declares checklist steps, prompt fragments for the planner, and report gates | This is how the system stays universal instead of fintech-only |
| Community registry | Community methodology registry | Same governance |

### C.3 Proposed state layout (`.pentest/`)

```
.pentest/
├── ENGAGEMENT.md          # client, app, business context, crown jewels, decisions
├── ROE.md                 # signed rules of engagement (the authorization artifact)
├── SCOPE.md               # AST-xxx assets in/out + reasons
├── TEST-PLAN.md           # objectives roadmap
├── STATE.md               # <100-line digest: position, decisions, blockers, continuity
├── config.json            # mode, action classes, rate limits, model routing, evidence
├── ATTACK-SURFACE.md      # synthesized surface model (+ surface/ detail files)
├── recon/                 # PASSIVE.md INFRA.md WEB.md API.md TECH.md + SUMMARY.md
├── objectives/
│   └── 01-api-authz/
│       ├── 01-CONTEXT.md      # scoping decisions for this objective
│       ├── 01-RESEARCH.md     # methodology + surface research
│       ├── 01-01-PLAN.md      # test plan (checklist IDs, tools, roe_check, must_haves)
│       ├── 01-01-RUN-LOG.md   # executor activity + evidence links + self-check
│       └── 01-VALIDATION.md   # finding validation verdicts
├── findings/
│   ├── FINDINGS.md            # register (ID, title, CWE, severity, status)
│   └── F-001-bola-on-accounts/
│       ├── FINDING.md         # writeup: impact, repro, evidence refs
│       └── evidence/          # raw captures (hashed)
├── evidence/                # global evidence store, hash-indexed
├── quick/                   # ad-hoc tests (pt:quick)
├── report/                  # DRAFT.md → REVIEW.md → FINAL + client exports
├── retest/                  # retest plans + verdicts
└── continue-here.md
```

### C.4 Command surface sketch

```
/pt-new-engagement     scoping interview → ROE/SCOPE/ENGAGEMENT → recon → test plan
/pt-recon [N]          discovery for an objective (or standalone)
/pt-map                attack-surface synthesis / remap
/pt-plan-objective N   methodology → test plans (+ ROE checker loop)
/pt-test-objective N   execute plans, evidence capture, run logs
/pt-validate N         false-positive elimination, severity justification
/pt-findings           register ops (list/show/triage)
/pt-report             draft → review → final (report:pre gate)
/pt-retest             retest workflow
/pt-quick              ad-hoc test with GSD guarantees; --full for the whole pipeline
/pt-progress --next    auto-detect next step
/pt-status / /pt-resume
/pt-surface            enable/disable methodology packs at runtime
```

---

## PART D — What must be invented (not copied)

1. **Authorization as a first-class artifact.** GSD has no legal dimension.
   `ROE.md` is signed, versioned, referenced by every plan (`<roe_check>`), and
   enforced by a **blocking** scope-guard hook + abort gates. Autonomous mode
   requires explicit signed scope per action class. This is the system's
   license to operate.
2. **Evidence chain of custody.** Hash-indexed raw captures, immutable run
   logs, timestamps. GSD's git-commit discipline extends naturally but the
   artifact semantics are legal-grade.
3. **A real tool-execution layer.** GSD's executors run git/npm; ours run
   nmap, nuclei, ffuf, burp, hydra, custom scripts — needing: tool registry,
   output parsers → digests, per-run isolation, rate limiting, safety
   classification per tool invocation (passive/active/exploitative/destructive).
4. **Finding lifecycle.** draft → validated → reported → retested →
   closed/reopened, with CWE naming and CVSS-ish severity rationale (your
   existing conventions). GSD has nothing like this state machine.
5. **Report generation.** The deliverable is a document for a client, not a
   merged PR. Templates, finding register → report compiler, exec-summary vs
   technical depth modes.
6. **Retest loop.** Finding reproduction plans re-run against fixes; verdicts
   feed the register.
7. **Target-side prompt-injection defense.** GSD's injection scanners are
   advisory and aimed at protecting the repo; ours must assume the *target* is
   adversarial and gate agent actions on scanned content.
8. **Local-model routing for confidentiality.** Client data never leaves the
   building: `model_profile: local` (llama.cpp on your 4090) per engagement or
   per phase (recon on cloud, exploitation local).

---

## PART E — Naming (now that we know what it is)

The name should encode: meta-prompting orchestration + engagement lifecycle +
offensive security. "Pentest Framework / PTO" fails because it describes a
tool, not an orchestration philosophy.

| Candidate | Read | Tradeoffs |
|---|---|---|
| **Get Shells Done** | Direct GSD homage — "GSD for pentest" | Instantly communicates lineage and philosophy to anyone who knows GSD; playful. Con: profane-adjacent for client-facing artifacts; rides another project's brand |
| **Breach Core** | Mirrors "GSD Core"; professional | Strong, report-safe, offensive without being cute. Con: "breach" is the outcome clients fear — some will read it as adversary-emulation branding (which is arguably accurate) |
| **Spearhead** | The leading assault element | Professional, active, no collisions in sec tooling found in this pass. Con: less descriptive of the orchestration nature |
| **Tradecraft Core** | What a pentest actually is | Distinctive, professional, methodology-flavored. Con: slightly abstract |
| **Engage / ENGAGE Core** | The engagement lifecycle | Accurate (engagements are the unit), client-safe. Con: generic, weak searchability |

**Recommendation: _Get Shells Done_ if the homage appeals and the brand risk is
acceptable to you; otherwise _Breach Core_.** (Collision checks on npm/GitHub
needed at build time either way.) My lean given your client-facing fintech
practice: **Breach Core** for the system, with methodology packs named plainly
(`breach-owasp-api`, `breach-asvs-l2`).

---

## PART F — Build paths (decision needed before any implementation)

**Option 1 — Standalone system, GSD architecture, pentest lifecycle (recommended).**
Own repo, own loop (Scope→Recon→…→Retest), own state model, borrowing: two-layer
command/workflow split, pt-sdk bridge, capability.json model for methodology
packs, gates taxonomy, hooks pattern, EoS-style runtime installer.
Cost: we re-implement the engine pieces we need (thin at first — the .cjs
bridge is the only hard requirement).
Gain: the lifecycle actually fits engagements; safety gates are blocking;
release cadence is ours.

**Option 2 — Capability pack on top of gsd-core.**
Install gsd-core, ship `capabilities/pentest/*` + agents + skills.
Gain: free engine, installer, 14 runtimes, MCP server.
Cost: forced into Discuss→Plan→Execute→Verify→Ship and `.planning/` semantics;
engagement concepts (ROE, evidence, findings, retest) fight the host model;
blocking safety gates contradict upstream's fail-open capability philosophy
(#2009). You'd be bending someone else's dev tool into a security product.

**Option 3 — Hybrid: standalone core + gsd-core-compatible capability format.**
Option 1, but our capability.json stays schema-compatible with Open GSD's, so
methodology packs could later publish to their Community Registry and GSD users
could install individual packs.

Recommendation: **Option 1 with Option 3's schema compatibility.** Start
smallest-strong: engine = pt-sdk bridge + state model + 5 commands
(new-engagement, plan, test, validate, report) + one methodology pack
(owasp-api), install into your Hermes pentest profile first, Claude Code second.

---

*Awaiting your call on: (a) name, (b) build path, (c) first methodology pack.
No implementation until approved.*
