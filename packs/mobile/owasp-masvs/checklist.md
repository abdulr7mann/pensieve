# Mobile (MASVS + MASTG) — checklist

| ID | Category | Status | Finding |
|----|----------|--------|---------|
| STR1 | Sensitive data at rest | | |
| STR2 | Sensitive data in transit | | |
| NET1 | Network communications (cleartext / TLS) | | |
| NET2 | Certificate pinning / interception | | |
| CODE1 | Code quality and hardening | | |
| CODE2 | Hardcoded secrets / debug | | |
| AUTH1 | Authentication (local, session) | | |
| AUTH2 | Session management / lockout | | |
| INPUT1 | Input validation and injection | | |
| STR3 | Local storage and file permissions | | |

## STR1 — Sensitive data at rest

- test: decrypted app database / shared_prefs / plist on the device — dump it (adb / frida) and report any PII, tokens, or keys stored in cleartext
- test: in-memory secrets (tokens, session, auth code) — check whether they are in plaintext Java/Kotlin/Swift variables or a secure enclave
- test: backup / export path — if the app allows backup or data export, verify the exported package is encrypted

## STR2 — Sensitive data in transit

- test: cleartext transmission — mitmproxy / mitm4android; report any HTTP, cleartext WebSocket, or unencrypted RPC
- test: TLS version and cipher — verify TLS 1.2+ only; report any TLS 1.0/1.1 or weak cipher use
- test: SNI stripping / host header — verify the host header matches the certificate (no spoofing of the API origin)

## NET1 — Network communications (cleartext / TLS)

- test: cleartext flag — report if the app sets `usesCleartextTraffic=true` / `NSAllowsArbitraryLoads` without justification
- test: insecure base URL / hardcoded IP — name any hardcoded endpoint or IP in cleartext
- test: custom certificate trust — report if the app trusts a user-installed CA or an embedded self-signed cert without pinning

## NET2 — Certificate pinning / interception

- test: pinning present — verify the app pins its API host's certificate (or SPKI); report if absent (any TLS man-in-the-middle)
- test: pinning bypass — try a pinned cert swap; if the app still accepts an alternate cert, report
- test: fallback to cleartext — verify the app does not fall back to cleartext when pinning fails

## CODE1 — Code quality and hardening

- test: debug flags — report any debug menu, verbose logging, or test backdoor (e.g., a hidden admin route, a debug HTTP proxy, an `isDebug` build shipping to a release)
- test: obfuscation / R8 — verify that R8 / ProGuard is applied in the release build; report if the app is unobfuscated
- test: unsafe permissions — report any excessive permission in `AndroidManifest.xml` (e.g., `CAMERA`, `LOCATION`, `READ_CONTACTS`) that the app does not need
- test: dynamic loading — report if the app loads code from disk or the network (DEX / SO / JS) that is not code-signed

## CODE2 — Hardcoded secrets / debug

- test: hardcoded API keys / client IDs / secrets — grep the decompiled code for `AKIA`, `secret`, `token`, `password`, `client_id`, and report any
- test: hardcoded credentials / PIN — report any hardcoded user, PIN, or test account
- test: version / build info leakage — report if the app exposes build number, debug flag, or internal environment

## AUTH1 — Authentication (local, session)

- test: local auth / biometrics — report if the app does not require local auth to unlock a sensitive screen (or uses a weak local PIN)
- test: lockout / timeout — report if the app does not lock after an idle timeout or on app kill
- test: session token storage — report if the session token is stored in a world-readable file / shared prefs
- test: MFA — verify whether MFA (TOTP / push) is enforced on sensitive actions; report if optional or skippable

## AUTH2 — Session management / lockout

- test: token refresh / expiry — verify the token expires and requires re-auth; report if the token is persistent or never expires
- test: session fixation / replay — verify the session is bound to the device and cannot be replayed after app kill
- test: logout — verify logout destroys the session and clears local tokens
- test: multi-device / concurrent session — report if a single token can be used from multiple devices simultaneously without a policy

## INPUT1 — Input validation and injection

- test: injection via intent / URI — report any intent that accepts user-controlled URI, scheme, or fragment without validation
- test: SQL / command injection — if the app uses a local DB or shell, report any injection vector
- test: file path traversal — report any file read/write that accepts a user-controlled path without sanitization

## STR3 — Local storage and file permissions

- test: file permission bits — report any app data file with world-readable or world-writable permissions
- test: external storage — report if the app writes sensitive data to world-readable external storage
- test: shared storage / IPC — report any IPC (content provider, binder, ADB) that exposes sensitive state to other apps
- test: clipboard — report if sensitive data is copied to the clipboard without expiration

## Engagement learnings
