#!/usr/bin/env python3
"""PENSIEVE formal penetration-test report renderer (v0.6 01-04, brief 1.11).

A faithful ADAPTATION of the owner's keystone formal_report.py
(~/Downloads/sonatype-reports/reports/formal_report.py, reuse authorized):
same formal document structure — TLP front matter, document control, risk
methodology, findings summary index, one self-contained table per finding,
evidence-manifest appendix, branded header/footer — but:

  * the CONTENT model is a PENSIEVE engagement (findings register + evidence
    ledger + scope/project metadata), not Sonatype SCA data;
  * the BRAND is the neutral Pensieve identity passed in the
    payload (assets/branding/config.json + config.yaml overrides) — none of
    keystone's brand identity is carried over;
  * reportlab is the ONLY dependency (keystone's matplotlib severity chart
    is replaced by a severity-count table so the lane-B probe stays a single
    import check);
  * the script is standalone: the engagement payload arrives as JSON on
    stdin (or --payload <file>), the PDF is written to --output.

Exit 0 + one JSON line on stdout on success; message on stderr + exit 1 on
failure (the sdk surfaces that stderr in its renderer-exec refusal).
"""
import argparse
import io
import json
import os
import re
import sys
from datetime import datetime

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.platypus import (SimpleDocTemplate, Table, TableStyle, Paragraph,
                                Spacer, PageBreak, Image, KeepTogether,
                                ListFlowable, ListItem)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle

CONTENT_W = (8.5 - 1.4) * inch - 12

# FIRST TLP definitions (standard, shared with keystone's TLP table).
TLP_ROWS = [
    ("Red", "#C00000", "Personal, confidential, and for the intended recipient only. "
     "The recipient has no rights to share information classified red with any person "
     "outside the defined range of recipients."),
    ("Amber", "#E36C0A", "Restricted sharing. The recipient may share information "
     "classified amber only with intended recipients inside the organisation and with "
     "those required to act on it."),
    ("Green", "#548235", "Sharing within the same community. May be shared inside the "
     "organisation or within the same sector, but not published on public channels."),
    ("White", "#BFBFBF", "No restrictions."),
]

ABBREVIATIONS = [
    ("CVE", "Common Vulnerabilities and Exposures"),
    ("CVSS", "Common Vulnerability Scoring System"),
    ("CWE", "Common Weakness Enumeration"),
    ("NCA", "National Cybersecurity Authority"),
    ("PCI DSS", "Payment Card Industry Data Security Standard"),
    ("ROE", "Rules of Engagement"),
    ("SAMA", "Saudi Central Bank"),
    ("TLP", "Traffic Light Protocol"),
]

# PENSIEVE pipeline methodology (recon -> map -> plan -> test -> report),
# expressed in the four-phase formal style keystone uses.
METHODOLOGY = [
    ("Scoping and Rules of Engagement",
     "The scope is agreed with the client and recorded in SCOPE.md with the "
     "rules of engagement. Every asset tested and every action taken is "
     "checked against this scope by the deterministic tooling before execution."),
    ("Reconnaissance and Mapping",
     "In-scope assets are enumerated and the attack surface is mapped. Raw "
     "tool output is preserved in a hash-chained evidence ledger so every "
     "later claim can be traced back to a verifiable capture."),
    ("Exploitation and Independent Validation",
     "Candidate findings are exploited within the rules of engagement. A "
     "finding is only reported after independent replay validation; findings "
     "that do not meet the validation bar are recorded as rejected. Severity "
     "is computed from the CVSS vector by the tooling, never assigned by hand."),
    ("Reporting",
     "Validated findings are compiled into this report, verified against the "
     "findings register, and released only after recorded human approval. The "
     "evidence manifest in the appendix lists every supporting capture with "
     "its SHA-256 digest."),
]

