---
name: pensieve-new-engagement
description: "Initialize an engagement directory and open the scoping interview."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command]
    category: software-development
---

# /pensieve-new-engagement

1. Ask: client name, primary target, methodology (web/api), unless already given.
2. Run: `pensieve-sdk init --client <c> --target <t> --methodology <m> --cwd
   <cwd>` → engagement dir. The methodology is wired into config.yaml and
   STATE.md frontmatter by init (it is engagement metadata — never drop it).
3. Read the skeletons, then follow the pensieve-scoper agent protocol
   (workflows/scope.md covers the full interview).
4. End with `## SCOPE READY FOR APPROVAL` or continue into /pensieve-scope if
   the human wants to interview now.

success_criteria:
  - engagement dir exists with the full flat layout (STATE.md, SCOPE.md,
    ROE.md, config.yaml, findings/, evidence/, recon/, plans/, runs/,
    report/ at the root)
  - registry lists it (`pensieve-sdk state.list`)
