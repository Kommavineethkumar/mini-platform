//! Behaviour of the store's hot paths after the Wave 1 changes: batched retention deletes, keyset history
//! paging, activity text search, optimistic compare-exchange, the limited prefix read, the non-blocking
//! `data_version` poll and sealed reads.

use mini_contract::{new_id, ActivityEvent, Actor};
use mini_store::{ActivityQuery, HistoryActor, HistoryEntry, HistoryQuery, RestoreInput, RestoreOptions, RestoreRow, Store};
use serde_json::{json, Value};
use std::sync::Arc;

fn open() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    (dir, s)
}

fn event(at: i64, summary: &str) -> ActivityEvent {
    ActivityEvent {
        id: new_id("act"),
        at,
        actor: Actor::User,
        app_id: Some("dev.test.notes".into()),
        kind: "action.invoke".into(),
        action: Some("notes.create.v1".into()),
        summary: summary.into(),
        result: "ok".into(),
        detail: json!({ "n": at }),
        task: None,
        context: None,
    }
}

fn visit(at: i64, title: &str) -> HistoryEntry {
    HistoryEntry {
        id: new_id("hv"),
        url: format!("https://example.com/{at}"),
        title: title.into(),
        visited_at: at,
        actor: HistoryActor {
            kind: "user".into(),
            run: None,
            app: None,
            profile: None,
        },
        workspace: None,
    }
}

