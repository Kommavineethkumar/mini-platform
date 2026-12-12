"""Rehearse an open Mini dialog across a Portal version transition.

Install the selected app's JS dependencies first. Run from the repo with:
    python3 tools/portal-drill/workshop-version-transition.py /path/to/older/mini

The executable must predate atomic workshop publication. Only disposable loopback
Portals are used. The two versions never open the same database.
"""

import argparse
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import tempfile

from backup import snapshot_database


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("older_binary", type=Path)
    parser.add_argument("--flow", choices=("workshop", "browser-packet"), default="workshop")
    args = parser.parse_args()
    binary = args.older_binary.resolve(strict=True)
    if not binary.is_file() or not os.access(binary, os.X_OK):
        parser.error("Select the executable for the older Mini Portal.")

    pair_path = Path(__file__).with_name("release-pair.py")
    spec = importlib.util.spec_from_file_location("release_pair", pair_path)
    pair = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pair)
    repo = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(prefix="mini-workshop-versions-") as tmp:
        root = Path(tmp)
        data = root / "older-data"
        snapshot = root / "seed.db"
        with pair.portal(binary, data, root, "seed") as (base, log):
            setup = re.search(r"Setup code:\s*(\S+)", log.read_text()).group(1)
            facilitator = pair.register(base, "Facilitator", setup=setup)["token"]
            org = pair.http(base, "POST", "/orgs", facilitator, {"name": "Fixture", "slug": "workshop-versions"})["org"]["id"]
            workspace = pair.http(base, "POST", f"/orgs/{org}/workspaces", facilitator, {"name": "Workshop"})["workspace"]["id"]
            project = None
            if args.flow == "browser-packet":
                project = pair.http(base, "POST", f"/workspaces/{workspace}/projects", facilitator, {"name": "Research"})["project"]["id"]
            who = {"email": "reviewer@fixture.test", "role": "member", "workspaceIds": [workspace]}
            if project:
                who["projectIds"] = [project]
            invite = pair.http(base, "POST", f"/orgs/{org}/invites", facilitator, who)["token"]
            reviewer = pair.register(base, "Reviewer", invite=invite)["token"]
            if pair.http(base, "GET", "/me", facilitator).get("workshopPublication") is not None:
                parser.error("The supplied older binary already supports workshop publication.")

            snapshot_database(data / "portal.db", snapshot)

        with pair.portal(binary, data, root, "older") as (base, _log):
            env = dict(os.environ, MINI_P89_FIXTURE_SNAPSHOT=str(snapshot), MINI_P89_OLDER_PORTAL=base + "/portal/v1",
                       MINI_P44_FACILITATOR=facilitator, MINI_P44_REVIEWER=reviewer, MINI_P44_WORKSPACE=workspace)
            env.pop("MINI_P89_BROWSER_PROJECT", None)
            if project:
                env["MINI_P89_BROWSER_PROJECT"] = project
            subprocess.run(["cargo", "test", "-p", "mini-portal", "--locked", "--offline", "--test", "workshop_publication",
                            "--", "--ignored", "--exact", "rendered_workshop_version_transition"],
                           check=True, cwd=repo, env=env)


if __name__ == "__main__":
    main()
