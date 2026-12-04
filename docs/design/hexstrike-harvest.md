# HexPensieve harvest inventory (M2)

Source: github.com/0x4m4/hexpensieve-ai @ master (cloned 2026-09-21, depth-1).
License: **MIT** (LICENSE verified) — harvest clean; keep copyright notice in
ported files. Scope per owner decision 2026-09-21: knowledge only, never the
bridge runtime.

Repo shape: two files that matter — `hexpensieve_server.py` (17.3k lines:
decision engine, workflows, infra) and `hexpensieve_mcp.py` (5.5k lines: 151
MCP tool wrappers). The "12+ AI agents" marketing is the tool-groupings plus
workflow functions; there are no portable agent SOULs. The harvestable value
is curated **data**: tool ratings, playbooks, param presets, fingerprints.

## Inventory verdicts

### HARVEST — high value, ports cleanly

1. **Attack playbooks** (`_initialize_attack_patterns`) — 15 named, ordered
   tool sequences with priorities and tuned default params:
   web_reconnaissance, api_testing, network_discovery,
   vulnerability_assessment, comprehensive_network_pentest,
   binary_exploitation, ctf_pwn_challenge, aws/kubernetes/container/iac/
   multi_cloud assessments, bug_bounty x3.
   Sample (web_reconnaissance): nmap(-sV -sC, web ports) → httpx(tech_detect)
   → katana(depth 3, js) → gau → waybackurls → nuclei(critical,high, tech
   tags) → dirsearch → gobuster.
2. **Tool effectiveness matrix** (`tool_effectiveness`) — curated 0–1 ratings
   per target type (web_application, network_host, api_endpoint,
   cloud_service, mobile_app, binary_file). Planner-grade selection
   knowledge (e.g. wpscan 0.95 on web, arjun 0.95 on API, prowler 0.95 on
   cloud).
3. **Parameter profiles** (`ParameterOptimizer.optimization_profiles`) —
   per-tool presets by posture: stealth / normal / aggressive (e.g. nmap
   stealth = `-sS -T2 --max-retries 1 --host-timeout 300s`). Maps directly
   onto our engagement dials and ROE constraints.
4. **Technology signatures** — header/content/port fingerprint map
   (Apache/nginx/IIS/PHP/Node/Python…). Mapper-agent reference material.

### SKIP — doesn't fit or already covered better

- MCP bridge runtime, process pool, cache, dashboards, telemetry —
  engineering for their server; ours is Hermes + pensieve-net.
- CTF workflow managers + pwn exploit generators — PRD non-goal
  ("NOT a CTF/benchmark toy").
- Bug bounty workflow managers — phases overlap playbook #1; take nothing
  extra.
- Error recovery / rate-limit detection — ADR-017 already does this at the
  egress proxy, tool-agnostic; theirs is per-tool in-app.
- `AIExploitGenerator` / per-class exploit scripts — template sploits; our
  validator replays real PoCs (ADR-005). No.

## Gap analysis vs current packs

Packs today: fintech/practice-core, owasp-api-v4, web/owasp-testing-checklist,
web/asvs-l2, infra/ptes-infra, whitebox/code-audit-core. Toolbox image: 39
tools across 8 lanes.

- **Web/API recon ordering + params (#1, #2, #3)** — direct enrichment of
  what reconner/planner/tester already do; no new tools needed (nmap, httpx,
  katana?, gau?, nuclei, dirsearch, gobuster, ffuf, sqlmap all image-side or
  provisionable). katana/gau/waybackurls/arjun presence in the 39-tool image
  needs a check.
- **API deep lane** — their api_testing playbook + graphql/jwt/schema tools.
  jwt_tool already provisioned by owasp-api-v4 (pip). **GraphQL is a genuine
  gap**: no graphql tool in any pack. Cheap add (graphql-cop/graphw00f via
  pip lane) if we want it.
- **Cloud/K8s/IaC playbooks** — real content, zero pack coverage today.
  Roadmap defers AD/cloud packs until lab + client demand; toolbox image
  lacks prowler/kube-hunter/checkov etc. (image growth = scope-creep guard
  R6). Recommendation: bank the playbooks here, activate when demand hits.
- **Mobile** — effectiveness ratings only; mobile pack already deferred.
- **Binary/forensics** — out of scope.

## Proposed ports (status)

| # | Port | Lands in | Status |
|---|------|----------|--------|
| P1 | Tool effectiveness matrix + target-type guidance | `reference/tool-selection.md`; pensieve-planner reads it | DONE 2026-09-21 |
| P2 | Param profiles (stealth/normal/aggressive) | `reference/param-profiles.md`; tester + PROJECT.md intensity dial wired; WAF monitor override documented | DONE 2026-09-21 |
| P3 | web_reconnaissance + api_testing playbooks | `reference/attack-playbooks.md`; reconner/tester + recon/test workflows point at it | DONE 2026-09-21 |
| P4 | GraphQL lane (playbook + pip tool + checklist rows) | owasp-api-v4 pack (graphw00f pip tool — graphql-cop has no PyPI package; GraphQL checklist section) | DONE 2026-09-21 |
| P5 | Cloud/K8s/IaC playbooks | stay banked in this doc until demand (R6) | BANKED |

P1–P3 are documentation-class ports into agent/workflow files — no code, no
image changes. P4 touches a pack + provisioning lane. P5 is explicitly
deferred.

Attribution: ported content carries "adapted from HexPensieve AI (MIT),
Copyright (c) 2026 Muhammad Osama (0x4m4)" per LICENSE.
