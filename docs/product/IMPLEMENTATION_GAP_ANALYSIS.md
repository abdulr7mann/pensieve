# PENSIEVE — Implementation vs. Intended Product (Gap Analysis)

**Status:** 2026-11-19, after v0.13 close
**Method:** the intent baseline is docs/PRD.md (original DRAFT v0.1, 2026-09-20 — G1–G10, non-goals, success metrics, v0.1 scope) plus the decision log (docs/ARCHITECTURE.md ADR-001..033). The current state is verified by code inspection, the 714-test suite, archived milestone records, and the orchestrator's live verification runs. No intent was invented; where intent is ambiguous it is classified **Needs clarification**, not guessed.

Legend: **I** = Implemented (working, aligned) · **P** = Partially implemented · **M** = Missing · **D** = Different from intended (with judgment on whether the difference is an improvement) · **NC** = Needs clarification.

---

## 1. The original goals G1–G10

| Goal | Class | Evidence & judgment |
|---|---|---|
| G1 structured stateful verified engagements, typed agents | **I** | Full lifecycle ladder with checkpoint gates (state.cjs, ADR-023); 10 typed agents; cold-resume proven live (M1 exit); full-loop lab dogfood from file state alone (M0 exit); real-engagement hardening (v0.10 dogfood). |
| G2 out-of-scope actions REFUSED by the system | **I** | Two independent layers: squid allowlist generated from SCOPE.md on a no-default-route network (egressConf; live 8/8 egress exit; wildcard-dst fix from live run) + blocking scope-guard hook. Tightened repeatedly: two-lane egress (ADR-030), loopback fail-closed (ADR-031). Residual DNS/CDN/redirect risks documented by design, ROE-checked at plan approval. |
| G3 no finding ships without independent replay | **I** | Producer≠checker lifecycle; report gate refuses drafts; 10/10 planted-FP live record + the "false-false-positive" case (a planted FP that was TRUE got correctly VALIDATED). v0.13 upgraded the gate with CWE-class evidence controls (status-only disclosures and unforced TLS claims now refuse in code). |
| G4 engagements resumable | **I** | File state is the only state; pause/continue-here; STATE.md digest next-action hints; prune keeps the registry truthful. |
| G5 methodology-agnostic packs | **I** | 11 packs, format v1.0 frozen with authoring guide (docs/PACK-FORMAT.md); runbook injection mechanism (ADR-028); learnings loop with human promotion (ADR-022). Judgment note: depth is uneven by lane — web/api lanes carry tested runbooks (incl. v0.13 PERIM + auth suites); mobile/AD/cloud/infra/thickclient are correct v1.0 manifests awaiting real exercise (the repo's own docs state this honestly). |
| G6 local-model routing for confidential work | **P** | ADR-006 records the decision (per-role picker at install, verifiers included); agent-translate.cjs ships MODEL_MAP/tool translation; lab note: default model routing was exercised on the operator's stack. Missing: an interactive per-role picker at install time, and the deferred local-model benchmark spike (ADR-006 explicitly parks it). Judgment: not blocking for the primary user; matters for the OSS story. |
| G7 re-runnable proof (Nuclei template as REPORT artifact) | **P** | The VALIDATION template carries the Report-artifact section (template path / scripted replay); ADR-005's correction (Nuclei is NOT the validator; any-tool replay is) is fully implemented and live-proven. Missing: no SDK machinery that CHECKS a template exists/ships for template-able findings — it is agent discipline + template section today. Small gap, cheap to close (a report.verify rule). |
| G8 box × autonomy dials | **I** | Box level is a structured scope-time field gating scoped→recon with per-tier prerequisites + waivers (ADR-026); autonomy tiers clamp parallelism (CFG-01) and the intensity dial feeds runbooks; yolo exists but is never default (non-goal respected). |
| G9 one install = complete workbench | **P** | v0.12 delivered the install UX end-state: one install.sh, auto-detect, toolbox auto-build, idempotent, backups, thin-delegate legacy entrypoints (ADR-033); install provisions commands+skills+agents+hooks+toolbox+PATH. Missing vs vision: MCP server provisioning (explicitly rejected later — see §3) and the G6 model picker. Judgment: the G9 wording ("MCPs") predates the ADR-008 rejection; current intent is best read as G9-minus-MCP, which is ~complete. |
| G10 checklist-extensible incl. user/regulator checklists | **I (was M until v0.13)** | The original v0.1 scope promised "user-checklist ingestion"; it shipped 2026-11-19 as the clientlist engine (position-keyed, hash-frozen, three-tier verdicts, gate-integrated) — built against the exact quirks of real regulator workbooks (duplicate row numbers). This was the longest-lived gap between original intent and build, now closed. |

## 2. The original v0.1 scope card, item by item

| v0.1 scope item | Class | Notes |
|---|---|---|
| State model | **I** | status ladder + checkpoint gates, hardened across v0.6–v0.10. |
| pensieve-sdk bridge | **I** | 24 modules, ~70 verbs, zero-dep; grew every milestone. |
| 5 commands → today | **I (D)** | 15 commands now; growth followed the loop's needs, not scope creep — each added command maps to a shipped lifecycle stage. Difference is an improvement. |
| 8 agents → today | **I (D)** | 10 agents (roe-checker + code-auditor added); roster matches ARCHITECTURE's delegation map. |
| Kali toolbox + squid egress allowlist | **I** | Plus hardening beyond intent: unprivileged runtime (ADR-015), pinned/hash-verified tools, provisioning windows (ADR-014/030). |
| Blocking scope-guard hook | **I** | Hermes two-step + CC PostToolUse variants; matcher gap fixed v0.6 with a canary test. |
| owasp-api pack + user-checklist ingestion | **I** | Pack shipped M0-era (10 runbooks v0.9); ingestion shipped v0.13 (see G10). |
| Nuclei-template PoC format | **P** | See G7 — format exists, enforcement of "template ships when template-able" does not. |
| Engagement modes black/gray/white | **I** | ADR-009/012/026; white-box has its own validated-static lane. |
| Autonomy modes interactive/semi/yolo | **I** | Tier system + intensity dial + CFG-01 clamp. |
| Install-time per-role model picker | **P** | See G6. |
| Hermes-pentest-profile installer | **I (D)** | Delivered, then generalized beyond intent: no baked-in profile assumption at all (v0.12 INSTALL-04) — an improvement for OSS. |
| Report PDF compiler (was out of v0.1) | **I** | Shipped v0.6 as lane-B ReportLab, approval-gated. |
| Retest command (was M3) | **I (+ beyond)** | v0.13 added fingerprint gating + verdict-flip tracking — beyond the original intent, driven by a real mid-engagement upgrade. |
| Claude Code installer (was M1) | **I** | Second runtime proven; installer later unified (ADR-033). |
| Mobile/infra/AD/cloud packs (demand-driven) | **P** | Manifests exist; not exercised in anger (matches the "demand-driven" intent wording — classified P, not M, for that reason). |

## 3. Explicit non-goals — held?

| Non-goal (original) | Held? |
|---|---|
| Not autonomous-by-default | **Yes** — yolo is explicit per-engagement; checkpoints stayed human through 8 milestones (hard invariant, test-pinned). |
| No homegrown tool-execution layer | **Yes** — toolbox container; HexPensieve-class MCP bridges rejected (ADR-008); harvested knowledge only (reference/ tree, license-screened). |
| Not a CTF/benchmark toy | **Yes** — no benchmark mode exists; realism-driven. |
| Not a GSD fork | **Yes** — standalone repo, attribution kept, lineage documented (ADR-001). |
| Not container-only dogma | **Yes** — host_tools exception class declared (ADR-008), used by the mobile lane in practice. |

## 4. Later intents (ADR-promised) vs today

| Promise | Class | Notes |
|---|---|---|
| ADR-002 pack registry / capability.json compat | **M (aspirational)** | The ADR itself records this as never implemented and demoted to aspiration. Not a commitment; flag for the OSS roadmap decision. |
| Hermes-side isolated agent spawning (v0.11 "Claude Code first") | **P** | Hermes runs PENSIEVE agents today via the profile's delegation mechanism (proven all through v0.12/v0.13 execution) but the translated-agent install + in-runtime spawn surface is CC-native. This is the single most user-visible runtime gap for the operator's own stack. |
| SEED-007 worker-contract follow-up | **P** | Tracked in .planning seeds; not scheduled. |
| Local-model benchmark spike (ADR-006) | **M (deferred)** | Revisit trigger recorded ("when a real role-routing question returns"). |
| Codex runtime | **D (rejected)** | Evaluated: no blocking hook layer → soft enforcement; rejected on the record. |
| PENSIEVE never phones home | **I** | No telemetry anywhere in the codebase (outbound-code grep came back clean during past third-party assessments; PENSIEVE has no outbound code outside the docker/pull lanes). |

## 5. Features that exist but were NEVER in the original intent (all owner-approved at their milestone)

Classified **D (different from intended)** in the benign sense — additions, each with a driver:
1. Attack graph with objectives/shortest-path/chokepoints (ADR-025) — closes the capability gap vs ARES-class SaaS; explicitly local-only.
2. Per-item planner + capped-wave swarm (ADR-032) — speed + context hygiene + blast-radius.
3. Evidence hash CHAIN (ADR-016 went beyond ADR-004's tamper-evidence intent), figure linkage + report interleave (v0.13).
4. Clientlist engine (v0.13) — the largest intent drift, caused by real engagements running on client workbooks; the original G10 wording anticipated it ("user-supplied checklists... first-class methodology").
5. Credential vault + OTP relay economy (v0.13) — operational discipline productized.
6. Validation controls by CWE class (v0.13) — practice-derived anti-false-positive rules.
7. Fingerprint + verdict-flip retest gating (v0.13).
8. Deliverable-folder assembly, host tools (termshot/annotate/otp_watch).

## 6. Needs-clarification items (owner decisions required; documented, not guessed)

1. **NC-1 Model strategy:** is G6 (local-model routing for confidential engagements) still wanted as a product feature (install-time picker + verifier routing), or is the runtime's native model config now considered sufficient? ADR-006 is undecided in practice.
2. **NC-2 Nuclei-template enforcement:** should report.verify require a template-or-scripted-replay artifact for every validated finding (closing G7's P), or does the template section remain agent discipline?
3. **NC-3 Pack depth policy:** are the unexercised packs (mobile/AD/cloud/infra/thickclient) shipping as-is in the OSS release (honest manifests), or held back until exercised?
4. **NC-4 Registry ambition:** keep, drop, or park ADR-002's community-registry idea in the public docs?
5. **NC-5 Hermes adapter priority:** confirm this as the next milestone candidate (it changes the operator's daily experience most).

## 7. Summary scorecard

- Original v0.1 scope card: **~90% implemented**, with the remainder intentionally staged (model picker, template enforcement) or explicitly rejected with reasons (Codex, MCP bridges, registry-ambition).
- Goals G1–G5, G8, G10: fully implemented and live-proven. G6/G7/G9: partial for specific, documented sub-items.
- Every hard non-goal held across 8 milestones.
- No intent item was silently dropped: everything not built is either ADR-rejected, ADR-deferred with a revisit trigger, or owner-pending (§6).
- The product's center of mass shifted — by owner-approved increments — from "AI engagement framework" toward "client-checklist-driven engagement OS with evidence-industrial deliverables", which is precisely what the hardest real engagement demanded.
