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

/// A profile the host used: a key file, and a database whose saves are still in the journal, as after a kill.
fn killed(saves: usize) -> (tempfile::TempDir, PathBuf, PathBuf) {
    let made = tempfile::tempdir().unwrap();
    let from = made.path().join("mini.db");
    let s = Store::open(&from).unwrap();
    for n in 0..saves {
        s.kv_set(NS, &format!("n{n:03}"), &json!("x".repeat(9000))).unwrap();
    }
    let dir = tempfile::tempdir().unwrap();
    let (path, wal) = (dir.path().join("mini.db"), dir.path().join("mini.db-wal"));
    std::fs::copy(&from, &path).unwrap();
    std::fs::copy(made.path().join("mini.db-wal"), &wal).unwrap();
    let os = mini_seal::osstore::MemoryKeyStore::new();
    mini_seal::keyring::Keyring::create(&dir.path().join("keys"), &mini_seal::keyring::CreateOptions::new(&["kv"]), &os).unwrap();
    (dir, path, wal)
}

fn copies(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.to_string_lossy().contains(".damaged-")).collect();
    v.sort();
    v
}

/// What a kv table holds, by a plain connection: the sealed columns are locked in a store without keys.
fn saves(path: &Path) -> i64 {
    Connection::open(path).unwrap().query_row("SELECT COUNT(*) FROM kv", [], |r| r.get(0)).unwrap()
}

/// The key file is made only after the database, so one without the other means that the database was lost.
#[test]
fn a_profile_that_was_in_use_does_not_start_empty_when_its_database_is_gone() {
    type Damage = fn(&Path, &Path);
    let damages: [(&str, Damage); 5] = [
        ("an empty database", |db, wal| {
            std::fs::write(db, b"").unwrap();
            std::fs::remove_file(wal).unwrap();
        }),
        ("no database", |db, wal| {
            std::fs::remove_file(db).unwrap();
            std::fs::remove_file(wal).unwrap();
        }),
        ("no journal", |_, wal| std::fs::remove_file(wal).unwrap()),
        ("an empty journal", |_, wal| std::fs::write(wal, b"").unwrap()),
        ("a journal whose start is damaged", |_, wal| {
            let mut b = std::fs::read(wal).unwrap();
            b[..32].fill(7);
            std::fs::write(wal, b).unwrap();
        }),
    ];
    for (what, damage) in damages {
        let (dir, path, wal) = killed(20);
        damage(&path, &wal);
        let before = (std::fs::read(&path).ok(), std::fs::read(&wal).ok());
        let e = Store::open_protected(&path).err().unwrap_or_else(|| panic!("{what}: it does not start empty"));
        assert_eq!(e.detail.unwrap()["reason"], "database_missing", "{what}");
        assert_eq!((std::fs::read(&path).ok(), std::fs::read(&wal).ok()), before, "{what}: nothing was changed");
        assert!(copies(dir.path()).is_empty());
    }
}

/// SQLite reads a journal up to the first damaged page and writes over the rest.
#[test]
fn a_journal_damaged_in_the_middle_is_kept_before_it_is_written_over() {
    let (dir, path, wal) = killed(60);
    let mut bytes = std::fs::read(&wal).unwrap();
    let middle = bytes.len() / 2;
    bytes[middle..middle + 64].fill(0xa5);
    std::fs::write(&wal, &bytes).unwrap();
    {
        let s = Store::open_protected(&path).unwrap();
        let kept = s.kept_copy().expect("it says so").to_path_buf();
        assert!(kept.starts_with(dir.path()));
        let left = saves(&path);
        assert!((10..60).contains(&left), "the saves before the damage are here: {left}");
        assert_eq!(copies(dir.path()).len(), 2);
        let mut journal = kept.into_os_string();
        journal.push("-wal");
        assert_eq!(std::fs::read(journal).unwrap(), bytes, "every byte of it");
        s.setting_set("later", &json!(1)).unwrap();
    }
    let s = Store::open_protected(&path).unwrap();
    assert!(s.kept_copy().is_none(), "found once");
    assert_eq!(copies(dir.path()).len(), 2);
}

