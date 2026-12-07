#!/usr/bin/env python3
"""Check the current Portal UI's read-only delivery on a known older server.

Run from the repo with offline Portal JS deps:
  python3 tools/portal-drill/work-order-version.py LEGACY_MINI SHA256
The server uses new disposable loopback data and synthetic users only.
"""
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.error import HTTPError


def main():
    if len(sys.argv) != 3 or not re.fullmatch(r"[a-f0-9]{64}", sys.argv[2]):
        raise SystemExit(__doc__)
    binary = Path(sys.argv[1]).resolve(strict=True)
    here = Path(__file__).resolve()
    spec = importlib.util.spec_from_file_location("release_pair", here.with_name("release-pair.py"))
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    if fixture.read_sha(binary) != sys.argv[2]:
        raise SystemExit("Legacy Mini digest does not match.")
    with tempfile.TemporaryDirectory(prefix="mini-legacy-work-order-") as temp:
        root = Path(temp)
        with fixture.portal(binary, root / "data", root, "legacy-work-order") as (base, log):
            def call(method, route, token=None, body=None):
                return fixture.http(base, method, route, token, body)

            setup = re.search(r"Setup code:\s*(\S+)", log.read_text()).group(1)
            op = fixture.register(base, "Operator", setup=setup)["token"]
            org = call("POST", "/orgs", op, {"name": "Legacy teams", "slug": "legacy-teams"})["org"]["id"]
            def team(name):
                return call("POST", f"/orgs/{org}/workspaces", op, {"name": name})["workspace"]["id"]

            asking, providing = team("Engineering"), team("Support")
            def person(name, ws=None):
                invite = call("POST", f"/orgs/{org}/invites", op, {
                    "email": name.lower() + "@fixture.test", "role": "member", "workspaceIds": [ws] if ws else [],
                })["token"]
                member = fixture.register(base, name, invite=invite)
                if ws:
                    call("PUT", f"/workspaces/{ws}/members", op, {"members": [{"userId": member["user"]["id"], "role": "admin"}]})
                return member

            a, b, outsider = person("Reviewer", asking), person("Provider", providing), person("Outsider")
            author, reviewer = b["token"], a["token"]
            title = "Legacy delivery report"
            objective = "Read the saved legacy report"
            order = call("POST", f"/workspaces/{asking}/work-orders", reviewer, {
                "to": providing, "objective": objective, "acceptance": "Recorded findings",
            })["order"]["id"]
            order_path = f"/work-orders/{order}"
            delivery = order_path + "/deliverable"
            call("POST", order_path + "/accept", author, {"owner": b["user"]["id"]})
            call("POST", delivery + "/propose", reviewer, {
                "outputType": "report", "reviewer": a["user"]["id"],
                "checks": [{"name": "Contains findings", "kind": "section", "value": "Findings"}],
            })
            call("POST", delivery + "/agree", author, {"version": 1})
            sent = call("POST", delivery + "/submit", author, {
                "title": title, "sections": [{"heading": "Findings", "body": "The legacy report is still readable."}],
                "evidence": [], "checklist": [],
            })["deliverable"]
            call("POST", delivery + "/accept", reviewer, {"binding": sent["revisions"][-1]["binding"]})
            before = call("GET", delivery, reviewer)
            assert before["deliverable"]["summary"]["accepted"] is True
            for path, token, statuses in [
                (order_path + "/timeline", reviewer, (405,)),
                (delivery, outsider["token"], (403, 404)),
            ]:
                try:
                    call("GET", path, token)
                except HTTPError as error:
                    assert error.code in statuses, error
                else:
                    raise AssertionError("Expected the route or access to be unavailable.")

            env = {k: os.environ[k] for k in ("PATH", "HOME", "COREPACK_HOME") if k in os.environ}
            env.update(COREPACK_ENABLE_NETWORK="0", MINI_P89_LEGACY=base, MINI_P89_ORDER=order,
                       MINI_P89_REQUESTER=reviewer, MINI_P89_PROVIDER=author, MINI_P89_FROM=asking, MINI_P89_TO=providing)
            subprocess.run(["corepack", "pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run",
                            "src/work-order-history.test.ts", "-t", "the real older Portal"], cwd=here.parents[2],
                           env=env, check=True, timeout=30)
            assert call("GET", delivery, reviewer) == before
            print("Older Portal: both teams can read the same accepted delivery; no review or delivery was rewritten.")


if __name__ == "__main__":
    main()
