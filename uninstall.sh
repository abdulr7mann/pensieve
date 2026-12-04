#!/usr/bin/env bash
# PENSIEVE uninstaller — the inverse of install.sh's writes.
#
# Default (no runtime flag): full sweep of BOTH runtimes.
#   ~/.pensieve                                     (registry backed up first)
#   Hermes — the default home AND every ~/.hermes/profiles/*:
#     <home>/skills/pensieve + software-development/pensieve-*  (symlinks only)
#     <home>/hooks/scope-guard.py, injection-scan.py
#     <home>/config.yaml hook registrations         (backed up first)
#     <home>/backups/pensieve                       (tarred first)
#   Claude Code (~/.claude):
#     commands/pensieve-*.md, agents/pensieve-*.md
#     hooks/scope-guard.py, injection-scan.py
#     pensieve reference symlink
#     settings.json hook entries                    (backed up first)
#     backups/pensieve                              (tarred first)
#   PATH lines for ~/.pensieve/bin | ~/.strike/bin in ~/.profile, ~/.bashrc,
#     ~/.zshrc, ~/.zprofile, ~/.zshenv
#
# Flags:
#   --claude           only the Claude Code home
#   --hermes           only the Hermes home(s)
#   --legacy-strike    also remove STRIKE-era artifacts: ~/.strike, strike-*
#                      skill symlinks, strike-* commands/agents,
#                      .strike-installed.json, ~/.claude/strike,
#                      .strike-backup, backups/strike (tarred first)
#   --purge-image      also remove the pensieve-toolbox docker image
#   --profile NAME     hermes: unwire this profile only (~/.pensieve is kept —
#                      it is the shared home)
#   --home DIR         alternate runtime home (like install.sh)
#   --no-backup        skip registry/config backups (not recommended)
#   --dry-run          print every action, change nothing
#
# Never touches: your source repo, durable engagement directories, real
# (non-symlink) skill directories, foreign hooks/commands/agents/settings
# entries, the docker image (unless --purge-image), and anything install.sh
# did not create. Copies of your own files (config/settings backups) are
# tarred into the backup dir before their directory is removed.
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
RUNTIME="" CLAUDE_FLAG=0 HERMES_FLAG=0   # claude-code | hermes | "" (= both)
while [ $# -gt 0 ]; do
  case "$1" in
    --claude)        RUNTIME="claude-code"; CLAUDE_FLAG=1 ;;
    --hermes)        RUNTIME="hermes"; HERMES_FLAG=1 ;;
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
[ "$CLAUDE_FLAG" -eq 1 ] && [ "$HERMES_FLAG" -eq 1 ] \
  && die "both --claude and --hermes given — choose exactly one runtime"

# act <cmd...> — run unless --dry-run
act() {
  if [ "$DRY" -eq 1 ]; then printf '  DRY: %s\n' "$*"; else "$@"; fi
}

# PID suffix keeps two invocations in the same second from sharing a dir
BACKUP_DIR="$HOME/.local/share/pensieve-backups/$(date +%Y%m%d-%H%M%S)-$$"

# backups are named by their full path so per-profile config.yaml files
# never overwrite each other in the same backup run.
_rel_name() { printf '%s' "$1" | sed "s|^$HOME/||; s|/|__|g"; }

backup_file() { # <src>
  [ "$NOBACKUP" -eq 1 ] && return 0
  [ -f "$1" ] || return 0
  [ "$DRY" -eq 1 ] || mkdir -p "$BACKUP_DIR"
  act cp -p "$1" "$BACKUP_DIR/$(_rel_name "$1")"
  [ "$DRY" -eq 0 ] && ok "backup: $1 -> $BACKUP_DIR/$(_rel_name "$1")"
}

backup_tree() { # <dir>
  [ "$NOBACKUP" -eq 1 ] && return 0
  [ -d "$1" ] || return 0
  [ "$DRY" -eq 1 ] || mkdir -p "$BACKUP_DIR"
  act tar czf "$BACKUP_DIR/$(_rel_name "$1").tar.gz" -C "$(dirname "$1")" "$(basename "$1")"
  [ "$DRY" -eq 0 ] && ok "backup: $1 -> $BACKUP_DIR/$(_rel_name "$1").tar.gz"
}

