//! Micro-benchmarks for platform hot paths (auth, rule dispatch, event filtering, KV).
//! Run with: `cargo test -p mini-host --lib perf_bench -- --ignored --nocapture`

use crate::auth;
use crate::dispatch::{self, CallFacts};
use crate::state::WireBus;
use crate::HostBuilder;
use mini_contract::{Actor, Context, Event, Rule, RuleDecision, SideEffect};
use mini_store::{TokenKind, TokenRow};
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, Instant};

fn bench<F: FnMut()>(name: &str, iters: u64, mut f: F) {
    for _ in 0..(iters / 10).clamp(5, 500) {
        f();
    }
    let t0 = Instant::now();
    for _ in 0..iters {
        f();
    }
    let elapsed = t0.elapsed();
    let ns = elapsed.as_nanos() as f64 / iters as f64;
    println!("{name:<46} | {ns:>10.1} ns/op | {:>8.2} Mops/s", 1000.0 / ns);
}

#[test]
#[ignore]
fn perf_bench_platform_hot_paths() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .ui_dir(None)
        .build()
        .unwrap();
    let state = host.state.clone();
    let store = state.store.clone();

    // 1. Seed 1,000 active app tokens (tests >512 concurrent token scaling).
    let mut tokens = Vec::with_capacity(1000);
    let mut hashes = Vec::with_capacity(1000);
    for i in 0..1000 {
        let tok = format!("tok_bench_{i:06}_abcdefghijklmnopqrstuvwxyz012345");
        let h = crate::state::hash_token(&tok);
        store
            .token_insert(&TokenRow {
                hash: h.clone(),
                kind: TokenKind::App,
                app_id: Some(format!("dev.mini.app{i}")),
                agent_id: None,
                meta: json!({}),
                created_at: 1,
                expires_at: None,
            })
            .unwrap();
        tokens.push(tok);
        hashes.push(h);
    }

    // 2. Seed 200 rules across actors & patterns.
    for i in 0..200 {
        let rule = Rule {
            id: format!("r_{i}"),
            actor_kind: if i % 4 == 0 { "agent" } else if i % 4 == 1 { "external" } else { "any" }.into(),
            action_pattern: if i % 5 == 0 { format!("app{i}.*") } else { format!("app{i}.action.v1") },
            r#where: "*".into(),
            decision: if i % 7 == 0 { RuleDecision::Ask } else { RuleDecision::Allow },
            scope: None,
            source: "local".into(),
            created_at: 1,
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        };
        store.rule_insert(&rule).unwrap();
    }

    // 3. Seed KV entries.
    for i in 0..200 {
        store
            .kv_set("app:dev.mini.notes:local", &format!("note:{i}"), &json!({"id": i, "title": "Hello", "pinned": false}))
            .unwrap();
    }

    let ctx = Context::default();
    let user = Actor::User;
    let app = Actor::App { app_id: "dev.mini.notes".into() };
    let agent = Actor::Agent { run_id: "run_1".into(), app_id: "dev.mini.agent".into() };
    let facts = CallFacts::default();

    println!("\n=== PLATFORM HOT PATH BENCHMARKS ===");
    // Pre-warm all 1000 tokens so rotating benchmark measures steady-state 1000-token throughput.
    for t in &tokens {
        let _ = auth::resolve(&state, t).unwrap();
    }
    bench("auth::resolve (1 token, hot)", 10_000, || {
        std::hint::black_box(auth::resolve(&state, &tokens[0]).unwrap());
    });
    bench("auth::resolve_arc (1 token, zero-clone)", 10_000, || {
        std::hint::black_box(auth::resolve_arc(&state, &tokens[0]).unwrap());
    });
    let mut idx = 0usize;
    bench("auth::resolve (1000 tokens rotating)", 5_000, || {
        std::hint::black_box(auth::resolve(&state, &tokens[idx % 1000]).unwrap());
        idx += 1;
    });
    bench("auth::is_token_live_fast (1000 rotating)", 5_000, || {
        std::hint::black_box(auth::is_token_live_fast(&state, &hashes[idx % 1000]));
        idx += 1;
    });
    bench("auth::read_only_route_allowed", 50_000, || {
        std::hint::black_box(auth::read_only_route_allowed(&axum::http::Method::GET, "/api/v1/apps/dev.mini.notes/settings"));
    });

    bench("dispatch::evaluate (user, 200 rules)", 5_000, || {
        std::hint::black_box(dispatch::evaluate_call(&state, &user, "notes.save.v1", SideEffect::Local, None, &ctx, None, &facts).unwrap());
    });
    bench("dispatch::evaluate (app, 200 rules)", 5_000, || {
        std::hint::black_box(dispatch::evaluate_call(&state, &app, "notes.save.v1", SideEffect::Local, None, &ctx, None, &facts).unwrap());
    });
    bench("dispatch::evaluate (agent, 200 rules)", 5_000, || {
        std::hint::black_box(dispatch::evaluate_call(&state, &agent, "app12.action.v1", SideEffect::Local, None, &ctx, None, &facts).unwrap());
    });
    bench("policy::effective_arc (hot)", 50_000, || {
        std::hint::black_box(crate::policy::effective_arc(&state, &ctx));
    });
    let _ = state.cached_grants_for("dev.mini.notes", "storage.kv").unwrap();
    bench("state::cached_grants_for (zero-alloc)", 50_000, || {
        std::hint::black_box(state.cached_grants_for("dev.mini.notes", "storage.kv").unwrap());
    });
    let _ = crate::apps::visible_app_arc(&state, &ctx, "dev.mini.notes").unwrap();
    bench("apps::visible_app_arc (zero-alloc)", 50_000, || {
        std::hint::black_box(crate::apps::visible_app_arc(&state, &ctx, "dev.mini.notes").unwrap());
    });
    let scope_map = json!({"actions": ["*.kept.list.v1", "board.task.create.v1", "notes.save.v1"]})
        .as_object()
        .unwrap()
        .clone();
    bench("invoke_scope::allows_call (zero-alloc)", 50_000, || {
        std::hint::black_box(mini_contract::invoke_scope::allows_call(&scope_map, "notes.save.v1", false));
    });

    // KV hot reads (cached)
    let _ = store.kv_get("app:dev.mini.notes:local", "note:0").unwrap();
    let many_keys: Vec<String> = (0..50).map(|i| format!("note:{i}")).collect();
    let _ = store.kv_get_many("app:dev.mini.notes:local", &many_keys).unwrap();
    bench("store::kv_get (hot, sharded cache)", 20_000, || {
        std::hint::black_box(store.kv_get("app:dev.mini.notes:local", "note:0").unwrap());
    });
    bench("store::kv_get_arc (hot, zero-clone)", 20_000, || {
        std::hint::black_box(store.kv_get_arc("app:dev.mini.notes:local", "note:0").unwrap());
    });
    bench("store::kv_get_many (50 hot keys)", 2_000, || {
        std::hint::black_box(store.kv_get_many("app:dev.mini.notes:local", &many_keys).unwrap());
    });
    bench("store::path_within (hot)", 50_000, || {
        std::hint::black_box(mini_store::path_within("/home/user/workspace", "/home/user/workspace/src/main.rs"));
    });

    // WireBus publish with 100 global subscribers vs 100 app-sharded subscribers
    let bus = WireBus::new(1024, Duration::from_millis(16));
    let mut rxs: Vec<_> = (0..100).map(|_| bus.subscribe()).collect();
    let ev = Arc::new(Event::new("storage.changed", json!({"key": "k"})).for_app("dev.mini.notes"));
    bench("wire::publish (100 global subs)", 5_000, || {
        bus.publish(ev.clone());
        for rx in &mut rxs {
            let _ = rx.try_recv();
        }
    });

    let app_bus = WireBus::new(1024, Duration::from_millis(16));
    let mut app_rxs: Vec<_> = (0..100)
        .map(|i| app_bus.subscribe_app(&format!("dev.mini.app{i}")))
        .collect();
    let app_ev = Arc::new(Event::new("storage.changed", json!({"key": "k"})).for_app("dev.mini.app0"));
    bench("wire::publish (100 app-sharded subs)", 5_000, || {
        app_bus.publish(app_ev.clone());
        let _ = app_rxs[0].0.try_recv();
    });
}
