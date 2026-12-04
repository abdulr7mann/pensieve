---
name: pensieve-pause
description: Leave a continue-here note; the status machine does not move.
---

# /pensieve-pause

1. `pensieve-sdk state.pause --engagement <dir> "<note>"` — writes
   continue-here.md (engagement root) with the current status, the digest's
   next
   action, and the note.
2. Confirm to the human: pausing changed NOTHING in the status machine —
   /pensieve-resume will surface the note on top of file-truth state.
3. If the engagement env is up and the pause is long, suggest
   `pensieve-sdk env.down --engagement <dir>` (egress containment stops too).