# ---------- resolve targets -----------------------------------------------------
# --profile is a Hermes-scoping flag: with no explicit runtime it implies --hermes
[ -n "$PROFILE" ] && [ -z "$RUNTIME" ] && RUNTIME="hermes"
DO_HERMES=1; DO_CLAUDE=1
[ "$RUNTIME" = "hermes" ]      && DO_CLAUDE=0
[ "$RUNTIME" = "claude-code" ] && DO_HERMES=0
[ -n "$PROFILE" ] && [ "$RUNTIME" = "claude-code" ] \
  && die "--profile is a Hermes-only flag — it cannot be combined with --claude"
[ -n "$ALT_HOME" ] && [ "$DO_HERMES" -eq 1 ] && [ "$DO_CLAUDE" -eq 1 ] \
  && die "--home names ONE runtime home — combine it with --claude or --hermes"

say "scope: hermes=$([ "$DO_HERMES" -eq 1 ] && echo yes || echo no) claude-code=$([ "$DO_CLAUDE" -eq 1 ] && echo yes || echo no)$([ "$LEGACY" -eq 1 ] && echo ' +legacy-strike' || echo '')$([ "$DRY" -eq 1 ] && echo ' [dry run]' || echo '')"

# ---------- 1. registry backup + ~/.pensieve ----------------------------------
# ~/.pensieve is the shared home (skills, sdk bin, claude reference tree).
# A scoped sweep (--profile) keeps it — other profiles may still wire into it.
if [ "$DO_HERMES" -eq 1 ] && [ -z "$PROFILE" ]; then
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
elif [ "$DO_HERMES" -eq 1 ]; then
  [ -d "$HOME/.pensieve" ] && warn "~/.pensieve kept — shared home; re-run without --profile to remove it"
elif [ -d "$HOME/.pensieve/claude" ]; then
  # claude-only sweep: hermes wiring may still point into the shared home
  act rm -rf "$HOME/.pensieve/claude"
  ok "~/.pensieve/claude (claude reference tree) removed"
  warn "~/.pensieve kept — shared home; re-run without --claude to remove it"
fi

