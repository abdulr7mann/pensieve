#!/usr/bin/env python3
"""PENSIEVE build-wiki — LLM‑Wiki compiler over the hacktricks corpus.

Builds an interlinked markdown knowledge base following Karpathy's LLM Wiki
pattern (see skill research/llm-wiki):
  wiki/
  ├── SCHEMA.md
  ├── index.md
  ├── log.md
  ├── raw/  -> symlink to the hacktricks corpus src (immutable Layer 1)
  └── concepts/
        ├── <category>.md                 # one page per top-level category
        └── <category>/<subcategory>.md   # one page per subtopic

Design: STRUCTURE is deterministic (category<->subcategory graph => [[wikilinks]]
are always valid); PROSE is synthesized by a local LLM (bonsai:8080 or ollama
:11434) with a deterministic fallback so the wiki is lint-clean even if the
LLM is unavailable. raw/ is a symlink so the corpus stays single-sourced and
immutable (no 307 MB duplicate).

Usage:
  python3 build-wiki.py [--categories web,network] [--all] [--out ~/wiki]
  python3 build-wiki.py --dry-run
  python3 build-wiki.py --llm off
"""
import argparse, hashlib, json, os, re, subprocess, sys, time
from datetime import date
from pathlib import Path

TODAY = date.today().isoformat()

def now():
    return date.today().isoformat()

# ---------- config ----------
DEFAULT_CORPUS = os.environ.get('HACKTRICKS_SRC',
    os.path.join(os.path.expanduser('~'), 'workspace', 'pentest',
                'reference', 'hacktricks', 'src'))
DEFAULT_WIKI = os.path.expanduser('~/wiki')

def llm_call(prompt, model_env=('BONSAI_URL','OLLAMA_URL'), max_tokens=700, timeout=120):
    """Call a local LLM. Try bonsai(:8080 OpenAI-compat /v1) then ollama(:11434
    /api/chat). Returns text or None on failure."""
    urls = []
    for name in model_env:
        urls.append(os.environ.get(name))
    urls += ['http://127.0.0.1:8080', 'http://127.0.0.1:11434']
    seen = set()
    for u in urls:
        if not u or u in seen:
            continue
        seen.add(u)
        try:
            if u.endswith(':8080'):
                r = subprocess.run(
                    ['curl','-s','-X','POST',u+'/v1/completions',
                     '-H','Content-Type: application/json',
                     '-H','Accept: text/json','-m',str(timeout),
                     '-d',json.dumps({
                        'model':'/home/abdulr7man/ai/Bonsai-demo/models/bonsai2-gguf/27B/Ternary-Bonsai-2-27B-PTQ1_0.gguf',
                        'prompt':prompt, 'max_tokens':max_tokens,'stream':False})],
                    capture_output=True, text=True, timeout=timeout+10)
                if r.returncode==0:
                    d=json.loads(r.stdout)
                    return (d['choices'][0]['text'] if 'choices' in d else '')
            else:
                r = subprocess.run(
                    ['curl','-s','-X','POST',u+'/api/chat',
                     '-H','Content-Type: application/json',
                     '-m',str(timeout),
                     '-d',json.dumps({
                        'model':'qwen3.6-35b-a3b:latest',
                        'messages':[{'role':'system','content':'You are a concise technical writer for a pentesting knowledge wiki.'},
                                   {'role':'user','content':prompt}],'stream':False})],
                    capture_output=True, text=True, timeout=timeout+10)
                if r.returncode==0:
                    d=json.loads(r.stdout)
                    return d.get('message',{}).get('content','')
        except Exception:
            continue
    return None

def slugify(s):
    s = re.sub(r'[^a-zA-Z0-9]+','-', s.strip()).strip('-').lower()
    return s or 'section'

def read_body(p, n=2000):
    try:
        with open(p,'r',encoding='utf-8',errors='replace') as f:
            return f.read()[:n]
    except:
        return ''

def rel_label(f, corpus):
    try:
        return Path(f).relative_to(corpus)
    except:
        return Path(f).name
