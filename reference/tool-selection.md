# Tool selection by target type (planner reference)

Curated effectiveness ratings (0–1) per target class. Use when choosing which
tools a PLAN cites — prefer high-rated tools already in the toolbox image;
a low rating means "only with a stated reason", not "never".

Adapted from HexPensieve AI (MIT), Copyright (c) 2026 Muhammad Osama (0x4m4).

## Toolbox-guaranteed toolset (the contract)

The REQUIRED list in `docker/Dockerfile.pensieve-toolbox` (the `command -v`
build gate that fails the image on drift) IS the toolset contract: every
tool on it is guaranteed present in every toolbox image, and a plan may cite
one freely. **Anything outside that list is best-effort — never assumed.**
A missing non-contract tool takes the documented degradation path, never an
improvised substitute: the reconner falls back to plain `curl` probes and
`python3` scripting, records the absence in the recon notes, and the gap is
surfaced at the next checkpoint (the skip rule in
`reference/attack-playbooks.md` — a step may be skipped only with a logged
reason). `pensieve-sdk tools.check` reports what is actually present before a
plan leans on a non-contract tool; anything more needs an ADR-014
provisioning window — never an ad-hoc install.

## web_application

| Tier | Tools |
|------|-------|
| first (≥0.9) | nuclei, wpscan, dalfox, jaeles, gobuster, ffuf, sqlmap, arjun |
| solid (0.8–0.89) | katana, feroxbuster, nikto, httpx, dirsearch, paramspider, gau, waybackurls |
| utility (<0.8) | anew, qsreplace, uro |

## api_endpoint

| Tier | Tools |
|------|-------|
| first (≥0.9) | arjun, x8, nuclei, httpx |
| solid (0.8–0.89) | paramspider, jaeles, ffuf, katana, postman-collection runs |

## network_host

| Tier | Tools |
|------|-------|
| first (≥0.9) | nmap (connect scans in-container), autorecon, masscan*, rustscan* |
| solid (0.8–0.89) | enum4linux-ng, smbmap, rpcclient, arp-scan, responder*, netexec, hydra |

\* raw-socket / LAN-broadcast tools are FORBIDDEN in the toolbox container
(ADR-015 cap_drop ALL kills NET_RAW) — use proxied connect-based equivalents
or a declared Lane B host exception (ADR-013). Never plan around this.

## cloud_service (banked — no pack until demand, R6)

prowler (0.95), scout-suite (0.92), cloudmapper (0.88), pacu (0.85);
k8s: kube-hunter, kube-bench; IaC: checkov, terrascan. Tools are NOT in the
toolbox image — activating this lane = image change + new pack, owner call.

## Rules for planners

- Cite tools the engagement's enabled packs already declare; adding a tool to
  a plan that no pack declares = justify it in the plan's preconditions.
- wordpress signal → wpscan moves to first tier; GraphQL signal → the
  owasp-api-v4 GraphQL lane governs tool choice.
- When two tools overlap (ffuf vs feroxbuster vs gobuster), pick ONE per plan
  and say why (wordlist fit, recursion need, rate control) — never run three
  content-discovery tools over the same base "for completeness".
