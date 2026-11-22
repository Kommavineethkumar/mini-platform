"""Cold backup of a Portal data directory that records when it was taken.

usage: backup.py DATA_DIR DEST

Copies DATA_DIR to DEST (which must not exist), then writes DATA_DIR/backup-report.json = {"takenAt": <ms since epoch>}.
The Portal reads that file for the Server screen's "Backup" health line (GET /admin/health), so an operator can see
how old the last backup is against the backup policy. The report holds a time only: no path, no content.
Stop the portal first (or accept a copy of a database that is mid-write); this tool does not check.
"""
import json, os, shutil, sys, time


def backup(data, dest):
    shutil.copytree(data, dest)
    report = os.path.join(data, "backup-report.json")
    tmp = report + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"takenAt": int(time.time() * 1000)}, f)
    os.replace(tmp, report)
    return report


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    print(backup(sys.argv[1], sys.argv[2]))
