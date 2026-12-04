#!/usr/bin/env python3
"""Build docs/html/ — the visual handbook — from docs/product/*.md (source of truth).
Regenerate with:  python3 docs/html/assets/build.py
No external services; assets are local (mermaid UMD bundled). Works from file://.
"""
import html, re, os, json

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))  # repo root
SRC = os.path.join(ROOT, 'docs', 'product')
OUT = os.path.join(ROOT, 'docs', 'html')

DOCS = [
    dict(id='01-PRD', src='PRD.md', num='01', title='Product Requirements',
         full='Product Requirements Document', icon='◆',
         sub='What PENSIEVE is, who it serves, what it promises — and what each feature is for.',
         learn=['The problem PENSIEVE exists to solve (the four walls + the client-tracker wall)',
                'Vision, goals G1–G10 and where each stands today',
                'Users, journeys, and the full feature catalog: shipped vs planned vs rejected',
                'Functional / non-functional contracts and what is deliberately out of scope']),
    dict(id='02-HLD', src='HLD.md', num='02', title='High-Level Design',
         full='High-Level Design', icon='⬡',
         sub='The system shape: layers, components, deployment, security architecture, and data flow.',
         learn=['The five-layer architecture and why each layer exists',
                'How every component talks to every other component',
                'Deployment: fully local — runtime, docker stack, engagement directories',
                'The security architecture that differentiates the product',
                'What happens when things fail — by design']),
    dict(id='03-LLD', src='LLD.md', num='03', title='Low-Level Design',
         full='Low-Level Design', icon='◈',
         sub='Module-by-module internals: state machine, containment math, evidence chain, gates, clientlist, vault.',
         learn=['Every SDK module: what / does / why / how / interactions / failure / verdict',
                'The real API surface (~70 CLI verbs) and the file-state data model',
                'Key algorithms: hash chain, CVSS, fingerprint diff, export guard, gate order',
                'Validation, error-handling and logging policy']),
    dict(id='04-IMPLEMENTATION-GAP-ANALYSIS', src='IMPLEMENTATION_GAP_ANALYSIS.md', num='04',
         title='Implementation vs Intent', full='Implementation Gap Analysis', icon='◐',
         sub='Every original goal and scope item, classified: implemented / partial / missing / different / needs-clarification.',
         learn=['Goal-by-goal scorecard against the original 2026-09 PRD',
                'The v0.1 scope card checked line by line',
                'Non-goals — held or broken (all held)',
                'The five decisions that need you, the product owner']),
    dict(id='05-ARCHITECTURE-DIAGRAMS', src='ARCHITECTURE_DIAGRAMS.md', num='05',
         title='Architecture Diagrams', full='Architecture Diagrams', icon='▦',
         sub='Eleven interactive diagrams: system context, lifecycle, evidence discipline, containment, swarm, retest, vault.',
         learn=['Every diagram rendered live (zoom with the expand button)',
                'The testing data path step by step',
                'The client-checklist lane, containment lanes, swarm waves',
                'Deployment and internal module dependency views']),
    dict(id='06-RECOMMENDATIONS-AND-ROADMAP', src='RECOMMENDATIONS_AND_ROADMAP.md', num='06',
         title='Recommendations & Roadmap', full='Recommendations and Roadmap', icon='➤',
         sub='Essential vs recommended vs optional — the technical-debt register and a suggested sequence.',
         learn=['The four essentials for the open-source event',
                'Ranked recommendations with reasoning (Hermes adapter first)',
                'The curated debt register with risk and cost',
                'Simplification rules: what NOT to build']),
]

STATS = [('v0.13', 'current release'), ('714', 'tests, 0 fail'), ('24', 'SDK modules'),
         ('~70', 'CLI verbs'), ('11', 'methodology packs'), ('10', 'typed agents'),
         ('8', 'milestones shipped'), ('0', 'runtime dependencies')]

