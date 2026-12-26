"""A sign-in service beside the test server (`fake_mcp_server.py --http PORT --sign-in`): it registers apps, shows a page to say yes
on, gives keys that end and renew once, and takes them back. It checks what an app must do, so a wrong step is refused as a
strict service would. Everything is made up here; it knows nobody and nothing real.

GET /control?NAME=VALUE changes how it behaves, GET /seen tells what it was asked:
  yes=1       say yes without showing the page          iss=TEXT     who it says it is in its answer (empty: not at all)
  lasts=N     how many seconds a key works              forget=1     no key works any more, the lasting ones do
  strangers=1 it has forgotten every app that registered
  end=1       no key works any more, lasting ones too   register=0   apps cannot register themselves
  open=1      anybody may connect and look, a tool needs the key
  local=1     knows this computer as `localhost` only   more=1       the tool `write` wants the access `write` too
"""
import base64, hashlib, html, json, secrets, time
from urllib.parse import parse_qs, urlencode, urlsplit

class SignIn:
    def __init__(self, origin):
        self.origin = origin
        self.set = {"yes": "", "iss": origin, "lasts": "3600", "register": "1", "local": "", "open": "", "more": ""}
        self.apps, self.codes, self.keys, self.lasting, self.seen = {"by-hand": {"client_id": "by-hand", "redirect_uris": None, "secret": "hush-hush"}}, {}, {}, {}, []

    def challenge(self, scope, error=None):
        parts = ['resource_metadata="%s/.well-known/oauth-protected-resource/mcp"' % self.origin, 'scope="%s"' % scope]
        return "Bearer " + ", ".join(([f'error="{error}"'] if error else []) + parts)

    def allows(self, authorization, method, params):
        """None when the request may go on, else (status, challenge)."""
        if self.set["open"] and method != "tools/call":
            return None
        key = self.keys.get((authorization or "").removeprefix("Bearer "))
        if not key or key["ends"] < time.time():
            return 401, self.challenge("read")
        if self.set["more"] and method == "tools/call" and params.get("name") == "write" and "write" not in key["scope"].split():
            return 403, self.challenge("write", "insufficient_scope")
        return None

    def give(self, app, scope, resource):
        key, last = "key-" + secrets.token_hex(12), "last-" + secrets.token_hex(12)
        self.keys[key] = {"scope": scope, "ends": time.time() + float(self.set["lasts"]), "app": app}
        self.lasting[last] = {"scope": scope, "app": app, "resource": resource}
        return 200, {"access_token": key, "token_type": "Bearer", "expires_in": int(float(self.set["lasts"])), "refresh_token": last, "scope": scope}

    def get(self, target):
        """(status, content type, body, location) for a page, or None."""
        u = urlsplit(target)
        q = {k: v[0] for k, v in parse_qs(u.query, keep_blank_values=True).items()}
        def js(v):
            return 200, "application/json", json.dumps(v), None
        if u.path == "/control":
            if q.pop("forget", None) or "end" in q:
                self.keys.clear()
            if q.pop("strangers", None):
                self.apps = {"by-hand": self.apps["by-hand"]}
            if q.pop("end", None):
                self.lasting.clear()
            self.set.update(q)
            return js(self.set)
        if u.path == "/seen":
            return js({"asked": self.seen, "keys": len(self.keys), "lasting": len(self.lasting)})
        if u.path == "/.well-known/oauth-protected-resource/mcp":
            return js({"resource": self.origin + "/mcp", "authorization_servers": [self.origin], "scopes_supported": ["read", "write"]})
        if u.path == "/.well-known/oauth-authorization-server":
            about = {"issuer": self.origin, "authorization_endpoint": self.origin + "/authorize", "token_endpoint": self.origin + "/token", "revocation_endpoint": self.origin + "/revoke",
                     "code_challenge_methods_supported": ["S256"], "scopes_supported": ["read", "write", "offline_access"], "response_types_supported": ["code"],
                     "token_endpoint_auth_methods_supported": ["none", "client_secret_post"], "authorization_response_iss_parameter_supported": bool(self.set["iss"])}
            if self.set["register"] == "1":
                about["registration_endpoint"] = self.origin + "/register"
            return js(about)
        if u.path in ("/authorize", "/yes", "/no"):
            self.seen.append(["page", q]) if u.path == "/authorize" else None
            app = self.apps.get(q.get("client_id"))
            back = q.get("redirect_uri", "")
            if not app or (app["redirect_uris"] is not None and back not in app["redirect_uris"]) or q.get("code_challenge_method") != "S256" or q.get("resource") != self.origin + "/mcp" or not q.get("state"):
                return 400, "text/html", "<h1>This request is not right</h1>", None
            if u.path == "/authorize" and not self.set["yes"]:
                wants = "".join("<li>%s</li>" % html.escape(s) for s in q.get("scope", "").split())
                rest = html.escape(u.query)
                return 200, "text/html", f"<!doctype html><title>Test service</title><style>body{{font:16px system-ui;max-width:30em;margin:15vh auto}}a{{padding:.6em 1.2em;border:1px solid;border-radius:8px;margin-right:1em}}</style><h1>Mini wants to use Test service</h1><p>It asks for:</p><ul>{wants}</ul><p><a href='/yes?{rest}'>Allow</a><a href='/no?{rest}'>Do not allow</a></p>", None
            out = {"state": q["state"]}
            if self.set["iss"]:
                out["iss"] = self.set["iss"]
            if u.path == "/no":
                out["error"] = "access_denied"
            else:
                out["code"] = secrets.token_hex(8)
                self.codes[out["code"]] = q
            return 302, "text/html", "", back + "?" + urlencode(out)
        return None

    def post(self, path, raw, authorization):
        """(status, body) for a form or a registration, or None."""
        if path == "/register":
            a = json.loads(raw)
            self.seen.append(["register", a])
            if a.get("application_type") != "native" or not all(r.startswith(("http://127.0.0.1:", "http://localhost:")) for r in a["redirect_uris"]):
                return 400, {"error": "invalid_client_metadata"}
            if self.set["local"] and not all(r.startswith("http://localhost:") for r in a["redirect_uris"]):
                return 400, {"error": "invalid_redirect_uri"}
            a["client_id"] = "app-" + secrets.token_hex(4)
            self.apps[a["client_id"]] = {**a, "secret": None}
            return 201, a
        if path not in ("/token", "/revoke"):
            return None
        q = {k: v[0] for k, v in parse_qs(raw).items()}
        self.seen.append([path[1:], {k: v for k, v in q.items() if k in ("grant_type", "token_type_hint", "client_id", "resource")}])
        app = self.apps.get(q.get("client_id"))
        if not app or app["secret"] != q.get("client_secret"):
            return 401, {"error": "invalid_client"}
        if path == "/revoke":
            self.lasting.pop(q.get("token"), None)
            self.keys.pop(q.get("token"), None)
            return 200, {}
        if q.get("resource") != self.origin + "/mcp":
            return 400, {"error": "invalid_target"}
        if q.get("grant_type") == "refresh_token":
            was = self.lasting.pop(q.get("refresh_token"), None)  # works once
            return self.give(was["app"], was["scope"], was["resource"]) if was and was["app"] == q["client_id"] else (400, {"error": "invalid_grant"})
        was = self.codes.pop(q.get("code"), None)
        proof = base64.urlsafe_b64encode(hashlib.sha256(q.get("code_verifier", "").encode()).digest()).decode().rstrip("=")
        if not was or was["client_id"] != q["client_id"] or was["redirect_uri"] != q.get("redirect_uri") or was["code_challenge"] != proof:
            return 400, {"error": "invalid_grant"}
        return self.give(q["client_id"], " ".join(s for s in was.get("scope", "read").split() if s != "offline_access"), q["resource"])
