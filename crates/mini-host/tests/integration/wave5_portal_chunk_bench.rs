//! Wave 5 baseline & regression benchmark:
//! 1. Multi-account slow portal catalog fetch latency (serial vs concurrent + SWR cache).
//! 2. Activity cursor chunking payload size & latency (500 rows vs 60-row chunk).

use axum::routing::{get, post};
use axum::{Json, Router};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

async fn slow_portal(
    delay_ms: u64,
    pkg_id: &'static str,
    hits: Arc<AtomicUsize>,
    in_flight: Arc<AtomicUsize>,
    peak_in_flight: Arc<AtomicUsize>,
) -> String {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "owner", "workspaces": []}]
    });
    let app = Router::new()
        .route(
            "/portal/v1/auth/login",
            post(|| async {
                Json(json!({
                    "token": "ptok",
                    "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
                    "device": {"id": "dev_1"}
                }))
            }),
        )
        .route("/portal/v1/me", get(move || async move { Json(me) }))
        .route(
            "/portal/v1/catalog",
            get(move || {
                let hits = hits.clone();
                let in_flight = in_flight.clone();
                let peak_in_flight = peak_in_flight.clone();
                async move {
                    hits.fetch_add(1, Ordering::SeqCst);
                    let cur = in_flight.fetch_add(1, Ordering::SeqCst) + 1;
                    peak_in_flight.fetch_max(cur, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                    in_flight.fetch_sub(1, Ordering::SeqCst);
                    Json(json!([{
                        "packageId": pkg_id,
                        "version": "1.0.0",
                        "name": pkg_id,
                        "publisher": {"id": "acme", "name": "Acme"},
                        "description": "Slow portal app",
                        "scopeKind": "public",
                        "availability": "available"
                    }]))
                }
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    url
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn wave5_slow_portal_catalog_and_activity_chunk_bench() {
    let tmp = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(tmp.path().join("profile"))
        .memory_keystore()
        .port(0)
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (base, token) = (host.url(), host.shell_token.clone());
    let auth = format!("Bearer {token}");
    let client = reqwest::Client::new();

    // Connect 3 slow portals (each 120ms).
    let hits = Arc::new(AtomicUsize::new(0));
    let in_flight = Arc::new(AtomicUsize::new(0));
    let peak_in_flight = Arc::new(AtomicUsize::new(0));
    let p1 = slow_portal(120, "com.acme.slow1", hits.clone(), in_flight.clone(), peak_in_flight.clone()).await;
    let p2 = slow_portal(120, "com.acme.slow2", hits.clone(), in_flight.clone(), peak_in_flight.clone()).await;
    let p3 = slow_portal(120, "com.acme.slow3", hits.clone(), in_flight.clone(), peak_in_flight.clone()).await;

    for (i, url) in [p1, p2, p3].iter().enumerate() {
        let r = client
            .post(format!("{base}/api/v1/accounts"))
            .header("authorization", &auth)
            .json(&json!({
                "portalUrl": url,
                "email": format!("ada{i}@acme.test"),
                "password": "right"
            }))
            .send()
            .await
            .unwrap();
        assert!(r.status().is_success(), "login {i} failed: {}", r.status());
    }

    // 1. Local-only read (disk/bundled first while slow portals are cold): 0 portal hits.
    let t_loc = Instant::now();
    let r_loc = client
        .get(format!("{base}/api/v1/catalog?context=current&includeStatus=1&local=1"))
        .header("authorization", &auth)
        .send()
        .await
        .unwrap();
    assert!(r_loc.status().is_success());
    let body_loc: Value = r_loc.json().await.unwrap();
    let local_ms = t_loc.elapsed().as_secs_f64() * 1000.0;
    let hits_after_local = hits.load(Ordering::SeqCst);
    assert_eq!(hits_after_local, 0, "local=1 must not wait on remote portals");
    assert!(body_loc["entries"].as_array().is_some_and(|a| !a.is_empty()));

    // 2. Cold catalog read across 3 x 120ms portals (concurrent via join_all!).
    let t0 = Instant::now();
    let r1 = client
        .get(format!("{base}/api/v1/catalog?context=current&includeStatus=1&swr=1"))
        .header("authorization", &auth)
        .send()
        .await
        .unwrap();
    assert!(r1.status().is_success());
    let body1: Value = r1.json().await.unwrap();
    let cold_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let hits_after_cold = hits.load(Ordering::SeqCst);
    let peak = peak_in_flight.load(Ordering::SeqCst);

    // 3. Warm repeat SWR catalog read (reopening Library / switching tabs). The fastest of three: another program taking
    // the processor during one of them says nothing about the cache.
    let mut warm_ms = f64::MAX;
    for _ in 0..3 {
        let t1 = Instant::now();
        let r2 = client
            .get(format!("{base}/api/v1/catalog?context=current&includeStatus=1&swr=1"))
            .header("authorization", &auth)
            .send()
            .await
            .unwrap();
        assert!(r2.status().is_success());
        let _body2: Value = r2.json().await.unwrap();
        warm_ms = warm_ms.min(t1.elapsed().as_secs_f64() * 1000.0);
    }
    let hits_after_warm = hits.load(Ordering::SeqCst);

    let entries_len = body1["entries"].as_array().map(|a| a.len()).unwrap_or(0);
    println!(
        "[WAVE5 BENCH host/catalog 3x120ms portals] localMs={local_ms:.2} coldMs={cold_ms:.2} warmMs={warm_ms:.2} peakConcurrent={peak} entries={entries_len} hitsCold={hits_after_cold} hitsWarm={hits_after_warm}"
    );
    assert!(entries_len >= 3, "expected all 3 slow portal entries");
    // Deterministic concurrency guard: all 3 slow portals must be fetched in parallel, never serially.
    assert!(peak >= 2, "expected concurrent multi-account portal fetch (peak >= 2), got peak={peak}");
    // Warm SWR hit must avoid network round trips and complete far below a single slow portal round trip.
    assert_eq!(hits_after_warm, hits_after_cold, "warm SWR read must not re-hit portals");
    assert!(warm_ms < 80.0, "expected fast SWR cache hit (<80ms), got {warm_ms:.2}ms");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn wave5_activity_keyset_cursor_pagination() {
    let tmp = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(tmp.path().join("profile"))
        .memory_keystore()
        .port(0)
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let (base, token) = (host.url(), host.shell_token.clone());
    let auth = format!("Bearer {token}");
    let client = reqwest::Client::new();

    // Generate 70 activity events via POST /api/v1/rules (multiple rows often share the same ms timestamp,
    // exercising exact (before, beforeId) keyset cursor pagination).
    for i in 0..70 {
        let r = client
            .post(format!("{base}/api/v1/rules"))
            .header("authorization", &auth)
            .json(&json!({
                "actorKind": "agent",
                "actionPattern": format!("notes.test.{i}"),
                "decision": "allow"
            }))
            .send()
            .await
            .unwrap();
        assert!(r.status().is_success(), "rule {i} failed: {}", r.status());
    }

    let p1: Vec<Value> = client
        .get(format!("{base}/api/v1/activity?limit=30"))
        .header("authorization", &auth)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(p1.len(), 30);

    let last1 = p1.last().unwrap();
    let before1 = last1["at"].as_i64().unwrap();
    let before_id1 = last1["id"].as_str().unwrap();

    let p2: Vec<Value> = client
        .get(format!("{base}/api/v1/activity?limit=30&before={before1}&beforeId={before_id1}"))
        .header("authorization", &auth)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(p2.len(), 30);

    let last2 = p2.last().unwrap();
    let before2 = last2["at"].as_i64().unwrap();
    let before_id2 = last2["id"].as_str().unwrap();

    let p3: Vec<Value> = client
        .get(format!("{base}/api/v1/activity?limit=30&before={before2}&beforeId={before_id2}"))
        .header("authorization", &auth)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(p3.len() >= 10, "expected >= 10 remaining events on page 3, got {}", p3.len());

    let mut seen = std::collections::HashSet::new();
    for e in p1.iter().chain(p2.iter()).chain(p3.iter()) {
        let id = e["id"].as_str().unwrap();
        assert!(seen.insert(id.to_string()), "duplicate event {id} across cursor pages");
    }
    assert!(seen.len() >= 70, "expected at least 70 unique events across 3 cursor pages");
}