GLOSSARY = [
    ('engagement', 'One authorized pentest: scope, rules, timeline, findings, deliverables — PENSIEVE\u2019s unit of work; lives as a directory on disk.'),
    ('ROE', 'Rules of Engagement — what the tester may and may not do; recorded at scope time as ROE.md.'),
    ('ADR', 'Architecture Decision Record — a numbered, dated decision with rationale (33 exist in docs/ARCHITECTURE.md).'),
    ('pack', 'A declarative methodology bundle: pack.yaml + checklist.md + runbooks/. OWASP API, ASVS, MASVS etc.'),
    ('runbook', 'A SKILL.md file pinning HOW to test one item: exact tool calls, expected evidence, pass/fail criteria.'),
    ('evidence ledger', 'Append-only, hash-chained record of every raw capture; any tamper breaks verification.'),
    ('hash chain', 'Each record\u2019s hash covers the previous record\u2019s hash — like a blockchain of proof artifacts.'),
    ('producer\u2260checker', 'The agent that finds an issue never validates it; a different agent must replay the proof.'),
    ('PoC replay', 'Independently re-running a proof from the writeup alone; the only path from draft to validated.'),
    ('box level', 'black / gray / white — how much insider knowledge the engagement starts with; a gated scope-time field.'),
    ('containment', 'Preventing out-of-scope traffic: a no-default-route network plus a scope-derived proxy allowlist.'),
    ('clientlist', 'The imported client checklist tracker: position-keyed rows, frozen scenario text, three-tier verdicts.'),
    ('vault', 'The engagement credential store: a 0600 gitignored .env of JSON slots; masked read-back only.'),
    ('checkpoint', 'A human approval recorded as file frontmatter; state transitions refuse without it.'),
    ('swarm', 'Parallel isolated worker agents, one per approved plan, in waves capped by the intensity tier.'),
    ('SARIF', 'Static Analysis Results Interchange Format — a standard findings-exchange format.'),
    ('CVSS', 'Common Vulnerability Scoring System — the vector math behind severity; computed by the SDK, never guessed.'),
    ('CWE', 'Common Weakness Enumeration — the taxonomy of software weakness types.'),
    ('fingerprint', 'recon/FINGERPRINT.md — captured version/build markers; retest diffs it to detect target upgrades.'),
    ('probe-and-instruct', 'Host tools check for their dependencies and print exact install instructions when missing — never auto-install.'),
]

STATUS_PATTERNS = [
    (re.compile(r'^\*\*(I|P|M|D|NC)\b([^*]*)\*\*$'), ('st', None)),
]
STATUS_LABEL = {'I': 'Implemented', 'P': 'Partial', 'M': 'Missing', 'D': 'Different', 'NC': 'Needs clarification'}

def esc(t):
    return html.escape(t, quote=False)

def inline(t, terms=None):
    t = esc(t)
    t = re.sub(r'`([^`]+)`', r'<code>\1</code>', t)
    t = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', r'<a href="\2" target="_blank" rel="noopener">\1</a>', t)
    t = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', t)
    if terms:
        for term, defin in terms:
            pat = re.compile(r'(?<![\w>])(' + re.escape(term) + r')(?![\w<])', re.IGNORECASE if term.islower() else 0)
            m = pat.search(t)
            if m and 'class="term"' not in t[:m.start()][-60:]:
                t = t[:m.start()] + f'<span class="term" tabindex="0" data-def="{esc(defin)}">' + t[m.start():m.end()] + '</span>' + t[m.end():]
                terms = [x for x in terms if x[0] != term]
    return t

def status_pill(cell):
    m = re.match(r'^\*\*(I|P|M|D|NC)\b([^*]*)\*\*$', cell.strip())
    if not m:
        for yes in ('**Yes**',):
            if cell.strip() == yes:
                return '<span class="pill ok">Held</span>'
        return None
    code, rest = m.group(1), m.group(2).strip()
    rest = re.sub(r'^[ (]+|[)]+$', '', rest)
    label = STATUS_LABEL[code] + (f' · {rest}' if rest and rest != code else '')
    return f'<span class="pill {code.lower()}">{esc(label)}</span>'

def slugify(t):
    s = re.sub(r'[^a-z0-9\s-]', '', t.lower())
    return re.sub(r'[\s]+', '-', s.strip())[:70] or 'section'

