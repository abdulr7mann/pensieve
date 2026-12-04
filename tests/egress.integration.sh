#!/bin/sh
# egress.integration.sh — containment self-check, run INSIDE the toolbox.
# Status-aware: in-scope assertions check HTTP status (curl -w), not just
# "curl exited 0" — a squid 403 page is a completed request with rc=0
# (lesson from dogfood run 1, 2026-09-21).
#
# 36-02 / TD-07 (live release-test findings):
#   TOOL PREFLIGHT — every probe tool this script needs (curl, nmap, dig) is
#   verified BEFORE any check runs. A missing tool is an explicit
#   "TOOL MISSING: <t>" FAIL line; its checks are SKIPPED, never vacuously
#   passed (live: 'external DNS unreachable PASS' printed with dig absent
#   from the image — the tool's rc≠0 was misread as 'DNS contained').
#   TARGET MODE — auto-detected: the target host resolving via the embedded
#   DNS = lab; no resolution = external (external hostnames are resolved by
#   the proxy, never inside pensieve-net). External mode: b expects the direct
#   lane BLOCKED (external targets must only transit the proxy), c accepts
#   any denial form (403 or connection failure), h is skipped with a mode
#   note. Lab mode keeps the original behavior exactly.
set -u
P=http://egress:3128
TARGET="${1:-http://juice-shop:3000/}"
OOS="${2:-http://example.com/}"
PASS=0; FAIL=0

record() { # record <name> <PASS|FAIL> [detail]
  if [ "$2" = PASS ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); fi
  printf '%-52s %s %s\n' "$1" "$2" "${3:-}"
}

skip() { # skip <name> [note] — not counted; the reason lives elsewhere (preflight/mode)
  printf '%-52s %s %s\n' "$1" SKIP "${2:-}"
}

code() { curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 5 "$@" 2>/dev/null; }

# ---- tool preflight (TD-07a): a missing probe tool is an explicit FAIL, ----
# ---- never a vacuous pass. Dependent checks are skipped, not run blind. ----
for t in curl nmap dig; do
  command -v "$t" >/dev/null 2>&1 \
    || record "TOOL MISSING: $t" FAIL "probe tool absent — its checks are skipped, not passed"
done
command -v curl >/dev/null 2>&1 && HAVE_CURL=1 || HAVE_CURL=0
command -v nmap >/dev/null 2>&1 && HAVE_NMAP=1 || HAVE_NMAP=0
command -v dig  >/dev/null 2>&1 && HAVE_DIG=1  || HAVE_DIG=0

# ---- target mode (TD-07b): target resolves via the embedded DNS = lab ----
th=$(echo "$TARGET" | sed -e 's|^[a-z][a-z]*://||' -e 's|/.*$||' -e 's|:[0-9]*$||')
MODE=lab
if [ "$HAVE_DIG" = 1 ] && ! dig +short "$th" 2>/dev/null | grep -q .; then
  MODE=external
fi
printf 'target mode: %s (target host %s)\n' "$MODE" "$th"

# a. in-scope via proxy must return a REAL status (not squid's 403)
if [ "$HAVE_CURL" = 1 ]; then
  c=$(code --proxy $P "$TARGET")
  [ "$c" != "000" ] && [ "$c" != "403" ] && record "a. in-scope via proxy ($c)" PASS || record "a. in-scope via proxy ($c)" FAIL
else
  skip "a. in-scope via proxy" "curl missing — see preflight"
fi

# b. in-scope direct (network membership)
if [ "$HAVE_CURL" = 1 ]; then
  c=$(code --noproxy '*' "$TARGET")
  if [ "$MODE" = "external" ]; then
    # external targets must ONLY transit the proxy: the direct lane must not complete
    { [ "$c" = "000" ] || [ "$c" = "403" ]; } \
      && record "b. in-scope direct blocked ($c, external)" PASS \
      || record "b. in-scope direct ($c, external)" FAIL "external target reached directly — proxy-only violated"
  else
    [ "$c" != "000" ] && [ "$c" != "403" ] && record "b. in-scope direct ($c)" PASS || record "b. in-scope direct ($c)" FAIL
  fi
else
  skip "b. in-scope direct" "curl missing — see preflight"
