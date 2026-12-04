# PTES Infrastructure — Checklist

Status: `-` untested · `~` in progress · `x` tested-clean · `F-NNN` finding

| ID | Test | Status | Notes |
|----|------|--------|-------|
| PTES-INT-01 | OSINT/external footprint: DNS, whois, cert transparency, ASN | - | |
| PTES-INT-02 | Service enumeration: tcp/udp top ports, version detection | - | |
| PTES-INT-03 | Default/vendor credentials on exposed services | - | |
| PTES-INT-04 | Anonymous access: FTP, SMB, NFS, SNMP v1/v2 public | - | |
| PTES-VUL-01 | Known-CVE sweep on identified versions (nuclei) | - | |
| PTES-VUL-02 | TLS: weak protocol/cipher, expired/mismatched certs | - | |
| PTES-VUL-03 | Management interfaces exposed (ssh banners, ipmi, rdp, vnc) | - | |
| PTES-EXP-01 | Validate exploitable paths (PoC, evidence, no persistence) | - | |
| PTES-EXP-02 | Privilege boundary: service user vs root/admin exposure | - | |
| PTES-POST-01 | Lateral movement potential (documented, NOT executed by default) | - | |

## Per-item guidance

- PTES-INT-02: `nmap -sV --top-ports 1000` SYN via proxy is impossible — connect scans only in lane A; SYN scans are lane-B (ADR-013), declare them.
- PTES-VUL-01: version → CVE mapping first, template match second; never fire exploit templates without plan approval.
- PTES-POST-01: default dial is no lateral movement; requires explicit scope line.
