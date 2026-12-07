"""Replay a real Portal upgrade and documented restore against synthetic loopback data.
Usage: python3 tools/portal-drill/release-pair.py OLD_BIN NEW_BIN
Optional --host TEST_MINI SHA256 --browser-sha256 SHA256 adds two persisted Mini profiles.
TEST_MINI must be a provider-disabled test binary that bundles Browser.
All hosts are headless. Input binaries are not modified.
"""
import argparse
from contextlib import ExitStack, contextmanager
import hashlib
import json
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import subprocess
import tempfile
import time
import urllib.request

from backup import backup
from modes import migrations

opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def http(base, method, route, token=None, body=None, *, prefix="/portal/v1"):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(base + prefix + route, method=method, headers=headers,
                                 data=None if body is None else json.dumps(body).encode())
    with opener.open(req, timeout=5) as res:
        return json.loads(res.read() or b"null")

@contextmanager
def portal(binary, data, root, name, *, address=None):
    home = root / ("home-" + name)
    home.mkdir()
    if address is None:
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

def register(base, name, setup=None, invite=None, *, password=None):
    return http(base, "POST", "/auth/register", body={
        "name": name, "email": name.lower()+"@fixture.test", "password": password or secrets.token_urlsafe(20),
        **({"setupCode": setup} if setup else {}), **({"inviteToken": invite} if invite else {}),
    })

def no_setup(log):
    assert "Setup code:" not in log.read_text(), "Portal emitted a new setup code on existing data"