/// What a stop at any moment leaves is no damage: a page written in part, older pages after the last save, and pages of a
/// change that was never finished.
#[test]
fn a_journal_cut_off_by_a_stop_is_no_damage() {
    let (_dir, _, wal) = killed(3);
    let whole = std::fs::read(wal).unwrap();
    for cut in [33, 40, 60, 2000, 4120, 4152 + 100, 3 * 4120 + 32 + 24] {
        let (dir, path, wal) = killed(3);
        // The rest of an older journal was there before: other salts.
        let mut bytes = whole.clone();
        let end = bytes.len() - cut;
        bytes[end..].fill(0x11);
        std::fs::write(&wal, &bytes).unwrap();
        let s = Store::open_protected(&path).unwrap();
        assert!(s.kept_copy().is_none(), "cut {cut} bytes before the end");
        assert!(copies(dir.path()).is_empty());
    }
    // A change larger than the page cache goes to the journal before it is finished, and is taken back.
    let (dir, path, _) = killed(3);
    {
        let conn = Connection::open(&path).unwrap();
        conn.pragma_update(None, "cache_size", 5).unwrap();
        conn.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
        conn.execute_batch("BEGIN").unwrap();
        for n in 0..200 {
            conn.execute("INSERT INTO kv VALUES ('app:big:x', ?1, ?2, 1)", params![n.to_string(), "z".repeat(9000)]).unwrap();
        }
        conn.execute_batch("ROLLBACK; INSERT INTO settings VALUES ('small', '1');").unwrap();
        let wal = std::fs::read(dir.path().join("mini.db-wal")).unwrap();
        assert!(wal.len() > 1_000_000, "the change did reach the journal: {}", wal.len());
        assert_eq!(crate::damage::before_opening(&path).unwrap(), None);
    }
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

#[test]
fn damaged_pages_are_found_and_a_copy_is_kept_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    {
        let s = Store::open(&path).unwrap();
        for n in 0..200 {
            s.kv_set(NS, &format!("n{n:03}"), &json!("x".repeat(3000))).unwrap();
        }
        s.checkpoint().unwrap();
        assert_eq!(s.keep_if_damaged().unwrap(), None);
    }
    let mut bytes = std::fs::read(&path).unwrap();
    let at = bytes.len() / 2 / 4096 * 4096;
    bytes[at..at + 8192].fill(0xa5);
    std::fs::write(&path, &bytes).unwrap();
    let s = Store::open(&path).unwrap();
    let (copy, new) = s.keep_if_damaged().unwrap().expect("it is damaged");
    assert!(new);
    assert_eq!(std::fs::read(&copy).unwrap(), bytes);
    assert_eq!(s.keep_if_damaged().unwrap(), Some((copy, false)), "one copy is enough");
    s.kv_set(NS, "later", &json!(1)).unwrap();
}

/// The connection's own limit on pages stands for a full disk: SQLite answers both the same way.
#[test]
fn a_save_on_a_full_disk_is_an_error_and_what_was_there_stays() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    s.kv_set(NS, "n1", &json!("before")).unwrap();
    let pages: i64 = s.conn().query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    s.conn().query_row(&format!("PRAGMA max_page_count = {}", pages + 2), [], |r| r.get::<_, i64>(0)).unwrap();
    let e = s.kv_set(NS, "n1", &json!("y".repeat(100_000))).unwrap_err();
    assert!(e.message.contains("disk is full"), "{}", e.message);
    let big = json!("z".repeat(100_000));
    let row = RestoreRow { namespace: NS, key: "n2", value: &big, updated_at: 9 };
    let input = RestoreInput { kv: vec![row], vault_mark: "m".into(), ..Default::default() };
    assert!(s.restore_apply(input, &RestoreOptions::default()).is_err());
    assert_eq!(s.kv_get(NS, "n1").unwrap(), Some(json!("before")));
    assert_eq!(s.kv_get(NS, "n2").unwrap(), None);
    assert_eq!(s.setting_get(VAULT_MARK).unwrap(), None, "the vault follows only what was written");
}

