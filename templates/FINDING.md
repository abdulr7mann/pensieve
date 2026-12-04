---
id: {{FINDING_ID}}
title: {{CWE_NAMED_TITLE}}
cwe: {{CWE-NNN}}
cvss_vector: {{VECTOR}}
cvss_score: {{COMPUTED_BY_SDK}}
severity: {{COMPUTED_BY_SDK}}
status: draft
assets: [{{AST_IDS}}]
evidence: []
business_adjustment: null
created: {{DATE}}
---
# {{FINDING_ID}} — {{CWE_NAMED_TITLE}}

## Summary

_two sentences: what is broken and what an attacker gets. CWE-named; plain
language a client engineer recognizes._

## Attack Narrative

_the story a client engineer can follow end-to-end: preconditions → steps →
impact. Include the account/role used (ACCOUNTS.md). Exact case — the sdk
reads this heading verbatim (report.compile / report.pdf)._

## Severity rationale

CVSS vector (validator-proposed) + the engagement's business context
(business_adjustment only with written rationale; never rewrites the CVSS
number — ADR-011).

## Evidence

_evidence/ ids + replay steps; every claim hash-backed_

## Report artifact

_Nuclei template (evidence id) where template-able — readers re-run the proof_

## Remediation

_specific to the stack seen in recon; reference, not boilerplate_
