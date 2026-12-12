//! `Store::kv_compare_exchange_many`: all checks, upserts and deletes of one namespace commit together or not at
//! all - wrong or absent-vs-null checks, triggers that abort after earlier valid writes, locked protection, sealed
//! rows, contention, docs index hooks and core revisions.

use mini_store::mini_contract::ErrorCode;
use mini_store::{DocsPrewarm, DocsSearch, Store, KV_BATCH_MAX_KEYS};
use serde_json::{json, Value};
use std::sync::Arc;

const NS: &str = "app:batch:";

fn open() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    (dir, s)
}

fn raw(dir: &tempfile::TempDir) -> rusqlite::Connection {
    rusqlite::Connection::open(dir.path().join("mini.db")).unwrap()
}

fn check(key: &str, v: Option<Value>) -> (String, Option<Value>) {
    (key.to_string(), v)
}

fn put(key: &str, v: Value) -> (String, String) {
    (key.to_string(), v.to_string())
}

fn keys(k: &[&str]) -> Vec<String> {
    k.iter().map(|s| s.to_string()).collect()
}

/// Every row of `NS` as `(key, value)` in key order, unsealed.
fn rows(s: &Store, ns: &str) -> Vec<(String, Value)> {
    let mut v = s.kv_get_prefix(ns, "").unwrap();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    v
}

#[test]
fn absent_differs_from_json_null() {
    let (_d, s) = open();
    s.kv_set(NS, "nul", &Value::Null).unwrap();
    // Stored null is not absent.
    assert!(!s
        .kv_compare_exchange_many(NS, &[check("nul", None)], &[put("w", json!(1))], &[])
        .unwrap());
    // Absent is not null.
    assert!(!s
        .kv_compare_exchange_many(
            NS,
            &[check("gone", Some(Value::Null))],
            &[put("w", json!(1))],
            &[]
        )
        .unwrap());
    assert_eq!(s.kv_get(NS, "w").unwrap(), None);
    assert!(s
        .kv_compare_exchange_many(
            NS,
            &[check("nul", Some(Value::Null)), check("gone", None)],
            &[put("w", json!(1))],
            &[]
        )
        .unwrap());
    assert_eq!(s.kv_get(NS, "w").unwrap(), Some(json!(1)));
}

#[test]
fn one_wrong_check_writes_nothing() {
    let (_d, s) = open();
    s.kv_set(NS, "a", &json!(1)).unwrap();
    s.kv_set(NS, "b", &json!({ "x": [1, 2] })).unwrap();
    s.kv_set(NS, "old", &json!("evict me")).unwrap();
    let before = rows(&s, NS);
    // First check right, second wrong: no upsert and no delete happen.
    assert!(!s
        .kv_compare_exchange_many(
            NS,
            &[
                check("a", Some(json!(1))),
                check("b", Some(json!({ "x": [1] })))
            ],
            &[put("a", json!(2)), put("new", json!(true))],
            &keys(&["old"])
        )
        .unwrap());
    assert_eq!(rows(&s, NS), before);
    // Object key order does not matter, values compare as JSON.
    assert!(s
        .kv_compare_exchange_many(
            NS,
            &[
                check("a", Some(json!(1))),
                check("b", Some(json!({ "x": [1, 2] })))
            ],
            &[put("a", json!(2)), put("new", json!(true))],
            &keys(&["old"])
        )
        .unwrap());
    assert_eq!(
        rows(&s, NS),
        vec![
            ("a".into(), json!(2)),
            ("b".into(), json!({ "x": [1, 2] })),
            ("new".into(), json!(true)),
        ]
    );
    // Deleting an absent key is not an error; a pure check writes nothing and succeeds.
    assert!(s
        .kv_compare_exchange_many(NS, &[], &[], &keys(&["never"]))
        .unwrap());
    assert!(s
        .kv_compare_exchange_many(NS, &[check("a", Some(json!(2)))], &[], &[])
        .unwrap());
    assert!(s.kv_compare_exchange_many(NS, &[], &[], &[]).unwrap());
}

