//! `actions.invoke` narrowed with `actions` (mini_contract::invoke_scope, CHANGE_REQUESTS KI1): an app that lists the
//! actions of other apps it may call reaches those and no others, whatever it was granted before, and its own actions
//! and everything else stay as they were. The calls go through the real capability path (`caps::call`), as an app's
//! view or worker makes them.

use super::*;
use crate::{caps, HostBuilder};
use mini_contract::{Actor, CapOutput, CapabilityRequest, ErrorCode, Grant, InstalledApp, RuleDecision, Scope, ScopeKind};

const READER: &str = "dev.test.reader";
const KEEPER: &str = "dev.test.keeper";

struct Fx {
    dir: tempfile::TempDir,
    host: crate::Host,
}

fn fixture() -> Fx {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
    host.state
        .store
        .workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 })
        .unwrap();
    Fx { dir, host }
}

fn here() -> Context {
    Context { workspace: "local:ws_home".into(), ..Default::default() }
}

/// Every action the keeper has needs `x`, so a call that gets past the dispatcher's checks stops at the input check:
/// `invalid_input` means "allowed to call", without running a worker.
fn keeper_action(id: &str) -> mini_contract::ActionDef {
    serde_json::from_value(json!({
        "id": id, "title": id, "sideEffect": "none", "handler": "worker",
        "input": { "type": "object", "properties": { "x": { "type": "string" } }, "required": ["x"] }
    }))
    .unwrap()
}

fn install(fx: &Fx, id: &str, caps: Vec<CapabilityRequest>, actions: Vec<mini_contract::ActionDef>) -> InstalledApp {
    let mut manifest = crate::dispatch::blank_manifest();
    manifest.id = id.into();
    manifest.name = id.into();
    manifest.version = "1.0.0".into();
    manifest.capabilities = caps;
    manifest.actions = actions;
    let app = InstalledApp {
        id: id.into(),
        version: "1.0.0".into(),
        manifest: manifest.into(),
        scope: Scope { kind: ScopeKind::User, id: None },
        enabled: true,
        required: false,
        source: "local".into(),
        sha256: "fixture".into(),
        installed_at: 1,
        dir: fx.dir.path().join(id),
    };
    fx.host.state.store.app_upsert(&app).unwrap();
    app
}

fn grant(fx: &Fx, app: &InstalledApp, constraints: Value) {
    fx.host
        .state
        .store
        .grant_insert(&Grant {
            id: format!("grant-{}", app.id),
            app_id: app.id.clone(),
            capability: "actions.invoke".into(),
            constraints,
            scope: app.scope.clone(),
            decision: RuleDecision::Allow,
            granted_by: "user".into(),
            created_at: 1,
            expires_at: None,
        })
        .unwrap();
}

fn invoke_cap(constraints: Value) -> CapabilityRequest {
    CapabilityRequest { id: "actions.invoke".into(), reason: "x".into(), constraints: constraints.as_object().cloned().unwrap_or_default() }
}

/// The keeper with its kept actions, a secret one, and the reader declaring `declared`, granted `granted`.
fn setup(declared: Value, granted: Value) -> Fx {
    let fx = fixture();
    install(&fx, KEEPER, vec![], vec![keeper_action("keeper.kept.list.v1"), keeper_action("keeper.kept.about.v1"), keeper_action("keeper.secret.list.v1")]);
    let reader = install(&fx, READER, vec![invoke_cap(declared)], vec![keeper_action("reader.own.v1")]);
    grant(&fx, &reader, granted);
    fx
}

async fn call(fx: &Fx, action: &str) -> MiniResult<Value> {
    let out = caps::call(&fx.host.state, Actor::App { app_id: READER.into() }, READER.into(), Some(here()), "actions.invoke", "invoke", json!({ "action": action, "input": {} })).await?;
    match out {
        CapOutput::Json(v) => Ok(v),
        _ => panic!("expected JSON"),
    }
}

fn refused(r: MiniResult<Value>) -> bool {
    matches!(&r, Err(e) if e.code == ErrorCode::Forbidden && e.detail.as_ref().and_then(|d| d["reason"].as_str()) == Some("action_not_declared"))
}

fn allowed(r: MiniResult<Value>) -> bool {
    matches!(&r, Err(e) if e.code == ErrorCode::InvalidInput)
}

