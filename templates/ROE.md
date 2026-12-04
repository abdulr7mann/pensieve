# Rules of Engagement — {{ENGAGEMENT_ID}}

## Authorization

Testing is authorized only as recorded in SCOPE.md (Authority table). Every
agent run begins by reading this file and SCOPE.md (roe_check contract).

## Hard limits (enforced by the stack, not by goodwill)

1. Out-of-scope network traffic is refused by TWO independent layers:
   - Layer 1 (network): toolbox containers live on an isolated docker network
     with no route out; a squid egress proxy enforces an allowlist generated
     from SCOPE.md. DNS for out-of-scope names does not resolve.
   - Layer 2 (runtime): a pre_tool_call scope-guard hook refuses tool calls
     whose command text targets out-of-scope hosts, fail-closed.
2. The guard sees command text only. Redirects, CNAME chains, and
   proxy-indirection are NOT decidable at layer 2 — layer 1 sees the real
   destination and is the final word. (spike 001, residual-risk note)
3. Raw-socket scanning (nmap -sS, masscan) cannot run inside the containment
   model and is DEFERRED to a separate host lane (M2). Port/service discovery
   in this engagement uses proxied connect-based tooling only.
4. No testing outside the authorization window (SCOPE.md valid dates).
5. Data-handling: evidence stays in this engagement directory, hash-indexed;
   nothing is uploaded anywhere except the delivered report.

## Techniques

| Allowed | Not allowed |
|---------|-------------|
| {{ALLOWED}} | DoS/stress, social engineering (unless listed), physical, {{DENIED}} |

## Execution lanes (ADR-013)

| Lane | Where tools run | Containment | Used for |
|------|-----------------|-------------|----------|
| A (default) | toolbox container | pensieve-net + hook | everything, unless justified below |
| B (exception) | host/local | hook only — reduced | named tools that cannot run in-container |

Lane-B tools in this engagement (name + justification + plan approval):
_lane-B use is repeated in the report's coverage limitations_

## Human checkpoints

Scope approval (pre-recon) → plan approval (pre-testing) → report approval
(pre-delivery). Agents never skip these; they pause and ask.

## Incident / stop conditions

If testing trips client defenses or instability: stop, log in STATE.md,
contact {{EMERGENCY_CONTACT}}.
