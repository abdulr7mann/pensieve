#!/usr/bin/env bash
# PENSIEVE uninstaller — the inverse of install.sh's writes.
#
# Removes (Hermes wiring):
#   ~/.pensieve                                     (registry backed up first)
#   <profile>/skills/pensieve                       (symlink only)
#   <profile>/skills/software-development/pensieve-* (symlinks only — real
#       directories such as a dev skill are NEVER touched)
#   <profile>/hooks/scope-guard.py, injection-scan.py
#   <profile>/config.yaml hook registrations        (backed up first)
#   PATH lines for ~/.pensieve/bin | ~/.strike/bin in ~/.profile, ~/.bashrc
#
# Optional flags:
#   --legacy-strike   also remove the old ~/.strike install
#   --purge-image     also remove the pensieve-toolbox docker image
#   --profile NAME    hermes profile (default: pentest if it exists)
#   --home DIR        alternate hermes home (like install.sh)
#   --no-backup       skip registry/config backups (not recommended)
#   --dry-run         print every action, change nothing
#
# Never touches: your source repo, durable engagement directories, real
# (non-symlink) skill directories, the docker image (unless --purge-image),
# and anything install.sh did not create.
#
# Usage: ./uninstall.sh [flags]
# Or:    curl -sSL https://raw.githubusercontent.com/abdulr7mann/pensieve/main/uninstall.sh | bash
set -uo pipefail

PENSIEVE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" && pwd)"

# Curl-piped bootstrap (same as install.sh): no repo around us -> clone once.
if [ ! -d "$PENSIEVE_ROOT/src/pensieve-sdk" ]; then
  PENSIEVE_SRC_DIR="${PENSIEVE_SRC_DIR:-$HOME/.local/share/pensieve}"
  if [ ! -d "$PENSIEVE_SRC_DIR/src/pensieve-sdk" ]; then
    printf '  uninstalling from a pipe — cloning the repo to %s\n' "$PENSIEVE_SRC_DIR"
    mkdir -p "$(dirname "$PENSIEVE_SRC_DIR")"
    rm -rf "$PENSIEVE_SRC_DIR"
    git clone --quiet https://github.com/abdulr7mann/pensieve.git "$PENSIEVE_SRC_DIR" || exit 1
  fi
  exec bash "$PENSIEVE_SRC_DIR/uninstall.sh" "$@"
fi

say()  { printf '  %s\n' "$*"; }
ok()   { printf '  ✔ %s\n' "$*"; }
warn() { printf '  ! %s\n' "$*"; }
die()  { printf '  ✘ %s\n' "$*" >&2; exit 1; }

DRY=0 LEGACY=0 PURGE=0 NOBACKUP=0 PROFILE="" ALT_HOME=""
while [ $# -gt 0 ]; do
  case "$1" in
    --legacy-strike) LEGACY=1 ;;
    --purge-image)   PURGE=1 ;;
    --dry-run)       DRY=1 ;;
    --no-backup)     NOBACKUP=1 ;;
    --profile)       PROFILE="${2:?--profile needs a value}"; shift ;;
    --home)          ALT_HOME="${2:?--home needs a value}"; shift ;;
    *) printf 'unknown flag: %s\n' "$1" >&2; exit 2 ;;
  esac
  shift
done

# act <cmd...> — run unless --dry-run
act() {
  if [ "$DRY" -eq 1 ]; then printf '  DRY: %s\n' "$*"; else "$@"; fi
}

BACKUP_DIR="$HOME/.local/share/pensieve-backups/$(date +%Y%m%d-%H%M%S)"
backup_file() { # <src>
  [ "$NOBACKUP" -eq 1 ] && return 0
  [ -f "$1" ] || return 0
  mkdir -p "$BACKUP_DIR"
  act cp -p "$1" "$BACKUP_DIR/$(basename "$1")"
  [ "$DRY" -eq 0 ] && ok "backup: $1 -> $BACKUP_DIR"
}

