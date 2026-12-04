---
name: pensieve-retest
description: see workflows/retest.md
---

Follow workflows/retest.md exactly. Its success_criteria define done.

Gate order is fixed: the recon.fingerprint-diff gate runs FIRST — drift
aborts the retest before any replay (re-fingerprint + redo guidance in the
workflow).
