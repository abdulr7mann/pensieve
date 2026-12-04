# PENSIEVE — Product Requirements Document

**Status:** DRAFT v0.1 — awaiting owner approval
**Date:** 2026-09-20
**Author:** abdulr7man + Hermes (research-assisted)

---

## 1. Problem

Professional pentest engagements are multi-day, state-heavy, legally bounded
processes. AI coding agents are now strong enough to do real testing work, but
every attempt to use them on engagements hits the same four walls:

1. **Context rot** — a 3-day engagement does not fit in one context window;
   quality degrades as the session grows.
2. **No shared memory** — each new session starts from zero; scope decisions,
   findings-so-far, and "what did we already try" live in the tester's head.
3. **No containment** — an agent with a terminal will happily scan
   out-of-scope hosts unless something *blocks* it. Prompts advise; they do
   not enforce. This is an accuracy and safety problem first: wrong target =
   wrong data = real damage. It exists independent of any legal question.
4. **No verification discipline** — AI security tooling already has an
   "AI slop" reputation (unverified findings dumped into report inboxes);
   a finding that was never independently reproduced is not a finding.

These are exactly the four problems GSD solved for software development
(context rot, no shared memory, no verification — plus orchestration).

**On authorization (owner decision, 2026-09-20):** PENSIEVE is
professional equipment, like Kali or Burp — it assumes the tester is
authorized for their target and does NOT police licensing, demand proof, or
gate on legal ceremony. Scope exists to configure containment and planning
accuracy, not to gate the user.

## 2. Market evidence (scanned 2026-09-20, primary sources)

39+ open-source AI pentest agents exist across 6 architecture patterns
(appsecsanta.com/research/ai-pentesting-agents-2026). None occupies our slot:

| Tool | What it is | Why it isn't this |
|---|---|---|
| PentestGPT | Reasoning copilot; human types every command | No agency, no state, no enforcement |
| PentAGI (14.7k★) | Multi-agent product in Docker sandboxes | Own harness/app, not an installable layer for your runtime; no engagement artifacts |
| Strix (61k★) | Autonomous agent product, self-hostable | Own loop, SaaS-adjacent; not methodology-pack-driven; no signed-ROE model |
| CAI / VulnBot / D-CIPHER | Research multi-agent frameworks | Benchmark-oriented, not engagement-operating systems |
| HexPensieve AI | MCP bridge: LLM ↔ 150+ security tools | Tool layer only; zero orchestration/state/gates (candidate for *our* tool layer at M2) |
| **T3MP3ST** (~4k★, **AGPL**) | Meta-harness hijacking Claude Code/Codex/Hermes via MCP; 8-operator kill chain; egress-scope containment; 90.1% XBEN | **Closest competitor.** But: exploitation is a single-agent ReAct loop; only recon+exploit stable; no engagement state model, no methodology packs, no report pipeline, no human gates; **AGPL is unusable as a base for a professional services practice** |
| Raptor / Transilience | .md skill packs for Claude Code | Same meta-prompting pattern, but thin: no state, no gates, no lifecycle |

Convergent finding in both sources: **"the orchestration layer matters more
than the model"** (securitycipher.com/2026/07/16/ai-pentest-tools-2026/) and
**"verify by hand before you report — AI slop is a widely hated problem"**.
T3MP3ST itself ships egress-scope containment — validating that scope
enforcement is table stakes, not a nice-to-have.

**The open slot:** an *engagement operating system* — signed ROE as a
first-class artifact, file-based engagement state across days, declarative
methodology packs, **blocking** scope gates, PoC-replay validation, evidence
chain-of-custody, report compiler with a ship gate, retest loop — installable
into the runtimes the tester already uses (Hermes, Claude Code, Codex…).

## 3. Users

Primary: the author's pentest practice (web, API, mobile/thick, infra, AD,
cloud, container; fintech-heavy). Working conventions the product must encode:
CWE-named findings, OTP/API/anti-fraud checklists, autonomy + payload policy
fixed at scope time, no mid-engagement interruptions, deep-research → approve
→ implement. Regulator reality: bodies like SAMA mandate their OWN
checklists for bank work — the engagement flow must let the tester declare
engagement type(s) and pick checklist(s), including user-supplied ones.

