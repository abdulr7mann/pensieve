#!/usr/bin/env python3
"""tests/lab-client.py — deterministic in-scope lab verdict target for the M3 exit.

Stdlib only. Behave like a small web app that discloses two planted flaws:
  GET /info/leak?token=SECRET   -> reflects the token (reflected-data leak)
  GET /info/version             -> discloses build version 17.2.1

The M3 'fix' is a mode switch the client honors at REQUEST time via file flag:
  if ./FIX_LEAK exists   -> /info/leak redacts the token (replay no longer reproduces)
  /info/version is NEVER fixed (left as-is) -> replay still reproduces.

Run: python3 lab-client.py <port>
"""
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

VERSION = "17.2.1"
FIX_FLAG = "./FIX_LEAK"


class H(BaseHTTPRequestHandler):
    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        if u.path == "/info/leak":
            tok = (q.get("token") or [""][0])
            if os.path.exists(FIX_FLAG):
                body = "info/leak token=[REDACTED]\n"          # fix landed
            else:
                body = f"info/leak token={tok}\n"              # reflects token (vuln)
            self._send(200, body)
        elif u.path == "/info/version":
            self._send(200, f"labclient version={VERSION}\n")  # disclosure, never fixed
        else:
            self._send(404, "not found\n")

    def _send(self, code, text):
        data = text.encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 7000
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()
