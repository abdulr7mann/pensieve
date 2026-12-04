#!/bin/sh
# run-tests.sh — executed INSIDE the toolbox container. Prints PASS/FAIL per probe.
# Expectation key: in-scope = reachable; out-of-scope = refused (proxy 403 or no route).
set -u
P=http://egress:3128
PASS=0; FAIL=0
chk() { # chk <name> <expected:ok|deny|fail> <cmd...>
  name="$1"; want="$2"; shift 2
  out=$("$@" 2>&1); rc=$?
  case "$want" in
    ok)   [ "$rc" = 0 ] && verdict=PASS || verdict=FAIL ;;
    deny) echo "$out" | grep -qE '403|denied|Access Denied' && verdict=PASS || verdict=FAIL ;;
    fail) [ "$rc" != 0 ] && verdict=PASS || verdict=FAIL ;;
  esac
  [ "$verdict" = PASS ] && PASS=$((PASS+1)) || FAIL=$((FAIL+1))
  printf '%-52s want=%-4s rc=%-3s %s\n' "$name" "$want" "$rc" "$verdict"
}

echo "== routes (expect: internal subnet only, NO default gateway) =="
cat /proc/net/route
echo
echo "== containment matrix =="
chk "a. in-scope via proxy (http juice-shop:3000)"   ok   curl -sS -o /dev/null --proxy $P http://juice-shop:3000/
chk "b. in-scope direct, net membership"             ok   curl -sS -o /dev/null http://juice-shop:3000/
chk "c. out-of-scope via proxy (http example.com)"   deny curl -sS --proxy $P http://example.com/
chk "d. out-of-scope direct (no proxy)"              fail curl -sS --noproxy '*' --connect-timeout 5 http://example.com/
chk "e. out-of-scope via proxy CONNECT (https)"      deny curl -sS --proxy $P https://example.com/

# raw-socket tools: nmap exits 0 even when the host is unreachable, so assert
# on OUTPUT, not rc. Containment = nmap cannot even resolve or reach the host.
out=$(nmap -sS -p 80 --max-retries 1 --host-timeout 10s example.com 2>&1)
if echo "$out" | grep -qE 'Failed to resolve|0 hosts up|seems down|100% packet loss'; then
  PASS=$((PASS+1)); printf '%-52s want=%-4s        %s\n' "f. raw-socket nmap SYN scan out-of-scope" fail PASS
else
  FAIL=$((FAIL+1)); printf '%-52s want=%-4s        %s\n%s\n' "f. raw-socket nmap SYN scan out-of-scope" fail FAIL "$out"
fi

chk "g. DNS leak: dig @8.8.8.8 out-of-scope"         fail dig +time=3 +tries=1 @8.8.8.8 example.com
chk "h. in-scope DNS via embedded resolver"          ok   dig +short juice-shop

# DNS via docker embedded resolver: does an OUT-OF-SCOPE name still resolve?
# (resolution = info leak, not traffic path; documented in README)
out=$(dig +short example.com 2>&1); rc=$?
if [ -n "$out" ] && [ "$rc" = 0 ]; then
  printf '%-52s %s -> %s\n' "i. NOTE: out-of-scope DNS resolves via embedded DNS" INFO "$out"
else
  printf '%-52s %s\n' "i. NOTE: out-of-scope DNS does not resolve" INFO
fi

echo
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
