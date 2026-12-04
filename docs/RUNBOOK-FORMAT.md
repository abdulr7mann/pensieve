# PENSIEVE runbook format — v1.0 (RUNBOOK-01)

A runbook = one executable procedure for one checklist item. It is a `SKILL.md`
file (frontmatter + markdown body), mirroring the GSD `SKILL.md` convention
already used across PENSIEVE. The Phase-8 resolver (`skills.cjs packRunbookRefs`)
walks these files and injects them into an agent's prompt; a tester follows a
runbook step-by-step to verify one OWASP API item.

**Enforcement:** the format is not advisory. `pensieve-sdk runbook-lint
<path|pack-slug>` checks that every required part is present and exits non-zero,
naming what is missing, when any runbook is incomplete. A documented format with
no enforcement is the false-green class PENSIEVE guards against — the gate produces
an artifact (the lint output), not a reviewer's opinion.

## On-disk path (fixed by the Phase-8 resolver — do NOT change)

```
packs/<slug>/runbooks/<ITEM>/SKILL.md
```

- `<slug>` = the pack slug, flat: `owasp-api-v4` (the pack lives directly at
  `packs/owasp-api-v4/`, not nested under a category dir).
- `<ITEM>` = the checklist ID, `API1` … `API10`.
- `skills.cjs packRunbookRefs` does `join(packsRoot, slug, 'runbooks')`, lists
  each subdirectory, and reads that subdirectory's `SKILL.md`. Any other path
  will not resolve.

Example: `packs/owasp-api-v4/runbooks/API1/SKILL.md`.

## Required frontmatter keys

All five MUST be present and non-empty:

| Key | Meaning | Example |
|-----|---------|---------|
| `name` | Human title | `API1 — Broken Object Level Authorization` |
| `item` | Checklist ID, `API1`..`API10` (how Phase 11 `--item` matches) | `API1` |
| `description` | One line | `Cross-account object access via IDOR on object IDs.` |
| `agents` | YAML list of agent types this runbook applies to | `[pensieve-tester]` (recon items may add `pensieve-reconner`) |
| `pack` | The owning pack slug | `owasp-api-v4` |

`agents` is the applicability declaration Phase 8 deferred to the Phase-9 schema;
Phase 10 consumes it to filter which runbooks reach which agent. Phase 9 only sets
it correctly.

## Required body sections

All four headings MUST be present verbatim. They map to the three mandated parts
of a runbook (exact tool calls, expected evidence, explicit pass/fail):

| Section | Mandated part | Content |
|---------|---------------|---------|
| `## Tools` | — | The declared tools this runbook uses, drawn from the pack's `tools` list (curl, httpx, nuclei, ffuf, sqlmap, jq, jwt_tool, httpie, graphw00f). |
| `## Steps` | 1. Exact tool calls | Concrete, copy-pasteable commands — real flags, placeholder targets only. Not prose hints. |
| `## Expected Evidence` | 2. Expected evidence | The artifact/observation that proves the step ran and lands in the evidence ledger (a response diff, a status/size table, a saved request/response pair, a nuclei output file). |
| `## Pass/Fail` | 3. Pass/fail criteria | An explicit, decidable rule for finding vs. clean (e.g. "FINDING if user B's token returns 200 + user A's object; PASS if 403/404 on every matrix pair"). |

## PENSIEVE invariants (every runbook must honour)

- **Proxy:** all traffic goes through the engagement proxy.
- **Intensity:** obey `PROJECT.md` intensity limits — measure, never DoS
  (especially rate/resource items API4 and API6).
- **Login-path liveness (auth-traffic runbooks):** any runbook whose traffic
  touches an authentication surface (login, OTP verify, password reset,
  step-up) must FIRST assert a genuine auth-stage marker — the app's real
  error code or stage transition in the response body — before interpreting
  ANY result. Crypto-gated logins silently ignore naive POSTs (the page just
  re-renders), so a negative naive-POST burst is INVALID evidence: it proves
  the request never entered the auth stage, not that a control is missing.
  Rate-limit, enumeration and MFA verdicts are only valid on a path proven
  LIVE. `web/asvs-l2` runbook `V2-AUTH-LIVE` is the reference gate
  procedure; every auth-traffic runbook carries the liveness gate as its
  first step.
- **SSRF tripwire first:** SSRF (API7) does the out-of-scope tripwire check
  FIRST before any deeper probing.
- **Findings:** file findings per `templates/FINDING.md`.
- **Accounts:** accounts come from the `ACCOUNTS.md` matrix.
- **Placeholder targets only:** never a real client host — use `example.com`,
  `$TARGET`, `$TOKEN_A`, `$TOKEN_B`.

## Linter ceiling

`runbook-lint` checks the **presence** of the required frontmatter keys and body
sections — not the semantic quality of the commands inside `## Steps` or the
correctness of a `## Pass/Fail` rule. Human review plus the existing
validation/evidence gates cover correctness. Upgrade path: tighten per-section
content rules later if drift appears.

## Example

```markdown
---
name: API1 — Broken Object Level Authorization
item: API1
description: Cross-account object access via IDOR on object IDs.
agents: [pensieve-tester]
pack: owasp-api-v4
---

## Tools

curl, jq

## Steps

```sh
# As user A, read your own object (baseline)
curl -sS -H "Authorization: Bearer $TOKEN_A" https://$TARGET/api/orders/1001 -o a.json
# As user B, request user A's object id
curl -sS -o b.json -w '%{http_code}\n' \
  -H "Authorization: Bearer $TOKEN_B" https://$TARGET/api/orders/1001
```

## Expected Evidence

Saved `a.json`/`b.json` pair plus the status code table for every account-pair in
the ACCOUNTS.md matrix.

## Pass/Fail

FINDING if user B's token returns 200 with user A's object body. PASS if the API
returns 403/404 on every cross-account matrix pair.
```
