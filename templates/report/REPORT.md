# Penetration Test Report — {{CLIENT}} {{ENGAGEMENT_ID}}

## 1. Executive Summary

_for leadership: overall risk posture in business language, the 3-5 findings
that matter most, and the single most important remediation. One page max._

## 2. Scope & Methodology

_The box level is assembled by the SDK from the structured config.yaml field
(rendered above as **Box level:**) — do not re-derive it from interview prose.
Cover: assets tested (SCOPE.md), methodology + packs used, dates, accounts/roles
used, COVERAGE LIMITATIONS (what was NOT tested and why)_

## 3. Findings

_prioritized by severity (validated findings only — the register gate)_

### {{F-001}} {{CWE-named title}} — {{severity}} (CVSS {{score}})

- Vector: `{{CVSS vector}}`
- Affected assets: {{AST ids}}

{{Summary}}

**Attack narrative.** {{story a client engineer can follow}}

**Evidence.** {{evidence ids + replay steps}}

**Remediation.** {{specific fix}}

_(structure matches report.cjs compile() output — the sdk assembles these
blocks from the finding files; the reporter writes prose, never numbers.
The finding file's "Report artifact" (Nuclei template, ADR-005) ships
alongside.)_

## 4. Compliance Mapping

_findings and pack coverage mapped to the client's frameworks (SAMA CSF,
PCI DSS, etc. — per fintech/practice packs) — the section bank clients audit
against_

## 5. Appendix

- Tools used (toolbox inventory)
- Accounts used (ACCOUNTS.md, incl. self-provisioned cleanup note)
- Evidence manifest (hash index reference)
- Raw-log manifest (runs/)
- Methodology references