# ---------- 2. hermes wiring ----------------------------------------------------
strip_hermes_home() { # <PROFILE_HOME>
  local PH="$1"
  if [ ! -d "$PH" ]; then
    ok "no hermes home at $PH"
    return 0
  fi

  # skill symlinks (symlinks ONLY; real directories are never touched)
  if [ -d "$PH/skills" ]; then
    say "skill symlinks in $PH/skills"
    local pats link dir
    pats=("$PH/skills/pensieve" "$PH/skills/software-development"/pensieve-*)
    if [ "$LEGACY" -eq 1 ]; then
      pats+=("$PH/skills/strike" "$PH/skills/software-development"/strike-*)
    fi
    for link in "${pats[@]}"; do
      [ -L "$link" ] || continue
      case "$(readlink "$link")" in
        */.pensieve/*|*/.strike/*) act rm "$link"; ok "removed symlink $(basename "$link")" ;;
        *) warn "kept $(basename "$link") — symlink, but not into a pensieve install" ;;
      esac
    done
    for dir in "$PH/skills/software-development"/pensieve-* "$PH/skills/pensieve" \
               "$PH/skills/software-development"/strike-* "$PH/skills/strike"; do
      if [ -e "$dir" ] && [ ! -L "$dir" ]; then
        warn "kept $(basename "$dir") — real directory, not created by install.sh"
      fi
    done
  fi

  # hook scripts + config.yaml registrations
  local hook CFG
  for hook in scope-guard.py injection-scan.py; do
    if [ -f "$PH/hooks/$hook" ]; then
      act rm -f "$PH/hooks/$hook"
      ok "removed $PH/hooks/$hook"
    fi
  done
  CFG="$PH/config.yaml"
  if [ -f "$CFG" ] && grep -q 'scope-guard.py\|injection-scan.py' "$CFG"; then
    backup_file "$CFG"
    if [ "$DRY" -eq 1 ]; then
      say "DRY: would strip pensieve hook entries + hooks_auto_accept from $CFG"
    else
      python3 - "$CFG" "$PH/hooks" <<'PYEOF' || die "config.yaml surgery failed — restore from $BACKUP_DIR"
import re, sys
cfg, hooks_dir = sys.argv[1], sys.argv[2]
lines = open(cfg).read().splitlines(keepends=True)

def is_entry(l):  return re.match(r'^\s+- (matcher|command):', l) is not None
def is_cont(l):   return re.match(r'^\s+(matcher|command|timeout|fail_closed|type):', l) is not None and not is_entry(l)
def is_hooks_key(l): return re.match(r'^hooks:\s*$', l) is not None
def is_subkey(l): return re.match(r'^\s{2}[A-Za-z_][A-Za-z0-9_]*:\s*$', l) is not None
def is_top(l):    return re.match(r'^[A-Za-z_#]', l) is not None and not is_hooks_key(l)

def block_bounds(lines):
    hi = next((i for i, l in enumerate(lines) if is_hooks_key(l)), None)
    if hi is None:
        return None, None
    be = hi + 1
    while be < len(lines) and not is_top(lines[be]):
        be += 1
    return hi, be

def sub_counts(lines, hi, be):
    # entry counts per 2-space sub-key (pre_tool_call: etc.) inside the block
    counts, cur = {}, None
    for k in range(hi + 1, be):
        if is_subkey(lines[k]):
            cur = re.match(r'^\s{2}([A-Za-z_][A-Za-z0-9_]*)', lines[k]).group(1)
            counts[cur] = 0
        elif is_entry(lines[k]) and cur is not None:
            counts[cur] += 1
    return counts

hi, be = block_bounds(lines)
orig_counts = sub_counts(lines, hi, be) if hi is not None else {}

remove = set()
if hi is not None:
    for i in range(hi + 1, be):
        if hooks_dir in lines[i]:
            remove.add(i)
            j = i + 1
            while j < be and is_cont(lines[j]):
                remove.add(j); j += 1
            # walk up only through THIS entry's lines, then its one header —
            # a foreign entry above must survive
            j = i - 1
            while j > hi and is_cont(lines[j]):
                remove.add(j); j -= 1
            if j > hi and is_entry(lines[j]):
                remove.add(j)

for i, l in enumerate(lines):
    if re.match(r'^hooks_auto_accept:\s*true\s*$', l):
        remove.add(i)

out = [l for i, l in enumerate(lines) if i not in remove]

# drop sub-keys left with no entries — only ones that HAD entries before
# (a pre-existing empty sub-key belongs to the user)
hi, be = block_bounds(out)
if hi is not None:
    now_counts = sub_counts(out, hi, be)
    drop2 = set()
    for k in range(hi + 1, be):
        if is_subkey(out[k]):
            name = re.match(r'^\s{2}([A-Za-z_][A-Za-z0-9_]*)', out[k]).group(1)
            if now_counts.get(name, 0) == 0 and orig_counts.get(name, 0) > 0:
                drop2.add(k)
    if drop2:
        out = [l for k, l in enumerate(out) if k not in drop2]
        hi, be = block_bounds(out)
    # drop the whole hooks: block if no entries remain anywhere in it
    if not any(is_entry(l) for l in out[hi + 1:be]):
        out = out[:hi] + out[be:]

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

  # installer backup dir (copies of your own config) — tar then remove
  if [ -d "$PH/backups/pensieve" ]; then
    backup_tree "$PH/backups/pensieve"
    act rm -rf "$PH/backups/pensieve"
    ok "removed $PH/backups/pensieve"
  fi
}

if [ "$DO_HERMES" -eq 1 ]; then
  if [ -n "$ALT_HOME" ]; then
    strip_hermes_home "$ALT_HOME"
  elif [ -n "$PROFILE" ]; then
    strip_hermes_home "$HOME/.hermes/profiles/$PROFILE"
  else
    strip_hermes_home "$HOME/.hermes"
    p=""
    for p in "$HOME"/.hermes/profiles/*/; do
      [ -d "$p" ] || continue
      strip_hermes_home "${p%/}"
    done
  fi
fi

# ---------- 3. claude-code wiring -----------------------------------------------
strip_claude_home() { # <CLAUDE_HOME>
  local CH="$1"
  if [ ! -d "$CH" ]; then
    ok "no claude-code home at $CH"
    return 0
  fi
  say "claude-code wiring in $CH"

  # reference symlink (symlink only — the real tree lives under ~/.pensieve)
  if [ -L "$CH/pensieve" ]; then
    act rm "$CH/pensieve"
    ok "removed $CH/pensieve reference symlink"
  fi

  # commands + agents
  local f n
  n=0
  for f in "$CH"/commands/pensieve-*.md; do [ -f "$f" ] || continue; act rm -f "$f"; n=$((n+1)); done
  if [ "$n" -gt 0 ]; then ok "removed $n pensieve command(s) from $CH/commands"; else ok "no pensieve commands in $CH/commands"; fi
  n=0
  for f in "$CH"/agents/pensieve-*.md; do [ -f "$f" ] || continue; act rm -f "$f"; n=$((n+1)); done
  if [ "$n" -gt 0 ]; then ok "removed $n pensieve agent(s) from $CH/agents"; else ok "no pensieve agents in $CH/agents"; fi

  if [ "$LEGACY" -eq 1 ]; then
    n=0
    for f in "$CH"/commands/strike-*.md "$CH"/agents/strike-*.md; do [ -f "$f" ] || continue; act rm -f "$f"; n=$((n+1)); done
    if [ "$n" -gt 0 ]; then ok "removed $n legacy STRIKE command/agent file(s)"; else ok "no legacy STRIKE commands/agents"; fi
    local marker
    for marker in "$CH/.strike-installed.json" "$CH/.strike-installed.json.bak"; do
      if [ -f "$marker" ]; then act rm -f "$marker"; ok "removed $marker"; fi
    done
    if [ -d "$CH/strike" ];          then backup_tree "$CH/strike";          act rm -rf "$CH/strike";          ok "removed $CH/strike"; fi
    if [ -d "$CH/.strike-backup" ];  then backup_tree "$CH/.strike-backup";  act rm -rf "$CH/.strike-backup";  ok "removed $CH/.strike-backup"; fi
    if [ -d "$CH/backups/strike" ];  then backup_tree "$CH/backups/strike";  act rm -rf "$CH/backups/strike";  ok "removed $CH/backups/strike"; fi
  fi

  # hook scripts
  local hook
  for hook in scope-guard.py injection-scan.py; do
    if [ -f "$CH/hooks/$hook" ]; then
      act rm -f "$CH/hooks/$hook"
      ok "removed $CH/hooks/$hook"
    fi
  done

  # settings.json hook entries (surgery; foreign entries stay)
  local SETTINGS="$CH/settings.json"
  if [ -f "$SETTINGS" ] && grep -q 'scope-guard.py\|injection-scan.py' "$SETTINGS"; then
    backup_file "$SETTINGS"
    if [ "$DRY" -eq 1 ]; then
      say "DRY: would strip pensieve hook entries from $SETTINGS"
    else
      python3 - "$SETTINGS" <<'PYEOF' || die "settings.json surgery failed — restore from $BACKUP_DIR"
import json, os, sys, tempfile
path = sys.argv[1]
try:
    s = json.load(open(path))
except Exception as e:
    sys.exit("ERROR: %s is not valid JSON (%s) — settings left untouched" % (path, e))
if not isinstance(s, dict):
    sys.exit("ERROR: %s is not a JSON object — settings left untouched" % path)
hooks = s.get("hooks")
if not isinstance(hooks, dict):
    print("  ✔ settings.json: no hooks object — nothing to strip")
    sys.exit(0)
removed = 0
for event in list(hooks.keys()):
    entries = hooks[event]
    if not isinstance(entries, list):
        continue
    kept_entries = []
    for e in entries:
        if isinstance(e, dict) and isinstance(e.get("hooks"), list):
            kept_hooks = [h for h in e["hooks"]
                          if not isinstance(h, dict)
                          or ("scope-guard.py" not in str(h.get("command", ""))
                              and "injection-scan.py" not in str(h.get("command", "")))]
            removed += len(e["hooks"]) - len(kept_hooks)
            if kept_hooks:
                e["hooks"] = kept_hooks
                kept_entries.append(e)
        else:
            kept_entries.append(e)   # foreign shape — untouched
    if kept_entries:
        hooks[event] = kept_entries
    else:
        del hooks[event]
if not hooks:
    del s["hooks"]
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".json")
with os.fdopen(fd, "w") as f:
    json.dump(s, f, indent=2)
    f.write("\n")
os.replace(tmp, path)
print("  ✔ settings.json: %d pensieve hook entries removed (foreign entries kept)" % removed)
PYEOF
    fi
  else
    ok "no pensieve hook entries in $SETTINGS"
  fi

  # installer backup dir (copies of your own settings) — tar then remove
  if [ -d "$CH/backups/pensieve" ]; then
    backup_tree "$CH/backups/pensieve"
    act rm -rf "$CH/backups/pensieve"
    ok "removed $CH/backups/pensieve"
  fi
}