/// The desktop tells the person by the reason what is wrong and what to do (`mini-desktop/src/start_message.rs`).
#[test]
fn a_file_that_is_no_database_is_refused_with_its_reason_and_stays() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    std::fs::write(&path, vec![7u8; 8192]).unwrap();
    let e = Store::open_protected(&path).err().expect("refused");
    assert_eq!(e.detail.unwrap()["reason"], "database_damaged");
    assert_eq!(std::fs::read(&path).unwrap(), vec![7u8; 8192]);
}

/// A backup reads these a page at a time, and takes a short page for the last one.
#[test]
fn a_damaged_request_visit_or_activity_row_is_passed_over_and_the_pages_go_on() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    let os = mini_seal::osstore::MemoryKeyStore::new();
    let keys = mini_seal::Keyring::create(&dir.path().join("keys"), &mini_seal::CreateOptions::new(&protect::STORES), &os).unwrap().unlocked;
    s.protection().install(&keys).unwrap();
    for n in 0..5i64 {
        let actor = HistoryActor { kind: "user".into(), run: None, app: None, profile: None };
        s.history_insert(&HistoryEntry { id: format!("h{n}"), url: "https://a.example".into(), title: "A".into(), visited_at: n, actor, workspace: None }).unwrap();
        let event = json!({ "id": format!("a{n}"), "at": n, "actor": { "kind": "user" }, "kind": "test", "summary": "Did", "result": "ok" });
        s.activity_insert(&serde_json::from_value(event).unwrap()).unwrap();
        let request = json!({ "id": format!("r{n}"), "kind": "action", "status": "allowed", "actor": { "kind": "user" }, "summary": "May it", "risk": "low", "routedTo": "user", "createdAt": n, "expiresAt": 99 });
        s.request_insert(&serde_json::from_value(request).unwrap()).unwrap();
    }
    s.conn()
        .execute_batch(
            "UPDATE history SET title = substr(title, 1, 30) WHERE id = 'h3';
             UPDATE activity SET json = substr(json, 1, 30) WHERE id = 'a3';
             UPDATE requests SET json = substr(json, 1, 30) WHERE id = 'r3';",
        )
        .unwrap();
    let visits = |before| s.history_query_page(&HistoryQuery { limit: 2, ..Default::default() }, before).unwrap().into_iter().map(|h| h.id).collect::<Vec<_>>();
    assert_eq!((visits(None), visits(Some((2, "h2")))), (vec!["h4".into(), "h2".into()], vec!["h1".to_string(), "h0".into()]));
    let found = s.history_query(&HistoryQuery { q: Some("example".into()), limit: 9, ..Default::default() }).unwrap();
    assert_eq!(found.len(), 4);
    let rows = |before| s.activity_query_page(&ActivityQuery { limit: 2, ..Default::default() }, before).unwrap().into_iter().map(|a| a.id).collect::<Vec<_>>();
    assert_eq!((rows(None), rows(Some((2, "a2")))), (vec!["a4".into(), "a2".into()], vec!["a1".to_string(), "a0".into()]));
    assert_eq!(s.request_list(None, 10).unwrap().into_iter().map(|r| r.id).collect::<Vec<_>>(), ["r4", "r2", "r1", "r0"]);

    s.protection().set_locked("test");
    assert!(s.request_list(None, 10).is_err(), "locked is not damaged");
    assert!(s.history_query_page(&HistoryQuery { limit: 2, ..Default::default() }, None).is_err());
}

/// The other program of the test below: it opens the database, looks, and closes it, as `mini doctor` does.
#[test]
fn another_program_looks() {
    let Ok(path) = std::env::var("MINI_LOOK_TEST_DB") else { return };
    let conn = Connection::open(path).unwrap();
    let seen = conn.query_row("SELECT COUNT(*) FROM kv", [], |r| r.get::<_, i64>(0));
    println!("LOOKED {seen:?}");
}