def summarize_fallback(subtitle, files, snippets, corpus=None):
    """Deterministic summary when LLM unavailable. Lint-clean baseline."""
    lines = []
    lines.append(f'**{subtitle}.** Scope: {len(files)} technique notes in the corpus\n'
                 '(full technique content lives under `raw/`).\n\n')
    # group files by their first directory component (subcategory)
    from collections import defaultdict
    bydir = defaultdict(list)
    for f in files:
        try:
            rel = os.path.relpath(f, str(corpus))
        except:
            rel = os.path.basename(os.path.dirname(f))
        dirkey = rel.split(os.sep)[0]
        bydir[dirkey].append(os.path.basename(f))
    for d, fnames in sorted(bydir.items(), key=lambda kv: (len(kv[1]), kv[0])):
        top = fnames[:3]
        extra = f' ({len(fnames)-len(top)} more)' if len(fnames) > 3 else ''
        lines.append(f'- **{d}** — {", ".join(top)}{extra}')
    if snippets:
        # strip the training banner header so the excerpt is the real content
        txt = snippets[0]
        lines.append('\n**First note excerpt:**')
        for ln in txt.splitlines():
            if not ln.startswith('#'): lines.append(ln)
        lines.append('')
    return '\n'.join(lines)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--corpus', default=DEFAULT_CORPUS)
    ap.add_argument('--out', default=DEFAULT_WIKI)
    ap.add_argument('--categories', default=None, help='comma list of category dirs')
    ap.add_argument('--all', action='store_true')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--llm', choices=['on','off'], default='off',
                    help='on=slow LLM synthesis per page (small sets); '
                         'off=fast deterministic fallback (default, full builds)')
    ap.add_argument('--max-files', type=int, default=40)
    args=ap.parse_args()
    corpus=Path(args.corpus).expanduser().resolve()
    wiki=Path(args.out).expanduser().resolve()
    if not corpus.exists():
        print(f'ERR corpus not found: {corpus}', file=sys.stderr); return 2
    if not args.dry_run:
        wiki.mkdir(parents=True, exist_ok=True)
    # raw symlink (immutable Layer 1)
    if not args.dry_run:
        raw=wiki/'raw'
        if raw.exists() and not raw.is_symlink(): raw.rmdir()
        if not raw.exists():
            os.symlink(str(corpus), str(raw))
        elif raw.is_symlink():
            print(f'  raw/ -> {raw.readlink()} (existing)')
        else: print(f'  raw/ -> {raw.readlink()}')
    # gather categories
    cats=[]
    for d in sorted(corpus.iterdir()):
        if d.is_dir() and d.name not in {'todo','todo'} and d.is_dir():
            cats.append(d.name)
    if args.all or not args.categories:
        sel=cats
    else:
        sel=[c for c in cats if c in [x for x in args.categories.split(',') if x]]
        sel = [c for c in cats if c in [x.strip() for x in args.categories.split(',')]]
    sel=[c for c in sel if c]
    print(f'categories: {len(sel)} -> {sel[:5]}{"" if len(sel)<=5 else " …"}')
    concept_pages=[]  # (slug, title, body, tags, sources, links)
    def add_concept(slug, title, body, tags, sources, links):
        concept_pages.append(dict(slug=slug,title=title,body=body,tags=tags,sources=sources,links=links))
    # per-category pages
    for c in sel:
        cdir=corpus/c
        subs=sorted([d.name for d in cdir.iterdir() if d.is_dir() and not d.name.startswith('.')])
        files=[]
        for f in sorted(cdir.rglob('*.md')):
            files.append(str(f));
            if len(files)>=args.max_files: break
        # deterministic links: this category links to each subcategory slug
        cat_links=[f'[[{slugify(c)}]]' ]  # self
        cat_links += [f'[[{slugify(c)}-{slugify(s)}]]' for s in subs]
        # gather a few representative snippets for synthesis
        snippets=[]
        for f in files[:3]:
            snippets.append(read_body(f,1200))
        if args.llm=='on':
            prompt=('Summarize the pentesting topic "'+c+'"'
                    ' in 3-5 crisp bullet points for a knowledge wiki. '
                    'Do NOT invent details beyond the provided notes. '
                    'Only use this content:\n'+'\n'.join(snippets))
            prose=llm_call(prompt)
        else:
            prose=None
        body = (prose if prose else summarize_fallback(c, files, snippets, corpus))
        add_concept(slugify(c), c.title(), body,
                    ['pentesting','category'], [f'raw/{f.rsplit("src/",1)[-1]}' for f in files[:5]],
                    cat_links)
        for s in subs:
            sdir=cdir/s
            sfiles=[]
            for f in sorted(sdir.rglob('*.md')):
                sfiles.append(str(f))
                if len(sfiles)>=args.max_files: break
            slinks=[f'[[{slugify(c)}]]']  # up-link to parent
            # cross-link to sibling subcategories in same category (first few)
            slinks += [f'[[{slugify(c)}-{slugify(t)}]]' for t in subs if t!=s][:4]
            ssns=[read_body(f,1200) for f in sfiles[:2]]
            if args.llm=='on':
                prompt=('Summarize the pentesting topic "'+c+'/'+s+'"'
                        ' in 3-5 crisp bullet points for a knowledge wiki. '
                        'Do NOT invent details beyond the provided notes.\n'
                        'Content:\n'+'\n'.join(ssns))
                prose=llm_call(prompt)
            else:
                prose=None
            body2=prose if prose else summarize_fallback(s, sfiles, ssns, corpus)
            sslug=slugify(c)+'-'+slugify(s)
            add_concept(sslug, f'{c}/{s}', body2,
                        ['pentesting','subcategory'], [f'raw/{f.rsplit("src/",1)[-1]}' for f in sfiles[:5]],
                        slinks)
    # write pages
    if not args.dry_run:
        (wiki/'concepts').mkdir(parents=True, exist_ok=True)
        written=0
        for cp in concept_pages:
            tags=',' .join(f'- {t}' for t in cp['tags'])
            ff=wiki/'concepts'; 
            if cp['slug'].count('-') and cp['slug'].startswith(tuple(slugify(c) for c in sel)) or True:
                pass
            p=ff/(cp['slug']+'.md')
            p.parent.mkdir(parents=True, exist_ok=True)
            fm=f"""---
title: {cp['title']}
created: {now()}
updated: {now()}
type: concept
tags: [{', '.join(cp['tags'])}]
sources: [{', '.join(cp['sources'])}]
confidence: high
---
"""
            with open(p,'w',encoding='utf-8') as f:
                f.write(fm+f"\n{cp['body']}\n\n### Related\n\n")
                for l in cp['links']:
                    f.write(f'- {l}\n')
            written+=1
            print(f'  wrote {p.relative_to(wiki)}')
    # index
    if not args.dry_run:
        idx=[f'# Wiki Index\n','\n> Content catalog over the hacktricks corpus.\n'
             f'> Source corpus: `{corpus}` (raw/ symlink).\n'
             f'> Last updated: {now()} | Total concept pages: {len(concept_pages)}\n\n']
        # group by category prefix
        groups={}
        for cp in concept_pages:
            key = cp['slug'].split('-')[0] if cp['slug'].startswith(tuple(slugify(c) for c in sel)) or True else 'misc'
            groups.setdefault(key,[]).append(cp)
        for k in sorted(groups):
            idx.append(f'## {k.title() if k!="misc" else "Other"}\n\n')
            for cp in groups[k]:
                idx.append(f'- [[{cp["slug"]}] | {cp["title"]}]  (see `concepts/{cp["slug"]}.md`)\n')
        (wiki/'index.md').write_text('\n'.join(idx),encoding='utf-8')
        print(f'  wrote index.md ({len(concept_pages)} pages)')
    # schema
    if not args.dry_run:
        (wiki/'SCHEMA.md').write_text('''# Wiki Schema

## Domain
Pentesting / application & web security knowledge, compiled from the local
hacktricks corpus. Covers web exploitation, network services, reverse
engineering, methodology, hardening and tooling.

## Conventions
- One concept page per top-level corpus category and per subtopic.
- Every page has YAML frontmatter (title, created, updated, type, tags, sources).
- `[[wikilinks]]` connect a page to its parent category and sibling subtopics.
- `raw/` is a **symlink** to the corpus; it is immutable. Never edit it.
- Add every new page to `index.md`. Log every action in `log.md`.
- Prose is synthesized by a local LLM; structure (links) is deterministic.

## Frontmatter
```yaml
title: Topic
created: YYYY-MM-DD
updated: YYYY-MM-DD
type: concept
tags: [pentesting]
sources: [raw/...]
confidence: high | medium | low
---
```

## Tag Taxonomy
- pentesting
- category
- subcategory
- web
- network
- reverse
- methodology

## Update Policy
Newer corpus files supersede older pages. On contradiction, note both with
sources and set `contested: true`. Re-run `pensieve build-wiki` after corpus
changes.
''')
        print('  wrote SCHEMA.md')
    # log
    if not args.dry_run:
        log=(wiki/'log.md')
        log_entries=[]
        if log.exists():
            log_entries=log.read_text().split('\n## [')
        log_entries.append(f'## [{now()}] create | Wiki initialized\n- corpus: `{corpus}` (raw symlink)\n- pages: {len(concept_pages)}\n- categories: {len(sel)}\n')
        (wiki/'log.md').write_text('\n\n'.join(log_entries),encoding='utf-8')
        print('  wrote log.md')
    if args.dry_run:
        print(f'dry-run: would write {len(concept_pages)} concept pages into {wiki}')
    print(f'done: {len(concept_pages)} concept pages ({sum(1 for _ in concept_pages)})')
    return 0

if __name__=='__main__':
    sys.exit(main())