def parse_md(text, doc):
    lines = text.split('\n')
    out, i = [], 0
    used_terms = list(GLOSSARY)
    in_list = None  # 'ul' | 'ol'
    headings = []
    def close_list():
        nonlocal in_list
        if in_list: out.append(f'</{in_list}>'); in_list = None
    while i < len(lines):
        ln = lines[i]
        if ln.startswith('```'):
            lang = ln[3:].strip(); buf = []
            i += 1
            while i < len(lines) and not lines[i].startswith('```'):
                buf.append(lines[i]); i += 1
            i += 1
            src = '\n'.join(buf)
            close_list()
            if lang == 'mermaid':
                out.append('<figure class="diagram"><div class="dtools">'
                           '<button class="dbtn" title="Expand">&#x2921; expand</button></div>'
                           '<div class="mermaid">' + esc(src) + '</div></figure>')
            elif len(buf) > 14:
                out.append(f'<details class="code"><summary>show {esc(lang or "code")} ({len(buf)} lines)</summary>'
                           f'<pre><code>{esc(src)}</code></pre></details>')
            else:
                out.append(f'<pre><code>{esc(src)}</code></pre>')
            continue
        if ln.startswith('|') and i + 1 < len(lines) and re.match(r'^\|[\s:|-]+\|?$', lines[i+1].strip()):
            hdr = [c.strip() for c in ln.strip().strip('|').split('|')]
            i += 2; rows = []
            while i < len(lines) and lines[i].startswith('|'):
                cells = [c.strip() for c in lines[i].strip().strip('|').split('|')]
                rows.append(cells); i += 1
            close_list()
            out.append('<div class="tblwrap"><table>')
            if any(h.lower() in ('class', 'status', 'held?', 'verdict') for h in hdr):
                out.append('<thead><tr>' + ''.join(f'<th>{inline(h)}</th>' for h in hdr) + '</tr></thead><tbody>')
                for r in rows:
                    cells = []
                    for j, c in enumerate(r):
                        pill = status_pill(c)
                        cells.append(f'<td>{pill if pill else inline(c, used_terms)}</td>')
                    out.append('<tr>' + ''.join(cells) + '</tr>')
            else:
                out.append('<thead><tr>' + ''.join(f'<th>{inline(h)}</th>' for h in hdr) + '</tr></thead><tbody>')
                for r in rows:
                    out.append('<tr>' + ''.join(f'<td>{inline(c, used_terms)}</td>' for c in r) + '</tr>')
            out.append('</tbody></table></div>')
            continue
        m = re.match(r'^(#{1,4})\s+(.*)$', ln)
        if m:
            lvl = len(m.group(1)); txt = m.group(2).strip()
            close_list()
            sl = slugify(re.sub(r'[*`]', '', txt))
            headings.append((lvl, sl, re.sub(r'[*`]', '', txt)))
            if lvl == 1:
                out.append(f'<h1 id="{sl}">{inline(txt)}</h1>')
            elif lvl == 2:
                out.append(f'<h2 id="{sl}">{inline(txt)}</h2>')
            else:
                out.append(f'<h{lvl} id="{sl}">{inline(txt)}</h{lvl}>')
            i += 1; continue
        if re.match(r'^>\s?', ln):
            buf = []
            while i < len(lines) and re.match(r'^>\s?', lines[i]):
                buf.append(re.sub(r'^>\s?', '', lines[i])); i += 1
            close_list()
            body = inline(' '.join(buf), used_terms)
            body = body.replace('[INTENT]', '<span class="chip intent">INTENT</span>') \
                       .replace('[RECOMMENDATION]', '<span class="chip rec">RECOMMENDATION</span>')
            out.append(f'<aside class="callout">{body}</aside>')
            continue
        if re.match(r'^[-*]\s+', ln):
            if in_list != 'ul': close_list(); out.append('<ul>'); in_list = 'ul'
            out.append('<li>' + inline(re.sub(r'^[-*]\s+', '', ln), used_terms) + '</li>'); i += 1; continue
        m = re.match(r'^(\d+)\.\s+(.*)$', ln)
        if m:
            if in_list != 'ol': close_list(); out.append('<ol>'); in_list = 'ol'
            cls = ' class="step"'
            out.append(f'<li{cls}>' + inline(m.group(2), used_terms) + '</li>'); i += 1; continue
        if ln.strip() == '---':
            close_list(); out.append('<hr>'); i += 1; continue
        if not ln.strip():
            close_list(); i += 1; continue
        close_list()
        buf = [ln]
        while i + 1 < len(lines) and lines[i+1].strip() and not re.match(r'^(#|>|\||[-*]\s|\d+\.\s|```|---$)', lines[i+1]):
            i += 1; buf.append(lines[i])
        out.append('<p>' + inline(' '.join(buf), used_terms) + '</p>')
        i += 1
    close_list()
    return '\n'.join(out), headings

