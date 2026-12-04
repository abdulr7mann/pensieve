# OWASP Testing Checklist — web engagements

| WSTG ID | Test | Status | Notes |
|---------|------|--------|-------|
| WSTG-INFO-02 | Fingerprint Web Server | | |
| WSTG-INFO-05 | Review Webpage Content for Information Leakage | | |
| WSTG-CONF-02 | Test Application Platform Configuration | | |
| WSTG-CONF-05 | Enumerate Infrastructure and Application Admin Interfaces | | |
| WSTG-CONF-06 | Test HTTP Methods | | |
| WSTG-CONF-08 | Test RIA Cross Domain Policy | | |
| WSTG-CONF-11 | Test Cloud Storage | | |
| WSTG-ATHN-02 | Testing for Default Credentials | | |
| WSTG-ATHN-03 | Testing for Weak Lock Out Mechanism | | |
| WSTG-ATHN-04 | Testing for Bypassing Authentication Schema | | |
| WSTG-ATHN-06 | Testing for Browser Cache Weaknesses | | |
| WSTG-ATHN-09 | Testing for Weak Password Change or Reset Functionalities | | |
| WSTG-ATHZ-02 | Testing for Bypassing Authorization Schema | | |
| WSTG-ATHZ-03 | Testing for Privilege Escalation | | |
| WSTG-ATHZ-04 | Testing for Insecure Direct Object References | | |
| WSTG-SESS-01 | Testing for Session Management Schema | | |
| WSTG-SESS-02 | Testing for Cookies Attributes | | |
| WSTG-SESS-04 | Testing for Exposed Session Variables | | |
| WSTG-SESS-05 | Testing for Cross Site Request Forgery | | |
| WSTG-INPV-01 | Testing for Reflected Cross Site Scripting | | |
| WSTG-INPV-02 | Testing for Stored Cross Site Scripting | | |
| WSTG-INPV-05 | Testing for SQL Injection | | |
| WSTG-INPV-11 | Testing for Code Injection | | |
| WSTG-INPV-12 | Testing for Command Injection | | |
| WSTG-INPV-15 | Testing for HTTP Splitting Smuggling | | |
| WSTG-INPV-17 | Testing for Host Header Injection | | |
| WSTG-ERRH-01 | Testing for Improper Error Handling | | |
| WSTG-BUSL-01 | Test Business Logic Data Validation | | |
| WSTG-BUSL-05 | Test Number of Times a Function Can Be Used Limits | | |
| WSTG-CLNT-03 | Testing for HTML Injection | | |
| WSTG-CLNT-05 | Testing for CSS Injection | | |
| WSTG-CLNT-09 | Testing for Clickjacking | | |

## WSTG-ATHZ-04 — Testing for Insecure Direct Object References

- test: two same-role accounts (ACCOUNTS.md matrix) — swap object ids in URL, body, headers
- test: cross-tenant victim from the matrix
- test: GUID/sequential/composite reference patterns

## WSTG-INPV-05 — Testing for SQL Injection

- test: error/boolean/time-based on every parameter — sqlmap --batch --risk=1 --level=1 first, escalate only with finding evidence
- test: second-order sinks (stored values rendered elsewhere)

## WSTG-BUSL-01 — Test Business Logic Data Validation

- test: tamper price/quantity/role/state fields end-to-end
- test: skip/reorder multi-step flow steps; replay completed flows
