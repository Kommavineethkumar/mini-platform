#!/usr/bin/env python3
"""No network, Rust, release infrastructure or installed Mini required."""
import contextlib
from hashlib import sha256
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

TOOL = Path(__file__).with_name("release-catalog.py")
GATE = runpy.run_path(str(TOOL))
APP = GATE["BROWSER"]


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        root = Path(scratch.name)
        self.old = root / "published" / "catalog.json"
        self.new = root / "candidate" / "catalog.json"
        self.package(self.old, "1.6.0", "old")
        self.package(self.new, "1.6.1", "new")

    def package(self, path, version, ui, worker="worker", embedded=None, **fields):
        path.parent.mkdir(exist_ok=True)
        manifest = {"id": APP, "version": version, "publisher": {"id": "mini"}, "minHost": "0.1.0",
                    "entry": {"ui": "ui/index.html", "worker": "worker.js"}, **fields}
        archive = path.parent / f"{APP}.minipkg"
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as package:
            if ui is not None:
                package.writestr("ui/index.html", ui)
            if worker is not None:
                package.writestr("worker.js", worker)
            package.writestr("manifest.json", json.dumps(embedded or manifest, indent=2))
        row = {"packageId": APP, "version": version, "manifest": manifest,
               "size": archive.stat().st_size, "sha256": sha256(archive.read_bytes()).hexdigest()}
        path.write_text(json.dumps([row]))

    def cli(self, *args, subprocess_cli=False):
        argv = ["--published", str(self.old), "--candidate", str(self.new), *args]
        if subprocess_cli:
            return subprocess.run([sys.executable, str(TOOL), *argv], capture_output=True, text=True, check=False)
        out, err = io.StringIO(), io.StringIO()
        code = 0
        with patch.object(sys, "argv", [str(TOOL), *argv]), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                GATE["main"]()
            except SystemExit as exc:
                if isinstance(exc.code, int):
                    code = exc.code
                elif exc.code is not None:
                    code = 1
                    err.write(f"{exc.code}\n")
            except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
                code = 1
                err.write(f"Release check failed. {error}\n")
        return subprocess.CompletedProcess([str(TOOL), *argv], code, out.getvalue(), err.getvalue())

    def test_real_archive_and_catalog(self):
        result = self.cli("--browser-only", subprocess_cli=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("1.6.0 -> 1.6.1", result.stdout)

    def test_same_version_changed_bytes(self):
        self.package(self.new, "1.6.0", "new")
        self.assertIn("already shipped", self.cli().stderr)

    def test_changed_bytes_after_packing(self):
        (self.new.parent / f"{APP}.minipkg").write_bytes(b"late build override")
        self.assertIn("SHA-256 mismatch", self.cli().stderr)

    def test_clean_catalog_excludes_stale_archives(self):
        (self.new.parent / "dev.mini.extra.minipkg").write_bytes(b"stale")
        self.assertIn("missing from candidate catalog", self.cli().stderr)

    def test_decreased_version(self):
        self.package(self.new, "1.5.19", "new")
        self.assertIn("decreased", self.cli().stderr)

    def test_metadata_inside_archive(self):
        self.package(self.new, "1.6.1", "new", embedded={"version": "1.6.0"})
        self.assertIn("embedded manifest", self.cli().stderr)

    def test_duplicate_app_ids(self):
        self.new.write_text(json.dumps(json.loads(self.new.read_text()) * 2))
        self.assertIn("duplicate app", self.cli().stderr)

    def test_same_catalog_does_not_prove_identity(self):
        with self.assertRaisesRegex(ValueError, "separate published catalog"):
            GATE["check"](self.new, self.new)

    def test_contract_diff_is_visible_and_blocks_ui_pilot(self):
        self.package(self.new, "1.6.1", "new", actions=[{"id": "browser.next"}], capabilities=[{"id": "storage.kv"}], dataVersion=2)
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("actions added browser.next", result.stdout)
        self.assertIn("capabilities added storage.kv", result.stdout)
        self.assertIn("dataVersion undeclared -> 2", result.stdout)
        self.assertIn("manifest contract", self.cli("--browser-only").stderr)

    def test_pilot_requires_ui_only(self):
        self.package(self.new, "1.6.1", "old")
        self.assertIn("needs a UI change", self.cli("--browser-only").stderr)
        self.package(self.new, "1.6.1", "new", worker="different")
        self.assertIn("unchanged non-UI files", self.cli("--browser-only").stderr)

    def test_missing_entry_is_not_a_ui_update(self):
        self.package(self.new, "1.6.1", None)
        for flags in ((), ("--browser-only",)):
            with self.subTest(flags=flags):
                self.assertIn("entry.ui ui/index.html is missing", self.cli(*flags).stderr)
        self.package(self.new, "1.6.1", "new", worker=None)
        self.assertIn("entry.worker worker.js is missing", self.cli().stderr)

    def test_manifest_size_matches_host_limit(self):
        self.package(self.new, "1.6.1", "new", description="x" * (1024 * 1024))
        self.assertIn("manifest.json is too large", self.cli().stderr)

    def test_package_file_count_matches_host_limit(self):
        archive = self.new.parent / f"{APP}.minipkg"
        for count in (10_000, 10_001):
            with zipfile.ZipFile(archive, "a") as package:
                for i in range(len(package.infolist()), count):
                    package.writestr(f"ui/chunk-{i}.js", "")
            row, = json.loads(self.new.read_bytes())
            row.update(size=archive.stat().st_size, sha256=sha256(archive.read_bytes()).hexdigest())
            self.new.write_text(json.dumps([row]))
            result = self.cli("--browser-only")
            if count == 10_000:
                self.assertEqual(result.returncode, 0, result.stderr)
            else:
                self.assertIn("too many files", result.stderr)

    def test_pilot_requires_fixture_opt_in(self):
        self.assertIn("--provider-discovery-disabled", self.cli("--browser-pilot").stderr)

    def test_pilot_correlates_both_reports_before_accepting_success(self):
        # Exercise Python's orchestration with fake process output, never real fixtures or a network.
        with contextlib.redirect_stdout(io.StringIO()):
            selected = GATE["check"](self.old, self.new, True)
        _, _, old, new, content = selected
        bins = [self.new.parent / label for label in ("mini", "mini-host-test", "mini-portal")]
        for binary in bins:
            binary.write_text(binary.name)
        args = SimpleNamespace(binary=bins[0], host_test=bins[1], portal_binary=bins[2])
        hashes = [GATE["sha"](binary) for binary in bins]
        mirror = {"hostVersion": "1.2.3", "fixtureHostSha256": hashes[0], "rehearsalBinarySha256": hashes[1],
                  "portalSha256": hashes[2], "browserVersion": old["version"], "browserSha256": old["sha256"],
                  "offeredVersion": new["version"], "offeredSha256": new["sha256"], "refusal": "no_update",
                  "reopen": "graceful", "rollbacks": ["explicit", "startup"]}
        rollback = {"hostVersion": "1.2.3", "from": old["version"], "restored": old["version"],
                    "originalSHA256": old["sha256"], "candidate": new["version"], "unsignedSHA256": new["sha256"],
                    "contentSHA256": content, "candidateSHA256": "1" * 64, "recoveredReceiptAfterRollback": True,
                    "publishedDrafts": 0}

        def run(report):
            def process(command, *, check):
                self.assertTrue(check)
                if command[1].endswith("browser-release-boundary.e2e.mjs"):
                    if report is not None and "--boundary-report" in command:
                        Path(command[command.index("--boundary-report") + 1]).write_text(json.dumps(report))
                else:
                    self.assertTrue(command[1].endswith("packet.e2e.mjs"))
                    out = Path(command[command.index("--out") + 1])
                    detail = {"connectedRollback": rollback, "privateDraftRestored": True}
                    (out / "checks.json").write_text(json.dumps([{"status": "ok", "detail": detail}]))
                return subprocess.CompletedProcess(command, 0)
            output = io.StringIO()
            with patch.object(subprocess, "run", process), contextlib.redirect_stdout(output):
                GATE["rehearse"](args, *selected)
            return json.loads(output.getvalue())

        with self.assertRaisesRegex(ValueError, "Missing Browser boundary report"):
            run(None)
        for mismatch in ({"hostVersion": "1.2.4"}, {"fixtureHostSha256": hashes[2]}, {"rehearsalBinarySha256": hashes[0]},
                         {"portalSha256": hashes[1]}, {"offeredSha256": old["sha256"]}, {"browserVersion": new["version"]},
                         {"refusal": "other"}, {"reopen": "abrupt"}, {"rollbacks": ["explicit"]}):
            with self.subTest(mismatch=mismatch), self.assertRaises(ValueError):
                run({**mirror, **mismatch})
        result = run(mirror)
        self.assertEqual(result["boundary"], mirror)
        self.assertEqual(result["rollback"], rollback)

    def test_fixture_evidence_must_match_exact_build_and_recover_work(self):
        with contextlib.redirect_stdout(io.StringIO()):
            _, archive, old, new, content = GATE["check"](self.old, self.new, True)
        # Same domain, name lengths and raw file hashes as mini-host release_signature.rs.
        with zipfile.ZipFile(archive) as package:
            body = b"".join(len(n).to_bytes(4, "big") + n.encode() + sha256(package.read(n)).digest()
                            for n in ("manifest.json", "ui/index.html", "worker.js"))
        self.assertEqual(content, sha256(b"mini.package-files/v1\0" + body).hexdigest())
        rollback = {"from": old["version"], "restored": old["version"], "originalSHA256": old["sha256"],
                    "candidate": new["version"], "unsignedSHA256": new["sha256"], "contentSHA256": content,
                    "candidateSHA256": "1" * 64, "recoveredReceiptAfterRollback": True, "publishedDrafts": 0}
        evidence = GATE["evidence"]

        def checks(**changes):
            return [{"status": "ok", "detail": {"connectedRollback": {**rollback, **changes}, "privateDraftRestored": True}}]

        self.assertEqual(evidence(checks(), old, new, content), rollback)
        for changes in ({"restored": "1.6.1"}, {"recoveredReceiptAfterRollback": False}, {"publishedDrafts": 1},
                        {"contentSHA256": "2" * 64}, {"unsignedSHA256": "3" * 64}, {"candidateSHA256": new["sha256"]}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                evidence(checks(**changes), old, new, content)
        with self.assertRaisesRegex(ValueError, "did not run"):
            evidence([], old, new, content)


if __name__ == "__main__":
    unittest.main()
