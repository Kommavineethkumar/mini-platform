"""Synthetic SQLite proof for the proposed receipt lifecycle. No Mini DB is opened."""
import sqlite3
import tempfile
from pathlib import Path

sql = """
CREATE TABLE projects(id TEXT PRIMARY KEY);
CREATE TABLE updates(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE TABLE receipts(
  org_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  update_id TEXT UNIQUE REFERENCES updates(id) ON DELETE SET NULL,
  reviewed_hash TEXT,
  PRIMARY KEY (org_id, project_id, author_id, operation_id),
  CHECK(update_id IS NULL OR reviewed_hash IS NOT NULL)
);
CREATE TRIGGER forget_deleted_body_hash
AFTER UPDATE OF update_id ON receipts
WHEN OLD.update_id IS NOT NULL AND NEW.update_id IS NULL
BEGIN
  UPDATE receipts SET reviewed_hash = NULL
  WHERE org_id = NEW.org_id AND project_id = NEW.project_id
    AND author_id = NEW.author_id AND operation_id = NEW.operation_id;
END;
"""

def connect(name):
    conn = sqlite3.connect(name)
    conn.execute("PRAGMA foreign_keys=ON")
    assert conn.execute("PRAGMA foreign_keys").fetchone() == (1,)
    return conn

def record(db, project, author, update, operation="fixture-op", digest="fixture-digest"):
    with db:
        db.execute("INSERT INTO updates VALUES (?, ?, ?)", (update, project, "same synthetic check-in"))
        db.execute("INSERT INTO receipts VALUES ('fixture-org', ?, ?, ?, ?, ?)", (project, author, operation, update, digest))

def read(db, project, author, operation="fixture-op"):
    return db.execute(
        """SELECT update_id, reviewed_hash FROM receipts
           WHERE org_id='fixture-org' AND project_id=? AND author_id=? AND operation_id=?""",
        (project, author, operation),
    ).fetchone()

with tempfile.TemporaryDirectory(prefix="mini-checkin-receipt-fixture-") as temp:
    name = Path(temp) / "fixture.db"
    db = connect(name)
    db.executescript(sql + "INSERT INTO projects VALUES ('p1'), ('p2');")
    record(db, "p1", "alice", "u1")
    record(db, "p1", "bob", "u2")
    record(db, "p2", "alice", "u3")
    assert read(db, "p1", "alice") == ("u1", "fixture-digest")
    assert read(db, "p1", "bob") == ("u2", "fixture-digest")
    assert read(db, "p2", "alice") == ("u3", "fixture-digest")
    assert read(db, "p2", "bob") is None
    assert read(db, "p1", "alice", "not-sent") is None
    db.close()

    db = connect(name)
    assert read(db, "p1", "alice") == ("u1", "fixture-digest")
    with db:
        db.execute("DELETE FROM updates WHERE id='u1'")
    assert read(db, "p1", "alice") == (None, None)
    try:
        record(db, "p1", "alice", "u-recreated")
    except sqlite3.IntegrityError:
        pass
    else:
        raise AssertionError("Removed receipt did not reserve original operation")
    assert db.execute("SELECT count(*) FROM updates WHERE id='u-recreated'").fetchone() == (0,)
    assert read(db, "p1", "bob") == ("u2", "fixture-digest")
    assert read(db, "p2", "alice") == ("u3", "fixture-digest")
    with db:
        db.execute("DELETE FROM projects WHERE id='p1'")
    assert read(db, "p1", "alice") is None
    assert read(db, "p1", "bob") is None
    assert read(db, "p2", "alice") == ("u3", "fixture-digest")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    db.close()

print("PASS: exact author/project scope, reopen, delete strips digest, duplicate insert rolls back, project cascade preserves other project")
