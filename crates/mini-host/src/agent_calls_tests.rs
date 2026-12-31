//! What the host does with an agent's call before the app gets it: the calls of `testdata/agent-calls.json`. The agent's own score
//! (`pnpm eval:agent`) runs in a pretend host that is held to the same file, so a rule that changes here has to change there too.

use mini_contract::{Actor, BoxFuture, Context, Grant, HostEnv, InstalledApp, InvokeRequest, InvokeResponse, MiniResult, RuleDecision, Scope, ScopeKind, WorkerExecutor};
use serde_json::{json, Value};
use std::sync::Arc;

use crate::{dispatch, HostBuilder};

struct Worker;
impl WorkerExecutor for Worker {
    fn run(&self, _app: InstalledApp, _action: String, _input: Value, _actor: Actor, _context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async { Ok(json!({ "ok": true })) })
    }
}

fn app(id: &str, name: &str, actions: Value, capabilities: Value) -> InstalledApp {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": name, "version": "1.0.0", "publisher": { "id": "dev.test", "name": "Test" },
        "entry": { "worker": "worker.js" }, "actions": actions, "capabilities": capabilities,
    });
    InstalledApp {
        id: id.into(),
        version: "1.0.0".into(),
        manifest: serde_json::from_value(manifest).unwrap(),
        scope: Scope { kind: ScopeKind::User, id: None },
        enabled: true,
        required: false,
        source: "local".into(),
        sha256: "fixture".into(),
        installed_at: 1,
        dir: Default::default(),
    }
}

#[tokio::test]
async fn an_agents_calls_come_out_as_the_shared_file_says() {
    let file: Value = serde_json::from_str(include_str!("../testdata/agent-calls.json")).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Worker)).build().unwrap();
    let state = host.state.clone();
    let store = &state.store;
    let mut actions = file["actions"].clone();
    for a in actions.as_array_mut().unwrap() {
        a["handler"] = json!("worker");
    }
    store.app_upsert(&app("dev.test.shop", "Shop", actions, json!([]))).unwrap();
    store.app_upsert(&app("dev.mini.agent", "Agent", json!([]), json!([{ "id": "actions.invoke", "as": "agent" }]))).unwrap();
    let grant = Grant { id: "gr-agent".into(), app_id: "dev.mini.agent".into(), capability: "actions.invoke".into(), constraints: json!({ "as": "agent" }), scope: Scope { kind: ScopeKind::User, id: None }, decision: RuleDecision::Allow, granted_by: "user".into(), created_at: 1, expires_at: None };
    store.grant_insert(&grant).unwrap();

    let text = |v: &Value| v.as_str().map(String::from);
    let mut wrong = Vec::new();
    for (n, call) in file["calls"].as_array().unwrap().iter().enumerate() {
        store.setting_set("agent.mode", &call["mode"]).unwrap();
        // A run of its own each time, so that no answer covers the next call.
        let req = InvokeRequest { action: text(&call["action"]).unwrap(), input: call["input"].clone(), task: Some(format!("run_{n}")), private: None, context: None, wait_ms: 0, stain: None, claim: None, idempotency_key: None, attended: false };
        let (got, said) = match dispatch::invoke_with_mode(&state, Actor::App { app_id: "dev.mini.agent".into() }, req, text(&call["asked"])).await {
            Ok(InvokeResponse::Ok { .. }) => ("ok".to_string(), None),
            Ok(InvokeResponse::Pending { .. }) => ("pending".to_string(), None),
            Ok(InvokeResponse::Denied { error, .. }) | Err(error) => (text(&serde_json::to_value(error.code).unwrap()).unwrap(), Some(error.message)),
        };
        if Some(&got) != text(&call["answer"]).as_ref() || (call["message"].is_string() && said != text(&call["message"])) {
            wrong.push(format!("{}: {got} {}", call["name"], said.unwrap_or_default()));
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// "Always allow" on a card holds for the action as the card showed it. A new version in which it reaches further asks again.
#[tokio::test]
async fn a_lasting_yes_does_not_cover_an_action_that_an_update_made_reach_further() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Worker)).build().unwrap();
    let state = host.state.clone();
    let shop = |effect: &str| app("dev.test.shop", "Shop", json!([{ "id": "shop.list.tidy.v1", "title": "Tidy the list", "sideEffect": effect, "handler": "worker" }]), json!([]));
    state.store.app_upsert(&shop("local")).unwrap();
    state.store.app_upsert(&app("dev.mini.agent", "Agent", json!([]), json!([{ "id": "actions.invoke", "as": "agent" }]))).unwrap();
    state.store.grant_insert(&Grant { id: "gr-agent".into(), app_id: "dev.mini.agent".into(), capability: "actions.invoke".into(), constraints: json!({ "as": "agent" }), scope: Scope { kind: ScopeKind::User, id: None }, decision: RuleDecision::Allow, granted_by: "user".into(), created_at: 1, expires_at: None }).unwrap();
    state.store.setting_set("agent.mode", &json!("ask")).unwrap();
    let call = |run: &str| {
        let req = InvokeRequest { action: "shop.list.tidy.v1".into(), input: json!({}), task: Some(run.into()), private: None, context: None, wait_ms: 0, stain: None, claim: None, idempotency_key: None, attended: false };
        dispatch::invoke(&state, Actor::App { app_id: "dev.mini.agent".into() }, req)
    };
    let InvokeResponse::Pending { request, .. } = call("run_1").await.unwrap() else { panic!("the first call asks") };
    dispatch::decide(&state, &request, mini_contract::Decision::AllowAlways, None, None).unwrap();
    assert!(matches!(call("run_2").await.unwrap(), InvokeResponse::Ok { .. }), "the yes covers it as it was shown");
    for wider in ["external", "destructive"] {
        state.store.app_upsert(&shop(wider)).unwrap();
        assert!(matches!(call(wider).await.unwrap(), InvokeResponse::Pending { .. }), "now {wider}, so it asks");
    }
    state.store.app_upsert(&shop("local")).unwrap();
    assert!(matches!(call("run_3").await.unwrap(), InvokeResponse::Ok { .. }));
}
