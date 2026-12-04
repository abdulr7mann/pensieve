#!/usr/bin/env python3
"""termshot.py — real-terminal screenshot harness (host lane tool).

Runs commands in a REAL xterm window on a private Xvfb display and captures
the window as a PNG. Nothing is rendered or faked: the screenshot is of a
genuine xterm executing the actual commands via a generated bash script that
echoes each "prompt + command" line before running it, then drops to a live
prompt — the capture reads exactly like a typed session.

Hard-won mechanics kept from the field-tested original (do not "modernize"):

  * xterm MUST use the BITMAP font
    (-misc-fixed-medium-r-normal--20-200-75-75-c-100-iso10646-1). An Xft
    (anti-aliased) font renders a BLANK terminal under ImageMagick capture —
    this is the single most common failure mode.
  * the new xterm window is identified by DIFFING xdotool window lists before
    vs after spawn, so a stale leftover window is never captured.
  * the capture is verified with Pillow: a uniform (blank) image fails loudly
    instead of shipping an empty figure.
  * a sidecar .cmd.txt records exactly what was executed.

Usage:
    python3 tools/termshot.py --name f001-strings \\
        --run 'strings app/base.apk | grep -n api.example.com' \\
        --run 'echo DONE'

Dependencies (host lane — this tool never installs anything):
    python3 + Pillow, Xvfb, xterm, xdotool, ImageMagick `import`, xdpyinfo

Outputs (ALL inside --out):
    <out>/<name>.png        the real screenshot
    <out>/<name>.cmd.txt    sidecar: exactly the commands executed
"""
import argparse
import os
import shlex
import shutil
import subprocess
import sys
import time

DEFAULT_FONT = '-misc-fixed-medium-r-normal--20-200-75-75-c-100-iso10646-1'
W, H = 1500, 940
XTERM_GEOM = '132x36'

PROBE_INSTRUCTIONS = """termshot needs python3 with Pillow (PIL) on the HOST (lane-B host tool).
No probed python can import PIL (tried: {tried}).
Setup (never installed automatically):
  python3 -m pip install --user pillow
  or a dedicated host venv:
  python3 -m venv ~/.pensieve/venv
  ~/.pensieve/venv/bin/pip install pillow
(the tool probes python3 then ~/.pensieve/venv/bin/python automatically, or pin
 one with PENSIEVE_TOOLS_PYTHON — a pin is probed exclusively)"""


def sh(cmd, env=None):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True, env=env)


def ensure_pil():
    """Resolve a python that can import PIL, re-exec into it if needed.

    Mirrors the sdk's clientlist.cjs bridge candidate order:
      1. PENSIEVE_TOOLS_PYTHON env pin (exclusive — the only candidate probed)
      2. python3 on PATH (when it can import PIL)
      3. ~/.pensieve/venv/bin/python (when it exists)
    When none has the deps: print setup instructions and exit 3
    (probe-and-instruct — nothing is installed for you).
    """
    try:
        import PIL  # noqa: F401
        return
    except ImportError:
        pass
    if os.environ.get('PENSIEVE_TOOLS_PYTHON'):
        candidates = [os.environ['PENSIEVE_TOOLS_PYTHON']]
    else:
        candidates = [shutil.which('python3') or 'python3']
        venv = os.path.expanduser(os.path.join('~', '.pensieve', 'venv', 'bin', 'python'))
        if os.path.exists(venv):
            candidates.append(venv)
    tried = []
    for py in candidates:
        tried.append(py)
        if os.path.abspath(py) == os.path.abspath(sys.executable):
            continue
        try:
            r = subprocess.run([py, '-c', 'import PIL'], capture_output=True)
        except OSError:
            continue
        if r.returncode == 0:
            os.execv(py, [py, os.path.abspath(__file__)] + sys.argv[1:])
    sys.stderr.write(PROBE_INSTRUCTIONS.format(tried=', '.join(tried)) + '\n')
    sys.exit(3)


def ensure_display(disp):
    """Return (display_alive, xvfb_proc). Starts a private Xvfb if :disp is
    down; the caller terminates a server IT started (one it merely reused is
    left running untouched)."""
    probe = sh('DISPLAY=:%s xdpyinfo 2>/dev/null | head -1' % disp)
    if probe.stdout.strip():
        return True, None
    proc = subprocess.Popen(
        ['Xvfb', ':%s' % disp, '-screen', '0', '%dx%dx24' % (W, H), '-nolisten', 'tcp'],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.5)
    probe = sh('DISPLAY=:%s xdpyinfo 2>/dev/null | head -1' % disp)
    return bool(probe.stdout.strip()), proc


def build_script(cmds, cwd, prompt):
    """Bash script: echo each prompt+command, run it, then drop to a live
    prompt so the shot ends like a real session."""
    lines = ['#!/bin/bash --noprofile --norc',
             'export TERM=xterm',
             'export PS1=' + shlex.quote(prompt),
             'cd ' + shlex.quote(cwd),
             'clear',
             'sleep 0.3']
    for c in cmds:
        lines.append('echo -E "$PS1" ' + shlex.quote(c))
        lines.append('eval ' + shlex.quote(c))
        lines.append('echo')
    lines.append('exec bash --noprofile --norc -i')
    return '\n'.join(lines) + '\n'