#[test]
fn retention_deletes_run_in_batches_with_the_same_total() {
    let (_d, s) = open();
    for i in 0..10_000 {
        s.activity_insert(&event(i, "old")).unwrap();
        s.history_insert(&visit(i, "old")).unwrap();
    }
    for i in 10_000..10_250 {
        s.activity_insert(&event(i, "new")).unwrap();
        s.history_insert(&visit(i, "new")).unwrap();
    }
    assert_eq!(s.activity_delete_before(10_000).unwrap(), 10_000);
    assert_eq!(s.activity_delete_before(10_000).unwrap(), 0);
    let left = s
        .activity_query(&ActivityQuery {
            limit: 1000,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(left.len(), 250);
    assert!(left.iter().all(|e| e.at >= 10_000));

    assert_eq!(s.history_delete_before(10_000).unwrap(), 10_000);
    assert_eq!(s.history_count().unwrap(), 250);
    assert_eq!(s.history_delete_all().unwrap(), 250);
    assert_eq!(s.history_count().unwrap(), 0);
}

#[test]
fn history_keyset_pages_cover_every_row_once_in_order() {
    let (_d, s) = open();
    // Repeated timestamps exercise the `id` tie-break.
    for i in 0..130 {
        s.history_insert(&visit(i / 3, "page")).unwrap();
    }
    let q = HistoryQuery {
        limit: 25,
        ..Default::default()
    };
    let mut all = Vec::new();
    let mut cursor: Option<(i64, String)> = None;
    loop {
        let page = s
            .history_query_page(&q, cursor.as_ref().map(|(a, i)| (*a, i.as_str())))
            .unwrap();
        if page.is_empty() {
            break;
        }
        cursor = page.last().map(|e| (e.visited_at, e.id.clone()));
        all.extend(page.into_iter().map(|e| (e.visited_at, e.id)));
    }
    assert_eq!(all.len(), 130);
    assert!(
        all.windows(2).all(|w| w[0] > w[1]),
        "strictly descending (visited_at, id)"
    );
}

#[test]
fn history_text_search_scans_past_the_first_page() {
    let (_d, s) = open();
    for i in 0..3 {
        s.history_insert(&visit(i, "Rust Keyset Notes")).unwrap();
    }
    for i in 3..1_300 {
        s.history_insert(&visit(i, "something else")).unwrap();
    }
    let hits = s
        .history_query(&HistoryQuery {
            q: Some("keyset RUST".into()),
            limit: 10,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(
        hits.iter().map(|e| e.visited_at).collect::<Vec<_>>(),
        vec![2, 1, 0]
    );
    let by_url = s
        .history_query(&HistoryQuery {
            q: Some("example.com/1299".into()),
            limit: 10,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(by_url.len(), 1);
}

#[test]
fn activity_text_search_returns_full_events_for_matches_only() {
    let (_d, s) = open();
    for i in 0..1_200 {
        s.activity_insert(&event(
            i,
            if i % 400 == 7 {
                "Created Needle note"
            } else {
                "Created note"
            },
        ))
        .unwrap();
    }
    let hits = s
        .activity_query(&ActivityQuery {
            q: Some("needle".into()),
            limit: 10,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(
        hits.iter().map(|e| e.at).collect::<Vec<_>>(),
        vec![807, 407, 7]
    );
    assert_eq!(hits[0].detail, json!({ "n": 807 }));
    // Metadata (kind/action) matches still work.
    let by_action = s
        .activity_query(&ActivityQuery {
            q: Some("NOTES.CREATE".into()),
            limit: 5,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(by_action.len(), 5);
}

fn cas_increment(s: &Store, key: &str) {
    loop {
        let cur = s.kv_get("app:bench:", key).unwrap();
        let next = json!(cur.as_ref().and_then(Value::as_i64).unwrap_or(0) + 1);
        if s.kv_compare_exchange("app:bench:", key, cur.as_ref(), Some(&next))
            .unwrap()
        {
            return;
        }
    }
}

#[test]
fn compare_exchange_is_linearizable_under_contention() {
    let (d, s) = open();
    let s = Arc::new(s);
    let path = d.path().join("mini.db");
    let mut workers = Vec::new();
    for t in 0..4 {
        // Two threads share this Store (pooled readers + one writer), two use their own connection to the file.
        let st: Arc<Store> = if t % 2 == 0 {
            s.clone()
        } else {
            Arc::new(Store::open(&path).unwrap())
        };
        workers.push(std::thread::spawn(move || {
            for _ in 0..150 {
                cas_increment(&st, "n");
            }
        }));
    }
    for w in workers {
        w.join().unwrap();
    }
    assert_eq!(s.kv_get("app:bench:", "n").unwrap(), Some(json!(600)));
    // Expected mismatch, delete and create-if-absent keep their meaning.
    assert!(!s
        .kv_compare_exchange("app:bench:", "n", Some(&json!(1)), None)
        .unwrap());
    assert!(s
        .kv_compare_exchange("app:bench:", "n", Some(&json!(600)), None)
        .unwrap());
    assert_eq!(s.kv_get("app:bench:", "n").unwrap(), None);
    assert!(s
        .kv_compare_exchange("app:bench:", "n", None, Some(&json!(1)))
        .unwrap());
    assert!(!s
        .kv_compare_exchange("app:bench:", "n", None, Some(&json!(2)))
        .unwrap());
}

#[test]
fn prefix_read_limit_is_applied_in_order() {
    let (_d, s) = open();
    for k in ["b3", "a1", "b1", "b2", "c1"] {
        s.kv_set("app:x:", k, &json!(k)).unwrap();
    }
    let keys = |v: Vec<(String, Value)>| v.into_iter().map(|(k, _)| k).collect::<Vec<_>>();
    assert_eq!(
        keys(s.kv_get_prefix_limited("app:x:", "b", 2).unwrap()),
        ["b1", "b2"]
    );
    assert_eq!(
        keys(s.kv_get_prefix_limited("app:x:", "", 3).unwrap()),
        ["a1", "b1", "b2"]
    );
    assert_eq!(
        keys(s.kv_get_prefix_limited("app:x:", "b", 0).unwrap()),
        Vec::<String>::new()
    );
    assert_eq!(
        keys(s.kv_get_prefix_limited("app:x:", "b", usize::MAX).unwrap()),
        keys(s.kv_get_prefix("app:x:", "b").unwrap())
    );
}

#[test]
fn try_external_data_version_sees_other_connections_only() {
    let (d, s) = open();
    let v0 = s.try_external_data_version().expect("writer idle");
    assert_eq!(v0, s.external_data_version());
    s.kv_set("app:x:", "own", &json!(1)).unwrap();
    assert_eq!(
        s.try_external_data_version(),
        Some(v0),
        "own commits are not external"
    );
    let other = Store::open(&d.path().join("mini.db")).unwrap();
    other.kv_set("app:x:", "theirs", &json!(1)).unwrap();
    assert_ne!(s.try_external_data_version(), Some(v0));
}

/// A commit by another connection calls no hook here, so every cached answer (a value, and "absent") has to be
/// dropped before the next read, for one key and for many.
#[test]
fn cached_values_follow_another_connections_commits() {
    const NS: &str = "app:x:";
    let (d, s) = open();
    let other = Store::open(&d.path().join("mini.db")).unwrap();
    let both = vec!["here".to_string(), "later".to_string()];
    s.kv_set(NS, "here", &json!(1)).unwrap();
    for _ in 0..2 {
        assert_eq!(s.kv_get(NS, "here").unwrap(), Some(json!(1)));
        assert_eq!(s.kv_get(NS, "later").unwrap(), None);
    }
    other.kv_set(NS, "here", &json!(2)).unwrap();
    other.kv_set(NS, "later", &json!(3)).unwrap();
    assert_eq!(s.kv_get(NS, "here").unwrap(), Some(json!(2)));
    assert_eq!(s.kv_get(NS, "later").unwrap(), Some(json!(3)));

    assert_eq!(s.kv_get_many(NS, &both).unwrap().len(), 2);
    other.kv_delete(NS, "here").unwrap();
    other.kv_set(NS, "later", &json!(4)).unwrap();
    let many = s.kv_get_many(NS, &both).unwrap();
    assert_eq!(many.get("here"), None);
    assert_eq!(many.get("later"), Some(&json!(4)));
}

/// A backup's rows are written in one import: what was read before it, or read as absent, is read again, and
/// everything keyed on the core kv revision is told.
#[test]
fn an_import_replaces_cached_values() {
    let (_d, s) = open();
    s.kv_set("app:x:", "old", &json!("before")).unwrap();
    assert_eq!(s.kv_get("app:x:", "old").unwrap(), Some(json!("before")));
    assert_eq!(s.kv_get("app:x:", "gone").unwrap(), None);
    let revision = s.kv_core_revision();
    let later = mini_contract::now_ms() + 60_000;
    let (old, gone) = (json!("from the backup"), json!("back again"));
    let rows = [
        RestoreRow { namespace: "app:x:", key: "old", value: &old, updated_at: later },
        RestoreRow { namespace: "app:x:", key: "gone", value: &gone, updated_at: later },
    ];
    let options = RestoreOptions { newer_wins: true, now: later, ..Default::default() };
    s.restore_apply(RestoreInput { kv: rows.to_vec(), ..Default::default() }, &options).unwrap();
    assert_eq!(s.kv_get("app:x:", "old").unwrap(), Some(old));
    assert_eq!(s.kv_get("app:x:", "gone").unwrap(), Some(gone));
    assert!(s.kv_core_revision() > revision);

    // and so does taking it back
    let last = s.restore_undo_records(later).unwrap().remove(0);
    s.restore_undo(&last, &|_| false, &|_| false).unwrap();
    assert_eq!(s.kv_get("app:x:", "old").unwrap(), Some(json!("before")));
    assert_eq!(s.kv_get("app:x:", "gone").unwrap(), None);
}

/// A retention delete removes rows by age, without naming their keys: a value read before it must not outlive it.
#[test]
fn a_retention_delete_drops_cached_values() {
    const NS: &str = "app:dev.test.chat:ws";
    let (_d, s) = open();
    for key in ["conv:old", "memory"] {
        s.kv_set(NS, key, &json!(key)).unwrap();
        assert_eq!(s.kv_get(NS, key).unwrap(), Some(json!(key)));
    }
    let later = mini_contract::now_ms() + 60_000;
    assert_eq!(s.kv_delete_older("dev.test.chat", "conv:", later).unwrap(), 1);
    assert_eq!(s.kv_get(NS, "conv:old").unwrap(), None);
    assert_eq!(s.kv_get(NS, "memory").unwrap(), Some(json!("memory")));
}

#[test]
fn sealed_values_round_trip_through_the_wiping_open() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open_protected(&dir.path().join("mini.db")).unwrap();
    let keys = mini_seal::osstore::MemoryKeyStore::new();
    let created = mini_seal::Keyring::create(
        &dir.path().join("keys"),
        &mini_seal::CreateOptions::new(&mini_store::protect::STORES),
        &keys,
    )
    .unwrap();
    s.protection().install(&created.unlocked).unwrap();
    s.kv_set("app:x:", "secret", &json!({ "pin": "1234" }))
        .unwrap();
    assert_eq!(
        s.kv_get("app:x:", "secret").unwrap(),
        Some(json!({ "pin": "1234" }))
    );
    assert!(s
        .kv_compare_exchange(
            "app:x:",
            "secret",
            Some(&json!({ "pin": "1234" })),
            Some(&json!(2))
        )
        .unwrap());
    s.activity_insert(&event(5, "Sealed needle")).unwrap();
    let hits = s
        .activity_query(&ActivityQuery {
            q: Some("needle".into()),
            limit: 5,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].summary, "Sealed needle");
    s.history_insert(&visit(9, "Sealed title")).unwrap();
    assert_eq!(
        s.history_query(&HistoryQuery {
            q: Some("sealed".into()),
            limit: 5,
            ..Default::default()
        })
        .unwrap()
        .len(),
        1
    );
}
