//! The limits hold in the dispatcher, whoever the agent is and whatever a rule, the mode or a card says. Every action here
//! needs `x`, so a call that is let through stops at the input check: `invalid_input` means "may be called", with no worker.

use super::*;
use crate::HostBuilder;
use mini_contract::{Grant, InvokeResponse, Rule, RuleDecision, Scope, ScopeKind};
use std::time::Duration;

const NOTES: &str = "dev.test.notes";
const PLANS: &str = "dev.test.plans";
/// The app the agent runs in; it may call other apps, as Mini's own Agent may.
const AGENT: &str = "dev.test.agent";

fn action(id: &str, side: &str) -> ActionDef {
    serde_json::from_value(json!({
        "id": id, "title": id, "sideEffect": side, "handler": "worker",
        "input": { "type": "object", "properties": { "x": { "type": "string" }, "steps": { "type": "array" } }, "required": ["x"] }
    }))
    .unwrap()
}

fn install(s: &S, id: &str, name: &str, actions: Vec<ActionDef>) {
    let mut manifest = dispatch::blank_manifest();
    manifest.id = id.into();
    manifest.name = name.into();
    manifest.version = "1.0.0".into();
    manifest.actions = actions;
    if id == AGENT {
        manifest.capabilities = vec![serde_json::from_value(json!({ "id": "actions.invoke", "as": "agent", "reason": "test" })).unwrap()];
    }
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
        dir: std::path::PathBuf::from("/nowhere").join(id),
    };
    s.store.app_upsert(&app).unwrap();
}

fn fixture() -> (tempfile::TempDir, crate::Host) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
    let s = &host.state;
    s.store.workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 }).unwrap();
    s.store.setting_set("agent.mode", &json!("full")).unwrap();
    install(s, NOTES, "Notes", vec![action("tnotes.list.v1", "none"), action("tnotes.create.v1", "local")]);
    install(s, PLANS, "Plans", vec![action("tplans.save.v1", "local"), action("tplans.list.v1", "none")]);
    install(s, AGENT, "Agent", Vec::new());
    s.store
        .grant_insert(&Grant {
            id: "grant-agent".into(),
            app_id: AGENT.into(),
            capability: "actions.invoke".into(),
            constraints: Value::Null,
            scope: Scope { kind: ScopeKind::User, id: None },
            decision: RuleDecision::Allow,
            granted_by: "user".into(),
            created_at: 1,
            expires_at: None,
        })
        .unwrap();
    (dir, host)
}

fn here() -> Context {
    Context { workspace: "local:ws_home".into(), ..Default::default() }
}

fn agent(run: &str) -> Actor {
    Actor::Agent { run_id: run.into(), app_id: AGENT.into() }
}

fn outside() -> Actor {
    Actor::External { agent_id: "ext_1".into(), name: "Helper".into() }
}

fn request(id: &str, input: Value, wait_ms: u64) -> InvokeRequest {
    serde_json::from_value(json!({ "action": id, "input": input, "context": here(), "waitMs": wait_ms })).unwrap()
}

/// "let through", or the refusal's `limit`, or what else happened.
async fn said(s: &S, actor: Actor, id: &str, input: Value) -> String {
    match dispatch::invoke(s, actor, request(id, input, 0)).await {
        Ok(InvokeResponse::Denied { error, .. }) => error.detail.as_ref().and_then(|d| d["limit"].as_str()).map_or_else(|| format!("denied: {}", error.message), String::from),
        Ok(r) => format!("{r:?}"),
        Err(e) if e.code == ErrorCode::InvalidInput => "let through".into(),
        Err(e) => format!("error: {}", e.message),
    }
}

#[tokio::test]
async fn read_only_lets_agents_read_and_off_lets_them_do_nothing() {
    let (_d, host) = fixture();
    let s = &host.state;
    for who in [agent("run_1"), agent("run_of_a_helper"), outside()] {
        assert_eq!(said(s, who.clone(), "tnotes.list.v1", json!({})).await, "let through");
        assert_eq!(said(s, who, "tnotes.create.v1", json!({})).await, "let through");
    }
    set(s, NOTES, "read").unwrap();
    for who in [agent("run_1"), agent("run_of_a_helper"), outside()] {
        assert_eq!(said(s, who.clone(), "tnotes.list.v1", json!({})).await, "let through");
        assert_eq!(said(s, who.clone(), "tnotes.create.v1", json!({})).await, "read");
        assert_eq!(said(s, who, "tplans.save.v1", json!({})).await, "let through", "another app is as it was");
    }
    set(s, NOTES, "off").unwrap();
    for who in [agent("run_1"), agent("run_of_a_helper"), outside()] {
        assert_eq!(said(s, who.clone(), "tnotes.list.v1", json!({})).await, "off");
        assert_eq!(said(s, who, "tnotes.create.v1", json!({})).await, "off");
    }
    // The person and the app itself are never held.
    for who in [Actor::User, Actor::App { app_id: NOTES.into() }] {
        assert_eq!(said(s, who, "tnotes.create.v1", json!({})).await, "let through");
    }
    set(s, NOTES, "all").unwrap();
    assert_eq!(said(s, agent("run_1"), "tnotes.create.v1", json!({})).await, "let through");
}

