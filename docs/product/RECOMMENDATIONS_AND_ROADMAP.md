# PENSIEVE — Recommendations and Roadmap

**Status:** 2026-11-19 · Basis: PRD.md, HLD.md, LLD.md, IMPLEMENTATION_GAP_ANALYSIS.md of this set
**Discipline:** separated into ESSENTIAL (do before/with OSS publish), RECOMMENDED (next 1–2 milestones), OPTIONAL (future). Nothing below is authorized work — each item is a proposal for owner decision, per the standing process rule.

---

## 1. Essential (blocking or strongly advised for the open-source event)

E-1 **Execute the OSS publish checklist** (`.planning/OSS-PUBLISH-CHECKLIST.md`, owner-approved strategy): fresh-squash public repo from the v0.13 tag; sweep public tree for private-context references (own-domain engagement names in docs/ROADMAP.md, .planning phase summaries); decide .planning inclusion; README quickstart (clone → `./install.sh` → `lab/run.sh` → first validated finding — the 30-minute path); CONTRIBUTING.md pointing at PACK-FORMAT + RUNBOOK-FORMAT; CI running the 714-test suite; verify AGPL + GSD attribution survive the squash.
*Why essential: the repo is at the strongest state it will ever be for a first impression — every headline capability is test-pinned and live-verified; deferring only accumulates divergence.*

E-2 **Generate the CLI API reference from the dispatch table** (bin/pensieve-sdk.cjs is the source of truth; today there is no standalone verb doc).
*Why: the #1 onboarding artifact for an agent-operated tool is the verb list with accepted args; it can be generated deterministically (strict-args whitelists already encode accepted sets for new verbs).*

E-3 **Close G7's small gap: report.verify requires a proof-replay artifact** (Nuclei template OR scripted replay attached) for every validated finding — turning the VALIDATION template's report-artifact section from discipline into a check.
*Why: it is the last soft spot in the anti-slop firewall; cheap (a verify rule + tests); the original PRD promised it.*

E-4 **README "what this is NOT" section** (professional-equipment stance, non-goals) carried into the public docs — the authorization stance is a feature and must not be misread post-publish.

## 2. Recommended (next milestones, in priority order)

R-1 **Hermes spawn adapter** (gap §4): first-class isolated subagent spawning + translated agent install for the Hermes runtime, matching the CC path (ADR-032 parity).
*Why first: it changes the operator's own daily experience most; the runtime you actually run is currently the second-class citizen. Design note: the neutral-agent contract + agent-translate.cjs already exist — this is an install/spawn mapping job, not a redesign.*

R-2 **Strict-args whitelist for ALL verbs** (today only v0.13-era verbs): one accepted-args table in the dispatch layer; refuse unknowns everywhere. The two orchestrator-caught defects this milestone were both flag-shape confusion — the fix is proven, just unfinished.
*Bundle with E-2 (same table feeds the reference doc).*

R-3 **Knowledge distillation Track 2** (approved in principle): RASP-neutralization ladder → mobile pack; token-family/OAuth analysis runbooks → web/api packs; reference/lessons-from-the-field.md; ROE template additions (stop conditions, record-never-probe, client logistics).
*Why: it converts the engagement record's most transferable knowledge into the product's moat — content depth — before the details cool.*

R-4 **report.cjs split** (compile vs render; 845 lines is the one module at maintenance-risk size) — pure refactor, suite-pinned, zero behavior change.

R-5 **NC decisions from the gap doc** (owner, 10 minutes each): model-strategy (G6), pack depth policy for OSS (NC-3), registry ambition (NC-4). These shape R-1/R-3 scoping.

## 3. Optional / future

O-1 Local-model routing picker + benchmark spike (G6 full closure; ADR-006's deferred trigger).
O-2 Pack registry publishing (ADR-002) — only if a community actually forms; keep demoted.
O-3 Mobile/AD/cloud/thickclient pack exercise program — driven by real engagements, per the original "demand-driven" intent.
O-4 SEED-007 worker-contract follow-up.
O-5 Live-usage telemetry — NO (non-goal, listed here only to keep it explicitly rejected on the record).

## 4. Technical debt register (curated from the v0.13 audit + this review)

| Item | Risk | Cost to fix | Class |
|---|---|---|---|
| Strict-args coverage partial | operator/agent confusion (proven twice) | small | R-2 |
| Frontmatter parser: no inline YAML arrays | plan-cite confusion (bit the orchestrator once) | small (accept-or-document; parser swap is riskier than a docs pin) | documented pitfall |
| sanitizeError over-redaction of key names | cosmetic (cannot leak) | medium (context-aware sanitizer) | accepted policy |
| Single-writer evidence ledger | none at current scale; blocks hypothetical multi-host use | large (lock file or merge protocol) | by-design constraint |
| report.cjs size | maintenance friction | medium | R-4 |
| Unexercised packs | expectation mismatch for OSS readers | small (honest manifests + E-4) | NC-3 |
| docs/ARCHITECTURE.md lags v0.8+ features in its header (still says v0.7; ADR-026..033 exist but the system diagram predates clientlist/vault) | doc drift for new readers | small (E-1 sweep can fold it in) | E-1 |

## 5. Security posture review (as technical reviewer)

Strengths (test-enforced, not aspirational): network-first containment generated from scope; fail-closed state machine; producer≠checker with CWE-class evidence controls; hash-chained evidence; masked-only vault; output sanitization; supply-chain discipline (zero-dep SDK, pinned toolbox tools, probe-and-instruct host lane).

Watch items (all documented, none silent): DNS-rebinding/CDN-shared-IP/redirect residuals are ROE-checker items by design — keep them in the public docs so OSS readers don't assume magic; host_tools exception class is only as strong as the hook layer on that runtime (ties to R-1); injection-scan is flag-and-arm, not a filter (correct — evidence integrity over convenience); the pre-commit confidentiality guard is host-local (untracked) — the publish-time sweep (E-1) must not rely on it being installed downstream.

## 6. Simplification opportunities (do MORE with LESS)

1. The engagement lifecycle has 11 states; delivered→closed (no-retest) and validated-static already special-case. Resist adding more states — add side conditions instead (pattern proven in v0.6–v0.13).
2. One installer path (ADR-033) was the last consolidation win; the next candidate is ONE docs generator (E-2) instead of hand-maintained verb lists anywhere.
3. Packs: resist per-pack bespoke machinery; the runbook contract + injection mechanism covers new lanes without code (proven twice this milestone: PERIM + auth suites are pure content).
4. Do NOT add: web UI, DB, daemon, telemetry — each would break a load-bearing invariant (file state, zero-dep, no-phone-home).

## 7. Suggested sequencing (one line each, for the owner decision)

1. E-1..E-4 (OSS publish sprint, one milestone or part of one) →
2. R-1 Hermes adapter (+R-2 bundled) →
3. R-3 distillation content →
4. R-5 NC decisions fold into whichever of the above they gate.

## 8. Consistency note

This document agrees with: PRD §6.2/6.3 (planned/missing), GAP §6 (NC items), LLD §18 (sharp edges), and the repo's own staged checklists (OSS-PUBLISH-CHECKLIST, .planning seeds). Any future change to one should update the others.
