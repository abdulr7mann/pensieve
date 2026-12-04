---
name: pensieve-new-engagement
description: Initialize an engagement directory and open the scoping interview.
---

# /pensieve-new-engagement

1. Ask: client name, primary target, methodology (web/api), unless already
   given — through the runtime's built-in question form (Hermes: `clarify`;
   Claude Code: `AskUserQuestion`), never prose.
2. Run: `pensieve-sdk init --client <c> --target <t> --methodology <m> --cwd
   <cwd>` → engagement dir. The methodology is wired into config.yaml and
   STATE.md frontmatter by init (it is engagement metadata — never drop it).
3. Read the skeletons, then follow the pensieve-scoper agent protocol
   (workflows/scope.md covers the full interview).
4. The interview includes the MANDATORY checklist-selection step
   (commands/pensieve-scope.md) — presented as one multi-select question
   form: present (a) built-in packs — filtered by
   methodology where applicable, (b) user-root/custom packs, (c) the
   client-workbook import option, and (d) the `pack.scaffold` path for
   "author a new one now" — then record the selection with
   `pensieve-sdk scope.set-checklists --engagement <dir> --packs <slugs>
   [--client-workbook <file>]`. It is validate-then-write (unknown slugs
   and collisions refuse with nothing written) and its `## Checklists`
   section in SCOPE.md is covered by the single scope approval — record it
   BEFORE `## SCOPE READY FOR APPROVAL`.
5. End with `## SCOPE READY FOR APPROVAL` or continue into /pensieve-scope if
   the human wants to interview now.

success_criteria:
  - engagement dir exists with the full flat layout (STATE.md, SCOPE.md,
    ROE.md, config.yaml, findings/, evidence/, recon/, plans/, runs/,
    report/ at the root)
  - registry lists it (`pensieve-sdk state.list`)
  - checklist selection recorded (`scope.set-checklists` ran; SCOPE.md
    carries a `## Checklists` section) or explicitly deferred to
    /pensieve-scope
