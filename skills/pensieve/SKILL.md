---
name: pensieve
description: "Use when running a pentest engagement: /pensieve-new-engagement, /pensieve-scope, /pensieve-recon, /pensieve-map, /pensieve-plan, /pensieve-test, /pensieve-validate, /pensieve-report, /pensieve-retest, /pensieve-close, /pensieve-resume, /pensieve-pause, /pensieve-quick, /pensieve-progress, /pensieve-surface. Orchestrates the PENSIEVE loop (scope→recon→map→plan→test→validate→report) with hard checkpoints and containment."
---

# PENSIEVE — pentest engagement orchestration

PENSIEVE turns an ambiguous security-testing objective into a structured,
contained, evidence-backed engagement. You are the orchestrator.

## First: read the orchestrator protocol

Read `references/orchestrator-core.md` in this skill's directory NOW and
follow it for the whole engagement. It defines the prime rules (files over
conversation, determinism via pensieve-sdk, hard checkpoints, two enforcement
layers), the triage table, and the delegation map.

## Command routing

| User says | Load and follow |
|-----------|-----------------|
| /pensieve-new-engagement | references/workflows/new-engagement.md |
| /pensieve-scope | references/workflows/scope.md |
| /pensieve-recon | references/workflows/recon.md |
| /pensieve-map | references/workflows/map.md |
| /pensieve-plan | references/workflows/plan.md |
| /pensieve-test | references/workflows/test.md |
| /pensieve-validate | references/workflows/validate.md |
| /pensieve-report | references/workflows/report.md |
| /pensieve-retest | references/workflows/retest.md |
| /pensieve-close | references/workflows/close.md |
| /pensieve-resume | references/workflows/resume.md |
| /pensieve-quick | references/workflows/quick.md |
| /pensieve-progress | references/workflows/progress.md |
| /pensieve-surface | references/workflows/surface.md |
| /pensieve-pause | references/commands/pensieve-pause.md |

## Parallel engagements (workstreams, M4)

Multiple engagements may be live at once — isolation is structural: compose
project + network + engagement dir are per engagement, and every container
is named `pensieve-<engagement-id>-*`. Operating rules:
- ONE engagement per shell: export PENSIEVE_ENGAGEMENT (or cd into the
  engagement dir) before env.up / testing lanes; never drive two
  engagements from the same cwd.
- `pensieve-sdk state.list` shows every engagement with status + running
  flag — check it before env.up (host RAM: ~4g per toolbox).
- Per-asset streams WITHIN one engagement are just PLANs that cover an
  asset subset — see workflows/plan.md.

Agent contracts live in references/agents/ (read the agent file for the unit
you are running or delegating). Methodology packs live in references/packs/
(`pensieve-sdk pack.list` for metadata). File templates in references/templates/.

## pensieve-sdk cheat sheet

`pensieve-sdk <command> [--engagement <dir>] [args]` — JSON envelope on stdout.
Engagement-scoped commands REQUIRE `--engagement <dir>`; the sdk refuses without it.
Scope: `scope.check --engagement <dir> <url>` · `scope.check-command --engagement <dir> <cmd>` · `scope.egress-conf`
State: `state.current` · `state.list` · `state.set-status --engagement <dir> <status>` · `state.pause --engagement <dir> "<note>"` · `state.resume --engagement <dir>` · `state.sync --engagement <dir>` (repairs STATE.md frontmatter — never hand-edit it)
Checkpoints (ADR-023): `approve --engagement <dir> --artifact scope|plan:<id>|report --by <name>` — set-status refuses the scope/plan/report boundary transitions without the recorded approval
Evidence: `evidence.put --engagement <dir> <file>` · `evidence.verify --engagement <dir> <E-id>`
CVSS: `cvss.score <vector>` (you propose vectors; it computes — never your math)
Findings: `findings.add --engagement <dir>` · `findings.status --engagement <dir> <id> <status>` · `findings.list --engagement <dir>` · `findings.gate --engagement <dir>` · `findings.sarif --engagement <dir>` (register → SARIF 2.1.0, ADR-013) · `findings.ingest --engagement <dir> --file <sarif>` (SARIF → DRAFTS; ingest is not a verdict — replay gate still applies)
Tools (ADR-014): `tools.check --engagement <dir> --pack <slug>` (probe + plan) → present to user → `tools.install --engagement <dir> --pack <slug> --tool <name>` (lane A only, logged). Lane B = instructions only, never auto-installed.
Env: `env.render --engagement <dir>` · `env.up --engagement <dir>` · `env.down --engagement <dir>` · `env.status --engagement <dir>` · `env.proxy-env --engagement <dir>`
Monitor (ADR-017): `monitor.scan --engagement <dir>` — WAF/rate-limit signals from the egress log (429→back off, 403-majority→WAF block); alerts ledger at env/waf-alerts.log
Packs: `pack.list` · `pack.load <slug>` · `pack.ingest <src> <slug>` · `pack.enabled --engagement <dir>` · `pack.enable --engagement <dir> <slug>` · `pack.disable --engagement <dir> <slug>` (slug = path under packs/, e.g. web/owasp-testing-checklist)
Report: `report.compile --engagement <dir>` · `report.verify --engagement <dir>` (refuses TODO placeholders / register divergence) · `report.pdf --engagement <dir>` (approved report → styled PDF; lane-B host tool)

