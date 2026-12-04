"""Write summary.json and print a GitHub step summary for the portal-drills job."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

DRILLS = ("upgrade", "migrate", "skew", "downgrade", "live-backup", "solo")


def deployment(root, name, expected):
    path = root / name / "drill/deployment.json"
    if path.exists():
        return json.loads(path.read_text())
    form = "solo (NOT D4)" if name == "solo" else expected
    return dict(deployment=form, proxyImage=None, portalImages={}, caSha256=None,
                tlsPort=None, plainSidePort=None, plainSidePortActors=[])


def result(log, outcome):
    # solo.py prints its count in finally, even when an exception exits the process.
    counts = re.findall(r"^(\d+)/(\d+) passed(?:; failed: [^\n]*)?$", log, re.MULTILINE)
    passed = failed = None
    if len(counts) == 1:
        numerator, total = map(int, counts[0])
        if numerator <= total:
            passed, failed = numerator, total - numerator
    ok = outcome == "success" and bool(passed) and failed == 0
    return dict(status="pass" if ok else "fail", passed=passed, failed=failed, outcome=outcome)


def binary(root, role):
    path = root / f"mini-{role}"
    commit = root / f"{role}.commit"
    version = digest = None
    if path.is_file():
        with path.open("rb") as contents:
            digest = hashlib.file_digest(contents, "sha256").hexdigest()
        try:
            version = subprocess.check_output([path, "--version"], text=True, timeout=15).strip()
        except (OSError, subprocess.SubprocessError):
            pass
    return dict(commit=commit.read_text().strip() if commit.exists() else None,
                version=version, sha256=digest)


def summarize(root, expected):
    steps = json.loads(os.environ["STEP_RESULTS"])

    def outcome(name):
        return steps.get(name.replace("-", "_"), {}).get("outcome", "missing")

    binaries = {role: binary(root, role) for role in ("old", "new")}
    rows = []
    for name in DRILLS:
        log = root / f"{name}.log"
        counts = result(log.read_text(errors="replace") if log.exists() else "", outcome(name))
        info = deployment(root, name, expected)
        if info["deployment"] == "docker-tls" and not all(info[k] for k in
                ("proxyImage", "portalImages", "caSha256", "tlsPort", "plainSidePort")):
            counts["status"] = "fail"
        rows.append(dict(name=name, deployment_form=info["deployment"], **info, **counts))

    fixture = f"{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}/attempts/{os.environ['GITHUB_RUN_ATTEMPT']}"
    report = dict(fixture_id=fixture + "#portal-drills", binaries=binaries, drills=rows)
    (root / "summary.json").write_text(json.dumps(report, indent=2) + "\n")

    print(f"Fixture ID `{report['fixture_id']}`\n")
    print("| Drill | Result | Passed | Failed | OLD version / SHA-256 | NEW version / SHA-256 | Deployment form | Proxy image | Portal images | CA SHA-256 | TLS port | OLD plain-HTTP side port | Side port actors |")
    print("|---|---|---:|---:|---|---|---|---|---|---|---|---|---|")
    labels = [f"{b['version'] or 'unknown'} / {b['sha256'] or 'unknown'}" for b in binaries.values()]
    for row in rows:
        cells = [row[k] for k in ("name", "status", "passed", "failed")]
        cells.extend([*labels, row["deployment"], row["proxyImage"], ", ".join(row["portalImages"].values()),
                      row["caSha256"], row["tlsPort"], row["plainSidePort"], ", ".join(row["plainSidePortActors"]) or "none"])
        print("| " + " | ".join("—" if v is None else str(v) for v in cells) + " |")
    return (all(r["status"] == "pass" for r in rows)
            and all(all(b.values()) for b in binaries.values()))


def self_test():
    assert result("PASS seed\n24/24 passed; failed: []\n", "success")["status"] == "pass"
    assert result("3/4 passed; failed: ['guard']", "failure")["failed"] == 1
    assert result("4/4 passed", "success")["status"] == "pass"
    assert result("4/4 passed", "failure")["status"] == "fail"
    for log in ("", "0/0 passed", "5/4 passed", "1/1 passed\n1/1 passed", "1/2 passed"):
        assert result(log, "success")["status"] == "fail"
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        assert deployment(root, "upgrade", "local (NOT D4)")["deployment"] == "local (NOT D4)"
        metadata = root / "upgrade/drill/deployment.json"
        metadata.parent.mkdir(parents=True)
        fixture = dict(deployment="docker-tls", proxyImage="proxy:test", portalImages={"new": "portal:new"},
                       caSha256="ab" * 32, tlsPort=443, plainSidePort=8080, plainSidePortActors=["OLD host"])
        metadata.write_text(json.dumps(fixture))
        assert deployment(root, "upgrade", "docker-tls") == fixture
    print("Portal drill summary self-test passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, nargs="?")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--deploy", choices=["local", "docker-tls"], default="local")
    args = parser.parse_args()
    if args.self_test:
        self_test()
    elif args.directory:
        raise SystemExit(0 if summarize(args.directory, args.deploy if args.deploy == "docker-tls" else "local (NOT D4)") else 1)
    else:
        parser.error("supply a drill directory or --self-test")