/// Nothing else can widen it: an "always allow" rule for that very action, and no card goes up that a yes could answer.
#[tokio::test]
async fn an_allow_rule_does_not_open_a_closed_app_and_nobody_is_asked() {
    let (_d, host) = fixture();
    let s = &host.state;
    let rule: Rule = serde_json::from_value(json!({
        "id": "r1", "actionPattern": "tnotes.create.v1", "where": "*", "actorKind": "agent", "decision": RuleDecision::Allow,
        "scope": { "kind": "user" }, "source": "local", "createdAt": 1
    }))
    .unwrap();
    s.store.rule_insert(&rule).unwrap();
    set(s, NOTES, "read").unwrap();
    assert_eq!(said(s, agent("run_1"), "tnotes.create.v1", json!({ "x": "1" })).await, "read");
    s.store.setting_set("agent.mode", &json!("ask")).unwrap();
    assert_eq!(said(s, agent("run_1"), "tnotes.create.v1", json!({ "x": "1" })).await, "read");
    assert!(s.store.request_list(None, 10).unwrap().is_empty(), "no question for a call that cannot run");
}

/// A card can wait for hours. The limit set meanwhile holds, also after the yes.
#[tokio::test]
async fn a_limit_set_while_a_card_waits_stops_the_call_after_the_yes() {
    let (_d, host) = fixture();
    let s = &host.state;
    s.store.setting_set("agent.mode", &json!("ask")).unwrap();
    let st = s.clone();
    let call = tokio::spawn(async move { dispatch::invoke(&st, agent("run_1"), request("tnotes.create.v1", json!({ "x": "1" }), 10_000)).await });
    let mut asked = None;
    for _ in 0..200 {
        asked = s.store.request_list(None, 10).unwrap().into_iter().next();
        if asked.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    set(s, NOTES, "read").unwrap();
    dispatch::decide(s, &asked.expect("a card").id, mini_contract::Decision::AllowOnce, None, None).unwrap();
    let Ok(InvokeResponse::Denied { error, .. }) = call.await.unwrap() else { panic!("it ran") };
    assert_eq!(error.detail.unwrap()["limit"], "read");
}

/// A routine runs later as its own app. An agent cannot save one with a step it may not take.
#[tokio::test]
async fn an_agent_cannot_leave_a_closed_step_in_another_app() {
    let (_d, host) = fixture();
    let s = &host.state;
    set(s, NOTES, "read").unwrap();
    let steps = |id: &str| json!({ "steps": [{ "then": [{ "action": id, "input": {} }] }] });
    assert_eq!(said(s, agent("run_1"), "tplans.save.v1", steps("tnotes.create.v1")).await, "read");
    assert_eq!(said(s, agent("run_1"), "tplans.save.v1", steps("tnotes.list.v1")).await, "let through", "reading is allowed");
    assert_eq!(said(s, agent("run_1"), "tplans.save.v1", steps("nobody.does.v1")).await, "let through");
    assert_eq!(said(s, Actor::User, "tplans.save.v1", steps("tnotes.create.v1")).await, "let through", "the person may");
    set(s, NOTES, "off").unwrap();
    assert_eq!(said(s, agent("run_1"), "tplans.save.v1", steps("tnotes.list.v1")).await, "off");
}

#[tokio::test]
async fn a_command_the_agent_runs_is_held_too() {
    let (_d, host) = fixture();
    let s = &host.state;
    assert!(refuse_command(s, &request("tnotes.create.v1", json!({}), 0)).is_ok());
    set(s, NOTES, "read").unwrap();
    assert_eq!(refuse_command(s, &request("tnotes.create.v1", json!({}), 0)).unwrap_err().code, ErrorCode::DeniedByRule);
    assert!(refuse_command(s, &request("tnotes.list.v1", json!({}), 0)).is_ok());
    assert!(refuse_command(s, &request("nobody.does.v1", json!({}), 0)).is_ok(), "answered as any other unknown action");
}

#[tokio::test]
async fn outside_agents_are_told_of_what_they_may_run_and_minis_own_sees_the_limit() {
    let (_d, host) = fixture();
    let s = &host.state;
    let all = || crate::env::list_actions(s, &here(), crate::env::Wanted::default()).unwrap();
    let plain = marked(s, &all()).unwrap();
    assert!(plain.as_array().unwrap().iter().all(|a| a.get("agentUse").is_none()));
    set(s, NOTES, "read").unwrap();
    set(s, PLANS, "off").unwrap();
    let ids: Vec<String> = offered(s, all()).unwrap().into_iter().map(|a| a.def.id).filter(|id| id.starts_with('t')).collect();
    assert_eq!(ids, ["tnotes.list.v1"]);
    let marks = marked(s, &all()).unwrap();
    let of = |id: &str| marks.as_array().unwrap().iter().find(|a| a["id"] == id).unwrap()["agentUse"].clone();
    assert_eq!((of("tnotes.create.v1"), of("tplans.list.v1")), (json!("read"), json!("off")));
}

#[test]
fn a_connected_tool_has_a_limit_of_its_own() {
    assert_eq!(key("mcp", "mcp.linear.create_issue"), "mcp.linear");
    assert_eq!(key("mcp", "mcp.linear.a.b"), "mcp.linear");
    assert_eq!(key(NOTES, "tnotes.list.v1"), NOTES);
    let map = json!({ "a": "read", "b": "off", "c": "something newer" });
    let map = map.as_object().unwrap();
    assert_eq!((limit_in(map, "a"), limit_in(map, "b"), limit_in(map, "none")), (Some(Limit::Read), Some(Limit::Off), None));
    assert_eq!(limit_in(map, "c"), Some(Limit::Off), "a word this version does not know closes the app");
}

#[tokio::test]
async fn a_closed_tool_is_refused_before_its_server_is_started() {
    let (_d, host) = fixture();
    let s = &host.state;
    set(s, "mcp.linear", "off").unwrap();
    assert_eq!(said(s, agent("run_1"), "mcp.linear.create_issue", json!({})).await, "off");
    set(s, "mcp.linear", "read").unwrap();
    assert!(refuse_server(s, &agent("run_1"), "mcp.linear.list").unwrap().is_none(), "it may be started to read");
    assert!(refuse_server(s, &Actor::User, "mcp.linear.list").unwrap().is_none());
}

#[tokio::test]
async fn one_choice_never_undoes_another_and_bad_ones_are_refused() {
    let (_d, host) = fixture();
    let s = &host.state;
    set(s, NOTES, "read").unwrap();
    set(s, PLANS, "off").unwrap();
    assert_eq!(set(s, NOTES, "all").unwrap(), json!({ PLANS: "off" }));
    for (app, word) in [("dev.mini.agent", "off"), ("mcp", "off"), ("", "off"), ("a b", "off"), (NOTES, "write")] {
        assert_eq!(set(s, app, word).unwrap_err().code, ErrorCode::InvalidInput, "{app} {word}");
    }
}

#[tokio::test]
async fn a_caller_gets_only_the_actions_and_apps_it_names() {
    let (_d, host) = fixture();
    let of = |ids, apps| -> Vec<String> {
        crate::env::list_actions(&host.state, &here(), crate::env::Wanted { ids, apps }).unwrap().into_iter().map(|a| a.def.id).collect()
    };
    let all = ["tnotes.list.v1", "tnotes.create.v1", "tplans.save.v1", "tplans.list.v1"];
    assert_eq!(of(None, None).iter().filter(|id| id.starts_with('t')).collect::<Vec<_>>(), all, "neither named: every action");
    assert_eq!(of(Some("tplans.list.v1,nobody.does.v1"), None), ["tplans.list.v1"]);
    assert_eq!(of(None, Some(NOTES)), all[..2]);
    assert_eq!(of(Some("tplans.list.v1"), Some(NOTES)), ["tnotes.list.v1", "tnotes.create.v1", "tplans.list.v1"], "either one is enough");
    assert_eq!(of(Some("*.list.v1"), None).iter().filter(|id| id.starts_with('t')).collect::<Vec<_>>(), ["tnotes.list.v1", "tplans.list.v1"], "the end of an id, for every app that answers it");
    assert_eq!(of(Some("*.nothing.v1,list.v1,tnotes"), None), Vec::<String>::new(), "only a whole id, or `*.` and an end");
}
