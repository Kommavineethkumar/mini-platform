//! What a person saved is still there after trouble: a killed process, a damaged or empty file, a full disk, a data
//! move that fails halfway. Every test works on real files in a folder of its own.

use super::*;
use serde_json::json;

const NS: &str = "app:dev.mini.notes:local:ws_1";

/// A database as an earlier Mini left it: the first `version` steps, with a note, a setting and a workspace in it.
fn earlier(path: &Path, version: usize) {
    let conn = Connection::open(path).unwrap();
    conn.pragma_update(None, "journal_mode", "WAL").unwrap();
    for sql in &MIGRATIONS[..version] {
        conn.execute_batch(sql).unwrap();
    }
    conn.pragma_update(None, "user_version", version as i64).unwrap();
    conn.execute("INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, 'n1', '\"my note\"', 5)", [NS]).unwrap();
    conn.execute("INSERT INTO settings (key, value) VALUES ('theme', '\"dark\"')", []).unwrap();
    conn.execute("INSERT INTO local_workspaces (id, name, folder, created_at) VALUES ('local:ws_1', 'Writing', NULL, 1)", []).unwrap();
}

#[test]
fn a_database_of_every_earlier_version_opens_with_its_data() {
    for version in 1..=MIGRATIONS.len() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mini.db");
        earlier(&path, version);
        for _ in 0..2 {
            let s = Store::open(&path).unwrap();
            assert_eq!(s.schema_version().unwrap(), MIGRATIONS.len() as i64);
            assert_eq!(s.kv_get(NS, "n1").unwrap(), Some(json!("my note")), "from version {version}");
            assert_eq!(s.setting_get("theme").unwrap(), Some(json!("dark")));
            assert_eq!(s.workspace_get("local:ws_1").unwrap().unwrap().name, "Writing");
        }
    }
}

/// After an update that does not start, the Mini from before comes back by itself (`app_update_install::on_start`). It can
/// only open a database that is still in its own version, so a move that fails at any step must leave no step behind.
#[test]
fn a_move_to_a_newer_version_that_fails_leaves_the_database_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    earlier(&path, 5);
    {
        // Step 7 adds this column, so it fails there, after step 6.
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("ALTER TABLE rules ADD COLUMN meta_json TEXT").unwrap();
    }
    assert!(Store::open(&path).is_err());
    let conn = Connection::open(&path).unwrap();
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(version, 5, "the earlier Mini refuses a database of a later version");
    let step_6: i64 = conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE name = 'requests_created'", [], |r| r.get(0)).unwrap();
    assert_eq!(step_6, 0);
    let note: String = conn.query_row("SELECT value FROM kv WHERE key = 'n1'", [], |r| r.get(0)).unwrap();
    assert_eq!(note, "\"my note\"");
}

/// SQLite takes an empty file for a new database and deletes the journal beside it, with the saves still in it.
#[test]
fn an_empty_database_file_beside_a_journal_with_saves_is_refused_and_the_journal_stays() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    let wal = dir.path().join("mini.db-wal");
    {
        let s = Store::open(&path).unwrap();
        s.kv_set(NS, "n1", &json!("only in the journal")).unwrap();
        std::fs::copy(&wal, dir.path().join("kept")).unwrap();
    }
    std::fs::rename(dir.path().join("kept"), &wal).unwrap();
    let before = std::fs::read(&wal).unwrap();
    assert!(!before.is_empty());
    for empty in [true, false] {
        if empty {
            std::fs::write(&path, b"").unwrap();
        } else {
            std::fs::remove_file(&path).unwrap();
        }
        let e = Store::open(&path).err().expect("it does not start empty");
        assert_eq!(e.detail.unwrap()["reason"], "database_missing");
        assert_eq!(std::fs::read(&wal).unwrap(), before, "the journal is untouched");
        assert!(std::fs::metadata(&path).map_or(0, |m| m.len()) == 0, "nothing was written over it");
    }
}

/// The key file is made only after the database, so one without the other means that the database was lost.
#[test]
fn a_profile_that_was_in_use_does_not_start_empty_when_its_database_is_gone() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    let os = mini_seal::osstore::MemoryKeyStore::new();
    mini_seal::keyring::Keyring::create(&dir.path().join("keys"), &mini_seal::keyring::CreateOptions::new(&["kv"]), &os).unwrap();
    std::fs::write(&path, b"").unwrap();
    let e = Store::open_protected(&path).err().expect("it does not start empty");
    assert_eq!(e.detail.unwrap()["reason"], "database_missing");
    assert_eq!(std::fs::metadata(&path).unwrap().len(), 0);
}

/// A first start that was cut off right after the file was made is only that: there is nothing to lose.
#[test]
fn an_empty_database_file_of_a_first_start_is_used() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    std::fs::write(&path, b"").unwrap();
    std::fs::write(dir.path().join("mini.db-wal"), b"").unwrap();
    let s = Store::open(&path).unwrap();
    s.kv_set(NS, "n1", &json!(1)).unwrap();
}