if [ "$DO_CLAUDE" -eq 1 ]; then
  strip_claude_home "${ALT_HOME:-$HOME/.claude}"
fi

# ---------- 4. PATH lines in shell rc files -------------------------------------
# install.sh itself never edits rc files; these PATH exports are legacy
# STRIKE-era (or user-added) cruft, cleaned as insurance. STRIKE lines only
# go with --legacy-strike so a live legacy install is not broken by accident.
for RC in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc" "$HOME/.zprofile" "$HOME/.zshenv"; do
  [ -f "$RC" ] || continue
  PEN_RC=0; STK_RC=0
  grep -q '\.pensieve/bin' "$RC" && PEN_RC=1
  [ "$LEGACY" -eq 1 ] && grep -q '\.strike/bin' "$RC" && STK_RC=1
  [ "$PEN_RC" -eq 0 ] && [ "$STK_RC" -eq 0 ] && continue
  MODE="both"
  [ "$PEN_RC" -eq 1 ] && [ "$STK_RC" -eq 0 ] && MODE="pensieve"
  [ "$PEN_RC" -eq 0 ] && [ "$STK_RC" -eq 1 ] && MODE="strike"
  backup_file "$RC"
  if [ "$DRY" -eq 1 ]; then
    say "DRY: would strip $MODE PATH lines from $RC"
  else
    python3 - "$RC" "$MODE" <<'PYEOF' || warn "PATH cleanup failed for $RC — edit by hand"