# CVSS 3.1 qualitative bands — severity here IS the sdk-computed register
# severity; this table documents the banding for the reader.
RISK_BANDS = [
    ("Critical", "#C00000", "9.0 – 10.0",
     "Direct, severe business impact. Remediate immediately; treat as an incident."),
    ("High", "#E36C0A", "7.0 – 8.9",
     "Significant impact with realistic exploitation. Remediate urgently, ahead of routine work."),
    ("Medium", "#BF9000", "4.0 – 6.9",
     "Meaningful impact requiring some conditions. Schedule remediation within the normal cycle."),
    ("Low", "#548235", "0.1 – 3.9",
     "Limited impact. Remediate opportunistically or accept with a recorded rationale."),
    ("Informational", "#7F7F7F", "0.0",
     "No direct security impact; hardening or hygiene observation."),
]
SEVERITY_COLOR = {name: col for name, col, _, _ in RISK_BANDS}

BRAND_FALLBACK = {
    "companyName": "PENSIEVE",
    "reportTitle": "Penetration Test Report",
    "accentColor": "1F5F6B",
    "footerText": "Confidential — for the intended recipients only",
    "logoPath": None,
}


def _rl(s):
    """Escape engagement-sourced text before it enters ReportLab markup, and
    fold to cp1252 (the base-14 fonts are WinAnsi — cp1252 keeps em/en dashes,
    bullets and curly quotes; a truly exotic codepoint degrades to '?' rather
    than crash the whole render)."""
    if s is None:
        return ""
    s = str(s)
    s = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return s.encode("cp1252", "replace").decode("cp1252")


def _md_plain(text):
    """Strip the lightweight markdown reporters use in prose sections:
    **bold**, `code`, _italic_ markers and heading hashes. Table lines are
    dropped by the sdk before prose reaches the payload."""
    out = []
    for line in (text or "").split("\n"):
        line = line.replace("**", "").replace("`", "").replace("__", "")
        out.append(line)
    return "\n".join(out)


def _list_item(line):
    """A '- ' bullet or a '1. ' numbered item (the report layer's ordered PoC
    steps and remediation) -> the item text, else None."""
    if line.startswith("- "):
        return line[2:].strip()
    m = re.match(r"^(\d+)\.\s+(.*)$", line)
    if m:
        return m.group(2).strip()
    return None


def _prose(text, style, bullet_style=None):
    """Plain-text/markdown-lite prose -> flowables. Blank lines split
    paragraphs; '- ' lines and '1. ' numbered lines become list items (35-01
    REP-03: the ordered PoC steps and remediation keep their step numbers as
    list items instead of running together into one paragraph)."""
    flow = []
    for para in (text or "").split("\n\n"):
        para = para.strip()
        if not para:
            continue
        lines = [l.strip() for l in _md_plain(para).split("\n") if l.strip()]
        bullets = [item for item in (_list_item(l) for l in lines) if item is not None]
        keep = [l for l in lines if _list_item(l) is None]
        if keep:
            flow.append(Paragraph(_rl(" ".join(keep)), style))
            flow.append(Spacer(1, 4))
        if bullets:
            flow.append(ListFlowable(
                [ListItem(Paragraph(_rl(b), bullet_style or style), leftIndent=10)
                 for b in bullets],
                bulletType="bullet", start="•", leftIndent=12,
                bulletFontSize=6.5, spaceBefore=1, spaceAfter=1))
            flow.append(Spacer(1, 4))
    return flow


