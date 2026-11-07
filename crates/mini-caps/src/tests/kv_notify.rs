use crate::kv::KvCap;
use crate::notify::NotifyCap;
use crate::testutil::*;
use mini_contract::*;
use serde_json::json;

#[tokio::test]
async fn kv_is_namespaced_per_app_and_workspace() {
    let env = FakeEnv::temp();
    let set = |app: &'static str, ws: &'static str, v: i64| {
        let env = env.clone();
        async move {
            call_cap(
                &env,
                &KvCap,
                Some(app),
                ws,
                "set",
                json!({"key": "k", "value": v}),
                json!({}),
            )
            .await
            .unwrap()
        }
    };
    set("dev.a", "local:ws_1", 1).await;
    set("dev.b", "local:ws_1", 2).await;
    set("dev.a", "local:ws_2", 3).await;

    let get = |app: &'static str, ws: &'static str| {
        let env = env.clone();
        async move {
            call_cap(
                &env,
                &KvCap,
                Some(app),
                ws,
                "get",
                json!({"key": "k"}),
                json!({}),
            )
            .await
            .unwrap()["value"]
                .clone()
        }
    };
    assert_eq!(get("dev.a", "local:ws_1").await, json!(1));
    assert_eq!(get("dev.b", "local:ws_1").await, json!(2));
    assert_eq!(get("dev.a", "local:ws_2").await, json!(3));
    assert_eq!(get("dev.c", "local:ws_1").await, json!(null));
    // The host sees the documented namespace.
    assert_eq!(
        env.kv_get("app:dev.a:local:ws_1", "k").unwrap(),
        Some(json!(1))
    );
}

#[tokio::test]
async fn kv_list_delete_and_size_limit() {
    let env = FakeEnv::temp();
    for k in ["notes/b", "notes/a", "other"] {
        call_cap(
            &env,
            &KvCap,
            Some("x"),
            "w",
            "set",
            json!({"key": k, "value": true}),
            json!({}),
        )
        .await
        .unwrap();
    }
    let l = call_cap(
        &env,
        &KvCap,
        Some("x"),
        "w",
        "list",
        json!({"prefix": "notes/"}),
        json!({}),
    )
    .await
    .unwrap();
    assert_eq!(l["keys"], json!(["notes/a", "notes/b"]));
    call_cap(
        &env,
        &KvCap,
        Some("x"),
        "w",
        "delete",
        json!({"key": "notes/a"}),
        json!({}),
    )
    .await
    .unwrap();
    let l = call_cap(&env, &KvCap, Some("x"), "w", "list", json!({}), json!({}))
        .await
        .unwrap();
    assert_eq!(l["keys"], json!(["notes/b", "other"]));

    let big = "x".repeat(1024 * 1024 + 1);
    let e = call_cap(
        &env,
        &KvCap,
        Some("x"),
        "w",
        "set",
        json!({"key": "big", "value": big}),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    let ok = "x".repeat(1024 * 1024 - 16);
    call_cap(
        &env,
        &KvCap,
        Some("x"),
        "w",
        "set",
        json!({"key": "ok", "value": ok}),
        json!({}),
    )
    .await
    .unwrap();
    // No app, no namespace.
    let e = call_cap(
        &env,
        &KvCap,
        None,
        "w",
        "get",
        json!({"key": "k"}),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn notify_emits_events_for_the_calling_app() {
    let env = FakeEnv::temp();
    call_cap(
        &env,
        &NotifyCap,
        Some("dev.t"),
        "w",
        "island",
        json!({"state": "working", "text": "Building", "progress": 0.5}),
        json!({}),
    )
    .await
    .unwrap();
    call_cap(
        &env,
        &NotifyCap,
        Some("dev.t"),
        "w",
        "toast",
        json!({"text": "Saved", "action": {"label": "Undo"}}),
        json!({}),
    )
    .await
    .unwrap();
    call_cap(
        &env,
        &NotifyCap,
        Some("dev.t"),
        "w",
        "badge",
        json!({"count": 3}),
        json!({}),
    )
    .await
    .unwrap();

    let island = &env.events_of("island")[0];
    assert_eq!(island.app_id.as_deref(), Some("dev.t"));
    assert_eq!(island.payload["state"], "working");
    assert_eq!(island.payload["appId"], "dev.t");
    assert_eq!(island.payload["progress"], 0.5);
    assert_eq!(env.events_of("toast")[0].payload["action"]["label"], "Undo");
    assert_eq!(env.events_of("badge")[0].payload["count"], 3);
    assert_eq!(env.kv_get("core:badges", "dev.t").unwrap(), Some(json!(3)));

    let e = call_cap(
        &env,
        &NotifyCap,
        Some("dev.t"),
        "w",
        "island",
        json!({"state": "working", "text": "x", "progress": 7}),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    let e = call_cap(
        &env,
        &NotifyCap,
        Some("dev.t"),
        "w",
        "toast",
        json!({"text": "x".repeat(501)}),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
}

#[test]
fn default_capabilities_cover_the_contract() {
    let caps = crate::default_capabilities();
    let ids: Vec<&str> = caps.iter().map(|c| c.id()).collect();
    for id in [
        "storage.kv",
        "host.fs",
        "host.pty",
        "host.process",
        "net.fetch",
        "vault",
        "model",
        "notify",
    ] {
        assert!(ids.contains(&id), "missing {id}");
        assert!(mini_contract::CAPABILITIES.contains(&id));
    }
    for c in &caps {
        for op in c.ops() {
            let _ = c.op_side_effect(op);
        }
    }
}
