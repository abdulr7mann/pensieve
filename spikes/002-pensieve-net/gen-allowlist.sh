#!/bin/sh
# gen-allowlist.sh <SCOPE.md> — spike version of `pensieve-sdk scope.egress-conf`
# Extracts host identifiers from the "## In Scope" section and emits a squid
# dstdomain allowlist. Default-deny: an empty scope yields an EMPTY allowlist.
set -eu
SCOPE_FILE="${1:?usage: gen-allowlist.sh <SCOPE.md>}"

awk '
  /^## In Scope/     { inscope=1; next }
  /^## /             { inscope=0 }
  inscope && /^- / {
    line=$0
    sub(/^- [A-Z0-9-]+ /, "", line)        # strip "- AST-001 "
    split(line, a, /[ (]/)                 # first token = host identifier
    if (a[1] != "") print a[1]
  }
' "$SCOPE_FILE" | sort -u