def _styles(accent):
    ss = getSampleStyleSheet()
    return {
        "cover_t": ParagraphStyle("ct", parent=ss["Title"], fontSize=23, leading=28,
                                  textColor=colors.HexColor(accent), alignment=0),
        "cover_s": ParagraphStyle("cs", parent=ss["Normal"], fontSize=13, leading=18,
                                  textColor=colors.HexColor("#404040")),
        "h1": ParagraphStyle("h1", parent=ss["Heading1"], fontSize=16, leading=20,
                             textColor=colors.HexColor(accent), spaceBefore=2,
                             spaceAfter=9, keepWithNext=True),
        "h2": ParagraphStyle("h2", parent=ss["Heading2"], fontSize=12.5, leading=16,
                             textColor=colors.HexColor("#1F2430"), spaceBefore=10,
                             spaceAfter=5, keepWithNext=True),
        "h3": ParagraphStyle("h3", parent=ss["Heading3"], fontSize=10.5, leading=14,
                             textColor=colors.HexColor("#404040"), spaceBefore=8,
                             spaceAfter=3, keepWithNext=True),
        "body": ParagraphStyle("b", parent=ss["Normal"], fontSize=9.3, leading=13.2,
                               textColor=colors.HexColor("#1A1A1A")),
        "cap": ParagraphStyle("cap", parent=ss["Normal"], fontSize=8.5, leading=11,
                              textColor=colors.HexColor(accent), fontName="Helvetica-Bold",
                              spaceBefore=8, spaceAfter=3),
        "lbl": ParagraphStyle("lbl", parent=ss["Normal"], fontSize=7.9, leading=10,
                              textColor=colors.HexColor("#1F4E5E"), fontName="Helvetica-Bold"),
        "val": ParagraphStyle("val", parent=ss["Normal"], fontSize=7.9, leading=10.6,
                              textColor=colors.HexColor("#1A1A1A")),
        "mono": ParagraphStyle("mo", parent=ss["Normal"], fontSize=7.5, leading=10.4,
                               fontName="Courier", textColor=colors.HexColor("#333333")),
        "hid": ParagraphStyle("hid", parent=ss["Normal"], fontSize=8.6,
                              fontName="Helvetica-Bold", textColor=colors.HexColor("#1F4E5E")),
        "hti": ParagraphStyle("hti", parent=ss["Normal"], fontSize=8.6,
                              fontName="Helvetica-Bold", textColor=colors.white),
        "th": ParagraphStyle("th", parent=ss["Normal"], fontSize=8, leading=10.4,
                             fontName="Helvetica-Bold", textColor=colors.white),
    }


