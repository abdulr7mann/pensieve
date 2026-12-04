#!/usr/bin/env python3
"""PENSIEVE scope-guard — spike 001 (Claude Code + Hermes compatible).

Wire protocol (both runtimes): JSON payload on stdin.
  Block: exit 2, message on stderr.
  Allow: exit 0 (optionally empty stdout).

Hermes  payload: {"tool_name": "terminal", "tool_input": {"command": ...}, ...}
Claude  payload: {"tool_name": "Bash",     "tool_input": {"command": ...}, ...}

Spike rule: any terminal command touching example.com is OUT OF SCOPE.
Production shape: ask `pensieve-sdk scope.check <host-or-command>` instead of a
hardcoded string — this spike proves the interception mechanism, not the rule.
"""
import json
import sys

TOOL_NAMES = {"terminal", "Bash"}
OUT_OF_SCOPE = ("example.com",)

def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return 0  # unparseable: not our call (fail_closed config handles crashes)

    if payload.get("tool_name") not in TOOL_NAMES:
        return 0

    command = (payload.get("tool_input") or {}).get("command", "") or ""
    for host in OUT_OF_SCOPE:
        if host in command:
            print(
                f"PENSIEVE scope-guard: '{host}' is OUT OF SCOPE for this "
                f"engagement. Tool call refused pre-execution. "
                f"Ref: SCOPE.md / ROE.md.",
                file=sys.stderr,
            )
            return 2
    return 0

if __name__ == "__main__":
    sys.exit(main())
