//! The migration helper against a real SQLite file in WAL mode, the way `mini-store` will use it:
//! plaintext in, a kill in the middle, resume, checkpoint and VACUUM, then no trace of the plaintext in
//! the database file or the WAL (design § 11 DP3 and DP4 acceptance tests, library side).

use mini_seal::keyring::{CreateOptions, Keyring};
use mini_seal::migrate::{run, Flow, MigrationState, Options, Page, Row, RowSource, Update};
use mini_seal::osstore::MemoryKeyStore;
use mini_seal::sealer::Sealer;
use mini_seal::{Aad, SealError};
use rusqlite::{params, Connection};
use std::path::Path;

const MARKER: &str = "UNIQUE-MARKER-4f1c9a7e-private-chat-text";

fn aad(ns: &str, key: &str) -> Aad {
    Aad::new("kv", "kv", "value").key(ns).key(key)
}

struct Kv<'a>(&'a mut Connection);

impl RowSource for Kv<'_> {
    fn page(&mut self, after: Option<&str>, limit: usize) -> mini_seal::Result<Page> {
        let after: i64 = after.map(|a| a.parse().unwrap_or(0)).unwrap_or(0);
        let mut st = self
            .0
            .prepare("SELECT rowid, namespace, key, value FROM kv WHERE rowid > ?1 ORDER BY rowid LIMIT ?2")
            .map_err(|e| SealError::Source(e.to_string()))?;
        let rows: Vec<Row> = st
            .query_map(params![after, limit as i64], |r| {
                let (id, ns, key, value): (i64, String, String, String) =
                    (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?);
                Ok(Row {
                    id: id.to_string(),
                    aad: aad(&ns, &key),
                    value,
                })
            })
            .and_then(|it| it.collect())
            .map_err(|e| SealError::Source(e.to_string()))?;
        let next = if rows.len() == limit {
            rows.last().map(|r| r.id.clone())
        } else {
            None
        };
        Ok(Page { rows, next })
    }

    fn apply(&mut self, updates: &[Update]) -> mini_seal::Result<Vec<bool>> {
        let tx = self
            .0
            .transaction()
            .map_err(|e| SealError::Source(e.to_string()))?;
        let mut out = Vec::new();
        for u in updates {
            let n = tx
                .execute(
                    "UPDATE kv SET value = ?1 WHERE rowid = ?2 AND value = ?3",
                    params![u.value, u.id.parse::<i64>().unwrap_or(-1), u.expected],
                )
                .map_err(|e| SealError::Source(e.to_string()))?;
            out.push(n == 1);
        }
        tx.commit().map_err(|e| SealError::Source(e.to_string()))?;
        Ok(out)
    }
}

fn open(path: &Path) -> Connection {
    let c = Connection::open(path).unwrap();
    c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;")
        .unwrap();
    c.execute_batch("CREATE TABLE IF NOT EXISTS kv (namespace TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (namespace, key));")
        .unwrap();
    c
}

/// Everything on disk that belongs to the database: file, WAL and shared-memory index.
fn raw_bytes(db: &Path) -> Vec<u8> {
    let mut all = Vec::new();
    for ext in ["", "-wal", "-shm"] {
        let mut p = db.as_os_str().to_owned();
        p.push(ext);
        if let Ok(b) = std::fs::read(&p) {
            all.extend(b);
        }
    }
    all
}

fn contains(hay: &[u8], needle: &str) -> bool {
    hay.windows(needle.len()).any(|w| w == needle.as_bytes())
}