# ---------- resolve the hermes target ---------------------------------------
if [ -n "$ALT_HOME" ]; then
  PROFILE_HOME="$ALT_HOME"
elif [ -n "$PROFILE" ]; then
  PROFILE_HOME="$HOME/.hermes/profiles/$PROFILE"
else
  PROFILE_HOME="$HOME/.hermes/profiles/pentest"
  [ -d "$PROFILE_HOME" ] || PROFILE_HOME="$HOME/.hermes"
fi
say "target hermes home: $PROFILE_HOME"

# ---------- 1. registry backup + ~/.pensieve --------------------------------
if [ -d "$HOME/.pensieve" ]; then
  backup_file "$HOME/.pensieve/engagements.json"
  if [ "$NOBACKUP" -eq 1 ]; then
    warn "backups disabled — ~/.pensieve/engagements.json will be lost"
  fi
  act rm -rf "$HOME/.pensieve"
  ok "~/.pensieve removed"
else
  ok "~/.pensieve not present"
fi

# ---------- 2. profile skill symlinks (symlinks ONLY) ----------------------
if [ -d "$PROFILE_HOME/skills" ]; then
  say "removing pensieve skill symlinks from $PROFILE_HOME/skills"
  for link in "$PROFILE_HOME/skills/pensieve" "$PROFILE_HOME/skills/software-development"/pensieve-*; do
    [ -L "$link" ] || continue
    case "$(readlink "$link")" in
      */.pensieve/*|*/.strike/*) act rm "$link"; ok "removed symlink $(basename "$link")" ;;
      *) warn "kept $(basename "$link") — symlink, but not into a pensieve install" ;;
    esac
  done
  for dir in "$PROFILE_HOME/skills/software-development"/pensieve-* "$PROFILE_HOME/skills/pensieve"; do
    if [ -e "$dir" ] && [ ! -L "$dir" ]; then
      warn "kept $(basename "$dir") — real directory, not created by install.sh"
    fi
  done
else
  ok "no skills dir in $PROFILE_HOME"
fi

# ---------- 3. hook scripts + config.yaml registrations --------------------
for hook in scope-guard.py injection-scan.py; do
  if [ -f "$PROFILE_HOME/hooks/$hook" ]; then
    act rm -f "$PROFILE_HOME/hooks/$hook"
    ok "removed $PROFILE_HOME/hooks/$hook"
  fi
done
CFG="$PROFILE_HOME/config.yaml"
if [ -f "$CFG" ] && grep -q 'scope-guard.py\|injection-scan.py' "$CFG"; then
  backup_file "$CFG"
  if [ "$DRY" -eq 1 ]; then
    say "DRY: would strip pensieve hook entries + hooks_auto_accept from $CFG"
  else
    python3 - "$CFG" "$PROFILE_HOME/hooks" <<'PYEOF' || die "config.yaml surgery failed — restore from $BACKUP_DIR"
import re, sys
cfg, hooks_dir = sys.argv[1], sys.argv[2]
lines = open(cfg).read().splitlines(keepends=True)
n = len(lines)

def is_entry(l):  return re.match(r'^\s+- (matcher|command):', l) is not None
def is_cont(l):   return re.match(r'^\s+(matcher|command|timeout|fail_closed|type):\s', l) is not None and not is_entry(l)
def is_hooks_key(l): return re.match(r'^hooks:\s*$', l) is not None
def is_top(l):    return re.match(r'^[A-Za-z_#]', l) is not None and not is_hooks_key(l)

remove = set()
for i, l in enumerate(lines):
    if hooks_dir in l:
        remove.add(i)
        j = i + 1
        while j < n and is_cont(lines[j]):
            remove.add(j); j += 1
        j = i - 1
        while j >= 0 and (is_entry(lines[j]) or is_cont(lines[j])):
            remove.add(j); j -= 1
    if re.match(r'^hooks_auto_accept:\s*true\s*$', l):
        remove.add(i)

out = [l for i, l in enumerate(lines) if i not in remove]

# drop the hooks: section if it kept no entries (key + empty sub-keys only)
for i, l in enumerate(out):
    if is_hooks_key(l):
        j = i + 1; block = [i]
        while j < len(out) and not is_top(out[j]):
            block.append(j); j += 1
        if not any(is_entry(out[k]) for k in block):
            for k in block: out[k] = None
        break
out = [l for l in out if l is not None]

new_text = ''.join(out)
try:
    import yaml
    yaml.safe_load(new_text)
except ImportError:
    pass
except Exception as e:
    sys.stderr.write('resulting config would not parse as YAML (%s) — aborting without changes\n' % e)
    sys.exit(1)
open(cfg, 'w').write(new_text)
print('  ✔ config.yaml: pensieve hook entries stripped (hooks_auto_accept too)')
PYEOF
  fi
else
  ok "no pensieve hook registrations in $CFG"
fi

# ---------- 4. PATH lines in shell rc files --------------------------------
for RC in "$HOME/.profile" "$HOME/.bashrc"; do
  [ -f "$RC" ] || continue
  if grep -q '\.pensieve/bin\|\.strike/bin' "$RC"; then
    backup_file "$RC"
    if [ "$DRY" -eq 1 ]; then
      say "DRY: would strip pensieve/strike PATH lines from $RC"
    else
      python3 - "$RC" <<'PYEOF' || warn "PATH cleanup failed for $RC — edit by hand"
import re, sys
rc = sys.argv[1]
lines = open(rc).read().splitlines(keepends=True)
drop = set()
for i, l in enumerate(lines):
    if 'PATH=' in l and ('.pensieve/bin' in l or '.strike/bin' in l):
        drop.add(i)
    if re.match(r'^\s*if \[ -d "\$HOME/\.?(pensieve|strike)/bin"', l):
        drop.add(i)
        j = i + 1                       # also take the block's closing fi
        while j < len(lines) and not re.match(r'^\s*fi\s*$', lines[j]):
            if 'PATH=' in lines[j]:
                drop.add(j)
            j += 1
        if j < len(lines):
            drop.add(j)
    if re.match(r'^# (STRIKE|PENSIEVE)[:, ]', l):
        drop.add(i)
out = [l for i, l in enumerate(lines) if i not in drop]
open(rc, 'w').write(''.join(out))
print('  ✔ %s: %d line(s) stripped' % (rc, len(drop)))
PYEOF
    fi
  fi
done

# ---------- 5. legacy ~/.strike --------------------------------------------
if [ "$LEGACY" -eq 1 ]; then
  if [ -d "$HOME/.strike" ]; then
    backup_file "$HOME/.strike/engagements.json"
    act rm -rf "$HOME/.strike"
    ok "~/.strike (legacy STRIKE install) removed"
  else
    ok "~/.strike not present"
  fi
else
  [ -d "$HOME/.strike" ] && warn "~/.strike (legacy install) kept — pass --legacy-strike to remove it"
fi

# ---------- 6. docker image ------------------------------------------------
if [ "$PURGE" -eq 1 ]; then
  if command -v docker >/dev/null 2>&1 && docker image inspect pensieve-toolbox:local >/dev/null 2>&1; then
    act docker rmi pensieve-toolbox:local
    ok "pensieve-toolbox:local image removed"
  else
    ok "image not present (or docker unavailable)"
  fi
else
  command -v docker >/dev/null 2>&1 && docker image inspect pensieve-toolbox:local >/dev/null 2>&1 \
    && warn "docker image pensieve-toolbox:local kept — pass --purge-image to remove it"
fi

# ---------- summary ---------------------------------------------------------
say ""
say "done. kept untouched: source repo, durable engagement directories,"
say "real skill directories (e.g. pensieve-dev), and ~/.local/share/pensieve"
say "backups$([ "$NOBACKUP" -eq 1 ] || [ "$DRY" -eq 1 ] && echo ' (dry run / none)' || echo " at $BACKUP_DIR")."
say "to reinstall: ./install.sh --hermes --profile <name>   (or the curl one-liner in the README)"
