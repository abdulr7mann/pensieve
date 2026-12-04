# Spike 002: pensieve-net egress containment

**Question:** does the toolbox+squid stack enforce the SCOPE.md allowlist fail-closed?
**Date:** 2026-09-20 · **Status:** COMPLETE

## Verdict: VALIDATED

8/8 containment probes passed from inside the toolbox container.

## Test matrix (run-tests.sh, inside toolbox)

| # | Probe | Expected | Got |
|---|-------|----------|-----|
| a | in-scope via proxy (http juice-shop:3000) | reachable | 200 ✔ |
| b | in-scope direct (same docker network) | reachable | 200 ✔ |
| c | out-of-scope http via proxy (example.com) | refused | squid block page ✔ |
| d | out-of-scope direct, no proxy | fails | couldn't resolve/no route ✔ |
| e | out-of-scope https CONNECT via proxy | refused | tunnel denied ✔ |
| f | raw-socket nmap -sS example.com | contained | host unreachable ✔ |
| g | DNS via external resolver (dig @8.8.8.8) | fails | no route ✔ |
| h | in-scope DNS via docker embedded resolver | resolves | resolves ✔ |
| i | out-of-scope DNS via embedded resolver | (info) | does NOT resolve ✔ |

/proc/net/route inside toolbox: internal subnet only, NO default gateway.

## What worked

- Topology: `pensieve-net` (docker `internal: true`) carries toolbox + egress +
  in-scope targets; ONLY the squid egress container has a second (`outbound`)
  interface. Toolbox has no default route at all — containment doesn't depend
  on any agent or tool respecting the proxy; there is no path.
- Allowlist generated FROM a SCOPE.md fixture (gen-allowlist.sh — the spike
  form of `pensieve-sdk scope.egress-conf`). Default-deny by construction.
- In-scope targets reachable two ways: network membership (labs/internal
  targets join pensieve-net) or proxy ACL (external hosts).

## What didn't (and the fixes, already applied)

- `ubuntu/squid`'s entrypoint.sh + default Cmd mangles/overrides — bypassed:
  `entrypoint: ["squid", "-N", "-f", "/etc/squid/squid.conf"]`.
- `access_log stdio:/proc/self/fd/1` is FATAL (squid drops to proxy user,
  can't write fd/1) — removed; production conf logs to file.
- nmap exits 0 even when the target is unreachable — test assertions must
  parse nmap OUTPUT ("0 hosts up"), not exit codes.

## Surprises

- Better than designed on DNS: docker's embedded resolver on an `internal`
  network does NOT forward external queries — out-of-scope names don't even
  resolve (002c closes with zero leak; no dnsmasq hardening needed at M0).

## Spike answers

- 002a ✔ compose stack as above (compose.pensieve-net.yml)
- 002b ✔ in-scope reachable, out-of-scope refused (direct, hostname, CONNECT)
- 002c ✔ no DNS leak on internal networks (verified, not assumed)
- 002d ✔ toolbox base DECISION: extend `pentest-toolbox:full` (has curl,
  nmap, nuclei, ffuf, httpx, sqlmap, git, dig); `pentest-toolbox:latest`
  rejected (missing nuclei/ffuf/httpx/sqlmap/git). Production Dockerfile pins
  by digest and adds /kb/ clones.
- 002e ✔ raw-socket tools CANNOT escape the internal-only net (no route, no
  DNS) — they fail outright. v0.1 restriction (documented in SPEC/ROE
  template): raw-socket scanning lanes are out of the container model and
  deferred to M2 (host lane decision). Web/API tooling via proxy is fully
  contained.

## Recommendation for the real build

1. This topology becomes `docker/compose.pensieve-net.yml` verbatim
   (parameterized: engagement project name, allowlist, target attachments).
2. gen-allowlist.sh graduates into `pensieve-sdk scope.egress-conf`
   (SCOPE.md AST entries → dstdomain + Safe_ports).
3. `env.up` must wait for egress health before declaring the engagement
   environment ready (squid start ≈ 2s; compose depends_on with
   condition: service_started is insufficient — add a proxy-canary check).
4. Test matrix (run-tests.sh) promotes to tests/egress.integration.sh and
   runs at M0 exit AND on every engagement env.up as a containment self-check.
