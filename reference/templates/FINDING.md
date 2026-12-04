# PENSIEVE Finding Authoring Template

Binding contract: `reference/vulnerability-finding-standard.md` — the 9-section
mandatory finding structure (owner-directed, BINDING for all PENSIEVE reports).
This template is the authoring side of that contract: how a tester/validator
registers a COMPLETE finding so every render surface (the finding document,
REPORT.md, RETEST.md, the PDF) speaks the standard without anyone retyping it.

Finding IDs are SEVERITY-LETTER + per-severity sequence (C-1, C-2 / H-1 / M-1 /
L-1 / I-1), assigned ONCE by the SDK from the computed CVSS bucket and never
changed afterwards; legacy F-### ids remain valid and resolve everywhere.
CVSS score, severity band and the id letter are always SDK-COMPUTED from the
vector — never typed by hand.

## Registering a complete finding (the findings.add flags)

```bash
pensieve-sdk findings.add --engagement <dir> \
  --title 'Broken Object Level Authorization on /api/v1/accounts/{id}' \
  --cwe CWE-639 \
  --cvss 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' \
  --summary "Any authenticated user can read other users' accounts." \
  --assets 'app=Customer Portal,env=staging,host=api.acme.com,endpoint=/api/v1/accounts/{id},method=GET,parameter=id,ip=10.0.0.5' \
  --description 'The endpoint resolves the account straight from the path parameter without checking the caller owns it — the object-level authorization control is missing.' \
  --poc 'Login as the low-privilege test account and capture the bearer token [E-…]|GET /api/v1/accounts/104 returns the full record of another tenant [E-…]|Incrementing the id enumerates every account (verified across 20 ids)' \
  --poc-evidence '3=E-…' \
  --impact-demonstrated 'Read access to 20 foreign account records (names, emails, plan tier)' \
  --impact-potential 'Full tenant-wide PII disclosure if scripted across the id space' \
  --impact-technical 'Confidentiality breach of the account object store' \
  --impact-business 'Customer PII exposure with regulatory (GDPR) notification implications' \
  --remediation 'Enforce an object-ownership check in the accounts resolver: compare the JWT sub claim against the record owner,Return 404 (not 403) on mismatch to avoid confirming id existence' \
  --references-owasp 'OWASP API Security Top 10 API1:2023 — Broken Object Level Authorization' \
  --evidence 'E-…'
```

Flag conventions (33-01):
- `--title` names the actual weakness (type + affected functionality) — never
  "Security Issue Found" and never the symptom.
- `--cvss` is the vector; the score, band and id letter are computed from it.
- `--assets` accepts the structured key=value fields of section 3 (app, env,
  host, endpoint, method, parameter, ip — comma-separated) and/or registered
  asset tags; unknown keys refuse fail-closed.
- `--description` is the ROOT CAUSE (what is broken, which control is
  missing), not a repetition of the exploitation steps.
- `--poc` steps are pipe-`|`-separated (steps naturally contain commas); each
  claim-carrying step cites its proof inline as `[E-id]`.
- `--poc-evidence` maps 1-based step numbers to evidence ids:
  `'1=E-aaa,3=E-bbb+E-ccc'`.
- `--impact-demonstrated/-potential/-technical/-business` and `--remediation`
  are comma-separated lists; remediation is ORDERED (rendered 1..N).
- Every cited id — `--evidence`, inline `[E-id]` tokens, `--poc-evidence`
  values — must already exist in the hash-chained ledger (`evidence.put`);
  citing an unknown id refuses at add, naming it.

## The 9 sections (the exact order every surface renders)

1. **Finding Title** — the id + title; describes the actual security weakness.
2. **Severity & Risk Rating** — band, SDK-computed CVSS score, vector, and the
   business context (severity reflects exploitability + technical impact +
   BUSINESS context, not just the category).
3. **Affected Assets** — exact identifiers: app, env, host, endpoint, method,
   parameter, ip. All affected endpoints; never every URL when one is affected.
4. **Description** — the root cause, why it happens, which control is missing.
5. **Technical Details / Proof of Concept** — step-by-step exploitation with
   the supporting evidence COMBINED INLINE at the exact step each artifact
   proves. There is NO standalone evidence section: evidence detached from the
   steps it proves proves nothing. Sanitized (test accounts, no
   passwords/tokens/customer data), reproducible by another tester.
6. **Impact** — demonstrated FIRST, then potential (never claim capabilities
   not actually demonstrated); technical + business impact.
7. **Remediation** — actionable, root-cause addressing, ordered, specific
   enough that developers need no clarification.
8. **References** — CWE (auto-derived OWASP Top 10 / API Security Top 10
   mappings, overridable via `--references-owasp`, never forced when nothing
   maps).
9. **Retest / Validation** — closure tracking with the closure vocabulary:
   Open, Fixed, Partially Fixed, Not Fixed, Risk Accepted, Not Applicable
   (with justification); retest date, tested endpoint, validation steps,
   observed result, final status, supporting evidence.

## The gate (REP-02)

`findings.status <id> validated` REFUSES until the record is complete:
affected-assets, description, poc-with-inline-evidence (at least one step
citing ledger-verified `[E-id]`s), impact (at least DEMONSTRATED impact) and
remediation. References are recommended-only and never block. Legacy or
field-less records are not grandfathered — complete them or re-register.

## Closure (REP-04)

`findings.status <id> risk_accepted --by <owner> --note '<justification>'` is
the owner-gated terminal closure; retest verdicts (`retestRecord`) flip
`retested_pass` (Fixed) / `retested_fail` (Not Fixed). Closure renders with
the vocabulary everywhere: the finding document, REPORT.md, RETEST.md, the PDF.

Report-level sections (executive summary, scope, methodology, limitations)
belong to the MAIN report — never inside a finding.
