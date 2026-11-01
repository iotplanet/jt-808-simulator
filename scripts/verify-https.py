#!/usr/bin/env python3
"""Checks an owned deployment through HTTPS. Never connects to an external 808 service."""
import http.cookiejar
import json
import pathlib
import ssl
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
ORIGIN = "https://localhost:3443"
cookies = http.cookiejar.CookieJar()
client = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl._create_unverified_context()), urllib.request.HTTPCookieProcessor(cookies), urllib.request.ProxyHandler({}))

def request(path, value=None):
    data = json.dumps(value).encode() if value is not None else None
    return client.open(urllib.request.Request(ORIGIN + path, data=data, headers={"Origin": ORIGIN, "Content-Type": "application/json"}), timeout=10)

assert request("/").status == 200
try:
    request("/api/v1/snapshot")
    raise AssertionError("unauthenticated snapshot accepted")
except urllib.error.HTTPError as error:
    assert error.code == 401
login = request("/api/v1/session", {"password": "https-deployment-fixture"})
assert login.status == 200
cookie = login.headers["Set-Cookie"]
assert "Secure" in cookie and "HttpOnly" in cookie and "SameSite=Strict" in cookie
capabilities = json.load(request("/api/v1/capabilities"))
assert capabilities["executionLocation"] == "web-server"
assert capabilities["reference"]["enabled"] is False
snapshot = json.load(request("/api/v1/snapshot"))
with request("/api/v1/events?cursor=") as stream:
    assert stream.headers["Content-Type"].startswith("text/event-stream")
    assert stream.readline().strip(), "expected an immediate SSE/keepalive line through nginx"
evidence = {"origin": ORIGIN, "tls": "one-day local self-signed fixture certificate", "client": "Python HTTPS client with fixture-only certificate bypass", "static": "passed", "unauthenticated": "401", "cookieFlags": ["Secure", "HttpOnly", "SameSite=Strict"], "capabilities": capabilities, "sse": "received through nginx", "physicalRemoteComputer": "not executed"}
(ROOT / "artifacts/https").mkdir(parents=True, exist_ok=True)
(ROOT / "artifacts/https/summary.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n")
print("HTTPS login, protected API, cookie flags and SSE through nginx passed")