#[tokio::test]
async fn a_narrowed_app_reaches_the_listed_actions_and_no_others() {
    let kept = json!({ "actions": ["*.kept.list.v1", "*.kept.about.v1"] });
    let fx = setup(kept.clone(), kept);
    assert!(allowed(call(&fx, "keeper.kept.list.v1").await));
    assert!(allowed(call(&fx, "keeper.kept.about.v1").await));
    let r = call(&fx, "keeper.secret.list.v1").await;
    assert!(refused(r.clone()), "{r:?}");
    assert!(r.unwrap_err().message.contains("keeper.secret.list.v1"));
    // Its own actions are its own: not narrowed.
    assert!(allowed(call(&fx, "reader.own.v1").await));
}

#[tokio::test]
async fn without_the_list_nothing_changes() {
    let fx = setup(json!({}), json!({}));
    assert!(allowed(call(&fx, "keeper.secret.list.v1").await));
}

#[tokio::test]
async fn the_narrower_of_manifest_and_grant_wins() {
    // An older, open grant does not widen a narrowed manifest...
    let fx = setup(json!({ "actions": ["*.kept.list.v1"] }), json!({}));
    assert!(allowed(call(&fx, "keeper.kept.list.v1").await));
    assert!(refused(call(&fx, "keeper.secret.list.v1").await));
    // ...and a manifest that drops the list (an update not yet reviewed) does not widen a narrowed grant.
    let fx = setup(json!({}), json!({ "actions": ["*.kept.list.v1"] }));
    assert!(allowed(call(&fx, "keeper.kept.list.v1").await));
    assert!(refused(call(&fx, "keeper.secret.list.v1").await));
}

#[tokio::test]
async fn an_unreadable_list_allows_nothing() {
    let fx = setup(json!({ "actions": "*.kept.list.v1" }), json!({}));
    assert!(refused(call(&fx, "keeper.kept.list.v1").await));
}

#[tokio::test]
async fn the_catalogue_is_still_listed_whole() {
    let kept = json!({ "actions": ["*.kept.list.v1"] });
    let fx = setup(kept.clone(), kept);
    let out = caps::call(&fx.host.state, Actor::App { app_id: READER.into() }, READER.into(), Some(here()), "actions.invoke", "list", json!({})).await.unwrap();
    let CapOutput::Json(v) = out else { panic!("expected JSON") };
    let ids: Vec<&str> = v["actions"].as_array().unwrap().iter().filter_map(|a| a["id"].as_str()).collect();
    assert!(ids.contains(&"keeper.kept.list.v1") && ids.contains(&"keeper.secret.list.v1"));
}

/// "Any / cap:actions.invoke.list / deny" is a rule about every app. A grant given earlier, the person's own press and an agent that
/// runs the app's action do not lift it, and a rule about actions does not take what an app was allowed away.
#[tokio::test]
async fn a_rule_that_keeps_apps_from_a_capability_holds_for_every_call() {
    let fx = setup(json!({}), json!({}));
    let deny = |id: &str, pattern: &str, source: &str| {
        let rule = mini_contract::Rule {
            id: id.into(),
            actor_kind: "any".into(),
            action_pattern: pattern.into(),
            r#where: "*".into(),
            decision: RuleDecision::Deny,
            scope: None,
            source: source.into(),
            created_at: 1,
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        };
        fx.host.state.store.rule_insert(&rule).unwrap();
    };
    let list = |who: Actor| caps::call(&fx.host.state, who, READER.into(), Some(here()), "actions.invoke", "list", json!({}));
    let callers = [Actor::App { app_id: READER.into() }, Actor::User, Actor::Agent { run_id: "run_1".into(), app_id: KEEPER.into() }];
    deny("r_actions", "*", "local");
    deny("r_elsewhere", "cap:actions.invoke.*", "org:org9");
    for who in callers.clone() {
        let r = list(who.clone()).await.map(|_| ());
        assert!(r.is_ok(), "neither rule is about this call by {who:?}: {r:?}");
    }
    deny("r_list", "cap:actions.invoke.list", "local");
    for who in callers {
        let e = list(who.clone()).await.map(|_| ()).expect_err(&format!("{who:?}"));
        assert_eq!((e.code, e.detail.unwrap()["rule"].as_str()), (ErrorCode::DeniedByRule, Some("r_list")), "{who:?}");
    }
}
