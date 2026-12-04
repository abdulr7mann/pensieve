---
name: pensieve-quick
description: Fast lane — one ad-hoc test inside the CURRENT engagement, with full guarantees (scope, containment, evidence, validation). NOT a scope bypass. `--item <ID> [target...]` runs one checklist item's runbook end-to-end with the SAME guarantees — an entry point onto this Flow, not a second path around its gates.
---

# /pensieve-quick [what to test]

The fast lane for "just test this one thing, properly." Everything that makes
PENSIEVE accountable still applies — this is a compressed loop, not a loophole.

## Preconditions

- Inside an engagement directory (state ≥ scoped). No engagement → tell the
  user to /pensieve-new-engagement or /pensieve-scope first. Quick NEVER creates
  scope implicitly.
- If env is down: `pensieve-sdk env.up --engagement <dir>` + the containment
  self-check first.

## Flow

1. SCOPE GATE: `pensieve-sdk scope.check --engagement <dir> <target>` on
   everything the test touches. Anything not in-scope → stop, tell the user
   how to amend scope.
2. ONE plan: write plans/PLAN-QUICK-<slug>.md (single objective, expected
   evidence). No human checkpoint UNLESS the test is destructive, lane-B, or
   needs an uninstalled tool (then tools.check → approval per ADR-014).
3. Execute in the toolbox (lane A). Raw output → `pensieve-sdk evidence.put
   --engagement <dir>`.
4. If a vuln is found: register draft → independent replay (validator
   protocol, any tool) → validated/rejected. Findings never skip the gate.
5. RUN-LOG entry + checklist row update if a pack item matches. Client
   checklist rows (imported clientlist): when the work answers a client row,
   record its verdict by CR id — `pensieve-sdk clientlist.write --engagement
   <dir> --slug <s> --id CR-<sheet>-<pos> --tier no_done|no_na|yes` (or
   `--tier "" --blocker-note` when blocked) — never fabricate coverage.
6. Output: verdict + evidence ids + finding id (if any), ≤10 lines.

`--full` flag: run the standard pipeline instead (quick is the wrong tool).

### `--item <ID> [target...]` lane

The alternative to the free-text `[what to test]` lane: run exactly one checklist
item's runbook. NOT a bypass — it reuses the Flow above verbatim, it does not fork
a second loop.

- Target required: `--item <ID>` needs at least one in-scope `[target...]` the
  runbook binds its `$TARGET` placeholders to. With no target there is nothing for
  the scope gate to check → STOP, ask the operator for an in-scope target, write
  nothing.
- Resolve: `pensieve-sdk runbook-item <ID> --engagement <dir>`. Non-zero exit
  (unknown ID) → STOP, surface the SDK error, write NOTHING — no plan, no evidence.
- Plan: the resolved runbook IS the single plan. Write plans/PLAN-QUICK-<ID>.md that
  POINTS at it (`@packs/.../<ID>/SKILL.md`, paths-not-payloads) and takes its Steps /
  Expected Evidence / Pass-Fail as the objective; its `$TARGET` binds to the named
  in-scope asset(s).
- Then run the Flow steps 1–6 above VERBATIM — scope.check on every touched asset →
  execute lane A → evidence.put → any finding draft → independent validation →
  validated/rejected → RUN-LOG + checklist row for the matched item → verdict +
  evidence ids + finding id output. The `--item` lane restates none of these; it
  is an entry point onto the same gates. `--full` still routes to the standard
  pipeline.

success_criteria:
  - [ ] scope.check passed for every touched asset
  - [ ] raw output in evidence with E-id
  - [ ] finding (if any) reached validated/rejected, not left draft
  - [ ] RUN-LOG has the entry
