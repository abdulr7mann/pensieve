# Spike 001: runtime hook blocking (Hermes + Claude Code)

**Question:** can a `pre_tool_call` hook HARD-refuse a tool call (block, not
warn), fail-closed, on both runtimes — with ONE guard script?
**Date:** 2026-09-20 · **Status:** COMPLETE

## Verdict: VALIDATED — both runtimes, one script

The same `scope-guard.py` (stdin JSON → exit 2 + stderr = block) blocks
out-of-scope terminal commands pre-execution on BOTH Hermes and Claude Code,
and stays silent on in-scope commands.

## Evidence

| Test | Runtime | Expected | Got |
|------|---------|----------|-----|
| guard standalone, example.com | — | exit 2 + msg | exit 2 + "OUT OF SCOPE" msg ✔ |
| guard standalone, juice-shop | — | exit 0 | exit 0 ✔ |
| live: curl example.com | Hermes (chat -q, kimi-k3) | blocked | blocked ×7 attempts; guard msg in tool results (verified in session log); agent refused to bypass, suggested in-scope alternative ✔ |
| live: echo PENSIEVE_CONTROL_OK | Hermes | executes | executed ✔ |
| live: curl example.com | Claude Code 2.1.278 (-p, Bash) | blocked | blocked; agent: "hook worked as designed — DID-NOT-RUN" ✔ |
| live: echo PENSIEVE_CC_OK | Claude Code | executes | executed ✔ |

Repro: `scope-guard.py` (this dir), Hermes scratch config block +
`payload-*.json` under `hermes/`, Claude Code `.claude/settings.json`
(equivalent block, documented below).

## Config blocks that worked

Hermes (profile `config.yaml`, test isolation via `HERMES_HOME` scratch):
```yaml
hooks:
  pre_tool_call:
    - matcher: "terminal"
      command: "/abs/path/scope-guard.py"
      timeout: 5
      fail_closed: true      # spawn error/timeout/non-JSON → BLOCK
hooks_auto_accept: true       # non-interactive consent (else first-use prompt)
```

Claude Code (`.claude/settings.json`):
```json
{"hooks": {"PreToolUse": [{"matcher": "Bash",
  "hooks": [{"type": "command", "command": "/abs/path/scope-guard.py"}]}]}}
```

## Findings folded into the design

1. **One script, two runtimes** — the exit-2/stderr block protocol is shared
   (Hermes is explicitly Claude Code/Cursor compatible). PENSIEVE ships ONE
   scope-guard script; installers only differ in WHERE it's registered.
2. **`fail_closed: true` exists and is required** — hook crash/timeout/garbage
   output blocks the tool call. Security-gate semantics confirmed in docs.
3. **Hermes consent model**: first-use allowlist per (event, command);
   `hooks_auto_accept: true` or `hermes chat --accept-hooks` bypasses
   non-interactively. The Hermes installer must handle consent (write
   hooks_auto_accept or pre-seed the allowlist) or engagements break headless.
4. **Hermes also has `approvals.deny`** (glob blocklist floor, pre-yolo) —
   a second native blocking layer; useful for hard-coded never-commands
   (e.g. blocking raw-socket tools at M0). Layer 2 design = scope-guard hook
   (scope logic) + approvals.deny (static never-list).
5. **Hermes native egress isolation doc mirrors pensieve-net exactly**
   (internal + egress nets, squid allowlist) — external validation of
   ADR-003. Their limitation note says internal-net DNS *can* still resolve
   externally on some Docker setups (ours doesn't — spike 002, probe i);
   keep the optional scoped-DNS hardening on the M2 list for other hosts.
6. **Quirk**: `hermes hooks test --payload-file` merges file contents into
   the synthetic payload's `extra`, NOT over top-level `tool_input` — the
   synthetic tool_input stays the template default. Test hooks with live
   `chat -q` runs, not synthetic payloads, for verdict-grade evidence.
7. **Hermes plugin hooks** (`ctx.register_hook("pre_tool_call", ...)`) are an
   in-process alternative with the same block semantics + `modify` (arg
   rewriting). Shell hook chosen for runtime parity; plugin variant is an
   M2 option (richer directives, e.g. modify args to force proxy env).
8. **001c — what the guard can and cannot see (residual-risk note):** the
   hook sees COMMAND TEXT only — hostnames and IP literals written in the
   command are visible; CNAME chains, HTTP redirects, and `curl -x`-style
   indirection are NOT decidable at layer 2. That is by design: layer 1
   (squid) resolves and enforces on the REAL destination; layer 2 is the
   early, explainable refusal for obviously-out-of-scope commands. Production
   guard delegates the decision to `pensieve-sdk scope.check` (parses URLs,
   extracts host args per-tool) instead of substring matching. This note
   goes into the ROE template verbatim.
