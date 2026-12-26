use crate::kv::KvCap;
use crate::notify::NotifyCap;
use crate::testutil::*;
use mini_contract::*;
use serde_json::json;

#[tokio::test]
async fn kv_compare_exchange_validates_and_scopes() {
    let env = FakeEnv::temp();
    let call = |ws: &'static str, args| call_cap(&env, &KvCap, Some("agent"), ws, "compareExchange", args, json!({}));
    let absent = json!({"present": false});
    let owner = json!({"present": true, "value": "owner"});
    assert_eq!(call("one", json!({"key":"claim", "expected": absent, "replacement": owner})).await.unwrap()["swapped"], true);
    assert_eq!(call("one", json!({"key":"claim", "expected": absent, "replacement": owner})).await.unwrap()["swapped"], false);
    assert_eq!(call("two", json!({"key":"claim", "expected": absent, "replacement": owner})).await.unwrap()["swapped"], true);
    assert_eq!(call("one", json!({"key":"claim", "expected": owner, "replacement": absent})).await.unwrap()["swapped"], true);
    assert!(call("one", json!({"key":"claim", "expected": {"present":true}, "replacement": absent})).await.is_err());
    assert!(call("one", json!({"key":"claim", "expected": absent, "replacement": owner, "expectedWorkspace":"two"})).await.is_err());
    assert!(call("one", json!({"key":"claim", "expected": absent, "replacement": {"present":true,"value":"x".repeat(1024*1024)}})).await.is_err());
    assert_eq!(KvCap.op_side_effect("compareExchange"), SideEffect::Destructive);
}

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

#[tokio::test]
async fn notify_status_sets_and_clears_one_item_per_app() {
    let env = FakeEnv::temp();
    let status = |args: serde_json::Value| {
        let env = env.clone();
        async move { call_cap(&env, &NotifyCap, Some("dev.t"), "w", "status", args, json!({})).await }
    };
    status(json!({"icon": "download", "text": "2", "tooltip": "2 downloads", "progress": 0.25, "tint": "accent",
        "menu": [{"id": "show", "label": "Show downloads"}, {"id": "cancel", "label": "Cancel all"}], "junk": 1}))
        .await
        .unwrap();
    let ev = &env.events_of("status")[0];
    assert_eq!(ev.app_id.as_deref(), Some("dev.t"));
    let item = &ev.payload["item"];
    assert_eq!(ev.payload["appId"], "dev.t");
    assert_eq!(item["icon"], "download");
    assert_eq!(item["text"], "2");
    assert_eq!(item["progress"], 0.25);
    assert_eq!(item["menu"][1]["id"], "cancel");
    assert!(item.get("junk").is_none());
    assert!(item["at"].as_i64().unwrap() > 0);
    status(json!({"clear": true})).await.unwrap();
    assert!(env.events_of("status")[1].payload["item"].is_null());
    for bad in [
        json!({}),
        json!({"icon": "Not An Icon!"}),
        json!({"icon": "mic", "progress": 2}),
        json!({"icon": "mic", "tint": "pink"}),
        json!({"icon": "mic", "text": "x".repeat(41)}),
        json!({"icon": "mic", "menu": [{"id": "a"}]}),
        json!({"icon": "mic", "menu": "nope"}),
    ] {
        let e = status(bad.clone()).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput, "{bad}");
    }
}

// ---------------------------------------------------------------- notify/activity (CONTRACT § 3.11)

const ACTIVITY_CASES: &str = include_str!("../../../../sdk/js/contract/island-activities.cases.json");

/// JSON has one number type: 1 and 1.0 are the same value (serde_json keeps them apart).
fn canon(v: &serde_json::Value) -> serde_json::Value {
    match v {
        serde_json::Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 9e15 => json!(f as i64),
            _ => v.clone(),
        },
        serde_json::Value::Array(a) => serde_json::Value::Array(a.iter().map(canon).collect()),
        serde_json::Value::Object(o) => serde_json::Value::Object(o.iter().map(|(k, x)| (k.clone(), canon(x))).collect()),
        _ => v.clone(),
    }
}

#[test]
fn activity_cases_shared_with_the_sdk() {
    let doc: serde_json::Value = serde_json::from_str(ACTIVITY_CASES).unwrap();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 30, "the shared case list is the contract; do not shrink it");
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let got = crate::notify::activity_event(&c["call"]);
        if c["ok"].as_bool().unwrap() {
            let (event, ignored) = got.unwrap_or_else(|e| panic!("{name}: should be accepted, got {e:?}"));
            assert_eq!(canon(&event), canon(&c["event"]), "{name}");
            let want: Vec<String> = c.get("ignored").and_then(|v| v.as_array()).map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect()).unwrap_or_default();
            assert_eq!(ignored, want, "{name}: ignored fields");
        } else {
            let e = got.expect_err(&format!("{name}: should be rejected"));
            assert_eq!(e.code, ErrorCode::InvalidInput, "{name}");
        }
    }
}

