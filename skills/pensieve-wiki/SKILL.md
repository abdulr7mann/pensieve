---
name: pensieve-wiki
description: "Query the interlinked pentesting knowledge wiki built from the hacktricks corpus (~/wiki) and cite raw sources."
version: 1.0.0
license: AGPL-3.0-only
platforms: [linux]
metadata:
  hermes:
    tags: [pensieve, pentest, command, knowledge]
    category: software-development
---

# /pensieve-wiki

Agent: orchestrator-core (prompts/orchestrator-core.md).

The knowledge base lives at `~/wiki` (env `WIKI_DIR` to override). It is an
interlinked markdown wiki: `index.md` → category pages → subtopic pages →
`raw/` (symlink to the hacktricks corpus, the immutable source of truth).

1. **Orient** — read `~/wiki/index.md` to see the category catalogue.
2. **Walk the graph** — `[[wikilinks]]` connect a subtopic to its parent
   category and sibling subtopics. Start at the category page, drill to the
   subtopic that names the technique, then open the linked files.
3. **Answer from the corpus** — every claim must cite a `raw/...` source. The
   `sources:` field on each page lists the backing technique notes; open them
   in `raw/` for full technique detail (the pages are summaries, not the
   techniques themselves).
4. **Rebuild** — after corpus changes, run `pensieve wiki --all` (fast,
   deterministic, lint-clean). For curated LLM synthesis of a small set:
   `pensieve wiki --categories <cat> --llm on`.
5. **Fresh questions** — if no page covers the topic, search the corpus with
   `grep -rn '<term>' ~/wiki/raw` and note the gap in `~/wiki/log.md`.

success_criteria:
  - every answer cites at least one `raw/` source
  - answer is grounded in the corpus, not invented
  - `index.md` lists the current categories
  - wiki is lint-clean (no broken `[[wikilinks]]`)
