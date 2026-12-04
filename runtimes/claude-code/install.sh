#!/usr/bin/env bash
# PENSIEVE installer — Claude Code runtime entrypoint.
# Thin delegate (18-02): the ONE installer is ./install.sh — this legacy
# entrypoint just pre-sets the runtime and maps its old flags through:
#   --home <dir>  → install.sh --claude --home <dir>  (default ~/.claude)
# Unknown args still die (install.sh's parser rejects them).
set -euo pipefail
PENSIEVE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
exec bash "$PENSIEVE_ROOT/install.sh" --claude "$@"
