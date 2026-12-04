---
name: PERIM-06 — Verb tampering + TRACE echo
item: PERIM-06
description: PUT/DELETE/PATCH on a known route with state-change proven by body/state diff, plus a TRACE echo check.
agents: [pensieve-tester]
pack: web/unauth-perimeter
---

## Tools

curl

## Steps

Body-over-status: status codes lie — a 200/204 on DELETE is NOT evidence of a
state change until the resource's body/state diff proves it; and a 405 TRACE
reply whose BODY echoes the request is still cross-site-tracing material. Judge
bodies and diffs, never statuses. Run against ONE known unauth-reachable route
(e.g. a public resource or the login endpoint's API route), placeholder only.

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)
R="https://$TARGET/<known-route>"    # one route that exists unauth

# 1. Baseline state BEFORE any verb probe:
curl -sk -x "$PROXY" -o "perim06-before-$TS.txt" -w 'before status=%{http_code}\n' "$R"

# 2. The verbs — status+size table, full body per verb:
for v in PUT DELETE PATCH TRACE; do
  curl -sk -x "$PROXY" -X "$v" -o "perim06-$v-$TS.txt" \
    -w "$v status=%{http_code} size=%{size_download}\n" "$R"
done

# 3. State-change PROOF — re-read and diff (this, not any 200, is the claim):
curl -sk -x "$PROXY" -o "perim06-after-$TS.txt" -w 'after status=%{http_code}\n' "$R"
diff "perim06-before-$TS.txt" "perim06-after-$TS.txt" | tee "perim06-diff-$TS.txt"

# 4. TRACE echo check — the body must ECHO the request line/headers to count:
grep -iE '^(TRACE |Host:|User-Agent:|Accept:)' "perim06-TRACE-$TS.txt"
```

## Expected Evidence

Timestamped raw captures: `perim06-<VERB>-$TS.txt` bodies, the verb
status/size table, and the `perim06-before/after/diff-$TS.txt` triple. WHICH
LINES MATTER: the diff (any hunk = real state change), and in
`perim06-TRACE-$TS.txt` the echoed `TRACE /... HTTP/1.1` + `Host:` lines.

## Pass/Fail

FINDING if (a) PUT/PATCH/DELETE on the unauth route changes state — a non-empty
diff or a changed re-GET body is the proof (cite the diff hunks); or (b) the
TRACE body echoes request lines (XST material). PASS if 405/501 with no echo
and the before/after bodies are identical. FALSE-POSITIVE TRAPS: a 200/204
reply with an EMPTY diff is recorded but is a NEGATIVE for the state-change
claim — never report "DELETE worked" on status; the same SPA friendly-error
200 (body is the app shell) that PERIM-05 names also haunts this item — check
the verb bodies are not all the same shell.