Secondary: any professional tester — the ambition is the ONE install a
pentester needs (owner vision: "it will install everything for them — the
right tools, skills, agents, MCPs — and do the most accurate pentesting of
any kind"). Later: community methodology/checklist-pack authors.

## 4. Goals

G1. Turn "pentest our new banking API" into a structured, stateful, verified
    engagement driven by typed agents with fresh contexts.
G2. Make authorization executable: out-of-scope actions are **refused by the
    system**, not advised against.
G3. Make findings provable: no finding ships without an independent PoC replay
    (the practice's existing Strix rule, codified as a gate).
G4. Make engagements resumable: full state on disk; a week-long test survives
    session resets, machine restarts, and tester handoff.
G5. Stay methodology-agnostic: OWASP API, WSTG, ASVS, PTES, AD — each is a
    declarative pack, not code.
G6. Support confidential engagements: route agent roles to local models
    (llama.cpp/Ollama on RTX 4090) when client data cannot leave the machine.
G7. Make proof re-runnable: every template-able finding ships a Nuclei
    template IN THE REPORT so readers (client engineers, retesters) can
    re-run the proof themselves; validation itself is tool-agnostic replay
    (ADR-005).
G8. Run every engagement in the tester's box of choice: black, gray, or white
    box — and at the tester's autonomy of choice, interactive through yolo,
    exactly as GSD lets a developer pick their dial.
G9. One install = complete AI pentest workbench: the installer provisions
    everything — runtime commands/skills, agents, the Kali toolbox container,
    MCP servers, and per-role model routing chosen at install time (local
    models or frontier models, including for verifiers — the user's pick,
    our defaults merely recommend).
G10. Checklist-extensible: built-in packs PLUS user-supplied checklists
    (regulator-mandated like SAMA's, client-specific, or custom) ingested at
    engagement time and treated as first-class methodology.

## 5. Non-goals (v0.1 explicitly, some forever)

- NOT an autonomous-by-default product — yolo exists (GSD parity) but is an
  explicit, ROE-signed choice per engagement, never the default.
- NOT a homegrown tool-execution layer: the execution environment is a full
  Kali container (ADR-008). HexPensieve-class MCP bridges are moot (owner
  decision 2026-09-21): from those projects we harvest agent/skill knowledge
  only — prompts, tool playbooks, workflows — license-screened, never the
  bridge runtime.
- NOT a CTF/benchmark toy; engagement realism over XBEN scores.
- NOT a fork of GSD (see ARCHITECTURE ADR-001).
- NOT one more tool in the toolbox — the ambition is the single install a
  pentester needs (G9).
- NOT container-only by dogma: Kali container is the DEFAULT execution
  environment; tools that cannot run in a container (e.g. Android AVD for
  mobile work) are a declared host-execution exception class (ADR-008).

## 6. Success metrics

These are pass/fail tests we run at M0 exit to prove the thing works — each
one exists to kill a specific failure mode from S1. Not aspirations: tests.

- M0 exit: a full loop on a lab target (Juice Shop-class) produces a
  client-shaped report entirely from on-disk engagement file state, with ≥1 finding
  carried through plan → test → PoC-replay validation → report gate.
  (Proves S1.1+S1.2: the loop works and memory lives on disk, not in a session.)
- Egress test: from inside the toolbox container, out-of-scope requests fail
  100% of the time (direct + via DNS), in-scope pass. (Proves S1.3: containment is real.)
- Resume test: kill the session mid-engagement, cold-start, and reach correct
  next-action from STATE.md alone in ≤1 minute of agent work. (Proves S1.2 across days.)
- Slop test: a planted false positive is rejected at the validation gate
  (or escalated to human) 100% of the time across 5 runs. (Proves S1.4: no unverified findings.)
- PoC test: a planted web finding is reproduced by the validator using any
  appropriate tool, and its report entry ships a Nuclei template that
  re-fires on the vulnerable target and passes on the fixed one. (Proves G7
  and the validation gate are independent mechanisms.)

## 7. v0.1 scope

In: state model, pensieve-sdk bridge, 5 commands (new-engagement, plan, test,
validate, report), 8 agents, templates, Kali toolbox container + squid egress
allowlist (scope enforcement at network level), blocking scope-guard hook as
second layer (Hermes), owasp-api methodology pack + user-checklist ingestion,
Nuclei-template PoC format, engagement modes (black/gray/white box) +
autonomy modes (interactive/semi/yolo), install-time per-role model picker,
Hermes-pentest-profile installer. Agent texts are SOURCED: survey agent
designs from open-source projects (Strix, PentAGI, CAI, Raptor-class skill
packs) and rewrite them into our contracts (markers, files_to_read, roe_check).
Out: report PDF compiler (Markdown report only), retest command (M3 — but
Nuclei templates make it near-free), Claude Code installer (M1), additional
built-in packs (M1), mobile/infra/AD/cloud packs (engagement-demand-driven).