def read_sha(p):
    sha = hashlib.sha256()
    with open(p, "rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(block)
    return sha.hexdigest()

@contextmanager
def mini_profile(binary, home):
    profile = home / "profile"
    profile.mkdir(parents=True, exist_ok=True)
    env = {"PATH": "/usr/bin:/bin", "HOME": str(home), "MINI_HOME": str(home),
           "MINI_LOG_DIR": str(home / "logs"), "MINI_SHELL_ENV": "0", "MINI_KEYSTORE": "keyfile"}
    with subprocess.Popen([binary, "serve", "--port", "0", "--profile", str(profile)], cwd=home,
                          env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as proc:
        try:
            for _ in range(150):
                assert proc.poll() is None, "Headless Mini quit before becoming ready"
                try:
                    runtime = json.loads((profile / "runtime.json").read_text())
                    if runtime["pid"] == proc.pid and runtime["port"] > 0:
                        break
                except (OSError, ValueError):
                    pass
                time.sleep(.05)
            else:
                raise AssertionError("Headless Mini did not become ready")
            def shell(method, path, body=None, *, token=runtime["shellToken"]):
                return http(f"http://127.0.0.1:{runtime['port']}", method, path, token, body, prefix="/api/v1")
            yield shell, proc.pid
        finally:
            if proc.poll() is None:
                proc.send_signal(signal.SIGTERM)
                try:
                    proc.wait(10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(5)
                    raise
            assert proc.returncode == 0, "Headless Mini did not quit cleanly"


def installed_browser(shell, digest, account):
    app = shell("GET", "/apps/dev.mini.browser")
    assert app["enabled"] and app["firstParty"] and app["sha256"] == digest
    token = shell("POST", "/apps/dev.mini.browser/token", {})["token"]
    def through(method, path, body=None):
        return shell(method, path, body, token=token)
    def portal_call(method, path, body=None):
        return through(method, f"/portal/{account}{path}", body)
    return portal_call, through


def profile_pair(stack, host_binary, root):
    return [stack.enter_context(mini_profile(host_binary, root / f"mini-{name}")) for name in ("writer", "reader")]


def drill(old, new, host_binary=None, browser_digest=None):
    assert read_sha(old) != read_sha(new), "same binary is a restart, not an upgrade"
    print("Old executable SHA-256:", read_sha(old))
    print("New executable SHA-256:", read_sha(new))
    with tempfile.TemporaryDirectory(prefix="mini-release-pair-") as path:
        root = Path(path)
        data = root / "data"
        with portal(old, data, root, "old") as (base, log):
            setup = re.search(r"Setup code:\s*(\S+)", log.read_text()).group(1)
            op = register(base, "Operator", setup=setup)
            assert op["user"]["isOperator"]
            op_token = op["token"]
            org = http(base, "POST", "/orgs", op_token, {"name": "Fixture team", "slug": "release-pair"})["org"]["id"]
            ws = http(base, "POST", f"/orgs/{org}/workspaces", op_token, {"name": "Review"})["workspace"]["id"]
            def invite(name):
                return http(base, "POST", f"/orgs/{org}/invites", op_token,
                            {"email": name.lower()+"@fixture.test", "role": "member", "workspaceIds": [ws]})["token"]
            address = base.removeprefix("http://")
            passwords = [secrets.token_urlsafe(20), secrets.token_urlsafe(20)]
            writer = register(base, "Writer", invite=invite("Writer"), password=passwords[0])
            reader = register(base, "Reader", invite=invite("Reader"), password=passwords[1])
            assert writer["user"]["id"] != reader["user"]["id"]
            writer_token, reader_token = writer["token"], reader["token"]
            title = "Review fixture notes"
            board_path = f"/workspaces/{ws}/board"
            task = http(base, "POST", f"/workspaces/{ws}/tasks", writer_token, {"title": title})["task"]["id"]
            http(base, "POST", f"/tasks/{task}/move", writer_token, {"column": "review"})

            def verify_task(board, expected):
                matching = [x for x in board["tasks"] if x["id"] == task]
                assert [(x["title"], x["column"]) for x in matching] == [(expected, "review")]

            def task_view(base, token, expected):
                verify_task(http(base, "GET", board_path, token), expected)

            def task_audit(base):
                audit = []
                for action in ("task.create", "task.move", "task.update"):
                    rows = http(base, "GET", f"/orgs/{org}/audit?action={action}", op_token)["audit"]
                    audit.extend((x["action"], x.get("actorId") or (x.get("actor") or {}).get("id")) for x in rows if x.get("targetId") == task)
                return sorted(audit)

            task_view(base, reader_token, title)
            member_before = sorted((m["email"], m["role"]) for m in http(base, "GET", f"/orgs/{org}/members", op_token)["members"])
            audit_before = task_audit(base)
            assert [a for a, _ in audit_before] == ["task.create", "task.move"]
            contexts, pids = [], []
            key = "release-pair.private"
            private = {"text": "Synthetic private note " + secrets.token_hex(8)}
            if host_binary:
                with ExitStack() as stack:
                    for ((shell, pid), person, password) in zip(profile_pair(stack, host_binary, root),
                                                              (writer, reader), passwords):
                        account = shell("POST", "/accounts", {"portalUrl": base, "email": person["user"]["email"],
                                                             "password": password})["id"]
                        binding = {"account": account, "org": org, "workspace": f"{account}/{ws}"}
                        shell("PUT", "/contexts/active", binding)
                        installed = shell("POST", "/apps/install", {
                            "source": {"kind": "catalog", "from": "local", "packageId": "dev.mini.browser"},
                            "trustFirstParty": True,
                        })
                        if installed["status"] == "review":
                            review = installed["review"]
                            shell("POST", "/apps/install/confirm", {"reviewId": review["id"], "grants": [
                                cap["id"] for cap in review["capabilities"]
                                if not cap["autoGranted"] and cap["id"] in ("storage.kv", "portal.api")
                            ]})
                        call, storage = installed_browser(shell, browser_digest, account)
                        assert call("GET", "/me")["user"]["id"] == person["user"]["id"]
                        verify_task(call("GET", board_path), title)
                        if person is writer:
                            storage("POST", "/cap/storage.kv/setGuarded", {
                                "key": key, "value": private, "expectedWorkspace": binding["workspace"],
                            })
                        contexts.append(binding)
                        pids.append(pid)
                print("PASS both Mini profiles opened the exact task before upgrade; writer saved a private app note")
        def reopen_profiles(stack, previous_pids, expected_title):
            reopened = profile_pair(stack, host_binary, root)
            sessions = []
            for (shell, pid), old_pid, binding, person in zip(reopened, previous_pids, contexts, (writer, reader)):
                assert pid != old_pid, "Expected the profile to reopen in a new process"
                assert shell("GET", "/contexts")["active"] == binding
                call, storage = installed_browser(shell, browser_digest, binding["account"])
                assert call("GET", "/me")["user"]["id"] == person["user"]["id"]
                board = call("GET", board_path)
                verify_task(board, expected_title)
                assert private["text"] not in json.dumps(board)
                value = storage("POST", "/cap/storage.kv/getGuarded", {
                    "key": key, "expectedWorkspace": binding["workspace"],
                }).get("value")
                assert value == (private if person is writer else None)
                sessions.append(call)
            assert len(sessions) == 2, "Both profiles must reopen"
            return sessions, [pid for _, pid in reopened]

        print("PASS old Portal: two teammate sessions, one task in review, and its create/move audit")
        before = migrations(data / "portal.db")
        saved = root / "pre-upgrade"
        backup(data, saved)
        assert migrations(saved / "portal.db") == before
        print(f"PASS documented cold backup: {len(before)} migrations in the source and backup")

        with portal(new, data, root, "new", address=address if host_binary else None) as (base, log):
            no_setup(log)
            assert http(base, "GET", "/me", op_token)["user"]["id"] == op["user"]["id"]
            assert http(base, "GET", "/me", reader_token)["user"]["id"] == reader["user"]["id"]
            assert sorted((m["email"], m["role"]) for m in http(base, "GET", f"/orgs/{org}/members", op_token)["members"]) == member_before
            task_view(base, reader_token, title)
            assert task_audit(base) == audit_before
            print("PASS upgraded Portal: old sessions, members, exact task and audit survived")
            updated = "Review fixture notes (post-upgrade edit)"
            if host_binary:
                with ExitStack() as stack:
                    sessions, upgraded_pids = reopen_profiles(stack, pids, title)
                    sessions[0]("PATCH", f"/tasks/{task}", {"title": updated})
                    verify_task(sessions[1]("GET", board_path), updated)
                    print("PASS same Portal origin: two saved profiles reopened without sign-in, shared the edit, and kept the note private")
            else:
                http(base, "PATCH", f"/tasks/{task}", writer_token, {"title": updated})
            task_view(base, reader_token, updated)
            rows = task_audit(base)
            edit = [actor for action, actor in rows if action == "task.update"]
            assert edit == [writer["user"]["id"]]
            print("PASS post-upgrade: second teammate sees the edit, with one attributable audit row")
        after = migrations(data / "portal.db")
        assert before < after, "upgrade applied no new migration or dropped a migration"
        print("PASS migrations:", ", ".join(sorted(after - before)))
        with portal(new, data, root, "new-restart") as (base, log):
            no_setup(log)
            task_view(base, reader_token, updated)
        assert migrations(data / "portal.db") == after
        print("PASS new binary restart: same migration set and one updated task")

        # Roll back on a fresh copy of the verified backup, never by booting the old binary on the migrated data.
        restored = root / "restored"
        shutil.copytree(saved, restored)
        with portal(old, restored, root, "old-restore", address=address if host_binary else None) as (base, log):
            no_setup(log)
            task_view(base, reader_token, title)
            assert task_audit(base) == audit_before
            assert http(base, "GET", "/me", op_token)["user"]["id"] == op["user"]["id"]
            assert sorted((m["email"], m["role"]) for m in http(base, "GET", f"/orgs/{org}/members", op_token)["members"]) == member_before
            if host_binary:
                with ExitStack() as stack:
                    reopen_profiles(stack, upgraded_pids, title)
                    assert task_audit(base) == audit_before
                print("PASS restored Portal at the same origin: both profiles reopened without sign-in, saw the original task, and kept the note private")
        assert migrations(restored / "portal.db") == before
        print("PASS rollback: old binary starts on the backup, pre-upgrade task and audit return, later edit is absent")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("old")
    parser.add_argument("new")
    parser.add_argument("--host", nargs=2, metavar=("TEST_MINI", "SHA256"))
    parser.add_argument("--browser-sha256")
    args = parser.parse_args()
    if bool(args.host) != bool(args.browser_sha256) or (args.browser_sha256 and not re.fullmatch(r"[0-9a-f]{64}", args.browser_sha256)):
        parser.error("--host and --browser-sha256 require both fixture SHA-256 pins")
    host_binary = None
    if args.host:
        host_binary = str(Path(args.host[0]).resolve(strict=True))
        if read_sha(host_binary) != args.host[1]:
            parser.error("Test Mini executable digest does not match")
        print("Headless Mini executable SHA-256:", args.host[1])
        print("Bundled Browser package SHA-256:", args.browser_sha256)
    drill(str(Path(args.old).resolve(strict=True)), str(Path(args.new).resolve(strict=True)), host_binary, args.browser_sha256)