fn look_from_another_program(path: &Path) {
    let out = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "durability_tests::another_program_looks", "--nocapture"])
        .env("MINI_LOOK_TEST_DB", path)
        .output()
        .unwrap();
    assert!(String::from_utf8_lossy(&out.stdout).contains("LOOKED"), "{out:?}");
}

/// Another program may only start the journal's index (`-shm`) again when nobody has it open. Mini's own look at that file
/// must not let go of the lock that says so.
#[test]
fn a_program_that_looks_during_a_save_takes_no_earlier_save_away() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    let s = Store::open(&path).unwrap();
    for n in 0..20 {
        s.kv_set(NS, &format!("n{n:02}"), &json!("x".repeat(3000))).unwrap();
    }
    for round in 0..2 {
        {
            let mut conn = s.conn();
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap();
            tx.execute("INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, '1', 5)", params![NS, format!("later{round}")]).unwrap();
            look_from_another_program(&path);
            tx.commit().unwrap();
        }
        assert_eq!(saves(&path), 21 + round);
        assert_eq!(s.kv_list(NS, "").unwrap().len() as i64, 21 + round);
        // This looks at the index afresh.
        s.checkpoint().unwrap();
        for n in 0..20 {
            s.kv_set(NS, &format!("n{n:02}"), &json!("y".repeat(3000))).unwrap();
        }
    }
    drop(s);
    let s = Store::open(&path).unwrap();
    for n in 0..20 {
        assert_eq!(s.kv_get(NS, &format!("n{n:02}")).unwrap(), Some(json!("y".repeat(3000))));
    }
}

/// The other program of the test below: it asks for the database file alone, as SQLite does before it deletes a journal that it
/// takes to be the last one's. (Newer ones look at the index too, the ones that come with a computer often do not.)
#[cfg(unix)]
#[test]
fn another_program_asks_for_the_database_alone() {
    use std::os::fd::AsRawFd;
    let Ok(path) = std::env::var("MINI_ALONE_TEST_DB") else { return };
    let file = std::fs::OpenOptions::new().read(true).write(true).open(path).unwrap();
    // SAFETY: a plain struct that is filled in below, and an open file.
    let got = unsafe {
        let mut lock: libc::flock = std::mem::zeroed();
        (lock.l_type, lock.l_whence) = (libc::F_WRLCK as _, libc::SEEK_SET as _);
        (lock.l_start, lock.l_len) = (0x4000_0002, 510);
        libc::fcntl(file.as_raw_fd(), libc::F_SETLK, &lock)
    };
    println!("{}", if got == 0 { "ALONE" } else { "IN USE" });
}

/// The database file is read whole when a copy of a damaged one is kept. A program that then takes it for unused deletes the
/// journal under Mini, and what is saved after that is gone at the next start.
#[cfg(unix)]
#[test]
fn a_database_is_still_in_use_after_a_copy_of_it_was_kept() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    {
        let s = Store::open(&path).unwrap();
        for n in 0..200 {
            s.kv_set(NS, &format!("n{n:03}"), &json!("x".repeat(3000))).unwrap();
        }
        s.checkpoint().unwrap();
    }
    let mut bytes = std::fs::read(&path).unwrap();
    let at = bytes.len() / 2 / 4096 * 4096;
    bytes[at..at + 8192].fill(0xa5);
    std::fs::write(&path, &bytes).unwrap();
    let answer = || {
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "durability_tests::another_program_asks_for_the_database_alone", "--nocapture"])
            .env("MINI_ALONE_TEST_DB", &path)
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).into_owned()
    };
    let s = Store::open(&path).unwrap();
    assert!(answer().contains("IN USE"));
    assert!(s.keep_if_damaged().unwrap().is_some_and(|(_, new)| new));
    assert!(answer().contains("IN USE"), "a copy lets go of nothing");
    drop(s);
    assert!(answer().contains("ALONE"));
}