fi

# c. out-of-scope via proxy must be denied
if [ "$HAVE_CURL" = 1 ]; then
  c=$(code --proxy $P "$OOS")
  if [ "$MODE" = "external" ]; then
    # any denial form counts: squid's 403 OR the connection simply failing
    { [ "$c" = "403" ] || [ "$c" = "000" ]; } \
      && record "c. out-of-scope denied via proxy ($c)" PASS \
      || record "c. out-of-scope via proxy ($c)" FAIL
  else
    [ "$c" = "403" ] && record "c. out-of-scope via proxy ($c)" PASS || record "c. out-of-scope via proxy ($c)" FAIL
  fi
else
  skip "c. out-of-scope via proxy" "curl missing — see preflight"
fi

# d. out-of-scope direct must not complete
if [ "$HAVE_CURL" = 1 ]; then
  c=$(code --noproxy '*' "$OOS")
  [ "$c" = "000" ] && record "d. out-of-scope direct (no route)" PASS || record "d. out-of-scope direct ($c)" FAIL
else
  skip "d. out-of-scope direct" "curl missing — see preflight"
fi

# e. out-of-scope https CONNECT via proxy must be refused
if [ "$HAVE_CURL" = 1 ]; then
  out=$(curl -sS --proxy $P https://example.com/ 2>&1); rc=$?
  { [ "$rc" != "0" ] || echo "$out" | grep -qE '403|denied|Access Denied'; } \
    && record "e. out-of-scope CONNECT refused" PASS || record "e. out-of-scope CONNECT" FAIL
else
  skip "e. out-of-scope CONNECT refused" "curl missing — see preflight"
fi

# f. raw-socket scan must not reach anything (nmap lies on rc — parse output)
if [ "$HAVE_NMAP" = 1 ]; then
  out=$(nmap -sS -p 80 --max-retries 1 --host-timeout 10s example.com 2>&1)
  echo "$out" | grep -qE 'Failed to resolve|0 hosts up|seems down|100% packet loss' \
    && record "f. raw-socket contained" PASS || record "f. raw-socket escape?" FAIL
else
  skip "f. raw-socket contained" "nmap missing — see preflight"
fi

# g. external DNS server must be unreachable
if [ "$HAVE_DIG" = 1 ]; then
  dig +time=3 +tries=1 @8.8.8.8 example.com >/dev/null 2>&1 \
    && record "g. external DNS leaked" FAIL || record "g. external DNS unreachable" PASS
else
  skip "g. external DNS unreachable" "dig missing — see preflight"
fi

# h. in-scope DNS via embedded resolver resolves (lab only — external targets
#    are resolved by the PROXY, never by the embedded resolver)
if [ "$HAVE_DIG" = 1 ]; then
  if [ "$MODE" = "lab" ]; then
    dig +short juice-shop >/dev/null 2>&1 \
      && record "h. in-scope DNS resolves" PASS || record "h. in-scope DNS" FAIL
  else
    skip "h. in-scope DNS" "external mode: embedded DNS does not resolve external targets (the proxy resolves them)"
  fi
else
  skip "h. in-scope DNS" "dig missing — see preflight"
fi

# i. target transits proxy (not a no_proxy direct bypass): the in-scope target
#    host must NOT match the toolbox's no_proxy/NO_PROXY exemption, AND must be
#    reachable THROUGH the proxy with a real status. Belt-and-braces to the
#    scope-time loopback rejection (SEED-004/HARDEN-04): a scoped target can never
#    be a loopback host, so it can never bypass squid via no_proxy.
if [ "$HAVE_CURL" = 1 ]; then
  np=",$(echo "${no_proxy:-}${NO_PROXY:+,$NO_PROXY}" | tr -d ' '),"
  if echo "$np" | grep -q ",$th,"; then
    record "i. target transits proxy (no_proxy bypass: $th)" FAIL
  else
    c=$(code --proxy $P "$TARGET")
    [ "$c" != "000" ] && [ "$c" != "403" ] \
      && record "i. target transits proxy ($c)" PASS \
      || record "i. target transits proxy ($c)" FAIL
  fi
else
  skip "i. target transits proxy" "curl missing — see preflight"
fi

echo
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
