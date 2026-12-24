//! `shell.settings`: what it reads and changes, what it refuses, and that nothing outside its list can be reached.

use super::*;
use crate::{caps, HostBuilder};
use mini_contract::{CapabilityRequest, Grant, Manifest, RuleDecision, Scope, ScopeKind};

const MINI: &str = "dev.mini.first";
const OTHER: &str = "dev.test.tools";

fn install(host: &crate::Host, id: &str, name: &str, source: &str) {
    let user = || Scope { kind: ScopeKind::User, id: None };
    let mut manifest: Manifest = serde_json::from_value(json!({
        "schema": "mini.app/v1", "id": id, "name": name, "version": "1.0.0", "publisher": { "id": "test", "name": "Test" },
        "entry": { "ui": "index.html" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
    }))
    .unwrap();
    manifest.capabilities = vec![CapabilityRequest { id: CAPABILITY.into(), reason: "x".into(), constraints: Default::default() }];
    let store = &host.state.store;
    store
        .app_upsert(&InstalledApp {
            id: id.into(), version: "1.0.0".into(), manifest: manifest.into(), scope: user(), enabled: true, required: false,
            source: source.into(), installed_at: 1, sha256: format!("sha-{id}"), dir: host.state.profile.join(id),
        })
        .unwrap();
    store
        .grant_insert(&Grant {
            id: format!("g-{id}"), app_id: id.into(), capability: CAPABILITY.into(), constraints: json!({}), scope: user(),
            decision: RuleDecision::Allow, granted_by: "user".into(), created_at: 1, expires_at: None,
        })
        .unwrap();
}

fn host() -> (tempfile::TempDir, crate::Host) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
    host.state.store.workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 }).unwrap();
    install(&host, MINI, "First", "local");
    install(&host, OTHER, "Tools", "file");
    (dir, host)
}

fn agent() -> Actor {
    Actor::Agent { run_id: "r".into(), app_id: "dev.mini.agent".into() }
}

async fn ask(h: &crate::Host, app: &str, op: &str, args: Value) -> MiniResult<Value> {
    let ctx = Context { workspace: "local:ws_home".into(), ..Default::default() };
    match caps::call(&h.state, agent(), app.into(), Some(ctx), CAPABILITY, op, args).await? {
        CapOutput::Json(v) => Ok(v),
        CapOutput::Stream(_) => panic!("no stream"),
    }
}
fn kept(h: &crate::Host, key: &str) -> Option<Value> {
    h.state.store.setting_get(key).unwrap()
}

#[tokio::test]
async fn get_says_how_things_are_on_a_fresh_profile() {
    let (_d, h) = host();
    let got = ask(&h, MINI, "get", json!({})).await.unwrap();
    assert_eq!(
        got["settings"],
        json!({
            "theme": "system", "accent": "system", "density": "comfortable", "motion": "system", "contrast": "system", "transparency": "system",
            "startPage": "restore", "reopen": true, "doNotDisturb": { "on": false, "until": null },
        })
    );
    assert_eq!(got["startPageLocked"], false);
    let pages: Vec<_> = got["startPages"].as_array().unwrap().iter().map(|p| p["value"].as_str().unwrap()).collect();
    assert_eq!(pages, ["restore", "library", "app:dev.mini.first", "app:dev.test.tools"]);
}

