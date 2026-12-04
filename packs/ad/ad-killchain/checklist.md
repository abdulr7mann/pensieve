# Active Directory — killchain checklist

| ID | Category | Status | Finding |
|----|----------|--------|---------|
| AD1 | Initial access (credential phishing / pass-the-hash) | | |
| AD2 | Discovery (domain, hosts, users, groups, GPO) | | |
| AD3 | Execution (lateral, scheduled tasks, WMI, PsExec) | | |
| AD4 | Persistence (GPO, scheduled task, service, registry) | | |
| AD5 | Privilege escalation (DCSync, DCSRB, token impersonation) | | |
| AD6 | Defense evasion (kerberos, signed binary, LSASS) | | |
| AD7 | Credential access (LSASS, DCSync, golden ticket) | | |
| AD8 | Lateral movement (pass-the-hash, pass-the-ticket, SMB) | | |

## AD1 — Initial access (credential phishing / pass-the-hash)

- test: valid accounts with weak or reused passwords (per PROJECT.md intensity limits, never mass brute force) → report as finding class
- test: pass-the-hash on a captured NTLM/NTLM-v1 credential (hashcat/ntlm-cred flow) against the domain — confirms whether hash-accepted logon is enabled
- test: MFA bypass vectors on admin login — phishing-resilient MFA (FIDO2) vs. push/SMS; verify no legacy non-MFA admin path

## AD2 — Discovery (domain, users, groups, GPO)

- test: domain trust, domain controller, schema, and forest enumeration (nltest / netdom / lmquery) — record every domain, trust, and forest
- test: user, group, and computer inventory via enumerate (BloodHound export or dirsrv) — save to WORK/data for the plan
- test: GPO enumeration (gpresult / gpo enumeration) — flag any GPO with admin-privileged or writable settings on a host in scope
- test: trust relationships and cross-forest delegation — name every trust in the finding if lateral is possible

## AD3 — Execution (lateral, scheduled tasks, WMI, PsExec)

- test: PsExec / smbexec / winrs lateral movement from a foothold host to an in-scope host
- test: WMI remote execution (win32 process / scheduled task) — verify WMI is reachable and can run on a target
- test: scheduled-task persistence channel: create a hidden task that fires on logon or at a fixed interval (within engagement blackout window)

## AD4 — Persistence (GPO, scheduled task, service, registry)

- test: GPO-based persistence — write a logon script or registry run key via a writable GPO
- test: scheduled-task persistence — hidden task surviving reboot; verify it fires and clears traces
- test: service persistence — install a test service that survives reboot and report whether it is logged

## AD5 — Privilege escalation (DCSync, DCSRB, token impersonation)

- test: DCSync against a domain controller — extract the KRBTGT and report if a DC is reachable and unpatched
- test: DCSRB / golden-ticket issuance from a KRBTGT or DC sync artifact
- test: token impersonation — steal a high-value process token (LSASS or a privileged service) and elevate
- test: Kerberos pre-authentication bypass (AS-REQ / ASREPT) if the account is in scope

## AD6 — Defense evasion (kerberos, signed binary, LSASS)

- test: signed-binary execution on a DC or domain-joined host (if in scope)
- test: LSASS protection bypasses (procmon, dump, protect-process) — verify whether LSASS is protected by PP and whether a bypass is possible
- test: Kerberos ticket manipulation (ticket replay, ticket forging) to confirm whether ticket binding is enforced or skipped

## AD7 — Credential access (LSASS, DCSync, golden ticket)

- test: LSASS credential extraction on a domain-joined host (in scope) — report any plaintext password, hash, or ticket
- test: DCSync against the DC to confirm the full credential store is reachable
- test: golden-ticket creation from the KRBTGT (if DCSync succeeded) — verify acceptance

## AD8 — Lateral movement (pass-the-hash, pass-the-ticket, SMB)

- test: pass-the-hash to an in-scope host via SMB
- test: pass-the-ticket to an in-scope host via SMB (Kerberos)
- test: RDP / SSH / WinRM lateral movement (where in scope) and whether MFA is enforced on the admin path

## Engagement learnings
