# Thick-client — core checklist (traffic, binary protections, files/IPC, reversing)

| ID | Category | Status | Finding |
|----|----------|--------|---------|
| TC1 | Traffic interception and protocol analysis | | |
| TC2 | Binary protections (packing, anti-debug, anti-reverse) | | |
| TC3 | Local storage (files, IPC, shared storage) | | |
| TC4 | Authentication (local, token, keychain) | | |
| TC5 | Reverse engineering (decompiler, symbol recovery) | | |
| TC6 | Network and endpoint (C2, beaconing, outbound) | | |
| TC7 | Supply chain (code signing, integrity) | | |

## TC1 — Traffic interception and protocol analysis

- test: mitmproxy / mitm4android on the client — capture all traffic; report any cleartext or unencrypted protocol
- test: TLS version and cert — verify TLS 1.2+ and that the client validates the certificate (no skip, no custom trust)
- test: custom protocol / binary protocol — if the client uses a binary or custom protocol, capture and report if it is unauthenticated or cleartext
- test: outbound to unknown host — report any outbound connection to a host outside the known API set (C2 candidate)

## TC2 — Binary protections (packing, anti-debug, anti-reverse)

- test: packer detection — report if the binary is packed (UPX, Themida, VMProtect, etc.) and whether the packer is removable
- test: anti-debug — report if the client detects a debugger / frida / mitmproxy and degrades (e.g., stops, throws)
- test: anti-tamper / integrity check — report if the client verifies its own integrity and what happens on a tamper
- test: anti-reverse — report if the client obfuscates strings, uses a custom VM, or has a hard-to-parse control flow

## TC3 — Local storage (files, IPC, shared storage)

- test: local files / database — enumerate the client's data dir; report any cleartext PII, tokens, or keys in files or SQLite
- test: IPC — report any shared storage, content provider, or binder that exposes client state to other processes
- test: file permissions — report any client file with world-readable or world-writable permissions
- test: temp / scratch files — report if the client writes sensitive data to a world-readable temp path

## TC4 — Authentication (local, token, keychain)

- test: local auth / biometrics — report if the client does not require local auth to unlock a sensitive screen
- test: token / keychain — report if the token is stored in plaintext, or in a world-readable file, or in memory without protection
- test: MFA — verify whether MFA is enforced on sensitive actions; report if optional or skippable
- test: session persistence — report if the session survives app kill without re-auth

## TC5 — Reverse engineering (decompiler, symbol recovery)

- test: decompiler — run a decompiler (jadx / ghidra / radare2) on the client; report if the binary is unobfuscated or if symbols are recoverable
- test: symbol / string recovery — report if sensitive strings (API keys, endpoints, tokens) are recoverable from the binary
- test: dynamic vs static — verify whether the client detects dynamic analysis (frida, mitm, debugger) and how it reacts

## TC6 — Network and endpoint (C2, beaconing, outbound)

- test: C2 / beaconing — report any periodic outbound connection to an unknown host (beacon, C2)
- test: outbound policy — report if the client can reach an external host that is not in the known API set
- test: DNS / resolver — verify the client does not leak hostnames to a resolver outside the expected set
- test: local network discovery — report if the client scans the local network (Nmap-like) without scope

## TC7 — Supply chain (code signing, integrity)

- test: code signing — verify the client binary is signed and that the signature is valid and not tampered
- test: integrity verification — report if the client does not verify its own signature or integrity on startup
- test: updates — report if the client can download and run an update without signature verification

## Engagement learnings
