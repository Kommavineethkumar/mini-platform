"""Disposable Portal TLS/enrollment smoke for an HTTPS origin behind a reverse proxy.

Usage from a Mini checkout: python3 tools/portal-drill/tls-enrollment.py MINI NODE [--characterize-subpath|--expect-guarded-subpath|--no-public-url]
MINI is a built Mini executable; NODE must support importing the Shell's .ts file.
Uses a throwaway certificate trusted only by this test. Does not change system trust.
"""
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import secrets
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

modes = {"--characterize-subpath", "--expect-guarded-subpath", "--no-public-url"}
if len(sys.argv) not in (3, 4) or (len(sys.argv) == 4 and sys.argv[3] not in modes):
    raise SystemExit(__doc__)
binary, node = [str(Path(p).resolve(strict=True)) for p in sys.argv[1:3]]
parser = (Path(__file__).resolve().parents[2] / "ui/shell/src/pages/settings/accountsLogic.ts").as_uri()
mode = sys.argv[3] if len(sys.argv) == 4 else ""
prefix = "/team" if mode in {"--characterize-subpath", "--expect-guarded-subpath"} else ""

def opener(ctx):
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=ctx))

def call(client, base, method, route, body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(base + "/portal/v1" + route, method=method, headers=headers,
                                 data=None if body is None else json.dumps(body).encode())
    with client.open(req, timeout=5) as res:
        return json.loads(res.read() or b"null")

def replay(root):
    cert, key = root / "fixture.pem", root / "fixture.key"
    config = root / "fixture.cnf"
    config.write_text("[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=Mini TLS fixture\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:true\n")
    subprocess.run(["/usr/bin/openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-keyout", str(key), "-out", str(cert), "-config", str(config)],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]

    class Proxy(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass  # Never log fixture tokens, URLs containing them, or credentials.

        def forward(self):
            if not self.path.startswith(prefix + "/portal/"):
                self.send_error(404)
                return
            upstream = HTTPConnection("127.0.0.1", port, timeout=5)
            try:
                n = int(self.headers.get("Content-Length", "0"))
                headers = {k: self.headers[k] for k in ("Authorization", "Content-Type") if k in self.headers}
                headers.update({"X-Forwarded-Proto": "https", "X-Forwarded-Host": self.headers["Host"]})
                upstream.request(self.command, self.path[len(prefix):], body=self.rfile.read(n) if n else None, headers=headers)
                res = upstream.getresponse()
                body = res.read()
                self.send_response(res.status)
                self.send_header("Content-Type", res.getheader("Content-Type") or "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            finally:
                upstream.close()

        do_GET = do_POST = forward

    with ThreadingHTTPServer(("127.0.0.1", 0), Proxy) as proxy, (root / "portal.log").open("w+") as log:
        front = f"https://127.0.0.1:{proxy.server_port}{prefix}"
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert, key)
        proxy.socket = tls.wrap_socket(proxy.socket, server_side=True)
        thread = threading.Thread(target=proxy.serve_forever, daemon=True)
        thread.start()
        backend = f"http://127.0.0.1:{port}"
        env = {"PATH": "/usr/bin:/bin", "HOME": str(root), "MINI_HOME": str(root),
               "MINI_LOG_DIR": str(root / "logs"), "MINI_SHELL_ENV": "0", "MINI_KEYSTORE": "keyfile"}
        flags = [] if mode == "--no-public-url" else ["--public-url", front + "/"]
        proc = subprocess.Popen([binary, "portal", "--data", str(root / "data"), "--listen", backend[7:], "--closed", *flags],
                                cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            trusted = opener(ssl.create_default_context(cafile=str(cert)))
            log_path = root / "portal.log"
            for _ in range(100):
                if proc.poll() is not None:
                    raise RuntimeError("Portal exited before becoming healthy")
                content = log_path.read_text()
                m = re.search(r"Setup code:\s*(\S+)", content)
                if m and "Mini portal running" in content:
                    break
                time.sleep(.05)
            else:
                raise RuntimeError("Portal did not become ready")
            assert call(trusted, front, "GET", "/health")["ok"] is True
            try:
                call(opener(ssl.create_default_context()), front, "GET", "/health")
            except urllib.error.URLError as e:
                assert isinstance(e.reason, ssl.SSLCertVerificationError)
            else:
                raise AssertionError("TLS unexpectedly trusted a disposable certificate without the fixture trust root")
            print("PASS HTTPS: trusted fixture works; default trust refuses it", flush=True)

            op_body = {"name": "Operator", "email": "operator@fixture.test", "password": secrets.token_urlsafe(24)}
            try:
                call(trusted, front, "POST", "/auth/register", op_body)
            except urllib.error.HTTPError as e:
                assert e.code == 403
            else:
                raise AssertionError("First operator registered without the setup code")
            op = call(trusted, front, "POST", "/auth/register", {**op_body, "setupCode": m.group(1)})
            assert op["user"]["isOperator"]
            tok = op["token"]
            org = call(trusted, front, "POST", "/orgs", {"name": "Fixture team", "slug": "tls-fixture"}, tok)["org"]["id"]
            wid = call(trusted, front, "POST", f"/orgs/{org}/workspaces", {"name": "Review"}, tok)["workspace"]["id"]
            email = "teammate@fixture.test"
            inv = call(trusted, front, "POST", f"/orgs/{org}/invites", {"email": email, "role": "member", "workspaceIds": [wid]}, tok)
            token_only = mode in {"--expect-guarded-subpath", "--no-public-url"}
            if token_only:
                assert inv["url"] is None and bool(inv["token"]), "expected an invite code without a misleading link"
                warning = "Invite links are disabled:" in log_path.read_text()
                assert warning == (mode == "--expect-guarded-subpath"), "warning must distinguish invalid from unset"
                print("PASS token-only invite; startup warning appears only for the invalid configured address", flush=True)
            else:
                assert inv["url"] == front + "/invite/" + inv["token"]
                assert "Invite links are disabled:" not in log_path.read_text()
                print("PASS operator registration and real invite use the configured HTTPS address, not the internal listener", flush=True)

            # Exercise the actual Shell form parser. Never pass the invite or password in argv or print them.
            js = f'''import {{ connectBody, validateConnect }} from {json.dumps(parser)};
import {{ readFileSync }} from "node:fs";
const f = JSON.parse(readFileSync(0, "utf8"));
if (Object.keys(validateConnect(f)).length) process.exit(2);
process.stdout.write(JSON.stringify(connectBody(f)));
'''
            form = {"mode": "invite", "portal": front if token_only else "", "email": email, "name": "Teammate",
                    "password": secrets.token_urlsafe(24), "invite": inv["token"] if token_only else inv["url"]}
            args = subprocess.run([node, "--disable-warning=ExperimentalWarning", "--input-type=module", "-e", js],
                                  input=json.dumps(form), text=True, capture_output=True, check=True)
            payload = json.loads(args.stdout)
            assert payload["inviteToken"] == inv["token"]
            if mode == "--characterize-subpath":
                assert payload["portalUrl"] == front[:-len(prefix)]
                try:
                    call(trusted, payload["portalUrl"], "GET", "/health")
                except urllib.error.HTTPError as e:
                    assert e.code == 404
                else:
                    raise AssertionError("Expected the origin-only client to miss the prefixed route")
                print("OBSERVED unsupported prefixed deployment: Portal generates the invite, Shell keeps only the origin, and its API route returns 404", flush=True)
                return
            client_address = payload.pop("portalUrl")
            if mode == "--expect-guarded-subpath":
                # The code itself is still usable on the service, e.g. after the operator fixes the proxy.
                # Do not claim the standard Mini UI can join a path-only proxy even with a code.
                assert client_address == front[:-len(prefix)]
            else:
                assert client_address == front
            member = call(trusted, front, "POST", "/auth/register", payload)
            assert member["user"]["id"] != op["user"]["id"]
            who = call(trusted, front, "GET", "/me", token=member["token"])
            team = next(o for o in who["orgs"] if o["id"] == org)
            assert team["role"] == "member" and [w["id"] for w in team["workspaces"]] == [wid]
            assert call(trusted, front, "GET", f"/workspaces/{wid}/board", token=member["token"])["tasks"] == []
            if mode == "--expect-guarded-subpath":
                print("PASS existing service still accepts the raw invite code via its API; the invalid deployment remains online", flush=True)
            else:
                print("PASS Shell parsed origin/token; new teammate enrolled into the intended workspace and opened its board", flush=True)
        finally:
            if proc.poll() is None:
                proc.send_signal(signal.SIGINT)
                proc.wait(10)
            proxy.shutdown()
            thread.join(5)

with tempfile.TemporaryDirectory(prefix="mini-tls-enrollment-") as root:
    replay(Path(root))