def _grid(rows, accent, widths, header=True):
    st = [
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#9CA3AF")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ]
    if header:
        st += [("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(accent)),
               ("ROWBACKGROUNDS", (0, 1), (-1, -1),
                [colors.white, colors.HexColor("#F7F9FB")])]
    t = Table(rows, colWidths=widths, hAlign="LEFT", repeatRows=1 if header else 0)
    t.setStyle(TableStyle(st))
    return t


class _Numbering:
    def __init__(self):
        self.t = 0

    def table(self, title):
        self.t += 1
        return f"Table {self.t}: {title}"


def _finding_table(f, N, S, accent):
    sev = f.get("severity") or "Informational"
    bar = colors.HexColor(SEVERITY_COLOR.get(sev, "#7F7F7F"))

    assets = ", ".join(f.get("assets") or []) or "—"
    ev_ids = ", ".join(f.get("evidence") or [])

    def cell(text):
        paras = _prose(text, S["val"])
        return paras[0] if len(paras) == 1 else paras or Paragraph("—", S["val"])

    # 35-01 (REP-03): the payload's ordered 9-section standard shape. The
    # header rows below ARE the standard's sections 1-3 (title, severity/CWE,
    # score/status, vector, affected assets); the body rows render sections
    # 4-9 in the payload's pinned order — Description, Technical Details /
    # Proof of Concept (evidence combined inline), Impact, Remediation,
    # References, Retest / Validation. A payload without sections (the
    # pre-35-01 shape) falls back to the legacy prose rows.
    SECTION_ROW_KEYS = ("description", "poc", "impact", "remediation",
                        "references", "retest")
    sections = [s for s in (f.get("sections") or [])
                if isinstance(s, dict) and s.get("key") in SECTION_ROW_KEYS]

    rows = [
        [Paragraph(_rl(f.get("id", "")), S["hid"]),
         Paragraph(f"<b>{_rl(f.get('title', ''))}</b>", S["hti"]), "", "", ""],
        [Paragraph("Severity", S["lbl"]),
         Paragraph(f"<font color='{SEVERITY_COLOR.get(sev, '#7F7F7F')}'><b>{_rl(sev)}</b></font>", S["val"]),
         Paragraph("CWE", S["lbl"]), Paragraph(_rl(f.get("cwe") or "—"), S["val"]), ""],
        [Paragraph("CVSS", S["lbl"]),
         Paragraph(_rl(f.get("cvss_score")), S["val"]),
         Paragraph("Status", S["lbl"]), Paragraph(_rl(f.get("status", "")), S["val"]), ""],
        [Paragraph("Vector", S["lbl"]), Paragraph(_rl(f.get("cvss_vector") or "—"), S["mono"]), "", "", ""],
        [Paragraph("Affected Assets", S["lbl"]), Paragraph(_rl(assets), S["val"]), "", "", ""],
    ]

    if sections:
        for s in sections:
            text = s.get("text") or ""
            if s.get("key") == "poc" and ev_ids:
                text = (text + "\n\n" if text else "") + \
                    f"Evidence ledger reference(s): {ev_ids} (see Appendix — Evidence manifest)."
            rows.append([Paragraph(_rl(s.get("label", "")), S["lbl"]), cell(text), "", "", ""])
    else:
        ev_text = f.get("evidence_text") or ""
        if ev_ids:
            ev_text = (ev_text + "\n\n" if ev_text else "") + \
                f"Evidence ledger reference(s): {ev_ids} (see Appendix — Evidence manifest)."
        remediation = f.get("remediation") or ""
        rem_flow = _prose(remediation, S["val"]) or [Paragraph("_pending_", S["val"])]
        rows.append([Paragraph("Description", S["lbl"]), cell(f.get("summary") or "—"), "", "", ""])
        rows.append([Paragraph("Impact", S["lbl"]), cell(f.get("impact") or "—"), "", "", ""])
        rows.append([Paragraph("Remediation", S["lbl"]),
                     rem_flow[0] if len(rem_flow) == 1 else rem_flow, "", "", ""])
        rows.append([Paragraph("Evidence", S["lbl"]), cell(ev_text or "—"), "", "", ""])

    W = [1.15 * inch, 1.75 * inch, 1.05 * inch, 1.25 * inch, 1.73 * inch]
    # repeatRows=1 reprints the coloured ID/title bar if the table splits
    # across a page boundary; splitByRow lets it split at all.
    t = Table(rows, colWidths=W, hAlign="LEFT", repeatRows=1, splitByRow=1)
    spans = [("SPAN", (1, 0), (-1, 0))]
    for i in (1, 2):
        spans.append(("SPAN", (3, i), (4, i)))
    for i in range(3, len(rows)):
        spans.append(("SPAN", (1, i), (-1, i)))
    t.setStyle(TableStyle([
        ("BACKGROUND", (1, 0), (-1, 0), bar),
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F2F2F2")),
        *spans,
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#9CA3AF")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LEFTPADDING", (0, 0), (-1, -1), 4.5), ("RIGHTPADDING", (0, 0), (-1, -1), 4.5),
    ]))
    return [Paragraph(N.table(f"{_rl(f.get('id', ''))} — {_rl(f.get('title', ''))}"), S["cap"]),
            t, Spacer(1, 11)]


def build_pdf(payload, out_path):
    meta = payload.get("meta") or {}
    br = dict(BRAND_FALLBACK)
    br.update(payload.get("branding") or {})
    accent = "#" + str(br.get("accentColor") or BRAND_FALLBACK["accentColor"]).lstrip("#")
    S = _styles(accent)
    N = _Numbering()

    classification = meta.get("classification") or "CONFIDENTIAL"
    tlp = (meta.get("tlp") or "Amber").strip().capitalize()
    tlp_color = dict((r[0], r[1]) for r in TLP_ROWS).get(tlp, "#E36C0A")

    findings = payload.get("findings") or []
    counts = {}
    for f in findings:
        sev = f.get("severity") or "Informational"
        counts[sev] = counts.get(sev, 0) + 1

    buf = io.BytesIO()

    def deco(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica-Bold", 7.5)
        canvas.setFillColor(colors.HexColor(tlp_color))
        canvas.drawCentredString(letter[0] / 2, letter[1] - 0.35 * inch,
                                 f"{classification}   |   TLP: {tlp.upper()}")
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(colors.grey)
        canvas.drawString(0.7 * inch, 0.4 * inch,
                          (br.get("footerText") or "").encode("cp1252", "replace").decode("cp1252"))
        canvas.drawRightString(letter[0] - 0.7 * inch, 0.4 * inch, f"Page {doc.page}")
        canvas.restoreState()

    doc = SimpleDocTemplate(buf, pagesize=letter, leftMargin=0.7 * inch,
                            rightMargin=0.7 * inch, topMargin=0.75 * inch,
                            bottomMargin=0.65 * inch,
                            title=meta.get("title", "Penetration Test Report"))
    el = []

    # ---------------- Cover ----------------
    lp = br.get("logoPath")
    if lp and os.path.isfile(lp):
        try:
            img = Image(lp)
            ratio = img.imageWidth / max(img.imageHeight, 1)
            img.drawHeight = 0.62 * inch
            img.drawWidth = 0.62 * inch * ratio
            img.hAlign = "LEFT"
            el += [img, Spacer(1, 18)]
        except Exception:
            el.append(Spacer(1, 18))
    else:
        el.append(Spacer(1, 18))

    el += [Spacer(1, 150),
           Paragraph(_rl(meta.get("title") or br.get("reportTitle")), S["cover_t"]),
           Spacer(1, 6),
           Paragraph(_rl(meta.get("service") or "Technical Report"), S["cover_s"]),
           Paragraph(_rl(br.get("companyName", "")), S["cover_s"]),
           Spacer(1, 26)]

    cover_rows = [
        [Paragraph("TLP", S["lbl"]), Paragraph(f"<b>{_rl(tlp)}</b>", S["val"])],
        [Paragraph("Document Classification", S["lbl"]), Paragraph(_rl(classification), S["val"])],
        [Paragraph("Date", S["lbl"]),
         Paragraph(_rl(meta.get("date") or datetime.utcnow().strftime("%d/%m/%Y")), S["val"])],
        [Paragraph("Version", S["lbl"]), Paragraph(_rl(meta.get("version", "1.0")), S["val"])],
        [Paragraph("Reference", S["lbl"]), Paragraph(_rl(meta.get("reference", "—")), S["val"])],
    ]
    el += [_grid(cover_rows, accent, [1.9 * inch, 3.4 * inch], header=False), PageBreak()]

    # ---------------- TLP explanation ----------------
    el += [Paragraph("Traffic Light Protocol (TLP)", S["h1"]),
           Paragraph("The Traffic Light Protocol is used to indicate the sharing "
                     "boundaries that apply to this document. Four classifications are "
                     "defined.", S["body"]),
           Spacer(1, 8)]
    rows = [[Paragraph("TLP", S["th"]), Paragraph("Sharing boundary", S["th"])]]
    for name, col, desc in TLP_ROWS:
        rows.append([Paragraph(f"<font color='{col}'><b>{name}</b></font>", S["val"]),
                     Paragraph(desc, S["val"])])
    el += [_grid(rows, accent, [0.9 * inch, CONTENT_W - 0.9 * inch]), Spacer(1, 16)]

    # ---------------- Document control ----------------
    el += [Paragraph("Document Control", S["h1"]), Paragraph("General Information", S["h2"])]
    gi = [
        [Paragraph("Client", S["lbl"]), Paragraph(_rl(meta.get("client") or "—"), S["val"])],
        [Paragraph("Engagement", S["lbl"]), Paragraph(_rl(meta.get("engagement", "—")), S["val"])],
        [Paragraph("Service", S["lbl"]), Paragraph(_rl(meta.get("service") or "Penetration Test"), S["val"])],
        [Paragraph("Classification and Scope of Use", S["lbl"]),
         Paragraph(f"{_rl(classification)} — {_rl(meta.get('scope_of_use', 'Internal'))}", S["val"])],
    ]
    el += [_grid(gi, accent, [2.0 * inch, CONTENT_W - 2.0 * inch], header=False), Spacer(1, 10)]

    el += [Paragraph("Approval", S["h2"])]
    ap = [[Paragraph("", S["th"]), Paragraph("Name", S["th"]), Paragraph("Date", S["th"])]]
    ap.append([Paragraph("Prepared By", S["lbl"]),
               Paragraph(_rl(meta.get("prepared_by") or "—"), S["val"]), Paragraph("—", S["val"])])
    ap.append([Paragraph("Approved By", S["lbl"]),
               Paragraph(_rl(meta.get("approved_by") or "—"), S["val"]),
               Paragraph(_rl((meta.get("approved_at") or "—")[:10]), S["val"])])
    el += [_grid(ap, accent, [1.5 * inch, 3.2 * inch, 1.5 * inch]), Spacer(1, 10)]

    el += [Paragraph("History", S["h2"])]
    hi = [[Paragraph("Version", S["th"]), Paragraph("Date", S["th"]),
           Paragraph("Changes", S["th"]), Paragraph("Delivered To", S["th"])]]
    hi.append([Paragraph(_rl(meta.get("version", "1.0")), S["val"]),
               Paragraph(_rl(meta.get("date") or datetime.utcnow().strftime("%d/%m/%Y")), S["val"]),
               Paragraph(_rl(meta.get("changes", "Initial issue")), S["val"]),
               Paragraph(_rl(meta.get("client") or "—"), S["val"])])
    el += [_grid(hi, accent, [0.8 * inch, 1.1 * inch, 2.6 * inch, 2.4 * inch]), Spacer(1, 14)]

    el += [Paragraph("Abbreviations", S["h2"])]
    ab = [[Paragraph("Abbreviation", S["th"]), Paragraph("Description", S["th"])]]
    for a, d in ABBREVIATIONS:
        ab.append([Paragraph(a, S["val"]), Paragraph(d, S["val"])])
    el += [_grid(ab, accent, [1.3 * inch, CONTENT_W - 1.3 * inch]), PageBreak()]

    # ---------------- Executive summary ----------------
    el += [Paragraph("Executive Summary", S["h1"])]
    summary_paras = payload.get("executive_summary") or []
    if summary_paras:
        for p in summary_paras:
            el += _prose(p, S["body"])
    else:
        el += [Paragraph("This report presents the results of the security assessment "
                         f"of engagement {_rl(meta.get('engagement', ''))}.", S["body"]),
               Spacer(1, 5)]
    total = len(findings)
    band_txt = ", ".join(f"<b>{v}</b> {k.lower()}"
                         for k, v, _, _ in [(n, counts.get(n, 0), None, None)
                                            for n, *_ in RISK_BANDS] if v) or "no"
    el += [Paragraph(
        f"The assessment identified <b>{total}</b> finding{'' if total == 1 else 's'}: "
        f"{band_txt}. Severities are computed from CVSS vectors by the assessment "
        "tooling and independently replay-validated before inclusion.", S["body"]),
        Spacer(1, 8)]

    el += [Paragraph(N.table("Findings by Severity"), S["cap"])]
    sc = [[Paragraph("Severity", S["th"]), Paragraph("CVSS Range", S["th"]),
           Paragraph("Count", S["th"])]]
    for name, col, rng, _ in RISK_BANDS:
        if counts.get(name):
            sc.append([Paragraph(f"<font color='{col}'><b>{name}</b></font>", S["val"]),
                       Paragraph(rng, S["val"]), Paragraph(str(counts[name]), S["val"])])
    el += [_grid(sc, accent, [1.5 * inch, 1.5 * inch, 1.0 * inch]), Spacer(1, 12)]

    if findings:
        el += [Paragraph(N.table("Key Findings"), S["cap"])]
        kf = [[Paragraph("ID", S["th"]), Paragraph("Severity", S["th"]),
               Paragraph("Finding", S["th"]), Paragraph("CWE", S["th"])]]
        for f in findings[:5]:
            kf.append([Paragraph(f"<b>{_rl(f.get('id'))}</b>", S["val"]),
                       Paragraph(f"<font color='{SEVERITY_COLOR.get(f.get('severity'), '#7F7F7F')}'>"
                                 f"<b>{_rl(f.get('severity'))}</b></font>", S["val"]),
                       Paragraph(_rl(f.get("title")), S["val"]),
                       Paragraph(_rl(f.get("cwe") or "—"), S["val"])])
        el += [_grid(kf, accent, [0.6 * inch, 1.0 * inch, 4.2 * inch, 1.13 * inch])]
    el += [PageBreak()]

    # ---------------- Scope & methodology ----------------
    scope = payload.get("scope") or {}
    el += [Paragraph("Scope and Methodology", S["h1"]), Paragraph("Scope of Assessment", S["h2"])]
    if scope.get("objectives"):
        el += [Paragraph("Objectives", S["h3"])] + _prose(scope["objectives"], S["body"])
    if scope.get("in_scope"):
        el += [Paragraph("In Scope", S["h3"])] + _prose(scope["in_scope"], S["body"])
    if scope.get("out_of_scope"):
        el += [Paragraph("Out of Scope", S["h3"])] + _prose(scope["out_of_scope"], S["body"])
    if scope.get("coverage_notes"):
        el += [Paragraph("Coverage Limitations", S["h3"])] + _prose(scope["coverage_notes"], S["body"])
    el += [Spacer(1, 6), Paragraph("Methodology", S["h2"]),
           Paragraph("The assessment follows four phases.", S["body"]), Spacer(1, 4)]
    for name, desc in METHODOLOGY:
        el += [Paragraph(name, S["h3"]), Paragraph(desc, S["body"])]
    el += [Spacer(1, 10)]

    # ---------------- Risk methodology ----------------
    el += [PageBreak(), Paragraph("Risk Rating Methodology", S["h1"]),
           Paragraph("Each finding is scored with the Common Vulnerability Scoring "
                     "System (CVSS) by the assessment tooling — severity is computed "
                     "from the vector, never assigned by hand — and validated by "
                     "independent replay before inclusion in this report. The "
                     "qualitative bands below map the CVSS score to the reported "
                     "severity.", S["body"]),
           Spacer(1, 8), Paragraph(N.table("Risk Severity Bands"), S["cap"])]
    rb = [[Paragraph("Rating", S["th"]), Paragraph("CVSS Range", S["th"]),
           Paragraph("Description and Required Action", S["th"])]]
    for name, col, rng, desc in RISK_BANDS:
        rb.append([Paragraph(f"<font color='{col}'><b>{name}</b></font>", S["val"]),
                   Paragraph(rng, S["val"]), Paragraph(desc, S["val"])])
    el += [_grid(rb, accent, [1.1 * inch, 1.0 * inch, CONTENT_W - 2.1 * inch]), PageBreak()]

    # ---------------- Findings summary index ----------------
    el += [Paragraph("Findings Summary", S["h1"]),
           Paragraph(f"The assessment identified {total} finding{'' if total == 1 else 's'}. "
                     "Each is identified by its register id, used throughout "
                     "this report and in follow-up tracking.", S["body"]),
           Spacer(1, 8), Paragraph(N.table("Findings Summary Index"), S["cap"])]
    fs_rows = [[Paragraph("ID", S["th"]), Paragraph("Severity", S["th"]),
                Paragraph("CWE", S["th"]), Paragraph("CVSS", S["th"]),
                Paragraph("Finding", S["th"]), Paragraph("Affected Assets", S["th"])]]
    for f in findings:
        fs_rows.append([
            Paragraph(f"<b>{_rl(f.get('id'))}</b>", S["val"]),
            Paragraph(f"<font color='{SEVERITY_COLOR.get(f.get('severity'), '#7F7F7F')}'>"
                      f"<b>{_rl(f.get('severity'))}</b></font>", S["val"]),
            Paragraph(_rl(f.get("cwe") or "—"), S["val"]),
            Paragraph(_rl(f.get("cvss_score")), S["val"]),
            Paragraph(_rl(f.get("title")), S["val"]),
            Paragraph(_rl(", ".join(f.get("assets") or []) or "—"), S["val"]),
        ])
    el += [_grid(fs_rows, accent, [0.5 * inch, 0.85 * inch, 0.75 * inch, 0.5 * inch,
                                   2.6 * inch, 1.73 * inch]), Spacer(1, 16)]

    # ---------------- Detailed findings ----------------
    el += [Paragraph("Detailed Findings", S["h1"]),
           Paragraph("The following tables provide the self-contained detail for each "
                     "finding listed in the findings summary.", S["body"]), Spacer(1, 6)]
    for f in findings:
        el += _finding_table(f, N, S, accent)

    # ---------------- Conclusion ----------------
    el += [Spacer(1, 14), Paragraph("Conclusion", S["h1"])]
    crit = counts.get("Critical", 0) + counts.get("High", 0)
    el += [Paragraph(
        f"The assessment identified {total} finding{'' if total == 1 else 's'} "
        f"within the agreed scope, of which {crit} "
        f"{'is' if crit == 1 else 'are'} rated High or Critical. "
        "Addressing the highest-severity findings first delivers the greatest "
        "reduction in risk for the least effort, and is the sequence recommended "
        "by this report.", S["body"])]

    # ---------------- Appendix ----------------
    el += [PageBreak(), Paragraph("Appendix", S["h1"]),
           Paragraph("Evidence Manifest", S["h2"]),
           Paragraph("Every evidence item is held in a hash-chained ledger; the "
                     "SHA-256 digest below verifies the stored capture.", S["body"]),
           Spacer(1, 6), Paragraph(N.table("Evidence Manifest"), S["cap"])]
    ev = payload.get("evidence") or []
    ev_rows = [[Paragraph("ID", S["th"]), Paragraph("Capture", S["th"]),
                Paragraph("Linked Finding", S["th"]), Paragraph("SHA-256 (first 16)", S["th"])]]
    for e in ev:
        ev_rows.append([Paragraph(f"<b>{_rl(e.get('id'))}</b>", S["val"]),
                        Paragraph(_rl(e.get("path")), S["mono"]),
                        Paragraph(_rl(e.get("finding_id") or "—"), S["val"]),
                        Paragraph(_rl((e.get("sha256") or "")[:16] + "…"), S["mono"])])
    if not ev:
        ev_rows.append([Paragraph("—", S["val"]), Paragraph("no evidence recorded", S["val"]),
                        Paragraph("", S["val"]), Paragraph("", S["val"])])
    el += [_grid(ev_rows, accent, [0.85 * inch, 3.0 * inch, 1.0 * inch, 2.08 * inch]),
           Spacer(1, 12)]

    rejected = payload.get("rejected") or []
    if rejected:
        el += [Paragraph("Rejected Findings", S["h2"]),
               Paragraph("The following candidates did not meet the independent "
                         "replay-validation bar and are recorded for completeness.",
                         S["body"]), Spacer(1, 4)]
        for r in rejected:
            el += [Paragraph(f"• {_rl(r.get('id'))} — {_rl(r.get('title'))}", S["body"])]

    doc.build(el, onFirstPage=deco, onLaterPages=deco)
    buf.seek(0)
    with open(out_path, "wb") as fh:
        fh.write(buf.getvalue())
    return out_path


def main():
    ap = argparse.ArgumentParser(description="PENSIEVE formal report renderer (lane-B host tool)")
    ap.add_argument("--output", required=True, help="PDF output path")
    ap.add_argument("--payload", help="payload JSON file (default: stdin)")
    args = ap.parse_args()

    try:
        raw = open(args.payload).read() if args.payload else sys.stdin.read()
        payload = json.loads(raw)
    except (OSError, json.JSONDecodeError) as e:
        print(f"renderer: cannot read payload JSON: {e}", file=sys.stderr)
        sys.exit(1)

    try:
        build_pdf(payload, args.output)
    except Exception as e:
        print(f"renderer: PDF build failed: {e}", file=sys.stderr)
        sys.exit(1)

    size = os.path.getsize(args.output)
    print(json.dumps({"ok": True, "written": args.output, "bytes": size}))


if __name__ == "__main__":
    main()