#[test]
fn trigger_abort_after_valid_writes_rolls_everything_back() {
    let (d, s) = open();
    s.kv_set(NS, "keep", &json!(1)).unwrap();
    s.kv_set(NS, "d", &json!(2)).unwrap();
    raw(&d)
        .execute_batch(
            "CREATE TRIGGER boom_put BEFORE INSERT ON kv WHEN NEW.namespace = 'app:batch:' AND NEW.key = 'boom'
               BEGIN SELECT RAISE(ABORT, 'boom'); END;
             CREATE TRIGGER boom_del BEFORE DELETE ON kv WHEN OLD.namespace = 'app:batch:' AND OLD.key = 'keep'
               BEGIN SELECT RAISE(ABORT, 'keep'); END;",
        )
        .unwrap();
    let before = rows(&s, NS);
    // Upserts run before deletes: `a` is written, then `boom` aborts.
    assert!(s
        .kv_compare_exchange_many(
            NS,
            &[check("d", Some(json!(2)))],
            &[put("a", json!(1)), put("boom", json!(2))],
            &keys(&["d"])
        )
        .is_err());
    assert_eq!(rows(&s, NS), before);
    // Every upsert and an earlier delete succeed, then the last delete aborts.
    assert!(s
        .kv_compare_exchange_many(NS, &[], &[put("a", json!(1))], &keys(&["d", "keep"]))
        .is_err());
    assert_eq!(rows(&s, NS), before);
    // The writer is usable afterwards and nothing is left half-open.
    assert!(s
        .kv_compare_exchange_many(
            NS,
            &[check("d", Some(json!(2)))],
            &[put("a", json!(3))],
            &keys(&["d"])
        )
        .unwrap());
    assert_eq!(
        rows(&s, NS),
        vec![("a".into(), json!(3)), ("keep".into(), json!(1))]
    );
}

#[test]
fn core_revisions_move_only_on_a_commit_with_writes() {
    let (d, s) = open();
    let ns = "core:batch-test";
    let r0 = s.kv_core_revision();
    assert!(!s
        .kv_compare_exchange_many(
            ns,
            &[check("x", Some(json!(1)))],
            &[put("x", json!(2))],
            &[]
        )
        .unwrap());
    assert!(s
        .kv_compare_exchange_many(ns, &[check("x", None)], &[], &[])
        .unwrap());
    assert_eq!(s.kv_core_revision(), r0, "conflict and pure check");
    raw(&d)
        .execute_batch(
            "CREATE TRIGGER boom BEFORE INSERT ON kv WHEN NEW.key = 'boom' BEGIN SELECT RAISE(ABORT, 'boom'); END;",
        )
        .unwrap();
    assert!(s
        .kv_compare_exchange_many(ns, &[], &[put("x", json!(1)), put("boom", json!(1))], &[])
        .is_err());
    assert_eq!(s.kv_core_revision(), r0, "rolled back");
    assert!(s
        .kv_compare_exchange_many(ns, &[check("x", None)], &[put("x", json!(1))], &[])
        .unwrap());
    assert!(s.kv_core_revision() > r0);
}

#[test]
fn invalid_batches_are_refused_before_any_write() {
    let (_d, s) = open();
    s.kv_set(NS, "a", &json!(1)).unwrap();
    let before = rows(&s, NS);
    let code = |r: mini_store::mini_contract::MiniResult<bool>| r.unwrap_err().code;
    assert_eq!(
        code(s.kv_compare_exchange_many(NS, &[], &[put("a", json!(2)), put("a", json!(3))], &[])),
        ErrorCode::InvalidInput
    );
    assert_eq!(
        code(s.kv_compare_exchange_many(NS, &[], &[put("a", json!(2))], &keys(&["a"]))),
        ErrorCode::InvalidInput
    );
    let many: Vec<String> = (0..=KV_BATCH_MAX_KEYS).map(|i| format!("k{i}")).collect();
    assert_eq!(
        code(s.kv_compare_exchange_many(NS, &[], &[], &many)),
        ErrorCode::InvalidInput
    );
    let huge = vec![("big".to_string(), format!("\"{}\"", "x".repeat(17 << 20)))];
    assert_eq!(
        code(s.kv_compare_exchange_many(NS, &[], &huge, &[])),
        ErrorCode::InvalidInput
    );
    assert_eq!(rows(&s, NS), before);
}

