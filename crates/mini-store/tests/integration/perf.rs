//! Store throughput numbers. Run with:
//! `cargo test -p mini-store --release --locked --test perf -- --ignored --nocapture`

use mini_contract::{new_id, ActivityEvent, Actor};
use mini_store::{HistoryActor, HistoryEntry, HistoryQuery, Store};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn open() -> (tempfile::TempDir, Arc<Store>) {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    (dir, Arc::new(s))
}

fn report(name: &str, ops: usize, t: Duration) {
    println!(
        "{name:<44} {ops:>7} ops  {:>10.0} ops/s  ({:.1} ms)",
        ops as f64 / t.as_secs_f64(),
        t.as_secs_f64() * 1e3
    );
}

fn event(at: i64) -> ActivityEvent {
    ActivityEvent {
        id: new_id("act"),
        at,
        actor: Actor::User,
        app_id: Some("dev.test.notes".into()),
        kind: "action.invoke".into(),
        action: Some("notes.create.v1".into()),
        summary: format!("Created note {at}"),
        result: "ok".into(),
        detail: json!({ "body": "x".repeat(400) }),
        task: None,
        context: None,
    }
}

fn cas_increment(s: &Store, key: &str) -> usize {
    let mut attempts = 0;
    loop {
        attempts += 1;
        let cur = s.kv_get("app:bench:", key).unwrap();
        let next = json!(cur.as_ref().and_then(|v| v.as_i64()).unwrap_or(0) + 1);
        if s.kv_compare_exchange("app:bench:", key, cur.as_ref(), Some(&next))
            .unwrap()
        {
            return attempts;
        }
    }
}

#[test]
#[ignore]
fn store_throughput() {
    let (_d, s) = open();
    let value = json!({ "title": "note", "body": "y".repeat(200), "n": 1 });

    let n = 5_000;
    let t = Instant::now();
    for i in 0..n {
        s.kv_set("app:bench:", &format!("k{i}"), &value).unwrap();
    }
    report("kv set", n, t.elapsed());

    let n = 20_000;
    let t = Instant::now();
    for i in 0..n {
        assert!(s
            .kv_get("app:bench:", &format!("k{}", i % 5_000))
            .unwrap()
            .is_some());
    }
    report("kv get", n, t.elapsed());

    let n = 2_000;
    let t = Instant::now();
    for _ in 0..n {
        cas_increment(&s, "single");
    }
    report("kv compare_exchange (1 thread)", n, t.elapsed());
    assert_eq!(s.kv_get("app:bench:", "single").unwrap(), Some(json!(n)));

    let per = 500;
    let t = Instant::now();
    let attempts: usize = (0..4)
        .map(|_| {
            let s = s.clone();
            std::thread::spawn(move || (0..per).map(|_| cas_increment(&s, "shared")).sum::<usize>())
        })
        .collect::<Vec<_>>()
        .into_iter()
        .map(|h| h.join().unwrap())
        .sum();
    report(
        "kv compare_exchange (4 threads, 1 key)",
        4 * per,
        t.elapsed(),
    );
    println!(
        "  cas attempts per success: {:.2}",
        attempts as f64 / (4 * per) as f64
    );
    assert_eq!(
        s.kv_get("app:bench:", "shared").unwrap(),
        Some(json!(4 * per))
    );

    let n = 5_000;
    let t = Instant::now();
    for i in 0..n {
        s.activity_insert(&event(i as i64)).unwrap();
    }
    report("activity insert", n, t.elapsed());

    for i in 0..20_000i64 {
        let title = if i % 400 == 0 {
            format!("needle page {i}")
        } else {
            format!("Page {i}")
        };
        s.history_insert(&HistoryEntry {
            id: new_id("hist"),
            url: format!("https://example.com/{i}"),
            title,
            visited_at: 1_000_000 + i,
            actor: HistoryActor {
                kind: "person".into(),
                run: None,
                app: None,
                profile: None,
            },
            workspace: None,
        })
        .unwrap();
    }
    let q = HistoryQuery {
        limit: 20,
        ..Default::default()
    };
    let mut cursor: Option<(i64, String)> = None;
    let mut page_50 = Duration::ZERO;
    for page in 1..=50 {
        let t = Instant::now();
        let rows = s
            .history_query_page(&q, cursor.as_ref().map(|(a, i)| (*a, i.as_str())))
            .unwrap();
        if page == 50 {
            page_50 = t.elapsed();
        }
        let last = rows.last().unwrap();
        cursor = Some((last.visited_at, last.id.clone()));
    }
    println!(
        "{:<44} {:>10.3} ms",
        "history page 50 of 20k (cursor)",
        page_50.as_secs_f64() * 1e3
    );
    let sq = HistoryQuery {
        q: Some("needle".into()),
        limit: 50,
        ..Default::default()
    };
    let n = 20;
    let t = Instant::now();
    for _ in 0..n {
        assert_eq!(s.history_query(&sq).unwrap().len(), 50);
    }
    report("history search, 50 sparse hits in 20k", n, t.elapsed());

    let n = 50;
    let aq = mini_store::ActivityQuery {
        q: Some("note 1234".into()),
        limit: 100,
        ..Default::default()
    };
    let t = Instant::now();
    for _ in 0..n {
        s.activity_query(&aq).unwrap();
    }
    report("activity search, 5k rows", n, t.elapsed());
}

/// A 20k-row retention delete while another thread keeps writing: the writer's worst wait is the lock hold.
#[test]
#[ignore]
fn retention_delete_lock_hold() {
    let (_d, s) = open();
    for i in 0..20_000 {
        s.activity_insert(&event(i)).unwrap();
    }
    let stop = Arc::new(AtomicBool::new(false));
    let writer = {
        let (s, stop) = (s.clone(), stop.clone());
        std::thread::spawn(move || {
            let mut worst = Duration::ZERO;
            let mut n = 0u32;
            while !stop.load(Ordering::SeqCst) {
                let t = Instant::now();
                s.kv_set("app:bench:", "tick", &json!(n)).unwrap();
                worst = worst.max(t.elapsed());
                n += 1;
            }
            (worst, n)
        })
    };
    std::thread::sleep(Duration::from_millis(20));
    let t = Instant::now();
    let deleted = s.activity_delete_before(20_000).unwrap();
    let total = t.elapsed();
    std::thread::sleep(Duration::from_millis(20));
    stop.store(true, Ordering::SeqCst);
    let (worst, writes) = writer.join().unwrap();
    assert_eq!(deleted, 20_000);
    // One 1000-row slice per call is exactly one batch statement: its time is one writer-lock hold.
    for i in 0..20_000 {
        s.activity_insert(&event(i)).unwrap();
    }
    let mut max_hold = Duration::ZERO;
    for cut in (1_000..=20_000).step_by(1_000) {
        let t = Instant::now();
        assert_eq!(s.activity_delete_before(cut).unwrap(), 1_000);
        max_hold = max_hold.max(t.elapsed());
    }
    println!(
        "retention delete: max single 1000-row batch hold {:.2} ms",
        max_hold.as_secs_f64() * 1e3
    );
    println!(
        "retention delete 20k: total {:.1} ms; concurrent kv_set worst wait {:.1} ms ({writes} writes)",
        total.as_secs_f64() * 1e3,
        worst.as_secs_f64() * 1e3
    );
}