## Full command list (mirrors the sdk registry exactly — 50 commands)

| Command | Purpose |
|---------|---------|
| `init` | scaffold a new engagement (flat layout skeletons + registry entry) |
| `scope.check` | verdict: is a URL/host in scope per SCOPE.md |
| `scope.check-command` | scope verdict for a full command line (the hook calls this) |
| `scope.egress-conf` | render the squid egress allowlist conf from SCOPE.md |
| `frontmatter.get` | read one frontmatter field from a file |
| `frontmatter.set` | write one frontmatter field (the deterministic writer) |
| `config.load` | load the engagement's config.yaml (dials + enabled packs) |
| `state.current` | resolve the engagement dir (STATE.md status marker; --engagement wins over cwd walk-up) |
| `state.list` | every registered engagement with status + running flag |
| `state.set-status` | advance STATE.md one step (ADR-023 gates refuse unapproved boundaries) |
| `state.sync` | repair STATE.md frontmatter (valid frontmatter wins → registry → initialized) |
| `state.prune` | drop registry entries whose dirs are gone (closed records survive) |
| `state.pause` | write continue-here.md (a note, not a status) |
| `state.resume` | status + next hint + continue-here.md for cold resume |
| `evidence.put` | store a file under evidence/raw + hash-chained INDEX record |
| `evidence.verify` | re-hash one evidence id against the ledger |
| `evidence.verify-chain` | walk the whole hash chain (ADR-016) |
| `cvss.score` | compute score + severity band from a CVSS vector (never LLM math) |
| `findings.add` | register a draft finding (severity sdk-computed; cited evidence ids must exist in the ledger) |
| `findings.status` | move a finding through the status machine (draft → validated/rejected/validated-static → retest lane) |
| `findings.list` | list the register (optionally filtered by status) |
| `findings.gate` | report-readiness verdict (no unresolved drafts, or attested clean) |
| `findings.attest-clean` | zero-findings attestation backed by evidence ids — opens the gate for a clean engagement |
| `findings.retest-request` | move a validated finding to retest_pending |
| `findings.retest-record` | record an evidence-bound retest verdict (pass/fail) |
| `findings.sarif` | export the register as SARIF 2.1.0 (ADR-013) |
| `findings.ingest` | import tool SARIF as DRAFT findings (ingest is not a verdict) |
| `report.compile` | assemble the deterministic report (client/exec/retest variants) |
| `report.verify` | the report gate: no reporter placeholders; findings table matches the register |
| `report.pdf` | approved report → styled PDF (lane-B host tool; gated on report.verify + the recorded approval) |
| `engagement.close` | gated close-out: env down, RETROSPECTIVE.md, registry stamp (ADR-021) |
| `engagement.migrate` | convert a legacy .pentest/ engagement to the flat layout (v0.6) |
| `approve` | record a human checkpoint (approved/approved_by/approved_at) on scope\|plan:<id>\|report (ADR-023) |
| `pack.list` | all packs (slug = path under packs/) |
| `pack.load` | one pack's manifest + checklist |
| `pack.ingest` | copy an external source into packs/custom/<slug>/ with validation |
| `pack.enabled` | the engagement's enabled packs (config.yaml) |
| `pack.enable` | enable a pack for the engagement |
| `pack.disable` | disable a pack for the engagement |
| `pack.learn` | append a retrospective candidate to a pack's learnings pool (ADR-022) |
| `pack.learnings` | list a pack's candidate pool |
| `pack.promote` | move one candidate into the checklist (a human act) |
| `env.render` | render env/ compose + egress allowlist from SCOPE.md |
| `env.up` | bring the pensieve-net stack up |
| `env.down` | bring the stack down |
| `env.status` | stack status + warnings (incl. stale provisioning windows) |
| `env.proxy-env` | print the proxy env vars for toolbox-side tools |
| `monitor.scan` | WAF/rate-limit signals from the egress access log (ADR-017) |
| `tools.check` | probe pack-declared tools → present/install/manual plan (ADR-014) |
| `tools.install` | provision a lane-A tool into the running toolbox (approved window, logged) |

## Hard invariants (violating these = engagement failure)

1. Never bypass or weaken pensieve-net or the scope-guard hook. A refusal means
   the scope is wrong or the target is out of scope — surface it, never
   work around it.
2. Checkpoints (scope / plan / report approval) are hard stops.
3. Every finding claim carries an evidence id; every severity comes from the
   sdk; only validated findings reach the report.
4. Out-of-scope is impossible by construction — and still never attempted.
