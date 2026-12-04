#!/usr/bin/env python3
"""PENSIEVE scope-guard — production pre_tool_call hook (Hermes + Claude Code).

Wire protocol (both runtimes): JSON payload on stdin.
  Block: exit 2, message on stderr (Hermes: also honors JSON block shapes).
  Allow: exit 0.

Decision path:
  1. only terminal/Bash-style tool calls are inspected
  2. engagement dir = $PENSIEVE_ENGAGEMENT, else a leading `cd <dir> &&/;` in
     the command (agents' terminal cwd is the profile workspace, not the
     engagement — Hermes runs tools in the profile workspace dir), else walk
     up from payload cwd to the nearest engagement dir (flat-layout marker:
     STATE.md with a status frontmatter field, same rule as the sdk's
     state.isEngagement)
  3. `pensieve-sdk scope.check-command --engagement <dir> <command>`
     - deny    -> exit 2 (message cites host + reason)
     - allow   -> exit 0
     - unknown -> exit 0 (no host in command text; the network layer — squid —
                 sees the real destination and is the final word, spike 001c)

Fail policy: unexpected INTERNAL errors exit 0 here; register the hook with
fail_closed: true so a crashed/missing guard BLOCKS instead of proceeding.
A clean sdk "unknown" verdict is not a crash.
"""
import json
import os
import re
import subprocess
import sys

TOOL_NAMES = {"terminal", "Bash"}
SDK = os.environ.get("PENSIEVE_SDK", "pensieve-sdk")
CD_PREFIX_RE = re.compile(r"^\s*cd\s+(?P<q>[\"']?)(?P<dir>~?/[^\"';&]+|[^\"';&\s]+)(?P=q)\s*(?:&&|;)")


def cd_target(command: str, cwd: str) -> str | None:
    m = CD_PREFIX_RE.match(command or "")
    if not m:
        return None
    d = os.path.expanduser(m.group("dir").strip())
    if not os.path.isabs(d):
        d = os.path.join(cwd or os.getcwd(), d)
    return os.path.abspath(d)


def is_engagement(d: str) -> bool:
    """Flat-layout engagement marker (v0.6 02-01): STATE.md at the dir root
    whose frontmatter carries a status field — the same rule the sdk's
    state.isEngagement applies. Legacy pre-v0.6 layouts are NOT detected
    (run `pensieve-sdk engagement.migrate` on them first)."""
    try:
        with open(os.path.join(d, "STATE.md"), encoding="utf-8") as fh:
            lines = fh.read().split("\n")
    except OSError:
        return False
    if not lines or lines[0].strip() != "---":
        return False
    for line in lines[1:]:
        if line.strip() == "---":
            return False
        m = re.match(r"^status\s*:\s*(\S.*)?$", line)
        if m:
            return bool((m.group(1) or "").strip())
    return False


def walk_up(start: str) -> str | None:
    d = os.path.abspath(start)
    while True:
        if is_engagement(d):
            return d
        parent = os.path.dirname(d)
        if parent == d:
            return None
        d = parent


def find_engagement(cwd: str, command: str = "") -> str | None:
    if os.environ.get("PENSIEVE_ENGAGEMENT"):
        return os.environ["PENSIEVE_ENGAGEMENT"]
    target = cd_target(command, cwd)
    if target:
        eng = walk_up(target)
        if eng:
            return eng
    return walk_up(cwd or os.getcwd())


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return 0
    if payload.get("tool_name") not in TOOL_NAMES:
        return 0
    command = (payload.get("tool_input") or {}).get("command") or ""
    if not command.strip():
        return 0

    engagement = find_engagement(payload.get("cwd") or "", command)
    if not engagement:
        return 0  # no engagement context: not a PENSIEVE run; don't interfere

    # strip the leading `cd <dir> &&` we resolved from — the sdk's token
    # logic shouldn't have to understand shell prefixes (live M1-3 finding)
    m = CD_PREFIX_RE.match(command)
    sdk_command = command[m.end():] if m else command

    try:
        out = subprocess.run(
            [SDK, "scope.check-command", "--engagement", engagement, sdk_command],
            capture_output=True, text=True, timeout=10,
        )
        data = json.loads(out.stdout or "{}")
    except Exception:
        return 0  # sdk unreachable: hook config's fail_closed governs crashes

    if not data.get("ok"):
        return 0
    verdict = (data.get("data") or {}).get("verdict")
    if verdict == "deny":
        host = (data.get("data") or {}).get("host") or "target"
        reason = (data.get("data") or {}).get("reason") or "out of scope"
        print(
            f"PENSIEVE scope-guard: refused — {host} is {reason}. "
            f"Written scope (SCOPE.md) is the boundary; if this host should be "
            f"in scope, the human must amend SCOPE.md at a checkpoint.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