/// Each round moves both `a` and `b` by one in one batch and bumps the worker's own key. Readers must never see
/// `a != b` through a two-key check, and no increment may be lost.
#[test]
fn concurrent_batches_are_linearizable() {
    let (d, s) = open();
    let s = Arc::new(s);
    let path = d.path().join("mini.db");
    const ROUNDS: i64 = 120;
    let mut workers = Vec::new();
    for t in 0..4 {
        // Two threads share this Store (pooled readers + one writer), two use their own connection to the file.
        let st: Arc<Store> = if t % 2 == 0 {
            s.clone()
        } else {
            Arc::new(Store::open(&path).unwrap())
        };
        workers.push(std::thread::spawn(move || {
            let own = format!("own{t}");
            for _ in 0..ROUNDS {
                loop {
                    let a = st.kv_get(NS, "a").unwrap();
                    let b = st.kv_get(NS, "b").unwrap();
                    let mine = st.kv_get(NS, &own).unwrap();
                    let n = a.as_ref().and_then(Value::as_i64).unwrap_or(0);
                    let m = mine.as_ref().and_then(Value::as_i64).unwrap_or(0);
                    if st
                        .kv_compare_exchange_many(
                            NS,
                            &[
                                (String::from("a"), a),
                                (String::from("b"), b),
                                (own.clone(), mine),
                            ],
                            &[
                                put("a", json!(n + 1)),
                                put("b", json!(n + 1)),
                                put(&own, json!(m + 1)),
                            ],
                            &[],
                        )
                        .unwrap()
                    {
                        break;
                    }
                }
            }
        }));
    }
    let watcher = {
        let s = s.clone();
        std::thread::spawn(move || {
            let mut confirmed = 0;
            for _ in 0..400 {
                let a = s.kv_get(NS, "a").unwrap();
                // `a` and `b` are equal at every commit: a check pairing a's value for both must agree.
                if s.kv_compare_exchange_many(
                    NS,
                    &[(String::from("a"), a.clone()), (String::from("b"), a)],
                    &[],
                    &[],
                )
                .unwrap()
                {
                    confirmed += 1;
                }
            }
            confirmed
        })
    };
    for w in workers {
        w.join().unwrap();
    }
    assert!(watcher.join().unwrap() > 0);
    let total = json!(4 * ROUNDS);
    assert_eq!(s.kv_get(NS, "a").unwrap(), Some(total.clone()));
    assert_eq!(s.kv_get(NS, "b").unwrap(), Some(total));
    for t in 0..4 {
        assert_eq!(
            s.kv_get(NS, &format!("own{t}")).unwrap(),
            Some(json!(ROUNDS))
        );
    }
}

/// Disjoint keys never block each other's checks: every batch succeeds first try or after a retry.
#[test]
fn independent_concurrent_updates_all_commit() {
    let (_d, s) = open();
    let s = Arc::new(s);
    let workers: Vec<_> = (0..4)
        .map(|t| {
            let s = s.clone();
            std::thread::spawn(move || {
                let key = format!("k{t}");
                for i in 0..100i64 {
                    let prev = if i == 0 { None } else { Some(json!(i - 1)) };
                    assert!(s
                        .kv_compare_exchange_many(
                            NS,
                            &[(key.clone(), prev)],
                            &[(key.clone(), json!(i).to_string())],
                            &[],
                        )
                        .unwrap());
                }
            })
        })
        .collect();
    for w in workers {
        w.join().unwrap();
    }
    for t in 0..4 {
        assert_eq!(s.kv_get(NS, &format!("k{t}")).unwrap(), Some(json!(99)));
    }
}

