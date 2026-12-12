import hashlib
import json
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import backup as portal_backup


class BackupCompletenessTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.data = self.root / "data"
        self.blobs = self.data / "blobs"
        self.blobs.mkdir(parents=True)
        self.dest = self.root / "backup"
        self.report = self.data / "backup-report.json"
        self.previous_report = '{"takenAt": 1}'
        self.report.write_text(self.previous_report)
        self.db = sqlite3.connect(self.data / "portal.db")
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA wal_autocheckpoint=0")
        self.db.execute("""CREATE TABLE package_versions (
            package_id TEXT, version TEXT, blob_key TEXT, sha256 TEXT, size INTEGER,
            PRIMARY KEY (package_id, version)
        )""")
        self.db.commit()
        self.db.execute("PRAGMA wal_checkpoint(TRUNCATE)")

    def add_version(self, version, content):
        digest = hashlib.sha256(content).hexdigest()
        blob = self.blobs / digest
        blob.write_bytes(content)
        self.db.execute("INSERT INTO package_versions VALUES (?, ?, ?, ?, ?)",
                        ("dev.test.app", version, digest, digest, len(content)))
        self.db.commit()
        return blob

    def assert_rejected(self, online, reason):
        with self.assertRaisesRegex(ValueError, reason):
            portal_backup.backup(self.data, self.dest, online=online)
        self.assertFalse(self.dest.exists())
        self.assertEqual(self.report.read_text(), self.previous_report)

    def test_valid_versions_and_unreferenced_files_keep_existing_copy_format(self):
        old = self.add_version("1.0.0", b"old blob")
        new = self.add_version("2.0.0", b"new blob")
        (self.blobs / "unreferenced").write_bytes(b"orphan")
        (self.data / "other").write_bytes(b"cold-only file")

        for online in (False, True):
            with self.subTest(online=online):
                source_names = {p.name for p in self.data.iterdir()}
                self.assertEqual(portal_backup.backup(self.data, self.dest, online=online), str(self.report))
                self.assertGreater(json.loads(self.report.read_text())["takenAt"], 1)
                for name in (old.name, new.name, "unreferenced"):
                    self.assertEqual((self.dest / "blobs" / name).read_bytes(), (self.blobs / name).read_bytes())
                expected = {"portal.db", "blobs"} if online else source_names
                self.assertEqual({p.name for p in self.dest.iterdir()}, expected | {portal_backup.BACKUP_MANIFEST})
                shutil.rmtree(self.dest)

    def test_backs_up_an_exact_identity_and_checks_a_portable_copy(self):
        blob = self.add_version("1.0.0", b"valid package")
        portal_backup.backup(self.data, self.dest, online=True)
        report = json.loads(self.report.read_text())
        self.assertEqual(portal_backup.verify_backup_identity(self.dest), report)
        copied = self.root / "copied"
        shutil.copytree(self.dest, copied)
        self.assertEqual(portal_backup.verify_backup_identity(copied), report)
        (copied / "blobs" / blob.name).write_bytes(b"changed package")
        with self.assertRaisesRegex(ValueError, "do not match"):
            portal_backup.verify_backup_identity(copied)
        self.assertEqual(portal_backup.verify_backup_identity(self.dest), report)
        self.assertIsNone(portal_backup.verify_backup_identity(self.data))

    def test_new_backup_does_not_inherit_a_restored_identity_file(self):
        self.add_version("1.0.0", b"valid package")
        (self.data / portal_backup.BACKUP_MANIFEST).write_text("old manifest")
        portal_backup.backup(self.data, self.dest)
        one = portal_backup.verify_backup_identity(self.dest)
        second = self.root / "second"
        portal_backup.backup(self.data, second)
        two = portal_backup.verify_backup_identity(second)
        self.assertIsNotNone(one)
        self.assertIsNotNone(two)
        self.assertNotEqual(one["backupId"], two["backupId"])
        self.assertEqual((self.data / portal_backup.BACKUP_MANIFEST).read_text(), "old manifest")

    def test_rejects_older_version_if_its_blob_is_missing_or_corrupt(self):
        original = b"old blob"
        old = self.add_version("1.0.0", original)
        self.add_version("2.0.0", b"new blob")

        # Both version rows are only in the WAL, so a cold read must include it.
        for online in (False, True):
            for bad_bytes, reason in ((None, "missing"), (b"short", "size"), (b"bad blob", "SHA-256")):
                with self.subTest(online=online, reason=reason):
                    if bad_bytes is None:
                        old.unlink()
                    else:
                        old.write_bytes(bad_bytes)
                    self.assert_rejected(online, f"dev.test.app 1.0.0.*{reason}")
                    old.write_bytes(original)

    def test_cold_copy_rejects_corruption_outside_the_catalog(self):
        self.add_version("1.0.0", b"valid package")
        self.db.execute("CREATE TABLE tasks (value TEXT)")
        self.db.execute("INSERT INTO tasks VALUES ('recoverable task')")
        self.db.commit()
        page, = self.db.execute("SELECT rootpage FROM sqlite_schema WHERE name = 'tasks'").fetchone()
        size, = self.db.execute("PRAGMA page_size").fetchone()
        self.db.close()
        with (self.data / "portal.db").open("r+b") as db:
            db.seek((page - 1) * size)
            db.write(b"\0")

        self.assert_rejected(False, "integrity_check")

    def test_rejects_corruption_in_the_copied_blob(self):
        blob = self.add_version("1.0.0", b"good")
        copy_input = portal_backup.copy_input

        def corrupt_copy(src, dst, *, online):
            copy_input(src, dst, online=online)
            if src.name == "blobs":
                (dst / blob.name).write_bytes(b"evil")

        for online in (False, True):
            with self.subTest(online=online), patch.object(portal_backup, "copy_input", corrupt_copy):
                self.assert_rejected(online, "SHA-256")
                self.assertEqual(blob.read_bytes(), b"good")

    def test_rejects_mismatch_with_recorded_digest(self):
        self.add_version("1.0.0", b"good")
        self.db.execute("UPDATE package_versions SET sha256 = ?", ("0" * 64,))
        self.db.commit()

        for online in (False, True):
            with self.subTest(online=online):
                self.assert_rejected(online, "SHA-256")

    def test_cold_validation_leaves_a_checkpointed_copy_without_sidecars(self):
        self.add_version("1.0.0", b"checkpointed")
        self.assertEqual(self.db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone(), (0, 0, 0))
        self.db.close()
        for sidecar in self.data.glob("portal.db-*"):
            sidecar.unlink()

        self.assertEqual(portal_backup.backup(self.data, self.dest), str(self.report))
        self.assertEqual(list(self.dest.glob("portal.db-*")), [])

    def test_cold_validation_leaves_uncheckpointed_wal_without_a_new_shm(self):
        self.add_version("1.0.0", b"in the WAL")
        cold = self.root / "cold"
        shutil.copytree(self.data, cold, ignore=shutil.ignore_patterns("portal.db-shm"))

        portal_backup.backup(cold, self.dest)
        self.assertEqual((self.dest / "portal.db-wal").read_bytes(), (cold / "portal.db-wal").read_bytes())
        self.assertFalse((self.dest / "portal.db-shm").exists())

    def test_online_validation_uses_snapshot_rows(self):
        self.add_version("1.0.0", b"in snapshot")
        snapshot_database = portal_backup.snapshot_database

        def advance_source(db, snapshot):
            snapshot_database(db, snapshot)
            self.add_version("2.0.0", b"after snapshot").unlink()

        with patch.object(portal_backup, "snapshot_database", advance_source):
            self.assertEqual(portal_backup.backup(self.data, self.dest, online=True), str(self.report))


if __name__ == "__main__":
    unittest.main()
