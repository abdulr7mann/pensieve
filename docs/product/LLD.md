# PENSIEVE — Low-Level Design (LLD)

**Status:** Current-state reference — 2026-11-19, after v0.13 close
**Companion:** HLD.md (system view) · ARCHITECTURE_DIAGRAMS.md (diagrams)
**Method:** written from code inspection (src/pensieve-sdk/lib, 24 modules / 7,703 lines), CLI dispatch (bin/pensieve-sdk.cjs), templates, workflows, and live verification runs. Line counts are approximate markers, not contracts.

Each module below answers: **what it is / does / why / how / interacts / on failure / verdict** (verdict = is the implementation correct and sufficient today).

---

## 0. Conventions that hold everywhere

- **Zero-dep Node (CommonJS).** Everything is `node:` stdlib. Host-lane work (xlsx, PDF, OCR) shells out to probed python — never imported.
- **Fail-closed:** missing/corrupt inputs throw with the path/flag named; no silent defaults on state reads (STATE.md frontmatter errors loudly).
- **Atomic writes:** temp file + rename for every mutation of durable state (evidence ledger, clientlist snapshot, vault).
- **Output hygiene:** all CLI responses are `{ok, data|error}` JSON envelopes passed through `security.sanitizeError/sanitizeText` (credential-shaped content scrubbed; over-redaction is accepted policy — it cannot leak).
- **Strict args (new verbs):** clientlist.\*, evidence.put, report.compile, vault.\*, recon.fingerprint\* refuse unknown flags with the accepted set listed. Older verbs still tolerate unknown flags (recorded gap).

---

## 1. Engagement state machine — `lib/state.cjs` (~473 lines)

**What:** the owner of the status ladder and STATE.md.
**Does:** `register/list/current/isEngagement/setStatus/sync/prune/pause/resumeInfo/readStatus/readHistory/nextCheckpoint`; writes frontmatter (status, milestone-ish fields) + a human digest (next-action hints; clientlist progress line when a tracker exists).
**Why:** G4 resumability + the gate spine — every protocol gate is expressed as a refused transition here.
**How:** engagement identity = STATE.md WITH status frontmatter (not directory existence — v0.6 change). `setStatus(dir, status)` validates against TRANSITIONS plus side conditions wired from other modules: checkpoint frontmatter on the artifact (ADR-023: scoped→recon, planned→testing, reporting→delivered), box prerequisites at scoped→recon (ADR-026), checklist auto-cite gate at mapped→planned (unknown pack OR clientlist id refuses), findings.gate at report transitions.
**Interacts:** every workflow ends here; findings/checklist/config consulted at boundaries; STATE.md consumed by /pensieve-resume and /pensieve-progress.
**On failure:** missing frontmatter → loud error + `state.sync` repair path; unlawful transition → refused with the reason.
**Verdict:** correct and sufficient; the single most load-bearing module; 714-test suite leans on it heavily. Digest could grow an "open blockers" section (minor).

## 2. Scope & containment math — `lib/scope.cjs` (~240) + `lib/env.cjs` (~272)

