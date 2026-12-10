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
import unittest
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
        manifest = {"id": APP, "version": version, "publisher": {"id": "mini"}, "minHost": "0.1.0", **fields}
        archive = path.parent / f"{APP}.minipkg"
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as package:
            package.writestr("ui/index.html", ui)
            package.writestr("worker.js", worker)
            package.writestr("manifest.json", json.dumps(embedded or manifest, indent=2))
        row = {"packageId": APP, "version": version, "manifest": manifest,
               "size": archive.stat().st_size, "sha256": sha256(archive.read_bytes()).hexdigest()}
        path.write_text(json.dumps([row]))

    def cli(self, *args):
        return subprocess.run([sys.executable, str(TOOL), "--published", str(self.old), "--candidate", str(self.new), *args],
                              capture_output=True, text=True, check=False)

    def test_real_archive_and_catalog(self):
        result = self.cli("--browser-only")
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

    def test_pilot_requires_fixture_opt_in(self):
        self.assertIn("--provider-discovery-disabled", self.cli("--browser-pilot").stderr)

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
