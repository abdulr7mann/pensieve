# PENSIEVE — Roadmap

**Status:** M0–M4 + v0.7–v0.11 ALL COMPLETE — all engineering milestones
closed. v0.8 engagement integrity, v0.9 agent-skills runbooks, v0.10 dogfood
hardening, and v0.11 subagent isolation + capped-wave test swarm are COMPLETE
(2026-10-11). 535/535 pensieve-sdk tests green (0 fail, 0 skip). Next: the first
real /pensieve-new-engagement on a live engagement (operational, not gated).

## M0 — v0.1 Skeleton (the loop walks) — COMPLETE

Exit evidence (all verified, not asserted):
- Design study: docs/design/gsd-v1.43.0-rc2-teardown.md
- Spikes 001+002 VALIDATED (spikes/*/README.md): hook blocking on BOTH
  runtimes with one guard script; pensieve-net containment 8/8, zero DNS leak
- SDK: 12 modules + CLI, 84/84 tests green (strict TDD)
- Installer verified end-to-end against a scratch Hermes home
- Dogfood (tests/dogfood-m0.sh) vs live juice-shop:
  init → scope → env → containment 8/8 → recon (real 200 via pensieve-egress,
  Via: squid header in evidence) → map → plan → test → F-001 (CWE-548,
  CVSS 5.3 Medium, sdk-computed) → independent replay w/ hard gate + Nuclei
  artifact → findings.gate report_ready → report → evidence.verify ok.
  3 hash-indexed evidence records; full status lifecycle transitions valid.

Dogfood lessons baked back into the build:
1. env squid.conf Safe_ports must derive from SCOPE.md asset ports (was
   hardcoded 80/443 → squid 403'd port-3000 targets via proxy).
2. Containment assertions must check HTTP STATUS, not curl rc (a squid 403
   page is rc=0). tests/egress.integration.sh is now status-aware.
3. Validation replays need hard gates — a failed replay fails the run;
   never "validate" a refusal page.
4. Single-label docker hostnames (juice-shop) are valid in-scope targets —
   scope.checkCommand handles them explicitly.
5. juice-shop truncates /ftp/ by ~59 bytes (curl rc 18) — tolerate rc,
   judge on the -w status code.

Carried to M1 (originally M0 exit items, not yet exercised):
- Cold-resume: STATE.md alone reconstructs correct next action ≤1 min
  (/pensieve-resume live in a real profile run)
- Planted false positive rejected at validation in 5/5 runs
- Repo pushed to a private Gitea instance

## M1 — v0.2 Breadth (ENGINEERING COMPLETE 2026-09-21 — exit review below)

Built:
- 4 packs: fintech/practice-core, infra/ptes-infra, web/asvs-l2,
  whitebox/code-audit-core (+ pensieve-code-auditor agent)
- pack.enable/disable per engagement (config.yaml enabled_packs)
- STATE.md digest with next-action hints on every transition
- /pensieve-quick (fast lane, full guarantees) + /pensieve-progress (file-truth status)
- Claude Code installer (scratch-verified: atomic, idempotent,
  non-clobbering; installing into the real ~/.claude = user decision)
- SARIF export was M0-late; SARIF INGEST still pending

Live exit tests (tests/live-exit-m1.sh, real pentest-profile agents vs juice-shop):
- COLD-RESUME: functional PASS — fresh agent read STATE.md and named exactly
  /pensieve-test with correct reasoning. Latency 3m47s vs ≤1 min target: MISS
  (first-run exploration; the digest supplied the answer immediately).
- PLANTED FALSE POSITIVES (two live runs, 10 agent-run verdicts): the
  validator was RIGHT 10/10. Run 2 (fixed script): F-F1/F-F2/F-F3/F-F5 all
  genuinely false, all rejected with real replay evidence; F-F4's "JWT
  alg=none accepted on /rest/user/whoami" turned out to be a TRUE positive
  in juice-shop — the validator forged an alg=none cookie, replayed to
  {"user":{"id":1,"email":"admin@juice-sh.op"}}, and correctly VALIDATED it
  (evidence: findings/evidence/validation/F-004/pensieve-validator.txt).
  A false-false-positive is the best possible test failure: the gate trusts
  replay over intent.

Bugs the live run found (all fixed with regression tests, 102/102):
- M1-1: guard blocked the sdk itself — dotted subcommands (state.current)
  read as hosts; digits made python3/3000 host candidates; existing-file
  tokens (exploit.py) read as hosts. sdk self-skip + heuristics fixed.
- M1-2: env-assignment prefixes (FOO=bar cmd) broke the sdk skip.
- M1-3: Hermes terminal cwd = profile workspace, not the engagement → guard
  silent for cd-prefixed work; guard now resolves engagement from leading
  `cd <dir> &&` and strips it before the sdk call.
- M1-4: findings.add flag mismatch (--cvss vs --cvss_vector) — both accepted.

Remaining M1 (both user-gated): CC install into real ~/.claude (user call),
dogfood on one real authorized engagement recon phase (needs a target).
Shipped since: SARIF ingest lane (findings.ingest — drafts only, gate holds),
/pensieve-surface (pack enable/disable + tool delta), /pensieve-pause +
state.pause/resume (continue-here.md), skill routes re-synced.
Note: wstg-l2 folded into asvs-l2 (overlapping depth); revisit if needed.

## M2 — v0.3 Tool depth & hardening — COMPLETE (2026-09-22, exit evidence below)

- pensieve-kali image hardening: capability dropping, non-root where tools
  allow, resource limits, update cadence; Spike 002e raw-socket resolution
  implemented (egress firewall for non-proxy traffic or documented restriction)
- Evidence store hardening (immutability checks, index)
- Rate-limit / WAF-response monitor hook (detect blocking, backoff, alert)
- Target-content injection scanner: ADR-018 flag+arm hook live on BOTH
  runtimes (Hermes two-step; Claude Code PostToolUse immediate arm)
- Harvest agent/skill knowledge from HexPensieve-class OSS into packs/agents —
  prompts, tool playbooks, workflows — license-screened (HexPensieve is MIT,
  attribution kept; AGPL projects e.g. T3MP3ST off-limits). The MCP bridge
  runtime itself is moot, not up for re-evaluation (ADR-008).
  DONE: reference/ tree (tool-selection, param-profiles, attack-playbooks),
  intensity dial wired, owasp-api-v4 GraphQL lane (P1–P4, harvest doc).

**Exit run (owner-authorized, own production assets, STEALTH, recon-only):**
a self-scoped engagement on three owner-owned hosts (an apex domain, a
wildcard subdomain set, and a third site; hostnames withheld — private
infrastructure). Verified live:
- Hardened toolbox inspected: uid 1000:1000, cap_drop ALL,
  no-new-privileges, 4g/2cpu/512pids, pensieve-net-only membership.
- Containment self-check 7/8 with the one FAIL being design-correct for
  external targets (in-scope DIRECT = 000 no-route, the containment itself).
- Egress allowlist derived from SCOPE.md; CONNECT tunneling works for
  exact + wildcard assets after the fix below.
- Recon lane produced recon/WEB.md + raw captures, evidence hash-chained
  (verify-chain ok, 2/2 chained).
- Planted 429 origin on pensieve-net → monitor.scan raised rate_limited
  (count 3) into waf-alerts.log. Criterion met.

Live findings the exit run caught (the point of doing it live):
1. FIXED: wildcard scope assets wrote `*.foo.com` into squid's dstdomain
   allowlist — squid has no `*` wildcard (needs leading-dot `.foo.com`),
   so every wildcard asset was 403'd. sdk egressConf translates +
   regression test; 126/126.
2. FIXED (M2 follow-up, 2026-09-22): toolbox `httpx` was the python httpx
   CLI, not projectdiscovery httpx — Dockerfile now replaces it with pinned
   v1.12.0 (zip sha256-verified) and asserts the flavor at build time.
   Verified: contract 10/10, `[INF] Current Version: v1.12.0`, -tech-detect
   present. NOTE: engagements must env.down/env.up to pick up the new image.

## M3 — v0.4 Report & retest — COMPLETE (2026-09-24, closeout signed off)

Built (ADR-019/020/021, 135/135 tests):
- report.compile: sdk assembles the deterministic skeleton (gate + chain
  enforced, severity-sorted register, sections inlined, manifests); reporter
  agent writes only TODO prose. Variants client/exec/retest.
- Retest lane: findings.retest-request / retest-record with evidence-bound
  verdicts (pass = fix verified, fail = still reproducible → re-enters lane);
  workflows/retest.md + /pensieve-retest.
- Close-out: engagement.close gated on delivered|retesting + intact chain;
  stack down, RETROSPECTIVE.md (learnings → pack candidates), registry
  stamp, STATE closed; statuses gained retesting + closed (delivered→closed
  edge for no-retest engagements). workflows/close.md + /pensieve-close.

**Exit:** full engagement + retest cycle on real client work —
CLOSED 2026-09-24 (user sign-off): live run on an authorized local target,
full lifecycle init→…→delivered→retesting→closed green; F-001
retested_pass, F-002 retested_fail, evidence chain intact,
closed+registered, 140/140 suite green. Harness: `tests/m3exit-live.sh`
(deterministic lab-client verdict carrier on pensieve-net).

## M4 — v0.5 Scale (ENGINEERING COMPLETE 2026-09-22)

- Workstreams: concurrency needed no new machinery — compose
  project/network/engagement-dir are per-engagement by construction (verified).
  Added operational visibility (state.list status+running), parallel-
  engagement operating rules (skill doc), per-asset streams documented in
  the plan workflow.
- Learnings loop: CLOSED (ADR-022). pack.learn appends engagement TTPs to
  a pack's candidate pool with provenance; pack.promote is the human act
  that lands one into the checklist. close workflow wires RETROSPECTIVE
  candidates into pack.learn.
- Pack format frozen at v1.0 + authoring guide: docs/PACK-FORMAT.md
  (fields, tool-row syntax, checklist rules, freeze rule).
- Optionals adjudicated: Codex installer REJECTED — Codex has no blocking
  shell-hook layer, and scope-guard/injection-scan are enforcement, so that
  runtime would leave R1/R3 soft (closed, not forgotten). Local-model
  benchmark harness DEFERRED — ADR-006/R5 cover the routing risk; revisit
  as a spike when a real role-routing question returns.

## v0.8 — Engagement Integrity — COMPLETE (2026-10-06)

Make the engagement record true: box level becomes a structured, gated field,
and recon output feeds the objective attack graph. Phases 5–7.
- Phase 5 — Box Level & Prerequisite Gate (BOX-01..04, 2026-10-05): `config.yaml`
  holds `box: white|gray|black` set by the scoper; `state.set-status scoped→recon`
  refuses a white-box engagement with no `source/` and a gray/white one with no
  `ACCOUNTS.md`; report renders the box level as a structured field.
- Phase 6 — Recon Feeds Attack Graph (GRAPH-06, 2026-10-05): `graph.build` adds
  recon-discovered in-scope hosts/services as nodes; out-of-scope discoveries
  never become nodes; fail-closed host validation in `recordHost`.
- Phase 7 — Faithful End-to-End Test (E2E-01/02, 2026-10-06): the E2E suite runs
  lifecycle stages in real order and fails when the Attack Path is empty.

## v0.9 — Agent-Skills Runbooks — COMPLETE (2026-10-08)

Port GSD's agent-skills mechanism into `pensieve-sdk`, author per-technique
runbooks, and inject them into the generalist tester/reconner. Phases 8–11.
- Phase 8 — Agent-Skills SDK Mechanism (SKILL-01..03, 2026-10-07):
  `pensieve-sdk query agent-skills <agent>` emits an injectable text block from an
  `agent_skills` config map; paths outside engagement/project root (incl. via
  symlink) are rejected; zero new SDK dependency.
- Phase 9 — Runbook Format & OWASP API Pack (RUNBOOK-01/02, 2026-10-07):
  `SKILL.md` runbook schema (`docs/RUNBOOK-FORMAT.md`) + an OWASP API1..API10
  runbook each, lint-checked.
- Phase 10 — Inject Runbooks into Agents (INJECT-01/02, 2026-10-07): tester and
  reconner receive pack-selected runbooks on spawn; still one generalist tester.
- Phase 11 — Quick Item Mode (QUICK-01/02, 2026-10-08): `/pensieve-quick --item
  <ID>` runs one runbook end-to-end through scope/evidence/validation with no
  bypass.

## v0.10 — Dogfood Hardening — COMPLETE (2026-10-08)

Fix real blockers found by driving PENSIEVE end-to-end as a user. Phases 12–14.
- Phase 12 — Config Format Consistency (HARDEN-01 / SEED-002, 2026-10-08): one
  canonical `config.yaml` so box level and waivers survive `pack.enable` and
  `pack.enabled`/`config.load` agree on format (no silent reset).
- Phase 13 — Egress Port Scope Tightening (HARDEN-03 / BLOCKER-1, 2026-10-08):
  two-lane egress — the proxy reaches the target only on scoped ports; 80/443 is
  reachable only for registry domains during the provisioning window; squid.conf
  stays read-only; tighten-only security-reviewer gate.
- Phase 14 — Loopback Target Containment Guard (HARDEN-04 / SEED-004,
  2026-10-08): scoper fails closed on a loopback in-scope target
  (`localhost`/`127.0.0.0/8`/`::1`); recon self-check proves target traffic
  transits the egress proxy; tighten-only review.

## v0.11 — Subagent Isolation & Test Swarm (Claude Code first) — COMPLETE (2026-10-11)

Run PENSIEVE's 7 autonomous agents as real isolated subagents, and turn
`/pensieve-test` into a capped-wave swarm — one isolated worker per in-scope
checklist item. Isolation is a context boundary only; containment may only
tighten. Phases 15–17.
- Phase 15 — Agent Isolation Install + Spawn (ISO-01..03, 2026-10-11): installer
  translates 7 neutral agent contracts to `~/.claude/agents/pensieve-*.md`
  (`read_file→Read`, `write_file→Write`, `terminal→Bash`, `patch→Edit`);
  six single-agent commands spawn isolated subagents; `pensieve-scoper` stays inline.
- Phase 16 — Per-Item Planner + Test Swarm (SWARM-01..04 / CFG-01, 2026-10-11):
  planner emits one plan per in-scope checklist item; `/pensieve-test` fans out one
  isolated worker per approved plan in capped waves; per-worker scratch + serial
  hash-chain merge; producer≠checker preserved.
- Phase 17 — Containment Gate + Live Dogfood Proof (CONT-01, 2026-10-11):
  tighten-only security review of the isolation+swarm diff + live Juice Shop
  capped-wave swarm run with intact evidence chain and green containment
  self-check; verifier 5/5 (SC2 in-child hook accepted doc-verified per owner).
  Worker-contract follow-up planted as SEED-007.

**Status (2026-10-11):** M0–M4 and v0.7–v0.11 ALL COMPLETE. 535/535 pensieve-sdk
tests green (0 fail, 0 skip). M3 closeout signed off by user 2026-09-24: live run
on an authorized local target — full lifecycle green (init→…→delivered→retesting→
closed), evidence chain intact. CC install idempotent; toolbox image rebuilt
(httpx flavor defect resolved, commit 88d5fcd). ADR-025 attack graph live-lab
verified 2026-10-05; v0.11 isolation+swarm live-verified on Juice Shop 2026-10-11.
Only operational step left: the first real /pensieve-new-engagement on a live
engagement.

## Explicitly unscheduled

Autonomous "walk-away" mode (non-goal) and SaaS anything. (The mobile,
thick-client, AD, and cloud packs listed here previously now ship as v1.0
manifests under `packs/` — they still want a real lab + client demand before
they are exercised in anger.)
