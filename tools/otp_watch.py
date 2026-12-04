#!/usr/bin/env python3
"""otp_watch.py — instant-entry helper for the HUMAN-gated OTP relay.

THE CONTRACT (hard invariant — see reference/otp-relay.md): this tool only
CONSUMES a code the operator has already received. It NEVER requests,
generates, or reads codes from any delivery channel (SMS, IVR voice call,
email, authenticator) and it never automates the relay — the operator stays
in the loop. It performs no network I/O whatsoever: it watches one file and
types one line into one target, nothing else.

Workflow: start the watcher, walk the (pre-chained) flow to the OTP prompt,
receive the code through whatever channel the engagement authorizes for the
OPERATOR, drop the code as a single line into the watch file. The code is
typed into the target within 0.5s — inside even short code lifetimes — and
the consumed file is renamed <file>.consumed-<ts> so the same code can
never be entered twice (consume-once). The watcher then exits; run it again
with a fresh --file for the next stage (never re-send a consumed code).

Usage:
  otp_watch.py --file /tmp/otp-code.txt --device emulator-5554
  otp_watch.py --file /tmp/otp-code.txt --window 0x4a00003 --enter
  otp_watch.py --file /tmp/otp-code.txt --device emulator-5554 --keep-watching

Targets (exactly one required):
  --device <adb-serial>   Android device/emulator, entered with:
                          adb -s <serial> shell input text <code>
  --window <id-or-name>   X window, entered with: xdotool type --window <id>
                          (a name is resolved via `xdotool search --name`)

Options:
  --file <path>           the code file the operator drops the code into
                          (required; the ONLY input this tool consumes)
  --enter                 press Enter/Return after typing the code
                          (adb keyevent 66 / xdotool key Return)
  --poll <seconds>        file poll interval (default 0.5)
  --keep-watching         after a code is entered, wait for the file to
                          reappear and accept a NEXT code (fresh code, fresh
                          stage) instead of exiting after the first

Dependencies (probed at startup — this tool never installs anything):
  adb       for --device targets  (Android platform-tools)
  xdotool   for --window targets  (e.g. apt-get install xdotool)
  python3 standard library only — no third-party packages

A missing dependency prints exact setup instructions and exits 3
(probe-and-instruct). --help needs nothing installed and exits 0.
"""
import argparse
import os
import shutil
import subprocess
import sys
import time

PROBE_EXIT = 3  # probe-and-instruct failure code (shared contract, tools/README.md)


def probe(target_kind):
    """Probe-and-instruct: verify the one dependency this target needs."""
    if target_kind == "device" and not shutil.which("adb"):
        sys.stderr.write(
            "missing dependency: adb (Android platform-tools) for --device targets\n"
            "setup: install platform-tools, e.g.\n"
            "  sudo apt-get install -y adb   # or download\n"
            "  https://developer.android.com/tools/releases/platform-tools\n"
        )
        sys.exit(3)
    if target_kind == "window" and not shutil.which("xdotool"):
        sys.stderr.write(
            "missing dependency: xdotool for --window targets\n"
            "setup: sudo apt-get install -y xdotool\n"
        )
        sys.exit(3)


def run(cmd):
    """Run one entry command; a failure is reported, never retried."""
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(f"entry command failed: {' '.join(cmd)}\n{r.stderr.strip()}\n")
        sys.exit(1)
    return r


def resolve_window(spec):
    """A non-numeric window spec is a name -> xdotool search --name."""
    if spec.startswith("0x") or spec.isdigit():
        return spec
    r = run(["xdotool", "search", "--name", spec])
    wid = r.stdout.split()[0] if r.stdout.split() else spec
    return wid


def enter_code(code, args, window_id=None):
    """Type the code into the single target (adb input text / xdotool type)."""
    if args.device:
        # adb shell input text cannot take raw spaces — the platform
        # convention is %s; codes are single tokens anyway.
        token = code.replace(" ", "%s")
        run(["adb", "-s", args.device, "shell", "input", "text", token])
        if args.enter:
            run(["adb", "-s", args.device, "shell", "input", "keyevent", "66"])
    else:
        wid = window_id or resolve_window(args.window)
        run(["xdotool", "type", "--window", wid, code])
        if args.enter:
            run(["xdotool", "key", "--window", wid, "Return"])


def read_code(path):
    """First non-empty line of the code file, or None."""
    try:
        with open(path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line:
                    return line
    except FileNotFoundError:
        return None
    return None


def consume(path):
    """Rename the consumed file so this code can never be re-sent (rule 4)."""
    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    consumed = f"{path}.consumed-{stamp}"
    try:
        os.replace(path, consumed)
    except OSError:
        pass
    return consumed


def main():
    ap = argparse.ArgumentParser(
        prog="otp_watch.py",
        description="0.5s-poll file watcher: types a code the OPERATOR drops "
                    "into a file straight into the target. Never reads any "
                    "delivery channel itself — the relay stays human-gated "
                    "(reference/otp-relay.md).",
        epilog="The tool never requests codes; it consumes only --file.",
    )
    ap.add_argument("--file", required=True,
                    help="code file the operator drops the code into (the only input)")
    ap.add_argument("--device", metavar="ADB_SERIAL",
                    help="Android target: adb -s <serial> shell input text")
    ap.add_argument("--window", metavar="ID_OR_NAME",
                    help="X target: xdotool type --window <id>")
    ap.add_argument("--enter", action="store_true",
                    help="press Enter after typing (keyevent 66 / Return)")
    ap.add_argument("--poll", type=float, default=0.5,
                    help="poll interval seconds (default 0.5)")
    ap.add_argument("--keep-watching", action="store_true",
                    help="accept a next code (fresh file) instead of exiting")
    args = ap.parse_args()

    if not args.device and not args.window:
        ap.error("exactly one target is required: --device <serial> or --window <id>")
    if args.device and args.window:
        ap.error("pick ONE target: --device or --window, not both")

    target_kind = "device" if args.device else "window"
    probe(target_kind)                      # probe-and-instruct, exit 3 on miss
    window_id = resolve_window(args.window) if target_kind == "window" else None

    print(f"watching {args.file} every {args.poll}s — drop the code in "
          f"(operator drops, tool types; nothing is fetched)")
    try:
        while True:
            code = read_code(args.file)
            if code:
                enter_code(code, args, window_id)
                consumed = consume(args.file)
                print(f"entered code of {len(code)} chars; consumed -> {consumed}")
                if not args.keep_watching:
                    return 0
                print("waiting for the next code (fresh file)…")
            time.sleep(args.poll)
    except KeyboardInterrupt:
        print("\nstopped by operator — no code was fetched or generated")
        return 0


if __name__ == "__main__":
    sys.exit(main())
