#!/usr/bin/env python3
"""Check separately retained release metadata against newly built .minipkg files.

python3 tools/release-catalog.py --published /release/catalog.json --candidate /clean/catalog.json
Use --browser-only for the offline Browser pilot check. See --help for the two-host rehearsal.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile

BROWSER = "dev.mini.browser"
E2E = Path(__file__).resolve().parent / "e2e"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest_stream(stream):
    value = hashlib.sha256()
    for chunk in iter(lambda: stream.read(128 * 1024), b""):
        value.update(chunk)
    return value.digest()


def sha(path):
    with path.open("rb") as stream:
        return digest_stream(stream).hex()


def canonical(obj):
    return json.dumps(obj, sort_keys=True, allow_nan=False)


def catalog(path):
    rows = json.loads(path.read_bytes())
    require(isinstance(rows, list) and rows, f"{path} must contain a nonempty package catalog")
    by_id = {}
    for row in rows:
        app, version, manifest = row["packageId"], row["version"], row["manifest"]
        require(re.fullmatch(r"[a-z0-9]+(?:[.-][a-z0-9]+)+", app) and app not in by_id, f"Invalid or duplicate app {app}")
        require(re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", version), f"{app} requires a stable x.y.z release")
        require(app == manifest["id"] and version == manifest["version"], f"{app} catalog and manifest disagree")
        require(re.fullmatch("[0-9a-f]{64}", row["sha256"]) and 0 < row["size"] <= 50 * 1024**2, f"Invalid digest or size for {app}")
        by_id[app] = row
    return by_id


def package(path, row):
    """Match the host package-content digest in apps/release_signature.rs, independent of ZIP metadata."""
    require(path.stat().st_size == row["size"] and sha(path) == row["sha256"], f"{path} size or SHA-256 mismatch")
    files = {}
    with zipfile.ZipFile(path) as archive:
        require(len(archive.infolist()) <= 10_000, f"{path} has too many files")
        require(sum(f.file_size for f in archive.infolist()) <= 200 * 1024**2, f"{path} exceeds the host's unpacked limit")
        require(archive.getinfo("manifest.json").file_size <= 1024**2, f"{path} manifest.json is too large")
        for file in archive.infolist():
            if file.is_dir():
                continue
            name = file.filename
            require(name not in files, f"{path} has duplicate entry {name}")
            with archive.open(file) as stream:
                files[name] = digest_stream(stream)
        manifest = json.loads(archive.read("manifest.json"))
        require(canonical(manifest) == canonical(row["manifest"]), f"{path} embedded manifest differs from its catalog")
        entry = manifest.get("entry", {})
        require(isinstance(entry, dict), f"{path} has an invalid manifest entry")
        for kind in ("ui", "worker"):
            name = entry.get(kind)
            if name is not None:
                require(name in files, f"{path} entry.{kind} {name} is missing from the package")
    digest = hashlib.sha256(b"mini.package-files/v1\0")
    for name, content in sorted(files.items()):
        if name != "signature.json":
            encoded = name.encode()
            digest.update(len(encoded).to_bytes(4, "big") + encoded + content)
    return files, digest.hexdigest()


def describe(app, old, new):
    before, after = old["manifest"] if old else {}, new["manifest"]
    print(f"{app}  {old['version'] if old else 'new'} -> {new['version']}  {new['sha256']}")
    for field in ("actions", "capabilities"):
        left, right = ({r["id"]: r for r in obj.get(field, [])} for obj in (before, after))
        for name in sorted(left.keys() | right.keys()):
            if canonical(left.get(name)) != canonical(right.get(name)):
                status = "added" if name not in left else "removed" if name not in right else "changed"
                print(f"  {field} {status} {name}")
    for field in ("minHost", "maxHost", "hostApi", "dataVersion"):
        if before.get(field) != after.get(field):
            print(f"  {field} {before.get(field, 'undeclared')} -> {after.get(field, 'undeclared')}")


def check(published, candidate, browser_only=False):
    require(not published.samefile(candidate), "Retain a separate published catalog before rebuilding")
    previous, current = catalog(published), catalog(candidate)
    if browser_only:
        require(BROWSER in previous and BROWSER in current, "Missing Browser from a release catalog")
    else:
        extra = {path.stem for path in candidate.parent.glob("*.minipkg")} - current.keys()
        require(not extra, f"Packages missing from candidate catalog: {sorted(extra)}")
        for app in sorted(previous.keys() - current.keys()):
            print(f"{app} removed from catalog")
    for app in ([BROWSER] if browser_only else sorted(current)):
        old, new = previous.get(app), current[app]
        archive = candidate.parent / f"{app}.minipkg"
        files, content = package(archive, new)
        if old:
            require(old["manifest"]["publisher"]["id"] == new["manifest"]["publisher"]["id"], f"{app} publisher changed")
            if old["version"] == new["version"]:
                require(old["sha256"] == new["sha256"], f"{app}@{new['version']} already shipped with other bytes. Bump its version.")
                require(old["size"] == new["size"] and canonical(old["manifest"]) == canonical(new["manifest"]), f"{app} published metadata mismatch")
                require(not browser_only, "Browser pilot needs a newer candidate")
                continue
            require(tuple(map(int, new["version"].split("."))) > tuple(map(int, old["version"].split("."))), f"{app} version decreased")
            require(old["sha256"] != new["sha256"], f"{app} reused the published digest for another version")
        describe(app, old, new)
        if browser_only:
            baseline = published.parent / f"{app}.minipkg"
            original, _ = package(baseline, old)
            require(new["manifest"]["publisher"]["id"] == "mini", "Browser pilot requires a first-party package")
            require("signature.json" not in files, "Supply the unsigned candidate for the disposable signature")
            require(canonical({**old["manifest"], "version": new["version"]}) == canonical(new["manifest"]),
                    "The UI pilot must preserve the manifest contract except version")
            changed = {name for name in original.keys() | files.keys() if original.get(name) != files.get(name)}
            changed -= {"manifest.json", "signature.json"}
            require(changed and all(name.startswith("ui/") for name in changed), "The pilot needs a UI change and unchanged non-UI files")
            return baseline, archive, old, new, content


def evidence(checks, old, new, content):
    require(checks and all(row["status"] == "ok" for row in checks), "Packet rehearsal failed or did not run")
    details = [row["detail"] for row in checks if isinstance(row.get("detail"), dict) and row["detail"].get("connectedRollback")]
    require(len(details) == 1, "Expected exactly one connected author rollback")
    result = details[0]["connectedRollback"]
    require(details[0]["privateDraftRestored"] is True and result["recoveredReceiptAfterRollback"] is True and result["publishedDrafts"] == 0,
            "Missing private draft or publication receipt evidence")
    require(result["from"] == result["restored"] == old["version"] and result["originalSHA256"] == old["sha256"],
            "The restored package must be the published Browser")
    require(result["candidate"] == new["version"] and result["unsignedSHA256"] == new["sha256"] and result["contentSHA256"] == content,
            "Wrong candidate version, archive or signed contents")
    require(re.fullmatch("[0-9a-f]{64}", result["candidateSHA256"]) and result["candidateSHA256"] not in (old["sha256"], new["sha256"]),
            "Missing the signed fixture digest")
    return result


def rehearse(args, baseline, archive, old, new, content):
    binaries = [p.resolve(strict=True) for p in (args.binary, args.host_test, args.portal_binary or args.binary)]
    host, fixture, portal = map(str, binaries)
    hashes = [sha(p) for p in binaries]
    common = ["--binary", host, "--portal-binary", portal, "--browser-package", str(baseline), "--browser-candidate", str(archive)]
    with tempfile.TemporaryDirectory(prefix="mini-release-evidence-") as report:
        boundary_path = Path(report) / "boundary.json"
        subprocess.run(["node", str(E2E / "browser-release-boundary.e2e.mjs"), *common, "--provider-discovery-disabled",
                        "--packet-rehearsal-test", fixture, "--candidate-version", new["version"], "--graceful-reopen",
                        "--boundary-report", str(boundary_path)], check=True)
        require(boundary_path.is_file(), "Missing Browser boundary report")
        boundary = json.loads(boundary_path.read_bytes())
        require([boundary["fixtureHostSha256"], boundary["rehearsalBinarySha256"], boundary["portalSha256"]] == hashes,
                "Browser boundary used different binaries")
        require((boundary["browserVersion"], boundary["browserSha256"]) == (old["version"], old["sha256"])
                and (boundary["offeredVersion"], boundary["offeredSha256"]) == (new["version"], new["sha256"]),
                "Browser boundary used different packages")
        require(boundary["refusal"] == "no_update" and boundary["reopen"] == "graceful"
                and boundary["rollbacks"] == ["explicit", "startup"], "Incomplete Browser boundary rehearsal")
        subprocess.run(["node", str(E2E / "packet.e2e.mjs"), *common, "--browser-release-test", fixture,
                        "--versioned-packets", "--receipt-through-rollback", "--out", report], check=True)
        result = evidence(json.loads((Path(report) / "checks.json").read_bytes()), old, new, content)
        require(isinstance(boundary["hostVersion"], str) and boundary["hostVersion"].strip()
                and boundary["hostVersion"] == result.get("hostVersion"), "Browser rehearsals used different host versions")
    require(hashes == [sha(p) for p in binaries], "A binary changed during the rehearsal")
    require(sha(baseline) == old["sha256"] and sha(archive) == new["sha256"], "A package changed during the rehearsal")
    print(json.dumps({"mode": "test-only activation", "hostSHA256": hashes[0], "hostTestSHA256": hashes[1],
                      "portalSHA256": hashes[2], "boundary": boundary, "rollback": result}, sort_keys=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--published", type=Path, required=True, help="Immutable previous release catalog.json")
    parser.add_argument("--candidate", type=Path, required=True, help="Clean pack output catalog.json beside the packages")
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--browser-only", action="store_true", help="Verify both Browser packages and UI-only changes offline")
    scope.add_argument("--browser-pilot", action="store_true", help="Also run the ordinary host mirror and test-only signed rollback rehearsals")
    parser.add_argument("--binary", type=Path, help="Unchanged Mini fixture binary with published Browser bundled")
    parser.add_argument("--host-test", type=Path, help="Matching mini-host test executable with release_activation_fixture")
    parser.add_argument("--portal-binary", type=Path, help="Optional separate disposable Portal binary")
    parser.add_argument("--provider-discovery-disabled", action="store_true", help="Confirm fixture binaries have provider discovery disabled")
    args = parser.parse_args()
    if args.browser_pilot and not (args.binary and args.host_test and args.provider_discovery_disabled):
        parser.error("A Browser pilot requires --binary, --host-test and --provider-discovery-disabled")
    if not args.browser_pilot and any((args.binary, args.host_test, args.portal_binary, args.provider_discovery_disabled)):
        parser.error("Pass --browser-pilot to run the rehearsal")
    selected = check(args.published.resolve(), args.candidate.resolve(), args.browser_only or args.browser_pilot)
    if args.browser_pilot:
        rehearse(args, *selected)
    print("Release catalog checks passed.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        sys.exit(f"Release check failed. {error}")
