# Contributing to PENSIEVE

Issues and PRs welcome. This document is the short path to a change that
gets merged. The repo layout is in the [README](README.md); the design
rationale (33 ADRs) is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## The ground rules

1. **The suite is green or the PR does not merge.** Run it before every push:

   ```bash
   cd src/pensieve-sdk
   npm install --no-audit --no-fund   # no lockfile is committed; npm install is correct
   npm test
   ```

   `pensieve-sdk` is built strict-TDD: for a behavior change, add the failing
   test first, watch it fail, then make it pass. A PR that adds behavior
   without a test will be asked for one.

2. **The SDK stays zero-dependency.** `src/pensieve-sdk` uses the Node stdlib
   and nothing else. No runtime dependencies, ever. The SDK is the layer
   that decides scope verdicts, evidence, CVSS math, and the findings gate;
   it must never break because an upstream package changed. If you think you
   need a dependency there, you don't; bring the proposal to an issue first.
   (The only vendored code is CVSS v4.0 from FIRST.ORG, BSD-2-Clause, in
   `src/pensieve-sdk/lib/vendor/`.)

3. **Gates fail closed.** Every gate in PENSIEVE (scope enforcement, the
   findings gate, state transitions, the report gate) refuses when its input
   is missing, malformed, or ambiguous; it never guesses or degrades to a
   warning. A contribution that makes a gate "more forgiving" contradicts
   the core design; if a legitimate case is being refused, fix the input
   contract, not the gate.

## What to contribute where

| You want to add… | It goes in… | Read first |
|---|---|---|
| A methodology pack (WSTG, MASVS, your internal checklist…) | `packs/<name>/` | [`docs/PACK-FORMAT.md`](docs/PACK-FORMAT.md) |
| A per-technique runbook (one executable procedure for one checklist item) | `skills/pensieve-*/` | [`docs/RUNBOOK-FORMAT.md`](docs/RUNBOOK-FORMAT.md) |
| Deterministic engagement logic (scope, state, evidence, findings, CVSS) | `src/pensieve-sdk/lib/` + tests in `tests/pensieve-sdk/` | This file + existing tests |
| An agent contract or workflow change | `agents/` / `workflows/` (open an issue first; these are frozen contracts) | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |

**Pack format** is frozen at v1.0: a pack is `pack.yaml` (manifest) +
`checklist.md` (verification lanes) + optional `learnings.md`. A new pack
must validate against the format doc and its checklist ids must resolve.

**Runbook format** is frozen at v1.0: a runbook is a `SKILL.md` (frontmatter
+ markdown) for exactly one checklist item. The Phase-8 resolver injects
these into tester prompts — keep them self-contained and tool-agnostic.

## Commits

Conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`,
`chore:`, …), present tense, one logical change per commit. Example:
`feat(sdk): checklist.coverage reports invalid pack ids as errors`.

## Licensing

By contributing you agree your contributions are licensed under the repo's
**GNU AGPL-3.0-only** license (see [LICENSE](LICENSE)). The network-copyleft
clause is deliberate: keep improvements in the open.
