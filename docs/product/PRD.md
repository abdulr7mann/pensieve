# PENSIEVE — Product Requirements Document (v2)

**Status:** Current-state reference — 2026-11-19, after v0.13 close
**Supersedes for evaluation purposes:** docs/PRD.md (original DRAFT v0.1, 2026-09-20 — preserved unchanged as the intent baseline; the gap analysis cross-references it line by line)
**Basis:** code inspection (24 SDK modules, 714 tests, 14 workflows, 15 commands, 10 agents, 11 packs), all 33 ADRs in docs/ARCHITECTURE.md, the archived milestone records v0.6–v0.13, and hands-on verification of every v0.12/v0.13 feature.

> Reading convention: statements of fact about the product today are verified against the codebase or ADRs. Anything marked **[INTENT]** comes from the original PRD/vision and may or may not be built (see IMPLEMENTATION_GAP_ANALYSIS.md). Anything marked **[RECOMMENDATION]** is the author's judgment, not a decision.

---

## 1. What PENSIEVE is (one paragraph)

PENSIEVE is an **engagement operating system for AI-driven penetration testing** — an installable layer that sits between a human pentester (and their AI agents) and the engagement itself. It does not replace the tester's runtime (Hermes Agent, Claude Code) or their tools (a Kali-class toolbox container); it adds what neither has: file-based engagement state that survives for weeks, deterministic gates that refuse protocol violations (unvalidated findings ship nowhere; out-of-scope traffic is network-blocked, not advised against), evidence with chain-of-custody, client-checklist tracking, and a report compiler whose numbers come from code, never from a model's prose. It is "professional equipment" by design: it assumes the operator is authorized and does not police licensing — scope exists to configure containment and planning accuracy (owner decision, recorded in the original PRD).

## 2. The problems it exists to solve

The four walls from the original PRD remain the product's reason for being; each maps to a shipped mechanism:

| Problem (original PRD §1) | Shipped answer | Where |
|---|---|---|
| Context rot — a 3-day engagement does not fit one context window | Fresh-context typed agents per stage; all durable knowledge in engagement FILES (STATE.md, ATTACK-SURFACE.md, evidence ledger), not conversation | agents/, workflows/, file state |
| No shared memory across sessions | Entire engagement state is a flat directory tree; any new session reconstructs position from STATE.md alone (cold-resume proven live in M1 exit) | state.cjs, templates |
| No containment — agents will scan out-of-scope hosts | Two independent layers: network default-deny (squid allowlist generated from SCOPE.md, toolbox has no direct route) + blocking runtime hooks (scope-guard) | docker/compose, hooks/, scope.cjs |
| No verification discipline — "AI slop" findings | Producer≠checker: every finding is a draft until a DIFFERENT agent independently replays it; the report gate refuses while drafts exist; planted-FP rejection proven 10/10 live | findings.cjs, workflows/validate.md |

v0.13 added a fifth wall from practice: **the client's tracker is the contract** — real engagements run on client-issued checklists (regulator-mandated), and PENSIEVE now ingests them as first-class trackers (clientlist engine) instead of leaving that discipline outside the framework.

## 3. Vision and objectives

