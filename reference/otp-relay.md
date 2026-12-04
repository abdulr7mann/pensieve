# OTP relay — the human-gated code economy

MFA testing consumes one-time codes. Every delivered code is a scarce,
costed resource: the client pays for the SMS/IVR delivery, the code has a
short lifetime, and the account locks after a few failures. A wasted code
is a wasted client notification, a wasted attempt window, and sometimes a
locked account that blocks the rest of the engagement window. This document
is the workflow that keeps the cost near zero. See `tools/otp_watch.py`
for the consumption helper.

## The hard invariant: the relay is NEVER automated

PENSIEVE never automates the OTP relay. No PENSIEVE tool ever requests,
generates, fetches, or reads a code from any delivery channel — SMS, IVR
(voice call), email, or an authenticator app. Tooling never requests a
code, never reads a channel, and never fetches anything. Reading those
channels is outside what an engagement authorizes and outside what tooling
should do; the operator receives the code with their own eyes, through
whatever channel the client's testing agreement provides for them.

Tooling has exactly ONE role in the relay: CONSUMPTION. `otp_watch.py`
watches a file; when the operator drops the code they already have into
that file, the tool types it into the target within 0.5s. The tool sees
only the file — never a channel, never the network. If a workflow seems to
need a tool that fetches codes itself, the workflow is wrong: stop and
re-plan it around the human relay.

## The five workflow rules

1. **Chain ALL steps into one script BEFORE asking for a code.** Write and
   dry-run the complete chain — session setup, login walk to the OTP
   stage, the code submit, and every follow-up step behind it — before any
   code is delivered. A code's lifetime (30–120s typically) is not enough
   time to write code. If you ask for a code first and then start
   scripting, the code expires while you type: that delivery was paid for
   nothing. Chain first; the code is the LAST thing that enters the chain.

2. **One durable session.** Do the walk in a single session whose state
   survives across your tooling steps (persist/pickle the session object,
   the auth-tree state, or the request chain context to disk). Rebuilding
   the session between steps re-triggers earlier stages — and several
   flows DELIVER A NEW CODE on each rebuild, burning deliveries you never
   needed.

3. **Same-opener replay.** Sessions can bind to more than cookies: the
   server may fingerprint the opener — device id, client TLS shape,
   User-Agent, app attestation, the exact request chain that opened the
   session. Replaying the submit from a DIFFERENT opener (another browser,
   a bare curl without the app's headers, a reinstalled app) can look like
   the wrong client and fail — or invalidate the pending code. Replay from
   the same opener that requested the code: same session, same client
   shape, same chain.

4. **Consume each code exactly once.** One code, one submit. Never re-send
   a code that was already accepted or rejected — a replay can burn an
   attempt, trip a fraud rule, or lock the account. `otp_watch.py` enforces
   this mechanically: the consumed code file is renamed
   `<file>.consumed-<timestamp>` the moment it is typed, so the same code
   physically cannot be entered twice.

5. **Never burn a second code on a re-prompt.** If the submit fails or the
   stage re-prompts, STOP. Diagnose with the evidence you already captured
   (response body, stage state) before any new code is delivered. The
   failure is usually a dead session (rule 2), a wrong-opener replay
   (rule 3), a typo'd code, or an expired code — none of which a second
   code fixes, and each of which the diagnosis will reveal. Re-prompting a
   delivery to "try again" is how accounts get locked and clients get
   billed for test noise.

## Pre-verify typed credentials by field LENGTH before submit

Before ANY submit that consumes an OTP (or a credential attempt), verify
what you typed by field LENGTH, not by looking at values: echo
`len(username)`, `len(password)`, `len(code)` and compare against the
vault/known lengths. A truncated paste (missing character, swallowed
leading zero, autofill overwrite) fails silently on the server and burns
the attempt — sometimes the code with it. Length-checking catches nearly
every transcription error without ever printing a secret.

## The helper: tools/otp_watch.py

Watches the code file every 0.5s; the operator drops the single-line code
in; it is typed into the target immediately (`adb shell input text` on a
device target, `xdotool type` on an X window target). Consumes once
(file renamed on entry), exits. `--help` lists dependencies (adb /
xdotool, python3 stdlib only) and the operator contract. Probe-and-instruct:
a missing dependency prints exact setup instructions and exits 3.

## Planning the economy (ACCOUNTS MFA columns)

The engagement's ACCOUNTS.md matrix carries, per account: MFA delivery
channel, code lifetime, and lockout policy. Read them BEFORE planning OTP
lanes: lifetime bounds how much of the chain must be pre-built (rule 1),
and lockout policy bounds how many failures the account tolerates across
the WHOLE engagement — count every consumed code and every failed submit
against it. The per-account MFA runbook (V2-AUTH-MFA in web/asvs-l2)
walks every account row; the columns are how the planner budgets codes
per lane.
