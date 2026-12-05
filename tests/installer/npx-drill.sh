#!/usr/bin/env bash
# NPX-07 drill: pack → tarball install (npx simulation) → verify →
# self-containment after source deletion → uninstall → purity.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d "${TMPDIR:-/tmp}/npx-drill-XXXXXX")"
PREFIX="$T/prefix"; FAKEHOME="$T/home"
step() { echo; echo "=== $1 ==="; }

step "1. npm pack (as publish would)"
cd "$REPO"
npm pack --silent > /dev/null
TGZ="$REPO/abdulr7mann-pensieve-1.2.0.tgz"
ls -la "$TGZ"

step "2. tarball install into an isolated prefix (npx simulation)"
mkdir -p "$PREFIX" "$FAKEHOME/.hermes"
printf '# minimal hermes home for the drill\n' > "$FAKEHOME/.hermes/config.yaml"
npm install --prefix "$PREFIX" --no-audit --no-fund --silent "$TGZ"
BIN="$PREFIX/node_modules/.bin/pensieve"
ls -la "$BIN"

step "3. install: bin --home <fakehome> --hermes"
node "$BIN" --home "$FAKEHOME" --hermes 2>&1 | tail -20

step "4. verify the wiring"
echo "--- skill + references tree:"
ls "$FAKEHOME/.pensieve/skills/pensieve/" "$FAKEHOME/.pensieve/skills/pensieve/references/" | head -12
echo "--- hermes profile symlinks:"
ls -la "$FAKEHOME/.hermes/skills/" | grep pensieve | head -4
ls "$FAKEHOME/.hermes/skills/software-development/" | head -4
echo "--- hooks + config surgery:"
ls "$FAKEHOME/.hermes/hooks/"
grep -n 'scope-guard\|injection-scan\|hooks_auto_accept' "$FAKEHOME/.hermes/config.yaml"
echo "--- manifest:"
cat "$FAKEHOME/.pensieve/INSTALL-MANIFEST.json" | head -14
echo "--- sdk runs from the installed copy:"
"$FAKEHOME/.pensieve/bin/pensieve-sdk" help | head -3

step "5. self-containment: delete the source (prefix), the install must survive"
rm -rf "$PREFIX"
test ! -e "$PREFIX" && echo "prefix deleted"
"$FAKEHOME/.pensieve/bin/pensieve-sdk" help >/dev/null && echo "SDK still runs — no npx-cache references"
test -f "$FAKEHOME/.pensieve/skills/pensieve/references/workflows/scope.md" && echo "references/workflows intact after source deletion"

step "6. reinstall the prefix, then uninstall (npx --uninstall simulation)"
npm install --prefix "$PREFIX" --no-audit --no-fund --silent "$TGZ"
BIN="$PREFIX/node_modules/.bin/pensieve"
node "$BIN" --uninstall --home "$FAKEHOME" --hermes 2>&1 | tail -18

step "7. purity check"
test ! -e "$FAKEHOME/.pensieve" && echo "~/.pensieve removed" || echo "FAIL: ~/.pensieve still present"
test ! -e "$FAKEHOME/.hermes/skills/pensieve" && echo "skill symlink removed" || echo "FAIL: skill symlink still present"
test ! -e "$FAKEHOME/.hermes/hooks/scope-guard.py" && echo "hooks removed" || echo "FAIL: hook still present"
grep -q 'pensieve' "$FAKEHOME/.hermes/config.yaml" && echo "FAIL: config still references pensieve" || echo "config.yaml clean"
ls "$FAKEHOME/.local/share/pensieve-backups/" 2>/dev/null && echo "backup dir exists" || echo "FAIL: no backup"

step "8. cleanup"
rm -rf "$T" "$TGZ"
echo "DRILL COMPLETE"
