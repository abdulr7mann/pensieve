---
finding: {{FINDING_ID}}
validator: {{AGENT}}
verdict: pending
---
# Validation — {{FINDING_ID}}

## Claim under test

_the finding's core claim, one sentence_

## Replay (independent)

_tooling and steps the VALIDATOR used — chosen independently of the testing
agent's original method (any tool that fits; runs in the toolbox)_

- [ ] Reproduced as described
- [ ] Impact claim holds (not just the bug, the claimed effect)

## Control markers (class-conditional — enforced by `findings.status validated`)

For two CWE classes the SDK refuses the `draft -> validated` flip until the
record carries the matching control markers below (fail-closed; the refusal
names the finding, the class, and the missing control). All other CWEs need
no markers. Marker lines must start at column 0 — prose mentions don't count.

**TLS-floor findings (CWE 319 / 310 / 326 / 327)** — a silent TLS negotiation
once faked a NULL-cipher acceptance, so the replay must PROVE the protocol
was forced and name the cipher observed on that forced protocol:

```
forced-protocol: TLSv1.0 forced via openssl s_client -tls1 (no negotiation)
control-cipher: DES-CBC3-SHA observed on the forced protocol
```

**Disclosure findings (CWE 200 / 209)** — a `200 OK` with a friendly-error
body is the endemic disclosure false-positive, so a status code is never
proof. Quote the actual response BODY in a fenced block:

````
```body-quote
{"error":"Internal Server Error","exception":"java.sql.SQLException: ..."}
```
````

The block must contain at least one line with more than 10 non-space
characters — the body itself, not `HTTP 200`.

## Verdict

`validated` / `rejected` / `human-needed` — with one-paragraph justification.

## Report artifact

_if template-able: Nuclei template path in evidence/ (re-fires on vulnerable,
passes on fixed). The template is a REPORT ARTIFACT for readers — the
validation itself is the replay above (ADR-005)._

## Static-only findings (white-box lane)

_if not dynamically reproducible: independent code-path re-review record —
file:line chain, verdict `validated-static`, what would make it dynamic_
