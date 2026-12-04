# Tool parameter profiles by engagement intensity (tester reference)

PROJECT.md `Max test intensity` selects a profile. The profile is a HARD
ceiling on tool aggression — exceeding it is an ROE breach, not a judgment
call. Adapted from HexPensieve AI (MIT), Copyright (c) 2026 Muhammad Osama
(0x4m4); adjusted for PENSIEVE's in-container, proxied execution (ADR-013/015).

## Intensity → profile

| PROJECT.md intensity | Profile | Meaning |
|---|---|---|
| low / stealth / production-fragile | STEALTH | slow, minimal footprint, business-hours pacing |
| normal (default when unstated) | NORMAL | standard engagement tempo |
| high / aggressive / lab | AGGRESSIVE | speed over subtlety, still no DoS |

## Presets

### nmap (connect scans only — -sS needs NET_RAW, dead in-container)
- STEALTH: `-sT -T2 --max-retries 1 --host-timeout 300s`, top-100 ports
- NORMAL: `-sT -sV -T3 --top-ports 1000`
- AGGRESSIVE: `-sT -sV -sC -T4 -p-` (full range only when the plan says so)

### ffuf / gobuster / dirsearch (content discovery)
- STEALTH: `-t 5 -p 0.5` (5 threads, 500ms delay), small curated wordlist
- NORMAL: `-t 20`, seclist medium (`directory-list-2.3-medium`)
- AGGRESSIVE: `-t 50`, big wordlist; still stop on WAF alert (ADR-017)

### nuclei
- STEALTH: `-rl 10 -c 5 -severity critical,high`
- NORMAL: `-rl 50 -c 25 -severity critical,high,medium`
- AGGRESSIVE: `-rl 150 -c 50`, broader tag set per plan

### sqlmap
- STEALTH: `--delay=1 --threads=1 --level=1 --risk=1 --technique=BEUST` minus T
- NORMAL: `--level=2 --risk=1 --threads=4`
- AGGRESSIVE: `--level=3 --risk=2 --threads=8` (never `--risk=3` without
  human sign-off — write-heavy tests)

### hydra (only when the plan authorizes password testing)
- STEALTH: `-t 1 -W 5`, ≤200 attempts/account, note in run log
- NORMAL: `-t 4 -W 2`
- AGGRESSIVE: `-t 16` — and re-read the ROE's account-lockout clause first

## Interaction with the WAF monitor

An ADR-017 alert OVERRIDES the profile: any `rate_limited` → drop one
profile level for that lane; `waf_blocking` → pause the lane (workflow test
step 2b). Profiles never argue with the monitor.