#[test]
fn sealed_rows_and_locked_protection() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open_protected(&dir.path().join("mini.db")).unwrap();
    let ks = mini_seal::osstore::MemoryKeyStore::new();
    let created = mini_seal::Keyring::create(
        &dir.path().join("keys"),
        &mini_seal::CreateOptions::new(&mini_store::protect::STORES),
        &ks,
    )
    .unwrap();
    s.protection().install(&created.unlocked).unwrap();
    let ns = "app:x:";
    s.kv_set(ns, "pin", &json!({ "pin": "1234" })).unwrap();
    s.kv_set(ns, "nul", &Value::Null).unwrap();
    s.kv_set(ns, "evict", &json!("old")).unwrap();
    assert!(!s
        .kv_compare_exchange_many(ns, &[check("nul", None)], &[put("w", json!(1))], &[])
        .unwrap());
    assert!(s
        .kv_compare_exchange_many(
            ns,
            &[
                check("pin", Some(json!({ "pin": "1234" }))),
                check("nul", Some(Value::Null))
            ],
            &[
                put("pin", json!({ "pin": "zebra-secret" })),
                put("w", json!(1))
            ],
            &keys(&["evict"])
        )
        .unwrap());
    assert_eq!(
        s.kv_get(ns, "pin").unwrap(),
        Some(json!({ "pin": "zebra-secret" }))
    );
    assert_eq!(s.kv_get(ns, "evict").unwrap(), None);
    // At rest: sealed, never the plaintext.
    let stored: String = rusqlite::Connection::open(dir.path().join("mini.db"))
        .unwrap()
        .query_row(
            "SELECT value FROM kv WHERE namespace = ?1 AND key = 'pin'",
            [ns],
            |r| r.get(0),
        )
        .unwrap();
    assert!(mini_store::Protection::is_sealed_value(&stored));
    assert!(!stored.contains("zebra-secret"));
    // Locked: the batch fails (sealing or the check), nothing is written or deleted.
    s.protection().lock();
    assert!(s
        .kv_compare_exchange_many(ns, &[], &[put("w2", json!(1))], &keys(&["w"]))
        .is_err());
    assert!(s
        .kv_compare_exchange_many(ns, &[check("w", Some(json!(1)))], &[], &keys(&["w"]))
        .is_err());
    let count: i64 = rusqlite::Connection::open(dir.path().join("mini.db"))
        .unwrap()
        .query_row(
            "SELECT count(*) FROM kv WHERE namespace = ?1 AND key IN ('w', 'w2')",
            [ns],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 1, "w kept, w2 never written");
}

fn note(text: &str, at: i64) -> String {
    json!({ "text": text, "updatedAt": at, "pinned": false }).to_string()
}

fn candidates(s: &Store, ns: &str) -> Vec<String> {
    match s.docs_candidates(ns, &["zebrafish"]).unwrap() {
        DocsSearch::Keys(mut k) => {
            k.sort();
            k
        }
        other => panic!("index not answering: {other:?}"),
    }
}

#[test]
fn docs_index_moves_only_with_committed_batches() {
    let (d, s) = open();
    let ns = "app:notes:";
    // Armed by a row the store itself writes: DDL or writes on another connection would invalidate the index
    // as an external change, so all of them happen before the prewarm.
    raw(&d)
        .execute_batch(
            "CREATE TRIGGER boom BEFORE DELETE ON kv WHEN OLD.key = 'note:1'
               AND EXISTS (SELECT 1 FROM kv WHERE namespace = 'app:notes:' AND key = 'arm')
               BEGIN SELECT RAISE(ABORT, 'no'); END;",
        )
        .unwrap();
    s.kv_set_raw_json(ns, "note:1", &note("alpha zebrafish", 1))
        .unwrap();
    s.kv_set_raw_json(ns, "note:2", &note("beta", 2)).unwrap();
    assert!(matches!(
        s.docs_prewarm(ns).unwrap(),
        DocsPrewarm::Built { .. }
    ));
    assert_eq!(candidates(&s, ns), vec!["note:1"]);

    // Would add zebrafish to note:2 and delete note:1.
    let batch = |expect: Option<Value>| {
        s.kv_compare_exchange_many(
            ns,
            &[check("guard", expect)],
            &[(String::from("note:2"), note("beta zebrafish", 3))],
            &keys(&["note:1"]),
        )
    };
    // Conflict.
    assert!(!batch(Some(json!(1))).unwrap());
    assert_eq!(candidates(&s, ns), vec!["note:1"]);
    // Rolled back by the trigger after the note upsert.
    s.kv_set(ns, "arm", &json!(true)).unwrap();
    assert!(batch(None).is_err());
    assert_eq!(candidates(&s, ns), vec!["note:1"]);
    s.kv_delete(ns, "arm").unwrap();
    // Committed: the put and the delete are both visible as soon as the call returns.
    assert!(batch(None).unwrap());
    assert_eq!(candidates(&s, ns), vec!["note:2"]);
}