#[tokio::test]
async fn set_changes_what_the_persons_own_switches_change_and_says_how_it_was() {
    let (_d, h) = host();
    // The shell keeps the theme beside other looks; those stay.
    h.state.store.setting_set("appearance", &json!({ "theme": "light", "accent": "pink", "glass": 3 })).unwrap();
    let mut events = h.state.events.subscribe();
    let got = ask(&h, MINI, "set", json!({ "theme": "dark", "density": "compact", "startPage": "library", "reopen": false })).await.unwrap();
    assert_eq!((&got["before"]["theme"], &got["before"]["accent"], &got["settings"]["theme"]), (&json!("light"), &json!("pink"), &json!("dark")));
    assert_eq!(kept(&h, "appearance").unwrap(), json!({ "theme": "dark", "accent": "pink", "glass": 3 }));
    assert_eq!((kept(&h, "appearance.density"), kept(&h, "general.startPage"), kept(&h, crate::REOPEN_SETTING)), (Some(json!("compact")), Some(json!("library")), Some(json!(false))));
    let mut told = || std::iter::from_fn(|| events.try_recv().ok()).filter(|e| e.kind == "settings.changed").count();
    assert_eq!(told(), 1);
    // The same again changes nothing and tells nobody.
    ask(&h, MINI, "set", json!({ "theme": "dark" })).await.unwrap();
    assert_eq!(told(), 0);
}

#[tokio::test]
async fn do_not_disturb_always_says_its_end() {
    let (_d, h) = host();
    let quiet = |v: Value| json!({ "doNotDisturb": v });
    let soon = now_ms() + 3_600_000;
    let got = ask(&h, MINI, "set", quiet(json!({ "on": true, "until": soon }))).await.unwrap();
    assert_eq!(got["settings"]["doNotDisturb"], json!({ "on": true, "until": soon }));
    assert!(proactive::dnd(&h.state));
    let got = ask(&h, MINI, "set", quiet(json!({ "on": true, "noEnd": true }))).await.unwrap();
    assert_eq!((&got["before"]["doNotDisturb"]["until"], &got["settings"]["doNotDisturb"]), (&json!(soon), &json!({ "on": true, "until": null })));
    ask(&h, MINI, "set", quiet(json!({ "on": false }))).await.unwrap();
    assert!(!proactive::dnd(&h.state));
    for bad in [
        json!({ "on": true }), json!({}), json!(true), json!({ "on": true, "until": now_ms() - 1 }), json!({ "on": true, "until": now_ms() + DND_LONGEST_MS + 60_000 }),
        json!({ "on": true, "until": soon, "noEnd": true }), json!({ "on": false, "until": soon }),
    ] {
        assert_eq!(ask(&h, MINI, "set", quiet(bad.clone())).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
    assert!(!proactive::dnd(&h.state));
}

/// What an agent may do, the lock, the clipboard, alerts of an app: none of it is in the list, and one bad name stops the rest.
#[tokio::test]
async fn nothing_outside_the_list_is_reached_and_a_refusal_changes_nothing() {
    let (_d, h) = host();
    for (name, v) in [
        ("agent.mode", json!("full")), ("developer.mode", json!(true)), ("topbar.alerts", json!({})), ("launcher", json!({})), ("dnd.enabled", json!(true)),
        ("general.startPage", json!("library")), ("appearance", json!("dark")), ("labs", json!({})), ("theme", json!("sepia")), ("accent", json!(4)), ("motion", Value::Null),
        ("startPage", json!("app:dev.none")), ("startPage", json!("https://example.com")), ("reopen", json!("yes")),
    ] {
        let mut args = json!({ "density": "compact" });
        args[name] = v.clone();
        assert_eq!(ask(&h, MINI, "set", args).await.unwrap_err().code, ErrorCode::InvalidInput, "{name} {v}");
    }
    assert!(kept(&h, "appearance.density").is_none() && kept(&h, "agent.mode").is_none());
    assert_eq!(ask(&h, MINI, "set", json!({})).await.unwrap_err().code, ErrorCode::InvalidInput);
    assert!(ask(&h, MINI, "reset", json!({})).await.unwrap_err().message.contains("no operation reset"));
}

#[tokio::test]
async fn only_an_app_that_came_with_mini_may_ask() {
    let (_d, h) = host();
    for (op, args) in [("get", json!({})), ("set", json!({ "theme": "dark" }))] {
        assert_eq!(ask(&h, OTHER, op, args).await.unwrap_err().code, ErrorCode::Forbidden, "{op}");
    }
    assert!(kept(&h, "appearance").is_none());
}
