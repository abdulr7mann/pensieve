---
name: pensieve-scope
description: see workflows/scope.md
---

Follow workflows/scope.md exactly. Its success_criteria define done.

## Checklist selection (the MANDATORY interview step)

The scoping interview MUST ask: **which checklist(s) will this engagement
run?** Present every option, then record the answer BEFORE scope approval
(`## SCOPE READY FOR APPROVAL`):

1. **Built-in packs** — `pensieve-sdk pack.list` rows with `root: repo`;
   filter by `applies_to` vs the engagement methodology (web/api/…) where
   applicable.
2. **User-root / custom packs** — the same `pack.list` rows with
   `root: user` (`$PENSIEVE_HOME/packs` — the client's or your org's own
   packs; they resolve identically to built-ins).
3. **The client's own workbook** — a csv/xlsx tracker the client supplied.
   Offer the import: the rows are hash-frozen at import and verdicts are
   written back per `CR-<sheet>-<position>` id (the clientlist lane).
4. **Nothing fits? Author a new one NOW** — `pensieve-sdk pack.scaffold
   <area>/<name>` mints a valid-as-is skeleton in the user root; pause the
   interview while the scoper fills in the real checks, then select it.

Record the selection — built-ins + user-root packs, plus the client
workbook when given — with ONE command:

    pensieve-sdk scope.set-checklists --engagement <dir> \
      --packs web/unauth-perimeter,custom/my-checks \
      [--client-workbook <client-tracker.csv|xlsx>]

The verb is validate-then-write: every slug must resolve across BOTH pack
roots (unknown slug → `ok:false` naming the searched roots; a slug in both
roots → the pack-collision refusal naming both paths), and the workbook
imports only after full validation — NO partial state on any refusal. On
success it enables the packs (config.yaml `enabled_packs`, merged — never
clobbered), imports the workbook (clientlist snapshot, source sha256
returned), and writes the `## Checklists` section into SCOPE.md (each pack:
slug, root, version from pack.yaml; the snapshot slug + sha256). Re-running
it replaces the section and re-syncs `enabled_packs` deterministically
(idempotent).

**The single scope approval covers the checklist selection** — nothing new
to approve. The selection lands in SCOPE.md's `## Checklists` section, the
existing approved artifact, so record it via `scope.set-checklists` BEFORE
scope approval and the scope checkpoint (ai-approve / approve
`--artifact scope`) covers it.
