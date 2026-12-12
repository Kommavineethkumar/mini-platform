"""Run both browser walks against fresh closed Docker Portals behind the same TLS proxy."""
import argparse
import os
from pathlib import Path
import re
import secrets
import subprocess

import dtls


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("binary", type=Path)
    args = parser.parse_args()
    directory = args.directory.resolve()
    directory.mkdir(parents=True, exist_ok=False)
    binary = args.binary.resolve(strict=True)
    d = dtls.Deployment(directory, 7543, 7580)
    try:
        d.build("new", binary)
        d.network()
        for walk in ("org-enrollment-browser", "invite-page"):
            _, log = d.start("new", directory / walk, directory / (walk + ".log"))
            match = re.search(r"Setup code:\s*(\S+)", log)
            if not match:
                raise RuntimeError("Fresh closed Portal did not print its operator setup code")
            env = {**os.environ, "MINI_E2E_PORTAL_URL": d.url, "MINI_E2E_PORTAL_CA": str(d.ca),
                   "MINI_E2E_LEAF_SPKI": d.spki,
                   "MINI_E2E_IMAGE": d.tags["new"], "MINI_E2E_BINARY": str(binary),
                   "MINI_SETUP_CODE": match[1], "MINI_OPERATOR_PASSWORD": secrets.token_urlsafe(32),
                   "MINI_SHOTS": str(directory / "shots" / walk)}
            subprocess.run(["node", f"tools/e2e/{walk}.e2e.mjs"], cwd=dtls.ROOT, env=env, check=True)
            d.stop()
    finally:
        d.close()


if __name__ == "__main__":
    main()
