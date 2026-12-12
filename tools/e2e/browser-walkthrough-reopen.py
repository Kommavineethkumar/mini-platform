"""Rehearse saved walkthrough reopen using only pinned headless Mini and Browser test builds."""

import argparse
import hashlib
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile


def pinned(raw, expected):
    path = Path(raw).resolve(strict=True)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise SystemExit(f"Fixture SHA-256 mismatch: {path.name}")
    return str(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host", help="Provider-disabled headless Mini fixture")
    parser.add_argument("host_sha256")
    parser.add_argument("browser", help="Packaged Browser fixture with app KV permission")
    parser.add_argument("browser_sha256")
    parser.add_argument("--require-fenced-end", action="store_true", help="Require Browser End confirmation on the new Portal and host routes")
    parser.add_argument("--require-fenced-share", action="store_true", help="Require reviewed Browser Share and End on current Portal and host routes")
    parser.add_argument("--require-fenced-remove", action="store_true", help="Require exact saved guest removal, Share, and End")
    parser.add_argument("--require-fenced-invite", action="store_true", help="Require scoped search and exact saved guest re-invitation")
    parser.add_argument("--bundled", action="store_true", help="Install the pinned Browser from the host's local catalog and check share receipts after restart")
    args = parser.parse_args()
    host = pinned(args.host, args.host_sha256)
    app = pinned(args.browser, args.browser_sha256)
    root = Path(__file__).resolve().parents[2]
    fixture = runpy.run_path(str(Path(__file__).with_name("playbook-title-search.py")))
    http, portal, register = (fixture[k] for k in ("http", "portal", "register"))
    with tempfile.TemporaryDirectory(prefix="mini-p120-reopen-") as directory:
        scratch = Path(directory)
        with portal(host, scratch / "data", scratch, "walkthrough") as (base, log):
            setup = re.search(r"Setup code:\s*(\S+)", log.read_text()).group(1)
            lead = register(base, "Lead", setup=setup)["token"]
            org = http(base, "POST", "/orgs", lead, {"name": "Synthetic", "slug": "walkthrough-reopen"})["org"]["id"]
            ws = http(base, "POST", f"/orgs/{org}/workspaces", lead, {"name": "Walkthrough fixture"})["workspace"]["id"]
            project = http(base, "POST", f"/workspaces/{ws}/projects", lead, {"name": "Headless restart"})["project"]["id"]
            actors = {}
            for role in ("guide", "guest"):
                email = role + "-p120@fixture.test"
                invite = http(base, "POST", f"/orgs/{org}/invites", lead,
                              {"email": email, "role": "member", "workspaceIds": [ws]})["token"]
                registration = http(base, "POST", "/auth/register", body={"email": email, "name": role.title(),
                                    "password": "correct horse", "inviteToken": invite})
                actor = registration["user"]["id"]
                if role == "guest":
                    guest_token = registration["token"]
                http(base, "POST", f"/projects/{project}/members", lead, {"userId": actor, "role": "member"})
                actors[role] = actor
            env = {key: os.environ[key] for key in ("PATH", "HOME", "COREPACK_HOME") if key in os.environ}
            env.update(COREPACK_ENABLE_NETWORK="0", MINI_P120_HOST=host, MINI_P120_HOST_SHA256=args.host_sha256,
                       MINI_P120_APP=app, MINI_P120_APP_SHA256=args.browser_sha256, MINI_P120_PORTAL=base,
                       MINI_P120_ORG=org, MINI_P120_WORKSPACE=ws, MINI_P120_PROJECT=project,
                       MINI_P120_PRESENTER=actors["guide"], MINI_P120_FOLLOWER=actors["guest"],
                       MINI_P120_FOLLOWER_EVENTS_TOKEN=guest_token,
                       MINI_P120_REQUIRE_FENCED_END="1" if args.bundled or args.require_fenced_end or args.require_fenced_share or args.require_fenced_remove or args.require_fenced_invite else "0",
                       MINI_P120_REQUIRE_FENCED_SHARE="1" if args.bundled or args.require_fenced_share or args.require_fenced_remove or args.require_fenced_invite else "0",
                       MINI_P120_REQUIRE_FENCED_REMOVE="1" if args.require_fenced_remove or args.require_fenced_invite else "0",
                       MINI_P120_REQUIRE_FENCED_INVITE="1" if args.require_fenced_invite else "0")
            if args.bundled:
                env["MINI_P184_REQUIRE_RECEIPT_RESTART"] = "1"
            subprocess.run(["corepack", "pnpm", "--filter", "@mini-app/browser", "exec", "vitest", "run",
                            "src/ui/Walkthrough.test.tsx", "-t", "reopens the installed Browser profile"],
                           cwd=root, env=env, check=True, timeout=120 if args.bundled else 45)


if __name__ == "__main__":
    main()
