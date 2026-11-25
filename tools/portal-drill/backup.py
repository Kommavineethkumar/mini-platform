"""Back up a Portal data directory and record the backup for GET /admin/health."""
import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile
import time


ONLINE_INPUTS = ("blobs", "federation-keys.json", "knowledge/local", "knowledge/keys", "knowledge/known_hosts")


def copy_private_file(src, dst):
    shutil.copy2(src, dst)
    path = Path(dst)
    path.chmod((path.stat().st_mode & 0o700) | 0o400)


def copy_input(src, dst, *, online):
    # Preserve portable links inside a tree without reading files outside it.
    def check_links(directory, names):
        for name in names:
            path = Path(directory) / name
            if not path.is_symlink():
                continue
            target = path.readlink()
            normalized = Path(os.path.abspath(path.parent / target))
            if target.is_absolute() or not normalized.is_relative_to(src) or not path.resolve().is_relative_to(src):
                raise ValueError(f"backup input link must stay inside {src}: {path}")
        return ()

    if online and src.is_symlink():
        raise ValueError(f"backup input must be stored directly in the data directory: {src}")
    if online and not src.exists():
        return
    dst.parent.mkdir(exist_ok=True)
    if src.is_dir():
        shutil.copytree(src, dst, symlinks=online, ignore=check_links if online else None, copy_function=copy_private_file)
    else:
        copy_private_file(src, dst)


def snapshot_database(db, snapshot):
    snapshot.touch(mode=0o600, exist_ok=False)
    with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as source, \
            closing(sqlite3.connect(snapshot)) as target:
        source.backup(target)


def verify_database_and_package_blobs(dest):
    db = dest / "portal.db"
    wal, shm, journal = (dest / f"portal.db-{suffix}" for suffix in ("wal", "shm", "journal"))
    # Immutable SQLite reads skip the WAL. A cold copy can include committed WAL frames.
    has_sidecar = any(path.exists() and path.stat().st_size for path in (wal, journal))
    uri = db.resolve().as_uri() + ("?mode=ro" if has_sidecar else "?mode=ro&immutable=1")
    absent_sidecars = [path for path in (wal, shm) if not path.exists()]
    try:
        with closing(sqlite3.connect(uri, uri=True)) as copy:
            try:
                integrity = copy.execute("PRAGMA integrity_check").fetchall()
            except sqlite3.DatabaseError as error:
                raise ValueError("portal.db snapshot failed SQLite integrity_check") from error
            if integrity != [("ok",)]:
                raise ValueError("portal.db snapshot failed SQLite integrity_check")
            versions = copy.execute("SELECT package_id, version, blob_key, sha256, size FROM package_versions")
            for package_id, version, key, digest, size in versions:
                label = f"package {package_id} {version}"
                if not isinstance(key, str) or not re.fullmatch(r"[0-9a-f]{64}", key):
                    raise ValueError(f"{label}: invalid blob key")
                blob = dest / "blobs" / key
                if not blob.is_file():
                    raise ValueError(f"{label}: blob {key} is missing or not a regular file")
                checksum = hashlib.sha256()
                copied_size = 0
                with blob.open("rb") as file:
                    for chunk in iter(lambda: file.read(1024 * 1024), b""):
                        copied_size += len(chunk)
                        checksum.update(chunk)
                if copied_size != size:
                    raise ValueError(f"{label}: blob {key} size mismatch (expected {size}, got {copied_size})")
                if checksum.hexdigest() != digest:
                    raise ValueError(f"{label}: blob {key} SHA-256 mismatch")
    finally:
        for path in absent_sidecars:
            path.unlink(missing_ok=True)


def backup(data, dest, *, online=False):
    data, dest = Path(data).resolve(strict=True), Path(dest)
    if not data.is_dir():
        raise NotADirectoryError(data)
    if dest.resolve().is_relative_to(data):
        raise ValueError("backup destination must be outside the source data directory")
    dest.mkdir(mode=0o700, parents=True)
    taken_at = int(time.time() * 1000)
    try:
        if online:
            if (data / "portal.db").is_symlink() or (data / "knowledge").is_symlink():
                raise ValueError("portal.db and knowledge must be stored directly in the data directory")
            snapshot_database(data / "portal.db", dest / "portal.db")
            inputs = (data / name for name in ONLINE_INPUTS)
        else:
            inputs = data.iterdir()
        for src in inputs:
            copy_input(src, dest / src.relative_to(data), online=online)
        verify_database_and_package_blobs(dest)
    except BaseException:
        shutil.rmtree(dest)
        raise

    report = data / "backup-report.json"
    fd, tmp = tempfile.mkstemp(dir=data, prefix=".backup-report-")
    try:
        with os.fdopen(fd, "w") as f:
            json.dump({"takenAt": taken_at}, f)
        os.replace(tmp, report)
    finally:
        Path(tmp).unlink(missing_ok=True)
    return str(report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--online", action="store_true", help="snapshot SQLite while the Portal runs; default is a cold copy")
    parser.add_argument("data", help="Portal data directory")
    parser.add_argument("dest", help="new backup directory")
    args = parser.parse_args()
    try:
        print(backup(args.data, args.dest, online=args.online))
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, f"backup failed: {error}\n")
