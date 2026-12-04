# Host Tools — evidence figure production (lane-B)

These are HOST-LANE tools (ADR-014 pattern): they run on the operator's
machine, are NOT part of the sdk, and add ZERO runtime dependencies to the
sdk. The sdk never installs their dependencies — a missing dependency is
reported with exact setup instructions (probe-and-instruct, the same contract
as the clientlist xlsx bridge and the reportlab PDF renderer).

## Tools

### `termshot.py` — real-terminal screenshots

Runs commands in a **real xterm** on a private Xvfb display and captures the
window as a PNG (plus a `.cmd.txt` sidecar recording exactly what ran). The
capture is a genuine terminal session — prompt + command echoed, real output,
ending at a live prompt — the format clients expect as reproduction figures.

```sh
python3 tools/termshot.py --name f001-strings \
    --run 'strings app/base.apk | grep -n api.example.com' \
    --run 'echo DONE'
# -> <out>/f001-strings.png + <out>/f001-strings.cmd.txt
```

| Flag | Meaning |
|------|---------|
| `--name` | output basename |
| `--run` | command to execute (repeatable, run in order) |
| `--out` | output directory (default `$TERM_SHOT_DIR` or `./evidence/figures/term`) — **every write lands here** |
| `--settle` | extra seconds to wait before capture (long-running commands) |
| `--cwd` / `--prompt` | working directory / custom PS1 shown in the capture |
| `--display` | X display number for the private Xvfb (default `99`, `$DISPLAY_NUM` honored) |

Field-tested mechanics baked in (do not bypass):

- xterm is launched with the **bitmap font**
  `-misc-fixed-medium-r-normal--20-200-75-75-c-100-iso10646-1` — Xft
  (anti-aliased) fonts render a *blank* terminal under capture.
- The tool's own xterm window is identified by diffing `xdotool` window
  lists before/after spawn (a stale leftover window is never captured).
- The capture is verified with Pillow: a uniform (blank) image fails loudly.
- An Xvfb the tool *started* is terminated on exit; one that was already
  running is left untouched.

### `annotate_term.py` — red-box annotations

Draws red highlight boxes on a terminal screenshot at OCR-matched lines:
tesseract returns TSV word coordinates, words are grouped into lines
(block+line), and the union bbox of each matching line gets a red rectangle.

```sh
python3 tools/annotate_term.py --png f001-strings.png \
    --match 'api.example.com' --match 'secret'
# -> annotated png (in place by default, or --out <path>)
```

| Flag | Meaning |
|------|---------|
| `--png` | screenshot to annotate |
| `--match` | substring to box, case-insensitive (repeatable) |
| `--out` | annotated output png (default: annotate `--png` in place) |
| `--psm` | tesseract page segmentation (default `11` — sparse text, right for mostly-blank terminal canvases) |

Mechanics:

- TSV columns (0-based, tab-split): `2=block_num, 4=line_num, 6=left, 7=top,`
  ` 8=width, 9=height, 10=conf, 11=text`. The geometry sits at **6..11** — an
  off-by-one here shifts every box; low-confidence noise (< conf 30) drops.
- The pristine original is preserved once as `<out stem>.orig.png`; every run
  re-annotates from that pristine copy, so repeated calls never stack boxes.
- Writes only the output png plus its derived `.orig.png`/`.tsv` siblings —
  nothing outside the output png's directory.

### `otp_watch.py` — human-gated OTP instant entry

Instant-entry helper for the OTP relay economy (workflow:
`reference/otp-relay.md`). Watches a code file every **0.5s**; the moment
the **operator drops** a single-line code into the file, it is typed into
the target: `adb -s <serial> shell input text` for `--device` targets,
`xdotool type --window <id>` for `--window` targets. The consumed file is
renamed `<file>.consumed-<ts>` so one code can never be entered twice
(consume-once), then the tool exits.

**The invariant:** the tool NEVER requests, generates, or reads codes from
any delivery channel (SMS, IVR, email, authenticator) and never automates
the relay — it consumes only the file path you give it. No network I/O at
all; python3 stdlib only.

```sh
python3 tools/otp_watch.py --file /tmp/otp-code.txt --device emulator-5554
python3 tools/otp_watch.py --file /tmp/otp-code.txt --window 0x4a00003 --enter
```

| Flag | Meaning |
|------|---------|
| `--file` | code file the operator drops the code into (**required** — the only input) |
| `--device` | Android target (adb serial); entry via `input text` |
| `--window` | X target (window id or name); entry via `xdotool type` |
| `--enter` | press Enter after typing (keyevent 66 / Return) |
| `--poll` | poll interval seconds (default `0.5`) |
| `--keep-watching` | accept a next code (fresh file) instead of exiting after the first |

Dependencies: `adb` for device targets, `xdotool` for X targets — probed at
startup, never installed by the tool. A miss prints exact setup instructions
and exits `3` (probe-and-instruct); `--help` needs nothing installed.

## Dependencies + the probe

Both tools need **python3 with Pillow (PIL)**; `termshot.py` additionally
needs `Xvfb`, `xterm`, `xdotool`, ImageMagick `import`, and `xdpyinfo`;
`annotate_term.py` needs `tesseract-ocr`.

Probe order for the python interpreter (identical to the sdk's
`clientlist.cjs` bridge — the tools never install anything):

1. `PENSIEVE_TOOLS_PYTHON` env var — an explicit pin, probed **exclusively**
2. `python3` on PATH — used when it can `import PIL`
3. `~/.pensieve/venv/bin/python` — the shared pensieve host-tools venv, when it exists

If the running interpreter lacks PIL, the tool re-execs itself under the first
candidate that has it. When none does, the tool prints exact setup
instructions and exits `3` (probe-and-instruct):

```sh
# quick host probe (all four lanes):
python3 -c 'import PIL'            # PIL on system python3?
~/.pensieve/venv/bin/python -c 'import PIL' 2>/dev/null && echo venv-ok
command -v Xvfb xterm xdotool import xdpyinfo tesseract
```

Setup when a probe misses:

```sh
python3 -m pip install --user pillow        # or:
python3 -m venv ~/.pensieve/venv && ~/.pensieve/venv/bin/pip install pillow
sudo apt-get install -y xvfb x11-utils xdotool imagemagick xterm tesseract-ocr
```

`--help` on either tool lists its dependency set and exits 0 without needing
PIL installed (dependency resolution happens after argument parsing).

## Flow into the deliverable

```
termshot.py --name f001-strings --run '…'
   └─ <out>/f001-strings.png  (+ .cmd.txt sidecar)
annotate_term.py --png <out>/f001-strings.png --match '…'
   └─ red-boxed figure
pensieve-sdk evidence.put --engagement <dir> <raw-capture> \
    --finding_id F-001 --screenshot <out>/f001-strings.png \
    --caption 'what to look at here'
   └─ figure copied into <engagement>/evidence/figures/, ledger-linked,
      caption recorded (hash-chained, Phase 20 plan 20-01)
pensieve-sdk report.compile --engagement <dir> --deliverable-dir <client-dir>
   └─ <client-dir>/figures/<evidence-id>.png collected + README manifest
```

The evidence ledger (`evidence.put --screenshot/--caption`) is the system of
record for figures; the deliverable folder is assembled by COPY from it — the
engagement repo always stays the source of truth.