**What:** SCOPE.md parsing, host extraction, the egress config generator, the box-level field.
**Does:** `parse/check/checkCommand/extractHost/ipInCidr/isLocalhost/loopbackTargets/egressConf/recordBox`. checkCommand decides whether a host-side command may run (used by scope-guard hook and lab tests); egressConf renders squid config from scope: target lane (dstdomain + scoped ports only; wildcards translated to squid's leading-dot form — a live M2 bug fix), provision lane (registry domains, populated only during ADR-014 windows), loopback targets rejected (ADR-031).
**Why:** G2 — refusal at the network layer, generated from the single source of truth (SCOPE.md), not hand-maintained.
**How:** pure functions; docker compose mounts squid.conf read-only, only the two dstdomain files are writable by the SDK's window openers.
**Interacts:** env.cjs (stack render/up/down/status), recon self-check (asserts proxy transit), tools.cjs provisioning windows, hooks/scope-guard.py (host-side second layer).
**On failure:** out-of-scope → connection refused in-container; host-side → hook exit≠0 blocks the call; loopback scope → refused at scope time with lab-attach guidance.
**Verdict:** correct; the two-lane redesign (ADR-030) closed the 80/443 hole found live in dogfood. Known residuals (DNS rebinding, CDN-shared IPs) are documented ROE-checker items, by decision.

## 3. Evidence ledger — `lib/evidence.cjs` (~217)

**What:** append-only, hash-chained evidence store.
**Does:** `store/verify/verifyChain/readIndex/vaultKeyLeakWarning`. `evidence.put <file> --finding_id --note [--screenshot f --caption t]`: copies the raw capture to `evidence/raw/<ts>-<name>` (sha256 recorded), copies figures to `evidence/figures/`, appends a record `{seq,id,sha256,path,finding_id,note,screenshot,caption,stored_at,prev_hash,entry_hash,warnings}`.
**Why:** ADR-004/016 — chain-of-custody + the v0.13 client evidence standard (raw → terminal figure → red-box → embedded deliverable).
**How (the chain):** `entry_hash = H(prev_hash ‖ canonical-fields)`; v0.13 extended the hashed payload APPEND-ONLY (`|screenshot=…|caption=…` only when present) so pre-existing records verify bit-for-bit — verified live both ways (tamper tests fail the chain).
**Interacts:** findings (cited ids must exist — findings.add refuses unknown evidence ids), report (figures render), vault (warning when note/basename contains a vault KEY name).
**On failure:** missing source file refuses; chain break fails verify-chain; missing finding_id warns (non-fatal, operator judgment).
**Verdict:** correct and sufficient; single-writer design (serial merge in swarm) sidesteps concurrency — documented as a deliberate constraint.

## 4. Findings & validation gates — `lib/findings.cjs` (~315)

**What:** the findings register + lifecycle + the anti-slop controls.
**Does:** add/status/list/gate/attest-clean/retest-request/retest-record + ingest (SARIF→drafts). TRANSITIONS: `draft → validated|rejected|validated-static; validated → retest_pending → retested_pass|retested_fail`. PASSING = {validated, validated-static, retested_pass, retested_fail}.
**Why:** G3 — producer≠checker with the gate in code; v0.13 added the CWE-class controls (the two false-positive classes that burned the practice: status-only disclosures, silently-negotiated TLS).
**How (v0.13 controls, at draft→validated):** `enforceValidationControls` reads `findings/VALIDATION-<id>.md`; CWE ∈ {319,310,326,327} → requires `forced-protocol:` AND `control-cipher:` line-prefix markers; CWE ∈ {200,209} → requires a fenced ```body-quote block with ≥1 line of >10 non-space chars ('HTTP 200 returned' fails); refusal names finding+class+control, status untouched; validated-static exempt (no replay exists); other CWEs unchanged.
**Interacts:** evidence (ids), report gate (refuses unresolved drafts), graph (validated findings are edges), clientlist (yes-verdicts require a finding id).
**On failure:** unknown evidence id at add → refuse; controls missing → refuse at validation; register divergence/TODOs → report.verify fails.
**Verdict:** correct; live-proven all four control paths plus the historical 10/10 planted-FP record. Control sets are intentionally tight lists (deterministic) — extending them is a policy decision, not code debt.

## 5. Client checklist engine — `lib/clientlist.cjs` (~812; v0.13)

**What:** the client-workbook tracker.
**Does:** `importWorkbook/write/list/export/status/progressDigest` + CLI `clientlist.import|list|write|export|status`.
**Why:** the hardest real engagement ran on client-issued xlsx checklists; the tracker discipline (top-to-bottom, no fabricated coverage, scenario text immutable) had to live IN the framework.
**How:** import copies the original byte-for-byte to `clientlist/source/`, snapshots to `clientlist/<slug>.json`: sheets[] → rows[] `{id: CR-<sheetIdx>-<pos>, row_number (data, never key), scenario_text, scenario_sha256, verdict, evidence[], notes, blocker_note}`. csv parses natively (quotes/CRLF/BOM); xlsx via a generated python script (probe order: PENSIEVE_CLIENTLIST_PYTHON pin → python3 → ~/.pensieve/venv/bin/python; probe-and-instruct if none has openpyxl). Write validates tiers: `no_done`(+done text) / `no_na`(+reason) / `yes`(+finding id) / EMPTY verdict requires `--blocker-note`; notes-only writes never count as covered. Export re-verifies every row's scenario hash before touching the workbook copy; atomic temp+rename; aborts whole export on drift.
**Interacts:** checklist.gate (CR ids are valid cites, unknown refuse), state digest, report deliverable assembly (workbook export + per-sheet status).
**On failure:** hash drift refuses; missing xlsx tooling instructs without touching state; duplicate row numbers are a non-event (position-keyed).
**Verdict:** correct — orchestrator-verified end-to-end with a duplicate-row fixture; the flagship of v0.13. Note: the repo frontmatter parser does not parse INLINE yaml arrays — plan cites must be block style (documented pitfall).

## 6. Vault — `lib/vault.cjs` (~122; v0.13)

**What:** engagement-local credential slots.
**Does:** `set (stdin value only)/getMasked/list/verify/keys`; file `<engagement>/.env`, JSON object, chmod 0600 every write, atomic; rotation moves the current value to `<key>.old.<n>` in the SAME atomic write (old values can never be lost).
**Why:** owner rule from practice — rotated credentials persisted immediately, old values preserved; values never in transcripts.
**How:** masked read-back returns `{key, length, sha8}` — there is deliberately NO flag that prints a value; evidence.put consumes `keys()` (names only) for the leak warning.
**On failure:** corrupt JSON refuses fail-closed without echoing contents; sanitizeError may over-redact key names in CLI errors (accepted).
**Verdict:** correct; verified live (rotation, masks, warning). Pairs with ACCOUNTS.md identity ledger which references secrets, never stores them.

## 7. Report pipeline — `lib/report.cjs` (~845) + `lib/pdf.cjs` (~279) + renderers/

**What:** deterministic report assembly + verification + PDF + deliverable folders.
**Does:** `compile (variants client/exec/retest; --deliverable-dir)/verifyReport/...`. ADR-019: the SDK assembles EVERYTHING structural — gate + chain checks, severity-sorted register, evidence manifests, attack path, per-finding tables, retest flip summary (fixed/retained, worse=new-finding rule, only when retested_* exist) — and leaves `TODO` prose slots the reporter agent fills. verify refuses TODOs and register divergence. v0.13: findings with figure evidence render Step N + relative image link + "What to look at:" caption; deliverable-dir assembles README (auto manifest) + workbook/ + sheets/ + figures/ by COPY (repo stays source of truth). pdf.cjs is lane-B: probes python+ReportLab, instructs when missing; renders only after recorded human approval.
**Why:** "sdk assembles, agents write prose never numbers" — the slop firewall at the deliverable boundary.
**Interacts:** findings.gate, evidence chain, graph (Attack Path), clientlist (deliverable workbook).
**On failure:** gate/verify refusals with the exact divergence; byte-identical pins protect figureless reports.
**Verdict:** correct and heavily pinned (report.test.cjs is the largest test file); the 845-line size is the one module where splitting (compile vs render) would pay maintenance dividends [RECOMMENDATION].

## 8. Attack graph — `lib/graph.cjs` (~607; ADR-025)

**What:** objective-driven attack graph: nodes (scope assets, recon surface, findings-as-edges), `build/shortest/simulate`. Map→Plan→Report wiring (plans cite PATH.md; report renders "Attack Path" + "Defensive Implications"; empty-path-while-validated-finding-exists fails the E2E — the 4a676dd guard).
**Why:** turns findings into a route-to-objective narrative (what ARES-class SaaS sells); chokepoints + pivot impact.
**Verdict:** correct, live-lab verified; retested_fail keeps the edge, retested_pass closes the route (regression-pinned).

## 9. Runbooks & agent-skills — `lib/runbook.cjs` (~106), `lib/skills.cjs` (~176), packs/

**What:** the "how" layer. Runbooks are SKILL.md files with REQUIRED_KEYS/SECTIONS (tools, steps, expected evidence, pass/fail) — `lint/collect/find`; injected into tester/reconner at spawn by active pack (ADR-028). Packs: pack.yaml (tools, tier) + checklist.md (stable ids) + runbooks/. 11 packs; owasp-api-v4 (10 runbooks), unauth-perimeter (10, body-over-status in every probe), asvs-l2 (auth suite: V2-AUTH-LIVE gate first, RATE, ENUM, MFA).
**Why:** methodology as reviewable content, not model improvisation; G5.
**Verdict:** correct; lint/resolver live-verified. Packs beyond web/api are v1.0 manifests awaiting real exercise (documented, not hidden).

## 10. Subagent orchestration — `lib/subagent.cjs` (~458; ADR-032)

**What:** neutral agent contracts + spawn briefs + per-worker receipts (`runs/delegations/`), `plans.approved`, swarm fan-out support (one worker per APPROVED per-item plan, waves ≤ max_parallel_items, tier-clamped), serial evidence merge, brief() carries injected runbooks.
**Verdict:** correct; live swarm verified on Juice Shop (Phase 17). Hermes-side first-class isolated spawn is the pending adapter (gap doc §G-hosting).

## 11. Remaining modules (one-line ownership)

`init.cjs` scaffolds the flat engagement tree (incl. .gitignore with `.env`); `paths.cjs` is the single layout authority; `frontmatter.cjs` parse/stringify/get/set + flat YAML emit (no inline arrays — documented); `config.cjs` SCHEMA-validates config.yaml (box, waivers, enabled_packs, agent_skills, max_parallel_items) — one canonical format (ADR-029); `target.cjs` sanitized target records; `recon.cjs` surface records + fingerprint (baseline w/ ## History) + fingerprintDiff ({same,drift[named both sides],added,removed}); `checklist.cjs` list/coverage/gate (pack ids + CR ids as cite sets, fail-closed); `cvss.cjs` deterministic scoring + severity bands; `sarif.cjs` ingest-to-drafts + export; `monitor.cjs` WAF/rate-limit detection from the proxy access log; `tools.cjs` toolbox tool plans + provisioning-window installs; `audit.cjs` one-command compliance report; `approvals.cjs` checkpoint frontmatter records; `ids.cjs` engagement/finding id minters; `security.cjs` sanitize; `migrate.cjs` legacy layout conversion; `close.cjs` gated archival; `agent-translate.cjs` neutral→runtime tool/model mapping (install-time).

## 12. CLI surface (the real API)

~70 verbs, `pensieve-sdk <domain.verb>`. Groups: state (10), scope (5), target (5), recon (6: +fingerprint, fingerprint-diff), config (1), env (5), pack (10), checklist (3), clientlist (5), evidence (4), findings (9), vault (4), report (3), graph (3), subagent (4), plan-approval (3), tools (2), monitor (1), init/migrate/close/audit. Response envelope: `{ok:true,data}` / `{ok:false,error}` (sanitized). Full dispatch table: src/pensieve-sdk/bin/pensieve-sdk.cjs (source of truth — no separate API doc exists; generating one from the dispatch table is a recorded recommendation).

## 13. Data model (the engagement directory IS the schema)

```
<engagement-id>/
  STATE.md            frontmatter: status, flags; body: digest/next-action
  PROJECT.md SCOPE.md ROE.md ACCOUNTS.md (MFA cols) ATTACK-SURFACE.md
  config.yaml         flat (ADR-029): box, waivers, enabled_packs,
                      agent_skills, max_parallel_items, host_tools
  .env                vault JSON slots (0600, gitignored)
  .gitignore          scaffolded (`.env`)
  clientlist/         <slug>.json snapshots + source/ pristine + export/
  evidence/           index + raw/ + figures/ (hash-chained ledger)
  findings/           register + FINDING files + VALIDATION-<id>.md
  plans/              PLAN-*.md (frontmatter: pack, checklist ids, approval)
  recon/              PASSIVE|INFRA|WEB|API|TECH.md, SUMMARY.md,
                      FINGERPRINT.md (Markers + ## History), surface.json
  report/             REPORT.md (+ compiled variants)
  runs/               RUN-*.md, delegations/ receipts
  research/           deep-research notes
```
No database anywhere; git commits seal checkpoints; every file human-inspectable by policy.

## 14. Validation / error / logging policy

Validation: schema-checked config; SCHEMA-validated markers; tier-validated verdicts; transition tables; strict-args whitelists (new verbs). Errors: throw with path/flag/id named → sanitized envelope; fail-closed on state reads. Logging: there is no daemon log — the LOG IS the file state (RUN-LOG entries, delegation receipts, git history, evidence timestamps). Hook-side: scope-guard/injection-scan print decisions to the runtime's hook channel.

## 15. Key algorithms (short spec)

- **Evidence chain:** `entry_hash = H(prev_hash ‖ canonical record fields ‖ optional screenshot/caption)`; append-only; verifyChain walks seq order.
- **CVSS:** deterministic vector parse → score → band (cvss.cjs); severities in reports ONLY from here.
- **Fingerprint diff:** stored-vs-live key:value maps; changed value → drift {key, stored, live}; added/removed lists; history blocks never diffed.
- **Clientlist export guard:** per-row scenario_sha256 re-check immediately before each cell write; any mismatch aborts the whole export (atomic rename means no partial file).
- **Gate evaluation order (planned→testing example):** transitions legal → all plans approved (frontmatter) → ROE-checker verdict pass → checklist.gate (cites resolvable in pack ∪ clientlist) → flip.
- **Swarm wave sizing:** min(max_parallel_items, tier cap, approved plan count); serial ledger merge after each wave with verify-chain tripwire.

## 16. Sequence walkthroughs

See ARCHITECTURE_DIAGRAMS.md for the Mermaid versions of: (a) plan→worker→evidence→draft→validate→report; (b) clientlist import→write→export; (c) retest fingerprint gate; (d) swarm wave with serial merge; (e) scope→egress provisioning window.

## 17. Configuration

 Engagement-level only (no global config beyond the install): config.yaml keys above; tier from pack.yaml; host tools declared per engagement (ADR-008 exception class); env pins: PENSIEVE_PACKS_DIR, PENSIEVE_CLIENTLIST_PYTHON, PENSIEVE_TOOLS_PYTHON; TERM_SHOT_DIR for termshot. All documented in-file and in tools/README.md.

## 18. Implementation verdict summary (module-level)

Load-bearing core (state, scope, evidence, findings, report, clientlist, vault): correct, heavily tested, live-verified — ship-grade. Orchestration (subagent, workflows, agents): correct; Hermes-native spawn pending. Content (packs): web/api lanes rich; other lanes are correct-format v1.0 manifests awaiting exercise. Known sharp edges, all documented: frontmatter inline-array limitation; strict-args coverage partial (new verbs only); sanitizeError over-redaction; single-writer ledger; report.cjs size.
