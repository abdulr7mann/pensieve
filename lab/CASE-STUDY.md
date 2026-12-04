# Case Study: Finding a Real Vulnerability with PENSIEVE

**Target:** OWASP Juice Shop (a public test application, run in a lab)
**Date:** October 2026
**Tool:** PENSIEVE — the open-source security-testing orchestration layer

---

## What we did

We ran a full security test on a live web application using PENSIEVE. The test followed a strict process:

1. **Scope** — we wrote down exactly what we were allowed to test
2. **Recon** — we looked at the application and found interesting endpoints
3. **Plan** — we wrote a test plan and linked it to a real security checklist (OWASP API Security)
4. **Test** — we ran the tests inside a controlled environment
5. **Report** — we wrote a report with the finding, the evidence, and how to fix it
6. **Retest** — we replayed the attack to confirm the finding was real
7. **Close** — we archived the engagement with a complete evidence trail

At every step, PENSIEVE checked that we had done the work before letting us move to the next step. This is not optional — it is enforced by the tool.

---

## What we found

**High severity finding: Sensitive data exposure**

The application had a directory (`/ftp/`) that showed a list of all files in it.
Anyone could open this page in a browser and see the files. Worse, anyone could
download the files.

The files included:

- **A password vault** (`incident-support.kdbx`) — a file that stores passwords
- **The application source code** (`app.js`) — the full code of the application
- **A compiled Python file** (`encrypt.pyc`) — code that can be reverse-engineered
- **Backup files** — old versions of files that may contain secrets

This is a serious problem. An attacker could download the password vault and
try to crack it. They could read the source code to find more vulnerabilities.
They could use the backup files to learn about the system.

**CVSS Score: 7.5 (High)**

---

## How PENSIEVE made this better

### 1. The evidence is real and can be checked

Every piece of evidence is stored with a cryptographic hash (a unique fingerprint).
The evidence is chained together — if anyone changes even one character in an
old evidence file, the chain breaks and PENSIEVE will detect it.

This means the findings in the report are not just claims. They are backed by
evidence that can be independently verified.

### 2. The process is enforced, not suggested

PENSIEVE does not let you skip steps. You cannot write a report before you have
tested. You cannot mark a finding as "done" before you have evidence. You
cannot close the engagement before the report is approved.

This is different from many other tools that trust the user to do the right
thing. PENSIEVE makes sure the right thing is the only thing you can do.

### 3. The test plan is linked to a real checklist

When we wrote the test plan, we linked it to the OWASP API Security checklist
— a real, published security standard. PENSIEVE checked that the checklist items
we cited actually exist in the standard. This prevents mistakes and ensures
the test follows a real methodology.

### 4. The retest proves the finding is real

After we wrote the report, we replayed the attack. We captured new evidence
showing the vulnerability was still there. This is not optional in PENSIEVE —
the retest is a required step before closing the engagement.

For this lab target, the vulnerability could not be fixed (it is a test
application). The retest honestly recorded this: "still reproducible." In a
real engagement, this same process would verify that a fix actually works.

---

## The evidence trail

The engagement produced a complete, verifiable evidence trail:

| Item | What it is | Can it be verified? |
|------|-----------|---------------------|
| E-eef8ac5f | The original finding evidence (the /ftp/ directory listing) | Yes — hash-chained in the ledger |
| E-f5e5b6bc | The retest replay evidence (the same attack, run again) | Yes — hash-chained in the ledger |
| F-001 | The finding record with full details | Yes — linked to evidence |
| REPORT.md | The client report | Yes — approved and verified |
| RETROSPECTIVE.md | The lessons learned | Yes — part of the close record |

Every item is stored in the engagement directory. Every item is linked.
Every link can be checked.

---

## Why this matters

Most security tools produce a report and say "trust us." PENSIEVE produces a
report and says "check the evidence."

For a client, this means:
- You can verify that the work was actually done
- You can see exactly what was found and how it was found
- You can check that the retest actually happened
- You can trust the report because the process was enforced

For a security team, this means:
- No more "I think we tested that" — the tool knows
- No more "I forgot to save the evidence" — the evidence is required
- No more "the report says we did it" — the tool enforced it

---

## About PENSIEVE

PENSIEVE is an open-source security-testing orchestration layer. It is released
under the AGPLv3 license. It is not a SaaS product. It is a tool you run
yourself, on your own infrastructure, with your own data.

PENSIEVE is the engagement operating system for security testing. It makes sure
the work is done right, every time.

---

*This case study is based on a real test run against a public test
application (OWASP Juice Shop) in a controlled lab environment. No real
client data was used. The engagement artifacts are available for inspection.*