#[test]
fn kill_in_the_middle_resume_then_no_plaintext_left() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("mini.db");
    {
        let mut c = open(&db);
        let tx = c.transaction().unwrap();
        for i in 0..1000 {
            tx.execute(
                "INSERT INTO kv (namespace, key, value) VALUES ('dev.mini.agent', ?1, ?2)",
                params![
                    format!("conv:{i:04}"),
                    format!("{{\"text\":\"{MARKER} #{i}\"}}")
                ],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }
    assert!(
        contains(&raw_bytes(&db), MARKER),
        "setup: the plaintext is on disk before the migration"
    );

    let kdir = dir.path().join("keys");
    let os = MemoryKeyStore::new();
    let created = Keyring::create(&kdir, &CreateOptions::new(&["kv"]), &os).unwrap();
    let sealer = created.unlocked.sealer("kv").unwrap();
    let mut state = MigrationState::new();

    // First process: runs two batches, then is "killed" (state persisted only through the callback).
    let saved = {
        let mut c = open(&db);
        let mut saved = String::new();
        let mut batches = 0;
        run(
            &sealer,
            &mut Kv(&mut c),
            &mut state,
            &Options::default(),
            &mut |s| {
                saved = serde_json::to_string(s).unwrap();
                batches += 1;
                if batches == 2 {
                    Flow::Stop
                } else {
                    Flow::Continue
                }
            },
        )
        .unwrap();
        assert!(!state.done);
        saved
    }; // connection dropped: the process "died"

    // Second process: a fresh connection, the saved state, and a keyring unlocked again from the OS slot.
    let unlocked = Keyring::open(&kdir).unwrap().unlock_with_os(&os).unwrap();
    let sealer = unlocked.sealer("kv").unwrap();
    let mut state: MigrationState = serde_json::from_str(&saved).unwrap();
    assert_eq!(state.sealed, 400);
    let mut c = open(&db);
    run(
        &sealer,
        &mut Kv(&mut c),
        &mut state,
        &Options::default(),
        &mut |_| Flow::Continue,
    )
    .unwrap();
    assert!(state.done && state.is_clean());
    assert_eq!(state.sealed, 1000);

    // Reads through the sealer give the original text back, bound to each row.
    let (v,): (String,) = c
        .query_row("SELECT value FROM kv WHERE key='conv:0042'", [], |r| {
            Ok((r.get(0)?,))
        })
        .unwrap();
    assert!(v.starts_with("mini-seal:1:1:"));
    assert!(sealer
        .open_text(&v, &aad("dev.mini.agent", "conv:0042"))
        .unwrap()
        .contains("#42"));

    // Host's finishing steps (design § 9): checkpoint the WAL, VACUUM.
    c.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")
        .unwrap();
    drop(c);
    assert!(
        !contains(&raw_bytes(&db), MARKER),
        "no plaintext in the database file or the WAL after VACUUM"
    );
}

#[test]
fn swapping_two_rows_ciphertexts_is_detected() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("mini.db");
    let c = open(&db);
    let os = MemoryKeyStore::new();
    let created =
        Keyring::create(&dir.path().join("keys"), &CreateOptions::new(&["kv"]), &os).unwrap();
    let sealer = created.unlocked.sealer("kv").unwrap();
    for (k, v) in [("a", "text of a"), ("b", "text of b")] {
        let sealed = sealer.seal_text(v, &aad("app", k)).unwrap();
        c.execute(
            "INSERT INTO kv (namespace, key, value) VALUES ('app', ?1, ?2)",
            params![k, sealed],
        )
        .unwrap();
    }
    let get = |c: &Connection, k: &str| -> String {
        c.query_row("SELECT value FROM kv WHERE key=?1", [k], |r| r.get(0))
            .unwrap()
    };
    assert!(sealer.open_text(&get(&c, "a"), &aad("app", "a")).is_ok());
    // an attacker with the file swaps the two values
    let (a, b) = (get(&c, "a"), get(&c, "b"));
    c.execute("UPDATE kv SET value=?1 WHERE key='a'", [&b])
        .unwrap();
    c.execute("UPDATE kv SET value=?1 WHERE key='b'", [&a])
        .unwrap();
    assert!(matches!(
        sealer.open_text(&get(&c, "a"), &aad("app", "a")),
        Err(SealError::OpenFailed)
    ));
    assert!(matches!(
        sealer.open_text(&get(&c, "b"), &aad("app", "b")),
        Err(SealError::OpenFailed)
    ));
    // and the same value moved to another namespace
    assert!(matches!(
        sealer.open_text(&a, &aad("other-app", "a")),
        Err(SealError::OpenFailed)
    ));
}

/// The production Argon2id settings, end to end, and how long they take here (printed with --nocapture).
#[test]
fn passphrase_slot_with_production_parameters() {
    let dir = tempfile::tempdir().unwrap();
    let os = MemoryKeyStore::new();
    os.set_unavailable(Some("no keyring in this test"));
    let t = std::time::Instant::now();
    let created = Keyring::create(
        dir.path(),
        &CreateOptions {
            passphrase: Some("a long enough passphrase"),
            ..CreateOptions::new(&["kv"])
        },
        &os,
    )
    .unwrap();
    let create_ms = t.elapsed().as_millis();
    let sealed = created
        .unlocked
        .sealer("kv")
        .unwrap()
        .seal_text("x", &aad("a", "b"))
        .unwrap();
    drop(created);
    let t = std::time::Instant::now();
    let u = Keyring::open(dir.path())
        .unwrap()
        .unlock_with_passphrase("a long enough passphrase")
        .unwrap();
    let unlock_ms = t.elapsed().as_millis();
    eprintln!(
        "argon2id 64 MiB, t=3: create {create_ms} ms, unlock {unlock_ms} ms (this build profile)"
    );
    assert!(u
        .sealer("kv")
        .unwrap()
        .open_text(&sealed, &aad("a", "b"))
        .is_ok());
    assert!(Keyring::open(dir.path())
        .unwrap()
        .unlock_with_passphrase("a different passphrase")
        .is_err());
}
