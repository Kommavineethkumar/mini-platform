"""Check packaged sh wrappers pass the public URL as one CLI argument.
Use a fake mini executable. This does not launch Docker, systemd or a network service.
"""
import json
from pathlib import Path
import shlex
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
origin = "https://portal.example.test:8443/team/"
dockerfile = (root / "packaging/docker/Dockerfile").read_text().splitlines()
container = json.loads(next(s.removeprefix("ENTRYPOINT ") for s in dockerfile if s.startswith("ENTRYPOINT ")))
assert container[:2] == ["/usr/bin/tini", "--"]
unit = (root / "packaging/systemd/mini-portal.service").read_text().splitlines()
service = next(s.removeprefix("ExecStart=") for s in unit if s.startswith("ExecStart="))
# Render the unit's escaped dollars for /bin/sh and replace only its absolute executable path.
service = shlex.split(service.replace("$$", "$").replace("/usr/local/bin/mini", "mini"))
with tempfile.TemporaryDirectory() as path:
    mini = Path(path) / "mini"
    mini.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
    mini.chmod(0o700)
    for label, argv in [("Docker", container[2:]), ("systemd", service)]:
        env = {"PATH": path + ":/usr/bin:/bin"}
        active = subprocess.check_output(argv, env={**env, "MINI_PORTAL_PUBLIC_URL": origin}, text=True).splitlines()
        assert "--public-url" in active and active[active.index("--public-url") + 1] == origin
        unset = subprocess.check_output(argv, env=env, text=True).splitlines()
        assert "--public-url" not in unset
        print(f"PASS {label} shell wrapper passes the configured --public-url unchanged and omits it when unset")
