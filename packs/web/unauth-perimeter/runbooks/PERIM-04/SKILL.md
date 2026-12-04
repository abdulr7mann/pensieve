---
name: PERIM-04 — TLS floor (SECLEVEL=0 offers + controls)
item: PERIM-04
description: Forced-protocol TLS1.0/1.1/1.2 offers with -cipher DEFAULT@SECLEVEL=0, a control-cipher negative control first, and the 21-01 forced-protocol/control-cipher validation markers.
agents: [pensieve-tester]
pack: web/unauth-perimeter
---

## Tools

openssl, nmap

## Steps

Body-over-status: status codes lie — and so do exit codes. s_client can exit 0
while the session inside the output FAILED. The `New, <proto>, Cipher is
<suite>` line in the body of the capture is the only negotiation proof.

WHY SECLEVEL=0 (the hard-won part): OpenSSL 3 clients REFUSE weak
ciphers/protocols locally, before the server ever answers. Without
`-cipher 'DEFAULT@SECLEVEL=0'` a failed handshake means "our client declined",
not "the server declined" — the classic TLS-floor FALSE-NEGATIVE. If the
toolbox build rejects the flags outright (no TLS1/1.1 support compiled in),
record that and fall back to `nmap --script ssl-enum-ciphers`.

```sh
export TS=$(date -u +%Y%m%dT%H%M%SZ)
# if egress must traverse the HTTP engagement proxy, add:
#   -proxy <proxy-host>:<proxy-port>

# 1. CONTROL FIRST (negative control): forced modern protocol MUST negotiate.
#    If this fails, the endpoint/port is wrong or non-TLS — every "accepted"
#    weak offer below is VOID (false-positive guard). This is the
#    control-cipher leg of the 21-01 validation controls.
openssl s_client -connect "$TARGET:443" -tls1_3 </dev/null 2>/dev/null \
  | tee "perim04-control-$TS.txt" | grep -E '^(New,|Protocol\s|Cipher\s)'

# 2. THE OFFERS — forced protocol, weak suites enabled (SECLEVEL=0):
for proto in tls1 tls1_1 tls1_2; do
  echo "== forced -$proto (DEFAULT@SECLEVEL=0) ==" | tee -a "perim04-floor-$TS.txt"
  openssl s_client -connect "$TARGET:443" "-$proto" \
    -cipher 'DEFAULT@SECLEVEL=0' </dev/null 2>/dev/null \
    | grep -E '^(New,|Protocol\s|Cipher\s|SSL-Session)' | tee -a "perim04-floor-$TS.txt"
done

# 3. Fallback offer tool when the build refuses the flags:
nmap --script ssl-enum-ciphers -p 443 "$TARGET" -oN "perim04-nmap-$TS.txt"

# 4. VALIDATION MARKERS (21-01 controls) — any TLS-floor finding (CWE
#    319/310/326/327) later flipped to validated MUST carry, at column 0 in
#    findings/VALIDATION-<id>.md:
#   forced-protocol: TLSv1.0 forced via openssl s_client -tls1 (no negotiation)
#   control-cipher: <the suite observed on that forced protocol>
```

## Expected Evidence

Timestamped raw captures `perim04-control-$TS.txt` and
`perim04-floor-$TS.txt` (+ `perim04-nmap-$TS.txt` if used). WHICH LINES MATTER:
in the control, the `New, TLSv1.3, Cipher is TLS_AES_...` line (probe works);
in the floor file, each block's `New,` line — `New, TLSv1, Cipher is <weak
suite>` is the server accepting TLS1.0; a block with no `New,` line = refused
at that protocol.

## Pass/Fail

FINDING (TLS floor) if the control negotiated AND any of TLS1.0/TLS1.1
negotiates on a forced offer — cite the exact `New,` line; validation must
carry the forced-protocol:/control-cipher: markers above. PASS if the control
succeeds and TLS1.0/1.1 offers all fail while TLS1.2 negotiates.
FALSE-POSITIVE TRAPS: (a) negotiating TLS1.2 while THINKING you tested 1.0 —
read the protocol on the `New,` line, never the flag you passed; (b) the
control failing (wrong port, proxy interference) — then a "weak accept" below
is void; (c) openssl exit 0 with a failed session body — the line, not the
exit code.