def nav(active_id):
    links = [f'<a href="index.html"{" class=\"on\"" if active_id=="" else ""}>&#9673; Overview</a>']
    for d in DOCS:
        on = ' class="on"' if d['id'] == active_id else ''
        links.append(f'<a href="{d["id"]}.html"{on}>{d["num"]} · {esc(d["title"])}</a>')
    return '\n'.join(links)

def prev_next(active_id):
    ids = [''] + [d['id'] for d in DOCS]
    k = ids.index(active_id)
    p = f'<a class="pn prev" href="{ids[k-1] if k>0 else "index"}.html">&#8592; prev</a>' if k > 0 else '<span></span>'
    n = f'<a class="pn next" href="{ids[k+1]}.html">next &#8594;</a>' if k < len(ids)-1 else '<span></span>'
    return p + n

SHELL = '''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} — PENSIEVE Product Handbook</title>
<link rel="stylesheet" href="assets/style.css">
</head><body>
<header class="top">
  <div class="brand"><span class="logo">&#9673;</span><b>PENSIEVE</b><span class="tag">product handbook</span></div>
  <nav class="docs">{nav}</nav>
  <div class="searchbox"><input id="q" type="search" placeholder="Search this document&#8230;" autocomplete="off"><span id="qcount" class="qcount"></span></div>
  <button id="tocbtn" class="tocbtn" aria-label="Contents">&#9776;</button>
</header>
<div class="layout">
  <aside class="toc" id="toc"><div class="toctitle">Contents</div>{toc}</aside>
  <main id="main">
    <section class="hero"><div class="heronum">{num}</div>
      <h1>{full}</h1><p class="sub">{sub}</p>
      <div class="learn"><b>You will understand</b><ul>{learn}</ul></div>
      <div class="meta">Generated from <code>docs/product/{src}</code> — the source of truth. Status: 2026-11-19, after v0.13 close.</div>
    </section>
    <section id="content">{body}</section>
    <nav class="pnrow">{prevnext}</nav>
    <footer class="foot">PENSIEVE · AGPL-3.0-only · GSD-lineage (attributed) · local handbook — no external services.</footer>
  </main>
</div>
<div id="overlay" class="overlay" hidden><div class="ovbar"><span>diagram</span><button id="ovclose">&#10005; close</button></div><div id="ovbody"></div></div>
<script src="assets/mermaid.min.js"></script>
<script src="assets/app.js"></script>
</body></html>'''

def build_doc(d):
    text = open(os.path.join(SRC, d['src']), encoding='utf-8').read()
    body, heads = parse_md(text, d)
    toc = ['<ul>']
    for lvl, sl, txt in heads:
        if lvl <= 3:
            toc.append(f'<li class="l{lvl}"><a href="#{sl}">{esc(txt)}</a></li>')
    toc.append('</ul>')
    if d['id'] == '04-IMPLEMENTATION-GAP-ANALYSIS':
        legend = ('<div class="legend"><b>Classification legend</b><div>'
                  + ''.join(f'<span class="pill {k.lower()}">{v}</span>' for k, v in STATUS_LABEL.items())
                  + '</div><p>P = partially implemented · M = missing · D = different from intended (judgment noted) · NC = needs owner clarification. '
                    'Evidence for every row is in the table itself — code module, ADR, or live-verification record.</p></div>')
        body = legend + body
    if d['id'] == '06-RECOMMENDATIONS-AND-ROADMAP':
        body = body.replace('<h2 id="1-essential-blocking-or-strongly-advised-for-the-open-source-event">',
                            '<div class="lane essential"><h2 id="1-essential-blocking-or-strongly-advised-for-the-open-source-event">')
        # close lane divs before section 2 and 3
        body = body.replace('<h2 id="2-recommended-next-milestones-in-priority-order">', '</div><div class="lane recommended"><h2 id="2-recommended-next-milestones-in-priority-order">')
        body = body.replace('<h2 id="3-optional-future">', '</div><div class="lane optional"><h2 id="3-optional-future">')
        body = body.replace('<h2 id="4-technical-debt-register-curated-from-the-v013-audit-this-review">', '</div><h2 id="4-technical-debt-register-curated-from-the-v013-audit-this-review">')
    learn = ''.join(f'<li>{esc(x)}</li>' for x in d['learn'])
    page = SHELL.format(title=esc(d['full']), nav=nav(d['id']), toc=''.join(toc), num=d['num'],
                        full=esc(d['full']), sub=esc(d['sub']), learn=learn, src=d['src'],
                        body=body, prevnext=prev_next(d['id']))
    open(os.path.join(OUT, d['id'] + '.html'), 'w', encoding='utf-8').write(page)
    return len(heads)

