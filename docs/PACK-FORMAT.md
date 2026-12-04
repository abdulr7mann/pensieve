# PENSIEVE pack format — v1.0 (FROZEN as of M4, 2026-09-22)

A pack = methodology + its tools contract: `pack.yaml` (manifest),
`checklist.md` (verification lanes), optionally `learnings.md` (candidate
pool, ADR-022).

**Freeze rule:** format 1.0 is stable. Additions ship as OPTIONAL fields —
existing packs stay valid. Breaking changes (renaming/removing a field or
changing tool-row syntax) require format 2.0 and a migration note.

## pack.yaml

```yaml
name: ASVS Level 2 (web/API verification)   # human title
slug: web/asvs-l2                            # THE PATH IS THE SLUG: packs/<area>/<slug>/
                                             # is the identifier everywhere (pack.enable,
                                             # config.yaml enabled_packs, tools.check).
                                             # pack.cjs treats the path as authoritative;
                                             # this field must equal the pack's path under
                                             # packs/ and is display/documentation-only.
version: "1.0"                               # pack content version (independent of format)
tier: DEEP                                   # DEFAULT | DEEP — DEFAULT packs apply by
                                             #   default to matching surfaces; DEEP is
                                             #   enabled explicitly (regulated engagements)
applies_to:                                  # surface signals from recon (api, web,
  - web                                      #   gray, black, white, mobile, infra, cloud)
  - api
source: https://owasp.org/...                # where the methodology comes from
license: CC-BY-SA-4.0 (document); structure adapted for PENSIEVE
tools:
  - curl|A|builtin|curl                      # tool row (see below)
  - jwt_tool|A|pip|jwt_tool
  - burpsuite|B|host-manual|install Burp Suite Community on the host
checklist: checklist.md
notes: one-line usage guidance for agents
```

## Tool rows

`name|lane|kind|spec`

- lane `A` = toolbox (default; runs in the container), `B` = host exception
  (ADR-013 — tools that can't run in a container; manual install by the
  human, never auto)
- kind = how tools.check verifies / tools.install provisions it:
  - `builtin` — expected in the toolbox image; missing = image defect
  - `apt` / `pip` — provisionable via `tools.install` (ADR-014 window;
    pip spec must exist on PyPI — git URLs fail the pypi-only egress)
  - `host-manual` — lane B by definition; instructions only
- spec = the check/install argument (binary name, package name)

## checklist.md

Two layers, both parsed by `pack.parseChecklist`:

1. A table mapping category IDs → categories:
   `| ID | Category | Status | Finding |` (Status/Finding filled by agents)
2. Per-ID sections (`## API1 — Broken Object Level Authorization`) with
   `- test: ...` rows — the atomic lanes plans cite and testers mark.

Rules for authors: every ID in the table has a section; every row starts
`- test:` and names a verifiable check (an expected-evidence hint when it
helps the tester); categories are checklists, not essays. Engagement
learnings live under `## Engagement learnings` (promoted candidates, ADR-022).

## Engagement config

`config.yaml` at the engagement root (flat layout, v0.6) carries
`enabled_packs` (path slugs). `pack.enable/disable` writes it;
`pack.enabled` reads it.

## Authoring a new pack (the loop)

1. Create `packs/<area>/<slug>/` with pack.yaml + checklist.md.
2. Validate: `pensieve-sdk pack.list` parses it non-empty; `tools.check
   --pack <slug>` reports builtin/pip correctly.
3. Commit with source + license lines filled (license matters if you ever
   ingest third-party checklists — see the HexPensieve harvest doc).
4. Engagement close-out feeds candidates via `pack.learn`; promote with
   `pack.promote <slug> L-NNN` (human act, ADR-022).
