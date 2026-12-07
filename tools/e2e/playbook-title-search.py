"""Run Agent title search across an older revision with a disposable real Portal and two fresh synthetic profiles."""
from contextlib import contextmanager
import json
from pathlib import Path
import re
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def http(base, method, route, token=None, body=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(base + "/portal/v1" + route, method=method, headers=headers,
                                 data=None if body is None else json.dumps(body).encode())
    with opener.open(req, timeout=5) as res:
        return json.loads(res.read() or b"null")

@contextmanager
def portal(binary, data, root, name):
    home = root / ("home-" + name)
    home.mkdir()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        address = "127.0.0.1:" + str(sock.getsockname()[1])
    log = root / (name + ".log")
    env = {"PATH": "/usr/bin:/bin", "HOME": str(home), "MINI_HOME": str(home),
           "MINI_LOG_DIR": str(home / "logs"), "MINI_SHELL_ENV": "0", "MINI_KEYSTORE": "keyfile"}
    with log.open("w", encoding="utf-8") as output:
        proc = subprocess.Popen([binary, "portal", "--data", str(data), "--listen", address, "--closed"],
                                cwd=home, env=env, stdout=output, stderr=subprocess.STDOUT)
        try:
            base = "http://" + address
            for _ in range(150):
                if proc.poll() is not None:
                    raise RuntimeError(f"{name} exited before becoming healthy: {proc.returncode}")
                try:
                    http(base, "GET", "/health")
                    break
                except OSError:
                    time.sleep(.05)
            else:
                raise RuntimeError(f"{name} never became healthy")
            yield base, log
        finally:
            if proc.poll() is None:
                proc.send_signal(signal.SIGINT)
                try:
                    proc.wait(10)
                except subprocess.TimeoutExpired:
                    proc.terminate()
                    proc.wait(5)
                    raise

def register(base, name, setup=None, invite=None):
    return http(base, "POST", "/auth/register", body={
        "name": name, "email": name.lower()+"@fixture.test", "password": secrets.token_urlsafe(20),
        **({"setupCode": setup} if setup else {}), **({"inviteToken": invite} if invite else {}),
    })

import os

def verify(binary, work):
    with tempfile.TemporaryDirectory(prefix="mini-p86-search-") as path:
        root = Path(path)
        with portal(binary, root / "data", root, "fixture") as (base, log):
            setup = re.search(r"Setup code:\s*(\S+)", log.read_text()).group(1)
            lead = register(base, "Lead", setup=setup)["token"]
            org = http(base, "POST", "/orgs", lead, {"name": "Fixture team", "slug": "review-drill"})["org"]["id"]
            ws = http(base, "POST", f"/orgs/{org}/workspaces", lead, {"name": "Review"})["workspace"]["id"]
            def join(name):
                invite = http(base, "POST", f"/orgs/{org}/invites", lead,
                              {"email": name.lower()+"@fixture.test", "role": "member", "workspaceIds": [ws]})["token"]
                return register(base, name, invite=invite)
            author, teammate = join("Author"), join("Teammate")
            assert author["user"]["id"] != teammate["user"]["id"]
            project = http(base, "POST", f"/workspaces/{ws}/projects", lead, {"name": "Fixture project"})["project"]["id"]
            env = {k: os.environ[k] for k in ["PATH", "HOME", "COREPACK_HOME"] if k in os.environ}
            env.update(COREPACK_ENABLE_NETWORK="0", MINI_P83_PORTAL_BASE=base, MINI_P83_PROJECT=project,
                       MINI_P83_AUTHOR_ID=author["user"]["id"], MINI_P83_AUTHOR_TOKEN=author["token"],
                       MINI_P83_TEAMMATE_TOKEN=teammate["token"], MINI_P83_TEAMMATE_ID=teammate["user"]["id"])
            subprocess.run(["corepack", "pnpm", "--filter", "@mini-app/agent", "test", "test/playbooks-ui.test.tsx", "test/controller.test.ts", "--no-file-parallelism", "-t", "P86 real search"],
                           cwd=work, env=env, check=True, timeout=30)

if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python3 playbook-title-search.py PATH_TO_CANDIDATE_MINI ISOLATED_SOURCE")
    verify(str(Path(sys.argv[1]).resolve(strict=True)), Path(sys.argv[2]).resolve(strict=True))