#[tokio::test]
async fn notify_activity_emits_island_activity_events_for_the_calling_app() {
    let env = FakeEnv::temp();
    let act = |args: serde_json::Value| {
        let env = env.clone();
        async move { call_cap(&env, &NotifyCap, Some("dev.t"), "w", "activity", args, json!({})).await }
    };
    let ok = act(json!({"op": "start", "id": "sync", "kind": "progress", "title": "Syncing", "progress": 0.1, "later": true})).await.unwrap();
    assert_eq!(ok["ok"], true);
    assert_eq!(ok["v"], 1);
    assert_eq!(ok["ignored"], json!(["later"]));
    act(json!({"op": "update", "id": "sync", "progress": 0.5})).await.unwrap();
    act(json!({"op": "end", "id": "sync", "final": {"title": "Synced"}})).await.unwrap();

    let events = env.events_of("island.activity");
    assert_eq!(events.len(), 3);
    assert!(events.iter().all(|e| e.app_id.as_deref() == Some("dev.t")), "app-scoped: only the shell and the app itself see them");
    assert_eq!(events[0].payload["appId"], "dev.t");
    assert_eq!(events[0].payload["op"], "start");
    assert_eq!(events[0].payload["activity"]["priority"], "normal");
    assert_eq!(events[1].payload["patch"]["progress"], 0.5);
    assert_eq!(events[2].payload["final"]["title"], "Synced");
    assert_eq!(events[2].payload["dismissAfterMs"], 5000);

    // a rejected call emits nothing
    let before = env.events_of("island.activity").len();
    let e = act(json!({"op": "start", "id": "x", "kind": "nope", "title": "x"})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    assert_eq!(env.events_of("island.activity").len(), before);

    // the old call keeps working beside it
    call_cap(&env, &NotifyCap, Some("dev.t"), "w", "island", json!({"state": "working", "text": "Old way"}), json!({})).await.unwrap();
    assert_eq!(env.events_of("island").len(), 1);
}

#[tokio::test]
async fn a_live_entrys_button_only_runs_an_action_of_the_app_that_shows_it() {
    let env = FakeEnv::temp();
    let own = json!({ "ownActions": ["thing.pause.v1"] });
    let call = |args: serde_json::Value, own: serde_json::Value| {
        let env = env.clone();
        async move { call_cap(&env, &NotifyCap, Some("dev.t"), "w", "activity", args, own).await }
    };
    let start = |action: &str| json!({"op": "start", "id": "a1", "kind": "timer", "title": "Focus", "actions": [{"id": "pause", "label": "Pause", "action": action, "input": {"n": 1}}]});
    call(start("thing.pause.v1"), own.clone()).await.unwrap();
    let sent = env.events_of("island.activity");
    assert_eq!(sent[0].payload["activity"]["actions"][0], json!({"id": "pause", "label": "Pause", "action": "thing.pause.v1", "input": {"n": 1}}));
    // Another app's action, or any action when the host named none: the press would run with the person's authority.
    for (args, own) in [
        (start("files.wipe.v1"), own.clone()),
        (json!({"op": "update", "id": "a1", "actions": [{"id": "x", "label": "X", "action": "files.wipe.v1"}]}), own),
        (start("thing.pause.v1"), json!({})),
    ] {
        let e = call(args, own).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.detail.unwrap()["reason"], "activity_action_not_own");
    }
    assert_eq!(env.events_of("island.activity").len(), 1);
}

#[test]
fn activity_at_every_field_limit_still_fits_in_4kb() {
    let rows: Vec<serde_json::Value> = (0..4).map(|i| json!({"label": format!("row {i}"), "value": "v".repeat(80)})).collect();
    let call = json!({"op": "start", "id": "big", "kind": "generic", "title": "x", "subtitle": "s".repeat(120),
        "expanded": {"body": "b".repeat(300), "rows": rows}, "actions": [{"id": "a", "label": "A"}]});
    // within every field limit and still under 4 KB: accepted
    assert!(crate::notify::activity_event(&call).is_ok());
}

