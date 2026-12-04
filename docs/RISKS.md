# PENSIEVE — Risk Register

**Status:** DRAFT v0.1

| # | Risk | L | I | Mitigation |
|---|---|---|---|---|
| R1 | Runtime hook cannot block (hook semantics advisory-only on some runtimes) | M | M | Network layer (pensieve-net egress) is primary and runtime-independent, so hook failure degrades gracefully to network-only enforcement (agents act through the container by design); Spike 001 verdicts document per-runtime capability |
| R2 | Legal exposure: agent acts out-of-scope despite guard (DNS rebinding, CDN-shared IPs, redirect chains; raw-socket tools bypassing the proxy) | M | H | Two-layer enforcement (ADR-003): network layer refuses at the container boundary regardless of runtime/agent; Spike 002c/002e close DNS + raw-socket edges; engagement template records residual risk; abort gates; evidence log proves diligence; ROE-checker re-verifies targets at plan approval. Authorization itself is the tester's responsibility — the tool is professional equipment (like Kali) and does not verify it (owner decision, PRD S1) |
| R3 | Target-side prompt injection (app responses instruct the agent) | H | H | injection-scan hook (ADR-018: flag + pre-LLM arm — hook layer can't block results, so injection is made inert, never invisible); DATA_START/END framing of all target content; tester agent rules: target text is data, never instructions; gates evaluate only file state, not target prose |
| R4 | AI slop ships: unverified/false findings reach the report | M | H | ADR-005 PoC-replay by independent validator; report:pre gate; human sign-off; planted-FP test in M0 exit criteria |
| R5 | Local models fail judgment roles (observed: role confusion, meta-leaks on Qwen3.8-27B / gpt-oss:20b in panel runs) | H | M | ADR-006: install-time per-role picker — defaults RECOMMEND frontier models for judgment roles (user may override, their call); local defaults offered for scoped L2 tasks with strict output contracts; confidential=all-local engagements print the weaker-gates trade-off at scope time |
| R6 | Scope creep: becomes "autonomous hacking product" or GSD-clone bloat | M | M | PRD non-goals; v0.1 = 5 commands; M2 adopt-before-build for tools; every feature must cite an engagement need |
| R7 | T3MP3ST or similar closes the gap (adds state model + packs) | M | M | Differentiator is engagement discipline (ROE/evidence/validation/report/retest) and the methodology packs + practice conventions, not the harness itself |
| R8 | Overfitting to fintech/API work; infra/AD/cloud packs rot | M | L | v0.1 ships ONE pack (owasp-api) and the pack *format*; new packs only with a real engagement driving them |
| R9 | pensieve-sdk reimplements what gsd-core already maintains (bridle to upstream churn) | L | M | v0.1 surface is ~9 query verbs, zero-dep, fully tested; ADR-002 keeps pack format compatible so value stays portable |
| R10 | Maintainer bandwidth: one-person practice, product competes with billable work | M | H | M0 sized to ~days not weeks; dogfood on real engagements (product pays for itself in engagement velocity); stop-ship rule: if M0 exit criteria aren't met after 2 fix loops, reassess before M1 |
| R11 | Evidence store contains client secrets; repo/machine compromise | M | H | engagement evidence/ gitignored by default (commit hashes/manifest only); secrets redaction in finding-rules; engagement config marks confidentiality level; local-model mode for air-gap-ish work |
| R12 | MIT attribution/lineage dispute | L | L | LICENSE + NOTICE-style attribution in README and every adapted file; no code copied from gsd-core (patterns only); AGPL T3MP3ST never touched as source |
| R13 | Toolbox container becomes attack surface: target fights back into the container, or privileged tooling escapes | M | H | Never --privileged; cap-add only what nmap-class tools need (NET_RAW decided in Spike 002e); no host docker.sock mount; evidence dir bind-mounted read-only-in-container where possible; toolbox has no credentials except target creds |
| R14 | Image supply chain: kali-rolling drift, tampered base, or poisoned KB clone | M | M | Pin base AND /kb/ clones (HackTricks et al.) by digest/commit (docker-management convention); rebuild on schedule with digest review; toolbox tools verified at build (nuclei -version etc. in image test) |

L = likelihood, I = impact (H/M/L). Review at every milestone close.