def verify_capture(png):
    """Pillow blank-guard: the capture must be a readable image that is NOT a
    uniform color (the Xft-font failure mode renders a blank terminal)."""
    from PIL import Image, ImageChops
    im = Image.open(png).convert('RGB')
    if im.size[0] < 100 or im.size[1] < 100:
        raise SystemExit('FATAL: capture %s is %dx%d — too small to be a terminal'
                         % (png, im.size[0], im.size[1]))
    bg = Image.new('RGB', im.size, im.getpixel((5, 5)))
    if ImageChops.difference(im, bg).getbbox() is None:
        raise SystemExit('FATAL: capture %s is uniformly blank — xterm rendered no '
                         'text (the classic Xft-font failure; the bitmap font '
                         'via -fn is REQUIRED)' % png)


def main():
    default_out = os.environ.get('TERM_SHOT_DIR', os.path.join('.', 'evidence', 'figures', 'term'))
    ap = argparse.ArgumentParser(
        prog='termshot.py',
        description='Run commands in a REAL xterm on a private Xvfb display and '
                    'capture the window as a PNG (+ .cmd.txt sidecar).',
        epilog='dependencies (host lane, never auto-installed): python3 + Pillow, '
               'Xvfb, xterm, xdotool, ImageMagick import, xdpyinfo. '
               'All output files are written inside --out (default $TERM_SHOT_DIR '
               'or ./evidence/figures/term).')
    ap.add_argument('--name', required=True, help='output basename (figure name)')
    ap.add_argument('--run', action='append', required=True,
                    help='command to execute in the terminal (repeatable)')
    ap.add_argument('--out', default=default_out,
                    help='output directory (default: $TERM_SHOT_DIR or '
                         './evidence/figures/term); every write lands here')
    ap.add_argument('--settle', type=float, default=2.0,
                    help='seconds to wait after the last command before capture')
    ap.add_argument('--cwd', default=os.getcwd(),
                    help='working directory shown/executed in the prompt')
    ap.add_argument('--prompt', default='operator@pensieve:lab$ ',
                    help='custom PS1 prompt text')
    ap.add_argument('--display', default=os.environ.get('DISPLAY_NUM', '99'),
                    help='X display number for the private Xvfb (default 99)')
    args = ap.parse_args()

    ensure_pil()  # probe-and-instruct (re-execs into a PIL-capable python)

    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)
    disp = args.display

    alive, xvfb = ensure_display(disp)
    if not alive:
        print('FATAL: cannot start Xvfb on :%s' % disp, file=sys.stderr)
        return 1

    script_path = os.path.join(out_dir, '.' + args.name + '.sh')
    with open(script_path, 'w') as f:
        f.write(build_script(args.run, args.cwd, args.prompt))
    os.chmod(script_path, 0o700)

    def xterm_wins():
        out = sh('DISPLAY=:%s xdotool search --class xterm 2>/dev/null' % disp)
        return set(out.stdout.split())

    env = dict(os.environ, DISPLAY=':%s' % disp)
    win = None
    before = xterm_wins()
    proc = subprocess.Popen(
        ['xterm', '-geometry', XTERM_GEOM,
         '-bg', '#0b0f14', '-fg', '#d8dee9', '-cr', '#ff5f56',
         '-fn', DEFAULT_FONT,  # BITMAP font — Xft fonts blank the terminal
         '-title', 'termshot',
         '-e', 'bash', script_path],
        env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    try:
        # find OUR window (the new one), never a stale leftover
        for _ in range(25):
            new = xterm_wins() - before
            if len(new) == 1:
                win = new.pop()
                break
            time.sleep(0.4)
        if not win:
            print('FATAL: our xterm window not found (new=%d)'
                  % len(xterm_wins() - before), file=sys.stderr)
            return 1

        time.sleep(args.settle)
        out_png = os.path.join(out_dir, args.name + '.png')
        r = sh('DISPLAY=:%s import -window %s "%s"' % (disp, win, out_png))
        if r.returncode != 0:
            print('FATAL: import failed: %s' % r.stderr.strip(), file=sys.stderr)
            return 1
        verify_capture(out_png)
        with open(os.path.join(out_dir, args.name + '.cmd.txt'), 'w') as f:
            f.write('\n'.join(args.run) + '\n')
        print('OK %s (%d bytes)' % (out_png, os.path.getsize(out_png)))
        return 0
    finally:
        sh('DISPLAY=:%s xdotool windowkill %s 2>/dev/null' % (disp, win or 0))
        os.unlink(script_path)
        proc.kill()
        if xvfb is not None:
            xvfb.terminate()  # only a server WE started is torn down


if __name__ == '__main__':
    sys.exit(main())
