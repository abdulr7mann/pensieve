---
name: PERIM-02 — Cookie flags on every Set-Cookie
item: PERIM-02
description: Secure/HttpOnly/SameSite audited on every Set-Cookie across the whole unauth journey, including redirect and POST replies.
agents: [pensieve-tester]
pack: web/unauth-perimeter
---

## Tools

curl

## Steps

Body-over-status: status codes lie — cookies ride ANY status (302 replies and
failed logins set cookies as a matter of course), so every hop's header capture
is read; the response body/status alone reveals nothing about cookie flags.
Capture the full unauth journey: root, login page, login POST (adapt the login
path to the engagement's real route).

```sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. The journey — headers of EVERY hop captured (do NOT collapse with -L
#    blindly; intermediate 30x Set-Cookie lines are the classic miss).
curl -sk -x "$PROXY" -c "perim02-jar-$TS.txt" -D "perim02-root-$TS.txt"  -o /dev/null "https://$TARGET/"
curl -sk -x "$PROXY" -c "perim02-jar-$TS.txt" -D "perim02-login-$TS.txt" -o /dev/null "https://$TARGET/login"
curl -sk -x "$PROXY" -c "perim02-jar-$TS.txt" -D "perim02-post-$TS.txt"  -o /dev/null \
  -X POST -d 'username=probe&password=probe' "https://$TARGET/login"

# 2. Every Set-Cookie line across all captures, one per line:
grep -ih '^set-cookie:' perim02-root-$TS.txt perim02-login-$TS.txt perim02-post-$TS.txt \
  | sort -u | tee "perim02-setcookie-$TS.txt"

# 3. Flag review — show each cookie's missing flags (one block per cookie,
#    eyeball the output; a cookie line WITHOUT `Secure`, `HttpOnly`, or
#    `SameSite=` is the finding surface):
while IFS= read -r line; do
  echo "== $line"
  echo "$line" | grep -q 'Secure;'   || echo '   MISSING Secure'
  echo "$line" | grep -q 'HttpOnly'  || echo '   MISSING HttpOnly'
  echo "$line" | grep -q 'SameSite=' || echo '   MISSING SameSite'
done < "perim02-setcookie-$TS.txt" | tee "perim02-flags-$TS.txt"
```

## Expected Evidence

Timestamped raw captures `perim02-root/login/post-$TS.txt` (headers of every
hop) plus the consolidated `perim02-setcookie-$TS.txt` and
`perim02-flags-$TS.txt`. WHICH LINES MATTER: each Set-Cookie line and its
MISSING-flag annotations — the finding cites cookie name + missing flag +
which capture line set it.

## Pass/Fail

FINDING if any session-bearing cookie (name matching sess|auth|token|jsession|
aspsess|phpsess|id) lacks Secure, lacks HttpOnly (unless the app legitimately
reads it from JS — record which), or lacks SameSite. PASS if every
session-bearing cookie carries all three. FALSE-POSITIVE TRAP: do not flag
intentional throwaway cookies (CSRF nonce set AND consumed same-response) at
the same severity — record them; and a failed-login 302 still counts: its
Set-Cookie lines are in `perim02-post-$TS.txt` and are judged exactly the same.
