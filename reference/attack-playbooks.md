# Attack playbooks (recon/test reference)

Ordered tool sequences with priority and tuned defaults. A playbook is the
STARTING shape of a recon or test lane — the agent adapts to what the target
returns, and cites deviations in the run log. Intensity presets live in
param-profiles.md and override the rates below.

Adapted from HexPensieve AI (MIT), Copyright (c) 2026 Muhammad Osama (0x4m4).

## web_reconnaissance

1. httpx — probe + tech-detect all in-scope web ports (`-tech-detect -status-code -title`)
2. katana — crawl depth 3, JS crawl on (`-d 3 -jc`) — endpoint + JS inventory
3. gau / waybackurls — historical URLs, subdomains included (`gau --subs`)
4. nuclei — tech-tagged, severity critical,high (param-profiles rate)
5. content discovery — ffuf OR gobuster (ONE, per tool-selection rule),
   extensions per TECH.md stack
6. arjun — parameter discovery on the interesting endpoints from 2–5

katana/gau/waybackurls/arjun are provisioned-lane tools (pip/go) if absent
from the toolbox image — `pensieve-sdk tools.check` first; never improvise
installs outside an ADR-014 provisioning window.

## api_testing

1. Inventory: OpenAPI/Swagger from recon; else build the route list from
   JS bundles + ffuf route wordlist
2. httpx — probe all routes, capture status/size baseline per account role
3. arjun / x8 — hidden parameter discovery on parameterized routes
4. nuclei — api tags, severity critical,high
5. jwt_tool — on every bearer token seen: alg confusion, weak secret, kid,
   expiry/replay (feeds API2 checklist)
6. Role-diff matrix — replay the SAME route set as each ACCOUNTS.md identity;
   diff statuses/sizes (feeds API1/API5)

## graphql lane (when /graphql or a GraphQL signal appears)

1. graphw00f — fingerprint the engine (Apollo/Graphene/Hasura/...); engine
   identity picks which attacks apply (`graphw00f -t <url>`)
2. Introspection probe via curl/httpie (`{"query":"{__schema{...}}"}`) →
   schema map into recon/API.md (types, mutations, sensitive fields) —
   introspection ENABLED is API9 material, not a finding by itself in a
   test env; judge by data exposed
3. BOLA via node/global ids — relay `node(id)` queries with cross-account
   base64 ids (API1)
4. Batching + alias abuse — 50-op batches against expensive resolvers;
   depth-limited nested queries (API4 — measure, respect intensity)
5. Field suggestion mining — mutate toward undisclosed fields (API3/API9)
6. Mutations get the same role-diff matrix treatment as REST (API5)

## Rules

- Playbook steps cite their output into recon/ or the run log with E-ids —
  a step without stored output "did not happen".
- Skip a step only with a logged reason (tool absent + no provisioning
  window, target class n/a, intensity ceiling).
- Playbooks never authorize out-of-scope adjacency targets. SCOPE.md wins.
