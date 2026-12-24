//! Targeted store hot-path benchmark (before/after verification).
//! Run: `cargo test -p mini-store --test perf_opt_bench -- --nocapture`

use mini_contract::{new_id, ActivityEvent, Actor, ApprovalRequest, Decision, RequestKind};
use mini_store::{HistoryActor, HistoryEntry, HistoryQuery, Store};
use serde_json::json;
use std::time::Instant;

#[test]
fn bench_store_hot_paths() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("mini.db")).unwrap();

    // 1. request_take_allowance_opts with 45 consumed AllowOnce rows + 0 matching
    let actor = Actor::Agent {
        app_id: "dev.mini.agent".into(),
        run_id: "run_bench".into(),
    };
    let now = 1_700_000_000_000i64;
    for i in 0..45 {
        let id = format!("req_old_{i:03}");
        let req = ApprovalRequest {
            id: id.clone(),
            created_at: now + i,
            expires_at: now + 3_600_000,
            actor: actor.clone(),
            app_id: Some("dev.mini.browser".into()),
            kind: RequestKind::Action,
            action: Some("browser.open.v1".into()),
            capability: None,
            summary: format!("Open page {i}"),
            detail: json!({ "inputHash": format!("hash_{i}"), "input": { "url": format!("https://example.com/{i}") } }),
            risk: mini_contract::Risk::Medium,
            status: mini_contract::RequestStatus::Allowed,
            decision: Some(Decision::AllowOnce),
            limits: json!({}),
            decided_at: Some(now + i),
            decided_by: Some("user".into()),
            task: Some("task_1".into()),
            routed_to: "user".into(),
            answer: None,
            via: None,
        };
        store.request_insert(&req).unwrap();
        assert!(store.request_consume(&id).unwrap());
    }

    let iters = 200;
    let t0 = Instant::now();
    for _ in 0..iters {
        let got = store
            .request_take_allowance_opts(
                &actor,
                "browser.open.v1",
                Some("task_1"),
                Some("hash_missing"),
                None,
                None,
                true,
            )
            .unwrap();
        assert!(got.is_none());
    }
    let allowance_ms = t0.elapsed().as_secs_f64() * 1e3;
    println!(
        "{{\"bench\":\"rust.store_request_allowance_45consumed\",\"iters\":{iters},\"totalMs\":{allowance_ms:.2},\"usPerCall\":{:.2}}}",
        allowance_ms * 1000.0 / iters as f64
    );

    // 2. activity_query_page text search (N+1 json fetch)
    for i in 0..1_000i64 {
        let ev = ActivityEvent {
            id: new_id("act"),
            at: now + i,
            actor: Actor::User,
            app_id: Some("dev.mini.notes".into()),
            kind: "action.invoke".into(),
            action: Some("notes.create.v1".into()),
            summary: if i % 5 == 0 {
                format!("Important needle note #{i}")
            } else {
                format!("Regular entry #{i}")
            },
            result: "ok".into(),
            detail: json!({ "n": i, "payload": "x".repeat(200) }),
            task: None,
            context: None,
        };
        store.activity_insert(&ev).unwrap();
    }

    let q_iters = 10;
    let t1 = Instant::now();
    let mut matched = 0usize;
    for _ in 0..q_iters {
        let rows = store
            .activity_query_page(
                &mini_store::ActivityQuery {
                    q: Some("needle".into()),
                    limit: 200,
                    ..Default::default()
                },
                None,
            )
            .unwrap();
        matched += rows.len();
    }
    let act_ms = t1.elapsed().as_secs_f64() * 1e3;
    println!(
        "{{\"bench\":\"rust.store_activity_search_200hits\",\"iters\":{q_iters},\"totalMs\":{act_ms:.2},\"msPerQuery\":{:.2},\"matched\":{matched}}}",
        act_ms / q_iters as f64
    );

    // 3. HistoryIndex query on 5,000 rows (ASCII contains_folded check)
    for i in 0..5_000i64 {
        store
            .history_insert(&HistoryEntry {
                id: format!("h_{i:05}"),
                visited_at: now + i * 1000,
                actor: HistoryActor {
                    kind: "person".into(),
                    run: None,
                    app: Some("dev.mini.browser".into()),
                    profile: None,
                },
                url: format!("https://docs{}.example.com/guide/section-{}", i % 80, i),
                title: if i % 25 == 0 {
                    format!("Performance Tuning Guide #{i}")
                } else {
                    format!("Documentation Reference Page #{i}")
                },
                workspace: None,
            })
            .unwrap();
    }
    // Prime index
    let prime = store
        .history_query_page(
            &HistoryQuery {
                q: Some("performance".into()),
                limit: 50,
                ..Default::default()
            },
            None,
        )
        .unwrap();
    assert_eq!(prime.len(), 50);

    let h_iters = 50;
    let t2 = Instant::now();
    let mut h_hits = 0usize;
    for _ in 0..h_iters {
        let rows = store
            .history_query_page(
                &HistoryQuery {
                    q: Some("performance guide".into()),
                    limit: 50,
                    ..Default::default()
                },
                None,
            )
            .unwrap();
        h_hits += rows.len();
    }
    let hist_ms = t2.elapsed().as_secs_f64() * 1e3;
    println!(
        "{{\"bench\":\"rust.store_history_index_5000\",\"iters\":{h_iters},\"totalMs\":{hist_ms:.2},\"msPerQuery\":{:.3},\"hits\":{h_hits}}}",
        hist_ms / h_iters as f64
    );

    // 4. Incremental history_delete_id + immediate query on 5,000 rows (must patch index in O(log N), not rebuild)
    let del_iters = 10usize;
    let t3 = Instant::now();
    for i in 0..del_iters {
        assert_eq!(store.history_delete_id(&format!("h_{i:05}")).unwrap(), 1);
        let rows = store
            .history_query_page(
                &HistoryQuery {
                    q: Some("performance guide".into()),
                    limit: 50,
                    ..Default::default()
                },
                None,
            )
            .unwrap();
        assert_eq!(rows.len(), 50);
    }
    let del_ms = t3.elapsed().as_secs_f64() * 1e3;
    println!(
        "{{\"bench\":\"rust.store_history_delete_incremental_5000\",\"iters\":{del_iters},\"totalMs\":{del_ms:.2},\"msPerDeleteAndQuery\":{:.3}}}",
        del_ms / del_iters as f64
    );

    // 5. Batched kv_get_many (50 keys x 50 iters) via cached json_each statement + BatchOpener
    let keys: Vec<String> = (0..50).map(|i| format!("k_{i:03}")).collect();
    for (i, k) in keys.iter().enumerate() {
        store
            .kv_set("bench.app", k, &json!({ "id": i, "payload": "data".repeat(16) }))
            .unwrap();
    }
    let kv_iters = 50usize;
    let t4 = Instant::now();
    let mut kv_found = 0usize;
    for _ in 0..kv_iters {
        let got = store.kv_get_many("bench.app", &keys).unwrap();
        kv_found += got.len();
    }
    let kv_ms = t4.elapsed().as_secs_f64() * 1e3;
    assert_eq!(kv_found, kv_iters * keys.len());
    println!(
        "{{\"bench\":\"rust.store_kv_get_many_50\",\"iters\":{kv_iters},\"totalMs\":{kv_ms:.2},\"usPerBatch\":{:.2}}}",
        kv_ms * 1000.0 / kv_iters as f64
    );
}
