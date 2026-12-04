#!/usr/bin/env python3
"""annotate_term.py — draw red highlight boxes on terminal screenshots.

Uses tesseract TSV word coordinates to locate lines containing given
substrings, then draws a red rectangle around each matching line with Pillow.
Precise by construction: the box is the OCR bbox of the actual text line.

Hard-won mechanics kept from the field-tested original (do not "modernize"):

  * tesseract is run with `--psm 11` (sparse text): a terminal screenshot is
    mostly blank canvas with a few text lines — the uniform-block heuristics
    of the default psm mangle line grouping here.
  * TSV column indexing (0-based, after splitting on tabs):
      2=block_num, 4=line_num, 6=left, 7=top, 8=width, 9=height,
      10=conf, 11=text
    The geometry/conf/text columns sit at 6..11 — an off-by-one here puts the
    boxes one column shifted (conf used as text, text as nothing) and every
    box lands wrong. Low-confidence OCR noise (< conf 30) is dropped.
  * the pristine original is preserved once (<out stem>.orig.png) and every
    run re-annotates from that pristine copy, so repeated calls with
    different substrings never stack boxes.

Usage:
    python3 tools/annotate_term.py --png shot.png \\
        --match 'api.example.com' --match 'SQL syntax'

Dependencies (host lane — this tool never installs anything):
    python3 + Pillow, tesseract-ocr (the `tesseract` binary)

Outputs:
    --out <png> (default: annotate --png in place). The .orig.png pristine
    backup and the intermediate .tsv are derived from the OUTPUT path — the
    tool never writes outside the output png's directory.
"""
import argparse
import os
import shutil
import subprocess
import sys

RED = (255, 64, 64)
MIN_CONF = 30.0

PROBE_INSTRUCTIONS = """annotate_term needs python3 with Pillow (PIL) on the HOST (lane-B host tool).
No probed python can import PIL (tried: {tried}).
Setup (never installed automatically):
  python3 -m pip install --user pillow
  or a dedicated host venv:
  python3 -m venv ~/.pensieve/venv
  ~/.pensieve/venv/bin/pip install pillow
(the tool probes python3 then ~/.pensieve/venv/bin/python automatically, or pin
 one with PENSIEVE_TOOLS_PYTHON — a pin is probed exclusively)"""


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


def line_boxes(png, tsv_path, psm):
    """OCR the png and return [(x0, y0, x1, y1, text), ...] — one box per
    recognized text LINE (words grouped by block_num+line_num, box = union of
    the line's word boxes)."""
    base = tsv_path[:-len('.tsv')]
    subprocess.run(['tesseract', png, base, '--psm', str(psm), 'tsv'],
                   capture_output=True)
    words = []
    try:
        with open(tsv_path) as f:
            lines = f.read().splitlines()[1:]  # row 0 is the TSV header
    except FileNotFoundError:
        return []
    for ln in lines:
        p = ln.split('\t')
        # 12 columns; geometry at 6/7/8/9, conf at 10, text at 11 — the
        # off-by-one hazard lives here (see module docstring).
        if len(p) == 12 and p[11].strip() and float(p[10]) > MIN_CONF:
            words.append((int(p[6]), int(p[7]), int(p[8]), int(p[9]),
                          p[11].strip(), int(p[2]), int(p[4])))
    byline = {}
    for x, y, w, h, t, b, l in words:
        byline.setdefault((b, l), []).append((x, y, w, h, t))
    out = []
    for (_b, _l), ws in byline.items():
        x0 = min(w0 for w0, _y, _w, _h, _t in ws)
        y0 = min(w1 for _x, w1, _w, _h, _t in ws)
        x1 = max(a + c for a, _b, c, _d, _t in ws)
        y1 = max(b + d for _a, b, _c, d, _t in ws)
        text = ' '.join(t for *_r, t in ws)
        out.append((x0, y0, x1, y1, text))
    return out


def main():
    ap = argparse.ArgumentParser(
        prog='annotate_term.py',
        description='Draw red boxes on terminal screenshots at OCR-matched '
                    'lines (tesseract TSV coordinates; sparse-text psm).',
        epilog='dependencies (host lane, never auto-installed): python3 + '
               'Pillow, tesseract-ocr. Writes only the output png plus its '
               'derived .orig.png/.tsv siblings (in the output directory).')
    ap.add_argument('--png', required=True, help='terminal screenshot to annotate')
    ap.add_argument('--match', action='append', required=True,
                    help='substring to match (case-insensitive; repeatable)')
    ap.add_argument('--out', default=None,
                    help='annotated output png (default: annotate --png in place)')
    ap.add_argument('--psm', type=int, default=11,
                    help='tesseract page segmentation (default 11 = sparse '
                         'text — right for mostly-blank terminal canvases)')
    args = ap.parse_args()

    ensure_pil()  # probe-and-instruct (re-execs into a PIL-capable python)
    from PIL import Image, ImageDraw

    src_png = os.path.abspath(args.png)
    out_png = os.path.abspath(args.out) if args.out else src_png
    if not os.path.exists(src_png):
        print('FATAL: no such screenshot: %s' % src_png, file=sys.stderr)
        return 2

    # pristine mechanics: the FIRST annotation of an output path preserves the
    # original as <stem>.orig.png; every run draws on that pristine copy so
    # boxes never stack. All derived files (orig backup, tesseract .tsv) live
    # in the OUTPUT png's directory — nothing is written elsewhere.
    orig = out_png[:-len('.png')] + '.orig.png' if out_png.endswith('.png') else out_png + '.orig.png'
    if not os.path.exists(orig):
        shutil.copyfile(src_png, orig)
    src = orig if os.path.exists(orig) else src_png

    tsv_path = out_png + '.tsv'
    im = Image.open(src).convert('RGB')
    drawn = 0
    for x0, y0, x1, y1, text in line_boxes(src, tsv_path, args.psm):
        if any(k.lower() in text.lower() for k in args.match):
            pad = 6
            d = ImageDraw.Draw(im)
            d.rectangle([x0 - pad, y0 - pad + 1, x1 + pad, y1 + pad - 1],
                        outline=RED, width=3)
            drawn += 1
    im.save(out_png)
    try:
        os.unlink(tsv_path)
    except OSError:
        pass
    print('boxed %d line(s) matching %r in %s' % (drawn, args.match, out_png))
    return 0 if drawn else 1


if __name__ == '__main__':
    sys.exit(main())