INDEX = '''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PENSIEVE — Product &amp; Architecture Handbook</title>
<link rel="stylesheet" href="assets/style.css">
</head><body>
<header class="top"><div class="brand"><span class="logo">&#9673;</span><b>PENSIEVE</b><span class="tag">product handbook</span></div>
<nav class="docs">__NAV__</nav><div class="searchbox"></div><button id="tocbtn" class="tocbtn" style="display:none">&#9776;</button></header>
<main class="index">
  <section class="ihero">
    <h1>An engagement operating system for AI-driven penetration testing</h1>
    <p>PENSIEVE sits between a human pentester (and their AI agents) and the engagement itself. It does not replace the
    tester's runtime or tools; it adds what neither has: <b>file-based engagement state</b> that survives for weeks,
    <b>deterministic gates</b> that refuse protocol violations (unvalidated findings ship nowhere; out-of-scope traffic is
    network-blocked), <b>evidence with chain-of-custody</b>, <b>client-checklist tracking</b>, and a <b>report compiler</b>
    whose numbers come from code, never from a model's prose. It is professional equipment: it assumes the operator is
    authorized and does not police licensing.</p>
    <div class="stats">__STATS__</div>
  </section>
  <section>
    <h2>Recommended reading order</h2>
    <ol class="path">
      <li><a href="01-PRD.html"><b>01 · Product Requirements</b></a> — what it is and why each feature exists</li>
      <li><a href="02-HLD.html"><b>02 · High-Level Design</b></a> — the system shape and security architecture</li>
      <li><a href="03-LLD.html"><b>03 · Low-Level Design</b></a> — module internals, APIs, data models (expand as needed)</li>
      <li><a href="04-IMPLEMENTATION-GAP-ANALYSIS.html"><b>04 · Implementation vs Intent</b></a> — what matches your original vision, what doesn't, what's missing</li>
      <li><a href="05-ARCHITECTURE-DIAGRAMS.html"><b>05 · Diagrams</b></a> — the visual companion to 02/03</li>
      <li><a href="06-RECOMMENDATIONS-AND-ROADMAP.html"><b>06 · Recommendations</b></a> — what to build next and why</li>
    </ol>
  </section>
  <section>
    <h2>The handbook</h2>
    <div class="cards">__CARDS__</div>
  </section>
  <section>
    <h2>The system at a glance</h2>
    <figure class="diagram"><div class="dtools"><button class="dbtn">&#x2921; expand</button></div>
    <div class="mermaid">
flowchart LR
  U((Operator)) -->|"/pensieve-* commands"| C[Command layer]
  C --> W[Workflow layer] --> A[Agent layer]
  W --> S[pensieve-sdk · deterministic gates]
  A --> S
  S --> F[(Engagement file state)]
  S --> D[Docker: toolbox + squid containment] --> T((Target))
    </div></figure>
    <p class="small">Rendered locally — no external services. Generated from the six markdown sources in
    <code>docs/product/</code> (the source of truth; regenerate with <code>python3 docs/html/assets/build.py</code>).</p>
  </section>
</main>
<footer class="foot">PENSIEVE · AGPL-3.0-only · GSD-lineage (attributed, not a fork) · v0.13 · 2026-11-19</footer>
<script src="assets/mermaid.min.js"></script>
<script src="assets/app.js"></script>
</body></html>'''

def build_index():
    cards = []
    for d in DOCS:
        cards.append(f'<a class="card {d["id"][:2]}" href="{d["id"]}.html"><div class="cnum">{d["num"]}</div>'
                     f'<div class="cic">{d["icon"]}</div><h3>{esc(d["full"])}</h3><p>{esc(d["sub"])}</p>'
                     f'<ul>{"".join(f"<li>{esc(x)}</li>" for x in d["learn"][:2])}</ul></a>')
    stats = ''.join(f'<div class="stat"><b>{v}</b><span>{esc(l)}</span></div>' for v, l in STATS)
    page = INDEX.replace('__NAV__', nav('')).replace('__STATS__', stats).replace('__CARDS__', '\n'.join(cards))
    open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8').write(page)

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for d in DOCS:
        n = build_doc(d)
        print(f'{d["id"]}.html  ({n} headings)')
    build_index()
    print('index.html')
