---
run_id: {{RUN_ID}}
agent: {{AGENT}}
plan: {{PLAN_ID}}
started: {{TS}}
status: running
---
# Run Log — {{RUN_ID}}

| Time | Action | Target (asset) | Result | Evidence id |
|------|--------|----------------|--------|-------------|

## Notes

_free-form observations; every claim needs an evidence/ entry or a finding_

**Redact before `evidence.put`** (agents/pensieve-tester.md → Evidence hygiene):
secrets, tokens, and out-of-scope PII never enter the append-only ledger —
prove the exposure, don't archive the secret.
