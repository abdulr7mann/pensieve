# Agents — sourcing provenance (SPEC step 5)

Our agents were designed by studying these open-source projects and rewriting
their proven patterns into PENSIEVE contracts (markers, files_to_read,
roe_check). No wholesale copying.

| Source | What we took | Where it landed |
|--------|--------------|-----------------|
| gsd-build/get-shit-done v1.43.0-rc2 (MIT) | agent contract shape (frontmatter + files_to_read + output marker), plan→execute→verify loop, checkpoint discipline, fresh-context-per-unit delegation | all agents, all workflows, orchestrator-core |
| gsd-build/get-shit-done agents/gsd-security-auditor.md | adversarial stance: "absent until grep-proven", documentation ≠ evidence, auditor failure-mode list, BLOCKER/WARNING classes | pensieve-roe-checker |
| gadievron/raptor (exploitability-validator, offsec-specialist) | staged validation (inventory→reproduce→sanity→rule), proven-vs-probable distinction, per-claim verdicts | pensieve-validator (validated vs validated-static) |
| anthropics/claude-code-security-review | vuln-class coverage for the review prompt (injection/authn/authz/secrets/crypto/SSRF) | whitebox lane design (M1), validator sanity checklist |
| Strix (via appsecsanta analysis) | "prove it or it didn't happen" PoC mandate; prompt-as-code discipline | pensieve-tester evidence bar, ADR-005 |
| PentAGI (via appsecsanta analysis) | memory/knowledge systems for long engagements | kb/ + research/ layer, M2 notes |
| CAI (via appsecsanta analysis) | /pattern + /alias ergonomics | packs + /pensieve-quick (M1) |
| WSTG / OWASP API Top 10 (CC-BY-SA docs) | checklist content | packs/owasp-api-v4, packs/web/owasp-testing-checklist |