import re, sys
rc, mode = sys.argv[1], sys.argv[2]
lines = open(rc).read().splitlines(keepends=True)
drop = set()

def name_ok(name):
    if mode == 'pensieve': return name == 'pensieve'
    if mode == 'strike':   return name == 'strike'
    return True

def path_line(l):
    if 'PATH=' not in l: return False
    pens = '.pensieve/bin' in l
    strike = '.strike/bin' in l
    if mode == 'pensieve': return pens
    if mode == 'strike':   return strike
    return pens or strike

for i, l in enumerate(lines):
    if path_line(l):
        drop.add(i)
    m = re.match(r'^\s*if \[ -d "\$HOME/\.?(pensieve|strike)/bin"', l)
    if m and name_ok(m.group(1)):
        drop.add(i)
        j = i + 1                       # also take the block's closing fi
        while j < len(lines) and not re.match(r'^\s*fi\s*$', lines[j]):
            if path_line(lines[j]):
                drop.add(j)
            j += 1
        if j < len(lines):
            drop.add(j)
    m = re.match(r'^# (STRIKE|PENSIEVE)[:, ]', l)
    if m and name_ok(m.group(1).lower()):
        drop.add(i)

out = [l for i, l in enumerate(lines) if i not in drop]
open(rc, 'w').write(''.join(out))
print('  ✔ %s: %d line(s) stripped' % (rc, len(drop)))
PYEOF
  fi
done

# ---------- 5. legacy ~/.strike --------------------------------------------------
if [ "$LEGACY" -eq 1 ] && [ "$DO_HERMES" -eq 1 ] && [ -z "$PROFILE" ]; then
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

# ---------- 6. docker image -------------------------------------------------------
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

# ---------- summary ----------------------------------------------------------------
say ""
say "done. never touched: your source repo, engagement directories, real skill"
say "directories, foreign hooks/commands/agents/settings entries, and the"
say "docker image$([ "$PURGE" -eq 0 ] && echo ' (pass --purge-image to remove it)' || echo ' (removed)')."
say "backups$([ "$NOBACKUP" -eq 1 ] || [ "$DRY" -eq 1 ] && echo ' (dry run / none)' || echo " at $BACKUP_DIR")."
say "to reinstall: ./install.sh --claude | --hermes [--profile <name>]   (or the curl one-liner in the README)"