#[tokio::test]
async fn notify_toast_carries_undo_and_view_and_rejects_foreign_views() {
    let env = FakeEnv::temp();
    // The host fills `ownActions` from the calling app's manifest.
    let own = json!({ "ownActions": ["notes.restore.v1"] });
    let toast = |args: serde_json::Value| {
        let env = env.clone();
        let own = own.clone();
        async move { call_cap(&env, &NotifyCap, Some("dev.t"), "w", "toast", args, own).await }
    };
    toast(json!({"text": "Deleted", "action": "Undo", "undo": {"action": "notes.restore.v1", "input": {"id": 7}}}))
        .await
        .unwrap();
    toast(json!({"text": "Done", "action": "Open", "view": {"viewId": "main", "params": {"a": 1}}}))
        .await
        .unwrap();
    let evs = env.events_of("toast");
    assert_eq!(evs[0].payload["undo"], json!({"action": "notes.restore.v1", "input": {"id": 7}}));
    assert_eq!(evs[1].payload["view"], json!({"appId": "dev.t", "viewId": "main", "params": {"a": 1}}));
    assert!(evs[1].payload.get("undo").is_none());
    assert_eq!(toast(json!({"text": "x", "view": {"appId": "dev.other"}})).await.unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(toast(json!({"text": "x", "undo": {}})).await.unwrap_err().code, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn notify_toast_carries_deliver_and_the_error_tone() {
    let env = FakeEnv::temp();
    let toast = |args: serde_json::Value| {
        let env = env.clone();
        async move { call_cap(&env, &NotifyCap, Some("dev.t"), "w", "toast", args, json!({})).await }
    };
    toast(json!({"text": "plain"})).await.unwrap();
    toast(json!({"text": "failed", "tone": "error", "deliver": true})).await.unwrap();
    let evs = env.events_of("toast");
    assert!(evs[0].payload.get("tone").is_none() && evs[0].payload.get("deliver").is_none());
    assert_eq!(evs[1].payload["tone"], "error");
    assert_eq!(evs[1].payload["deliver"], true);
    assert_eq!(toast(json!({"text": "x", "tone": "loud"})).await.unwrap_err().code, ErrorCode::InvalidInput);
    assert_eq!(toast(json!({"text": "x", "tone": 3})).await.unwrap_err().code, ErrorCode::InvalidInput);
}

/// Security: the click on a toast runs `undo.action` as the person, so an app may only name its own actions.
#[tokio::test]
async fn notify_toast_undo_refuses_actions_of_other_apps() {
    let env = FakeEnv::temp();
    let own = json!({ "ownActions": ["notes.restore.v1"] });
    let call = |constraints: serde_json::Value, action: &str| {
        let env = env.clone();
        let action = action.to_string();
        async move {
            call_cap(&env, &NotifyCap, Some("dev.t"), "w", "toast", json!({"text": "Gone", "action": "Undo", "undo": {"action": action}}), constraints).await
        }
    };
    let e = call(own.clone(), "files.delete.v1").await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert_eq!(e.detail.unwrap()["reason"], "undo_action_not_own");
    // a host that gives no list (or an empty one) allows no undo at all
    assert_eq!(call(json!({}), "notes.restore.v1").await.unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(call(json!({"ownActions": []}), "notes.restore.v1").await.unwrap_err().code, ErrorCode::Forbidden);
    assert!(env.events_of("toast").is_empty(), "a refused toast is never shown");
    call(own, "notes.restore.v1").await.unwrap();
    assert_eq!(env.events_of("toast").len(), 1);
}

#[tokio::test]
async fn kv_rejects_workspace_mismatch_without_touching_storage() {
    let env = FakeEnv::temp();
    for op in ["get", "set", "delete", "list", "getGuarded", "setGuarded", "deleteGuarded", "listGuarded"] {
        let result = call_cap(&env, &KvCap, Some("x"), "b", op,
            json!({"key": "k", "value": "wrong", "expectedWorkspace": "a"}), json!({})).await;
        assert!(result.is_err(), "{op} must reject a stale workspace");
    }
    let result = call_cap(&env, &KvCap, Some("x"), "b", "get", json!({"key": "k"}), json!({})).await.unwrap();
    assert_eq!(result["value"], serde_json::Value::Null);
    assert!(call_cap(&env, &KvCap, Some("x"), "a", "set", json!({"key": "k", "value": "right", "expectedWorkspace": "a"}), json!({})).await.is_ok());
}

#[tokio::test]
async fn kv_batch_reads_keep_the_single_get_guards() {
    let env = FakeEnv::temp();
    for (key, value) in [("room/e/1", 1), ("room/e/2", 2), ("other", 3)] {
        call_cap(&env, &KvCap, Some("dev.a"), "one", "set", json!({"key": key, "value": value}), json!({})).await.unwrap();
    }
    call_cap(&env, &KvCap, Some("dev.b"), "one", "set", json!({"key": "room/e/3", "value": 9}), json!({})).await.unwrap();
    // A stale workspace is refused, as it is for `get`.
    for op in ["getMany", "getPrefix"] {
        let args = json!({"keys": ["room/e/1"], "prefix": "room/", "expectedWorkspace": "two"});
        assert!(call_cap(&env, &KvCap, Some("dev.a"), "one", op, args, json!({})).await.is_err(), "{op} must reject a stale workspace");
    }
    // The matching workspace reads only this app's namespace.
    let rows = call_cap(&env, &KvCap, Some("dev.a"), "one", "getPrefix",
        json!({"prefix": "room/e/", "limit": 2000, "expectedWorkspace": "one"}), json!({})).await.unwrap();
    assert_eq!(rows["entries"], json!([{"key": "room/e/1", "value": 1}, {"key": "room/e/2", "value": 2}]));
    let many = call_cap(&env, &KvCap, Some("dev.a"), "one", "getMany",
        json!({"keys": ["room/e/1", "room/e/3", "missing"], "expectedWorkspace": "one"}), json!({})).await.unwrap();
    assert_eq!(many["values"], json!({"room/e/1": 1}));
    // The same key bounds as `get`, and the 500-key cap.
    for keys in [json!([""]), json!(["k".repeat(1025)]), json!((0..501).map(|i| format!("k{i}")).collect::<Vec<_>>())] {
        assert!(call_cap(&env, &KvCap, Some("dev.a"), "one", "getMany", json!({"keys": keys}), json!({})).await.is_err());
    }
}

#[tokio::test]
async fn guarded_kv_requires_workspace_and_accepts_matching_workspace() {
    let env = FakeEnv::temp();
    for op in ["getGuarded", "setGuarded", "deleteGuarded", "listGuarded"] {
        assert!(call_cap(&env, &KvCap, Some("x"), "a", op, json!({"key":"k", "value":1}), json!({})).await.is_err());
    }
    assert!(call_cap(&env, &KvCap, Some("x"), "a", "setGuarded", json!({"key":"k", "value":1, "expectedWorkspace":"a"}), json!({})).await.is_ok());
}

#[tokio::test]
async fn kv_invalidates_only_successful_writes_without_disclosing_values() {
    let env = FakeEnv::temp();
    for (app, workspace, op) in [
        ("dev.a", "one", "set"), ("dev.b", "one", "setGuarded"),
        ("dev.a", "two", "delete"), ("dev.a", "one", "deleteGuarded"),
    ] {
        call_cap(&env, &KvCap, Some(app), workspace, op,
            json!({"key":"secret", "value":"never-in-an-event", "expectedWorkspace":workspace}), json!({})).await.unwrap();
        let events = env.events_of("storage.changed");
        let event = events.last().unwrap();
        assert_eq!(event.app_id.as_deref(), Some(app));
        assert_eq!(event.payload, serde_json::from_value(json!({"key":"secret", "workspace":workspace})).unwrap());
    }
    let before = env.events_of("storage.changed").len();
    for op in ["get", "list", "getGuarded", "listGuarded"] {
        call_cap(&env, &KvCap, Some("dev.a"), "one", op,
            json!({"key":"secret", "expectedWorkspace":"one"}), json!({})).await.unwrap();
    }
    assert!(call_cap(&env, &KvCap, Some("dev.a"), "one", "setGuarded",
        json!({"key":"secret", "value":1, "expectedWorkspace":"two"}), json!({})).await.is_err());
    assert!(call_cap(&env, &KvCap, Some("dev.a"), "one", "set",
        json!({"key":"secret", "value":"x".repeat(1024*1024)}), json!({})).await.is_err());
    assert_eq!(env.events_of("storage.changed").len(), before);

    let args = json!({"key":"claim", "expected":{"present":false}, "replacement":{"present":true,"value":"holder"}});
    assert_eq!(call_cap(&env, &KvCap, Some("dev.a"), "one", "compareExchange", args.clone(), json!({})).await.unwrap()["swapped"], true);
    assert_eq!(env.events_of("storage.changed").len(), before + 1);
    assert_eq!(call_cap(&env, &KvCap, Some("dev.a"), "one", "compareExchange", args, json!({})).await.unwrap()["swapped"], false);
    assert_eq!(env.events_of("storage.changed").len(), before + 1);
}