**Vision [INTENT, owner's words from original PRD §3]:** "the ONE install a pentester needs — it will install everything for them: the right tools, skills, agents, MCPs — and do the most accurate pentesting of any kind." Secondary ambition: open-source it for any professional tester (OSS publish track pending owner decision).

**Objectives, inherited from the original PRD (G1–G10) and tracked to state:**

| # | Original goal | Status (see GAP doc for evidence) |
|---|---|---|
| G1 | Structured, stateful, verified engagement via typed agents | Implemented |
| G2 | Out-of-scope actions refused by the system | Implemented (two layers, fail-closed) |
| G3 | No finding ships without independent PoC replay | Implemented (+ CWE-class controls in v0.13) |
| G4 | Engagements resumable from disk | Implemented |
| G5 | Methodology-agnostic declarative packs | Implemented (11 packs; format v1.0 frozen) |
| G6 | Route agent roles to local models for confidential work | Partially implemented (model translation at install; no interactive per-role picker) |
| G7 | Re-runnable proof: Nuclei template as report artifact | Partially implemented (template slot in validation flow; authoring is agent work) |
| G8 | Black/gray/white box × interactive/semi/yolo dials | Implemented (box level is a gated scope-time field; autonomy tiers clamp parallelism) |
| G9 | One install = complete AI pentest workbench | Partialially implemented (install provisions runtime+skills+agents+toolbox; MCP servers never shipped) |
| G10 | Checklist-extensible incl. user-supplied/regulator checklists | Implemented in v0.13 (clientlist engine) |

## 4. Users

**Primary persona — the consultant operator (you).** Runs multi-asset, checklist-driven engagements for regulated clients (fintech-heavy). Works through AI agents (Hermes profile) but demands: no fabricated coverage, evidence a client auditor can follow, deterministic severities, secrets never in transcripts, human gates at scope/plan/report, and the client's own workbook as the deliverable tracker. Nearly every v0.13 feature exists because this persona hit the wall in a real engagement.

**Secondary persona — the AI agent (the actual hands).** PENSIEVE's real "users" are the agents it orchestrates: they read workflows, call `pensieve-sdk` verbs, spawn as isolated subagents, and are constrained by the same gates. Design rule: anything an agent could get wrong is enforced in code, not prompted.

**Tertiary persona — future OSS adopters [INTENT].** A professional tester who clones the repo and runs `./install.sh`. Their needs (quickstart, CONTRIBUTING, CI) are staged in the OSS publish checklist, not yet shipped.

**Stakeholder persona — the client/auditor.** Never touches PENSIEVE; consumes its outputs (report, workbook exports, deliverable folders, red-boxed terminal figures, retest flip summaries). v0.13's evidence pipeline exists for this persona.

## 5. User journeys (as built)

1. **Start an engagement:** `/pensieve-new-engagement` → interactive scope interview (inline, by design) → ROE.md + SCOPE.md + config.yaml (box level, waivers) → checkpoint: scope approval recorded as frontmatter; `scoped→recon` refuses without it, and refuses white-box without source, gray/white without credentials (black passes).
2. **Recon:** isolated reconner subagents through the egress proxy → recon/{PASSIVE,INFRA,WEB,API,TECH}.md + FINGERPRINT.md baseline + SUMMARY.md → containment self-check asserts target traffic transited squid.
3. **Map:** attack graph built from scope + recon surface (in-scope only) → ATTACK-SURFACE.md + graph.json; shortest path from foothold to objective; chokepoints.
4. **Plan:** planner emits one plan per in-scope checklist item (pack items and/or imported client rows); every plan passes the ROE-checker; the auto-cite gate refuses plans citing checklist ids that don't exist; `planned→testing` refuses while any plan is unapproved (human approval as frontmatter).
5. **Test (swarm):** `/pensieve-test` fans out one isolated worker per APPROVED plan in capped waves (tier-clamped); workers act only through the toolbox/proxy, write evidence to per-worker scratch; orchestrator merges serially into the hash-chained ledger; producer≠checker preserved (worker findings stay drafts).
6. **Validate:** an independent validator replays each draft finding from the writeup alone; v0.13 controls: disclosure findings need body-quote evidence; TLS-floor findings need forced-protocol + control-cipher replays; status-only validations are refused by the SDK itself.
7. **Report:** report.compile assembles the deterministic skeleton (severity-sorted register, evidence manifests, attack path, figures interleaved with "what to look at" captions); the reporter agent writes only TODO prose; the gate refuses unresolved drafts, TODO placeholders, register divergence; human approval recorded; optional PDF (host-lane ReportLab) and deliverable-folder assembly (README + workbook export + per-sheet status + figures/).
8. **Client-checklist tracking (v0.13, parallel lane):** import the client's xlsx/csv → position-keyed rows with hash-frozen scenario text → three-tier verdicts written per row (No+done / No+N-A / EMPTY+blocker; Yes requires a finding id) → drift-refused byte-identical export back to the client.
9. **Retest:** fingerprint diff FIRST — drift aborts to re-fingerprint + redo guidance (verdicts measured against a different build are void); per-finding outcomes fixed (retested_pass) / retained (retested_fail); worse = new finding, never an overwrite; report gains the verdict-flip summary.
10. **Close:** gated archival — delivered|retesting + intact chain → stack down, RETROSPECTIVE.md, learnings → pack candidate pool (promotion is a human act), registry stamped.
11. **Credentials (v0.13):** vault.set (stdin-only) into a 0600 gitignored JSON-slot .env; masked read-backs only; rotation preserves old values; evidence text naming a vault key triggers a warning. OTP relays stay human by hard invariant (otp-relay reference + otp_watch consumption helper only).

## 6. Feature catalog

### 6.1 Shipped (verified in code and tests)

**Engagement core:** init/scope/state ladder with checkpoint frontmatter gates (ADR-023); box-level prerequisite gate (ADR-026); pause/resume with continue-here notes; registry with prune; engagement.audit (drift one command away); migrate from legacy layout.

**Determinism layer (pensieve-sdk, zero-dep Node):** ~70 CLI verbs across 24 modules; strict-args whitelists on the newest verbs; sanitizeError/sanitizeText output hygiene; deterministic CVSS scoring from vector (severity never estimated); SARIF ingest (drafts only) + export.

**Containment:** pensieve-net docker network (no direct route) + squid allowlist generated from SCOPE.md; two-lane egress — target only on scoped ports, registries only in provisioning windows (ADR-030); loopback-target fail-closed + proxy-transit self-check (ADR-031); blocking scope-guard hook; injection-scan hook (target-content prompt injection flagged, never silently filtered — ADR-018); WAF/rate-limit detection at the proxy (ADR-017).

**Agents & orchestration:** 10 typed agents (7 autonomous, isolated subagents on Claude Code; scoper inline by design; code-auditor for white-box); neutral agent contracts translated per runtime at install; per-item planner + capped-wave swarm with serial evidence merge (ADR-032); runbook injection into tester/reconner selected by active packs (ADR-028); `/pensieve-quick --item <ID>` single-runbook lane with full guarantees.

**Methodology knowledge:** 11 packs (owasp-api-v4 with 10 runbooks, web/asvs-l2 with auth runbooks, web/owasp-testing-checklist, web/unauth-perimeter with 10 body-over-status runbooks, mobile/owasp-masvs, infra/ptes-infra, ad/ad-killchain, cloud/cloud-cis, thickclient, whitebox/code-audit-core, fintech/practice-core); pack format v1.0 frozen + authoring guide; learnings loop (learn → candidate pool → human promote).

**Evidence & findings:** append-only hash-chained evidence ledger (ADR-016) with figure linkage (screenshot+caption, chain-covered); finding register with draft→validated|rejected|validated-static lifecycle; CWE-class validation controls; retest lane with fingerprint diff + flip summaries; report compiler (client/exec/retest variants) + verify gate + PDF (host lane) + deliverable-folder assembly; termshot/annotate_term/otp_watch host tools (probe-and-instruct).

**Client-checklist engine (v0.13):** import (csv native / xlsx via host-tool bridge), position-keyed ids, hash-frozen scenarios, three-tier verdicts, drift-refused atomic export, coverage in checklist.gate, STATE digest progress.

**Vault (v0.13):** as described in journey 11.

**Install (v0.12):** single `install.sh` (auto-detect runtime, --global/--local, toolbox auto-build, idempotent, backups, next-step print); old installers are thin delegates (ADR-033); README reduces to clone → `./install.sh`.

### 6.2 Planned / staged (approved, not built)

- **OSS publish track** (owner-approved strategy, checklist staged): fresh-squash public repo, private-context sweep, README quickstart (install → lab → first validated finding), CONTRIBUTING, CI. Awaiting owner go.
- **Knowledge distillation Track 2** (approved in principle, unscheduled): mobile RASP-neutralization ladder into owasp-masvs; token-family/OAuth analysis runbooks; reference/lessons-from-the-field; ROE template additions.
- **Hermes spawn adapter** (named "later milestone" since v0.11): first-class isolated subagent spawning on the Hermes runtime (today Hermes runs agents via the orchestrator's delegate mechanism; the translated-agent install path is Claude Code-native).

### 6.3 Missing / explicitly rejected

- **MCP server provisioning** — part of the original G9 vision; never shipped; the HexPensieve MCP-bridge approach was evaluated and rejected (ADR-008 owner decision: harvest knowledge, never the bridge runtime).
- **Pack registry publishing** (Open GSD capability.json compat, ADR-002) — explicitly an aspiration, never a format commitment.
- **Codex runtime** — evaluated and rejected (no blocking hook layer → enforcement would be soft).
- **Autonomous-by-default / SaaS** — permanent non-goals (original PRD §5, docs/ROADMAP.md "explicitly unscheduled").
- **Local-model routing UI** — ADR-006 records the decision and the deferred benchmark spike; no interactive picker exists.

## 7. Functional requirements (current contract)

Representative binding requirements, each test-enforced (714/713/0/1 suite):

- FR-1 Scope→recon refuses without approved SCOPE.md frontmatter; box-level prerequisites enforced per tier.
- FR-2 All test-target traffic transits the egress proxy; out-of-scope destinations unreachable from the toolbox; loopback in-scope targets refused at scope time.
- FR-3 Evidence records are append-only, hash-chained; verify-chain fails on any tamper; figures are chain-covered.
- FR-4 Findings lifecycle enforced in code: draft→validated|rejected|validated-static; report gate refuses unresolved drafts; attest-clean (evidence-bound) is the only zero-findings path.
- FR-5 Validation controls: TLS-floor CWEs require forced-protocol+control-cipher markers; disclosure CWEs require a real body-quote; refusals name finding+class+missing control.
- FR-6 Clientlist: scenario text hash-frozen; write touches only verdict/evidence/notes; export byte-identical; three-tier verdicts validated; coverage never fabricated (EMPTY requires a blocker note).
- FR-7 Severities are SDK-computed from CVSS vectors; the register is the only source of report numbers.
- FR-8 Planner auto-cite gate: unknown checklist/clientlist ids refuse the mapped→planned transition.
- FR-9 Retest: fingerprint diff first; drift voids verdicts; outcomes fixed/retained; worse registers a new finding.
- FR-10 Vault: values enter only via stdin; no output surface prints a value; rotation preserves old slots; 0600; gitignored.
- FR-11 Checkpoint transitions (scope/plan/report) refuse without recorded human approval.
- FR-12 max_parallel_items clamped by engagement intensity tier (ROE safety cap).

## 8. Non-functional requirements

- **NFR-1 Zero-dependency SDK:** node stdlib only; host-lane tools (python: openpyxl/Pillow/reportlab; xvfb/xterm/tesseract) are probe-and-instruct, never auto-installed.
- **NFR-2 Fail-closed everywhere:** unreadable/missing/corrupt state refuses rather than defaults; unknown CLI flags on new verbs refuse with the accepted set.
- **NFR-3 Output hygiene:** sanitizeError/sanitizeText scrub credential-shaped content; vault values unprintable by construction; evidence warns on vault key names.
- **NFR-4 File state over services:** no daemon, no DB; engagement state is a git-committable directory tree; PENSIEVE never phones home.
- **NFR-5 Portability:** bash + node + python3 + docker only; runs from a clone on Linux (macOS untested — assumption, flagged).
- **NFR-6 Test discipline:** strict TDD history; suite green before every commit; structure tests pin workflow content.
- **NFR-7 Confidentiality:** repo is OSS-bound — client identifiers never enter (untracked pre-commit denylist guard enforces); engagement data (workbooks, .env, evidence) lives in engagement dirs outside the repo.

## 9. Assumptions, constraints, dependencies

- **Assumptions:** operator authorization (professional-equipment stance); single-operator engagements (no multi-user concurrency machinery — verified unnecessary at current scale); engagements live under a workspace root the operator controls.
- **Constraints:** AGPL-3.0-only license (ADR-024) shapes what may be borrowed (MIT/GSD lineage attributed; AGPL projects like T3MP3ST off-limits as a base); zero-dep SDK invariant; host python is PEP-668-managed on this host (host-tools venv at ~/.pensieve/venv).
- **Dependencies:** Docker (toolbox + squid); node ≥ current LTS; python3 for host-lane tools; the operator's runtime (Hermes/Claude Code) for agent execution; xlsx via openpyxl (probed); PDF via ReportLab (probed).

## 10. Out of scope (today, with reasons)

SaaS/multi-tenant; autonomous walk-away mode; forensic-grade evidence (tamper-evident, not court-grade — ADR-004); policing tester authorization; CTF/benchmark optimization; iOS-device farm management (mobile pack exists; device logistics stay operator-side).

## 11. Success metrics (original five, all proven live at their milestone exits)

1. Full loop on a lab target producing a client-shaped report purely from file state — M0 exit (live Juice Shop dogfood).
2. Out-of-scope requests fail 100% from inside the toolbox — Spike-002 exit (8/8, zero DNS leak).
3. Cold-resume to correct next action from STATE.md alone — M1 live exit (functional pass; latency miss documented).
4. Planted false positives rejected at validation — M1 live exit 10/10 (plus the famous "false-false-positive": a planted FP that was actually true got VALIDATED with a forged replay).
5. PoC reproducibility via shipped templates/scripts — M3 exit (F-001 retested_pass / F-002 retested_fail live).

v0.13 adds a sixth, proven this run: **6. The client's checklist imports, tracks, and exports byte-identically with zero fabricated coverage** — orchestrator-verified end-to-end with a duplicate-row-number fixture.

## 12. Traceability

Every feature above traces to: an ADR (docs/ARCHITECTURE.md #1–33), an archived milestone record (.planning/milestones/v0.6–v0.13), suite tests (52 files), or a live verification transcript (.planning/phases/*-SUMMARY.md + the orchestrator's hands-on runs). The GAP document maps original intent → current state per goal.
