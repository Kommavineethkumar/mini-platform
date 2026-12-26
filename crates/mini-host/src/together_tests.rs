//! One yes for a list: it covers each listed call once and nothing else, the calls that always ask still ask, and a value taken from
//! an earlier change's answer is the host's to put in. The worker is a stand-in that counts what really ran.

use super::*;
use crate::{caps, HostBuilder};
use mini_contract::{BoxFuture, CapOutput, Grant, HostEnv, InvokeRequest, InvokeResponse, Rule, RuleDecision, Scope, ScopeKind, WorkerExecutor};
use std::sync::{Arc, Mutex};

const AGENT_APP: &str = "dev.mini.agent";

struct Worker(Arc<Mutex<Vec<(String, Value)>>>);
impl WorkerExecutor for Worker {
    fn run(&self, _app: InstalledApp, action: String, input: Value, _actor: Actor, _context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        self.0.lock().unwrap().push((action, input));
        Box::pin(async { Ok(json!({ "trip": { "id": "trip_7" }, "rows": [{ "n": 3 }] })) })
    }
}

struct Fx {
    _dir: tempfile::TempDir,
    host: crate::Host,
    ran: Arc<Mutex<Vec<(String, Value)>>>,
}

fn install(host: &crate::Host, id: &str, name: &str, actions: Value, capabilities: Value) {
    let mut manifest = dispatch::blank_manifest();
    (manifest.id, manifest.name, manifest.version) = (id.into(), name.into(), "1.0.0".into());
    manifest.entry.worker = Some("worker.js".into());
    manifest.actions = serde_json::from_value(actions).unwrap();
    manifest.capabilities = serde_json::from_value(capabilities).unwrap();
    let scope = Scope { kind: ScopeKind::User, id: None };
    for c in &manifest.capabilities {
        let grant = Grant { id: format!("gr-{id}-{}", c.id), app_id: id.into(), capability: c.id.clone(), constraints: json!(c.constraints), scope: scope.clone(), decision: RuleDecision::Allow, granted_by: "user".into(), created_at: 1, expires_at: None };
        host.state.store.grant_insert(&grant).unwrap();
    }
    host.state.store.app_upsert(&InstalledApp { id: id.into(), version: "1.0.0".into(), manifest: manifest.into(), scope, enabled: true, required: false, source: "local".into(), sha256: "fixture".into(), installed_at: 1, dir: Default::default() }).unwrap();
}

fn fixture() -> Fx {
    let dir = tempfile::tempdir().unwrap();
    let ran = Arc::new(Mutex::new(Vec::new()));
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Worker(ran.clone()))).build().unwrap();
    host.state.store.workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 }).unwrap();
    let act = |id: &str, title: &str, side: &str, props: Value| json!({ "id": id, "title": title, "sideEffect": side, "handler": "worker", "input": { "type": "object", "properties": props } });
    let text = json!({ "type": "string" });
    install(&host, "dev.test.trips", "Trips", json!([
        act("trips.add.v1", "Add a trip", "local", json!({ "name": text, "from": text })),
        act("trips.booking.add.v1", "Add a booking", "local", json!({ "trip": text, "title": text })),
        act("trips.list.v1", "List trips", "none", json!({})),
        act("trips.delete.v1", "Delete a trip", "destructive", json!({ "trip": text })),
    ]), json!([]));
    install(&host, "dev.test.bills", "Bills", json!([act("bills.add.v1", "Add a bill", "local", json!({ "name": text, "amount": { "type": "number" }, "apiToken": text, "cards": { "type": "array" } }))]), json!([]));
    install(&host, "dev.test.chat", "Chat", json!([act("chat.send.v1", "Send a message", "external", json!({ "to": text, "text": text }))]), json!([]));
    install(&host, AGENT_APP, "Agent", json!([]), json!([{ "id": "actions.invoke", "as": "agent" }]));
    Fx { _dir: dir, host, ran }
}

fn agent() -> Actor {
    Actor::App { app_id: AGENT_APP.into() }
}
async fn list_with(fx: &Fx, task: &str, extra: Value, changes: Value) -> MiniResult<Value> {
    let mut args = json!({ "task": task, "mode": "ask", "changes": changes });
    for (k, v) in extra.as_object().into_iter().flatten() {
        args[k] = v.clone();
    }
    caps::call(&fx.host.state, agent(), AGENT_APP.into(), None, "actions.invoke", "together", args).await.map(|o| match o { CapOutput::Json(v) => v, _ => panic!() })
}
async fn list(fx: &Fx, changes: Value) -> Value {
    list_with(fx, "run_1", json!({}), changes).await.unwrap()
}
fn yes(fx: &Fx, listed: &Value) {
    dispatch::decide(&fx.host.state, listed["request"].as_str().unwrap(), Decision::AllowOnce, None, None).unwrap();
}
async fn call_as(fx: &Fx, task: &str, mode: &str, action: &str, input: Value) -> &'static str {
    let r = InvokeRequest { action: action.into(), input, context: None, task: Some(task.into()), wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
    match dispatch::invoke_with_mode(&fx.host.state, agent(), r, Some(mode.into())).await.unwrap() {
        InvokeResponse::Ok { .. } => "ran",
        InvokeResponse::Pending { .. } => "asks",
        InvokeResponse::Denied { .. } => "denied",
    }
}
async fn call(fx: &Fx, action: &str, input: Value) -> &'static str {
    call_as(fx, "run_1", "ask", action, input).await
}
fn change(action: &str, input: Value) -> Value {
    json!({ "action": action, "input": input })
}
fn rent() -> Value {
    json!({ "name": "Rent", "amount": 900 })
}
fn lisbon() -> Value {
    json!({ "name": "Lisbon", "from": "2027-03-01" })
}

#[tokio::test]
async fn one_yes_covers_each_listed_call_once_and_nothing_else() {
    let fx = fixture();
    let l = list(&fx, json!([change("trips.add.v1", lisbon()), change("bills.add.v1", rent())])).await;
    assert_eq!(l["changes"], json!([{ "asks": "list" }, { "asks": "list" }]));
    assert_eq!(call(&fx, "bills.add.v1", rent()).await, "asks", "nothing before the yes");
    yes(&fx, &l);
    assert_eq!(call(&fx, "bills.add.v1", json!({ "name": "Rent", "amount": 901 })).await, "asks", "another amount was not on the list");
    assert_eq!(call_as(&fx, "run_2", "ask", "bills.add.v1", rent()).await, "asks", "another run");
    assert_eq!(call(&fx, "trips.add.v1", lisbon()).await, "ran");
    assert_eq!(call(&fx, "bills.add.v1", rent()).await, "ran");
    assert_eq!(call(&fx, "bills.add.v1", rent()).await, "asks", "each once");
    assert_eq!(fx.ran.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn a_no_and_an_ended_run_cover_nothing() {
    let fx = fixture();
    let l = list(&fx, json!([change("bills.add.v1", rent())])).await;
    dispatch::decide(&fx.host.state, l["request"].as_str().unwrap(), Decision::Deny, None, None).unwrap();
    assert_eq!(call(&fx, "bills.add.v1", rent()).await, "asks");
    let l = list(&fx, json!([change("bills.add.v1", rent())])).await;
    yes(&fx, &l);
    dispatch::end_task(&fx.host.state, &Actor::Agent { run_id: "run_1".into(), app_id: AGENT_APP.into() }, "run_1").unwrap();
    assert_eq!(call(&fx, "bills.add.v1", rent()).await, "asks");
    assert!(fx.ran.lock().unwrap().is_empty());
}

#[tokio::test]
async fn what_always_asks_still_asks() {
    let fx = fixture();
    let (send, gone) = (json!({ "to": "ada", "text": "hi" }), json!({ "trip": "trip_7" }));
    let changes = json!([change("bills.add.v1", rent()), change("trips.delete.v1", gone.clone()), change("chat.send.v1", send.clone())]);
    let l = list(&fx, changes).await;
    assert_eq!(l["changes"], json!([{ "asks": "list" }, { "asks": "itself" }, { "asks": "itself" }]));
    yes(&fx, &l);
    assert_eq!(call(&fx, "trips.delete.v1", gone).await, "asks");
    assert_eq!(call(&fx, "chat.send.v1", send).await, "asks");
    // A check that wants a yes for this very call (`mustAsk`) is one the list never gave.
    assert_eq!(call_as(&fx, "run_1", dispatch::CONFIRM, "bills.add.v1", rent()).await, "asks");
    // Read mode refuses it, whatever was said yes to.
    assert_eq!(call_as(&fx, "run_1", "read", "bills.add.v1", rent()).await, "denied");
    // A rule that asks, made since, counts too.
    let rule = Rule { id: "rule_1".into(), actor_kind: "agent".into(), action_pattern: "bills.*".into(), r#where: "*".into(), decision: RuleDecision::Ask, scope: None, source: "local".into(), created_at: 1, expires_at: None, created_from: None, kind: None, risk: None, constraints: None };
    fx.host.state.store.rule_insert(&rule).unwrap();
    assert_eq!(call(&fx, "bills.add.v1", rent()).await, "asks");
    assert_eq!(list(&fx, json!([change("bills.add.v1", rent())])).await["changes"], json!([{ "asks": "itself" }]));
}

#[tokio::test]
async fn full_mode_lists_without_a_question() {
    let fx = fixture();
    fx.host.state.store.setting_set("agent.mode", &json!("full")).unwrap();
    let l = list_with(&fx, "run_1", json!({ "mode": "full" }), json!([change("bills.add.v1", rent()), change("chat.send.v1", json!({ "to": "a", "text": "b" }))])).await.unwrap();
    assert_eq!((l["request"].is_null(), l["changes"].clone()), (true, json!([{ "asks": "no" }, { "asks": "itself" }])));
    assert_eq!(call_as(&fx, "run_1", "full", "bills.add.v1", rent()).await, "ran");
}

#[tokio::test]
async fn a_value_from_an_earlier_answer_is_put_in_by_the_host() {
    let fx = fixture();
    let booking = |trip: &str| json!({ "trip": trip, "title": "Hotel" });
    let l = list(&fx, json!([change("trips.add.v1", lisbon()), change("trips.booking.add.v1", booking("{{1.trip.id}}"))])).await;
    yes(&fx, &l);
    assert_eq!(call(&fx, "trips.booking.add.v1", booking("trip_7")).await, "asks", "the trip is not made yet");
    assert_eq!(call(&fx, "trips.add.v1", lisbon()).await, "ran");
    assert_eq!(call(&fx, "trips.booking.add.v1", booking("trip_8")).await, "asks", "another trip");
    assert_eq!(call(&fx, "trips.booking.add.v1", booking("trip_7")).await, "ran");
    // Only from a change before it.
    assert!(list_with(&fx, "run_1", json!({}), json!([change("trips.booking.add.v1", booking("{{1.trip.id}}"))])).await.is_err());
    assert_eq!(put_in(&json!(["{{1.rows.0.n}}", "{{2.x}}"]), 1, &json!({ "rows": [{ "n": 3 }] })), Some(json!([3, "{{2.x}}"])));
    assert_eq!(put_in(&json!("{{1.rows}}"), 1, &json!({ "rows": [] })), None, "a whole list is not a value");
}

#[tokio::test]
async fn the_card_says_all_of_it_in_minis_words() {
    let fx = fixture();
    let long = "x".repeat(300);
    let l = list(&fx, json!([
        change("trips.add.v1", lisbon()),
        change("trips.booking.add.v1", json!({ "trip": "{{1.trip.id}}", "title": long })),
        change("bills.add.v1", json!({ "name": "Rent\u{202e}", "amount": 900, "apiToken": "sk-123", "cards": [{ "front": "Hola", "back": "Hello" }] })),
        change("chat.send.v1", json!({ "to": "Ada", "text": "We are going" })),
    ])).await;
    let r = fx.host.state.store.request_get(l["request"].as_str().unwrap()).unwrap().unwrap();
    assert_eq!(r.summary, "Agent wants to make 4 changes in 3 apps");
    let c = card::of(&r).unwrap();
    assert_eq!((c.title.as_str(), c.undo.state), ("Make 4 changes in 3 apps", UndoState::Partly));
    assert_eq!(c.facts[0].title, "Made together");
    assert_eq!(c.facts[0].lines[0], "1. Trips: Add a trip, “Lisbon”, from 1 Mar 2027");
    assert_eq!(input_words(&json!({ "title": "Pack", "start": "2027-03-01T09:30", "minutes": 45, "every": "week", "note": "every “day”" })), "“Pack”, every week, 45 minutes, note “every “day””, start 1 Mar 2027, 09:30");
    assert!(c.facts[0].lines[1].contains("(300 characters), trip from step 1"), "{}", c.facts[0].lines[1]);
    assert_eq!(c.facts[0].lines[2], "3. Bills: Add a bill, “Rent”, amount 900, api token (hidden), cards: Hola");
    assert_eq!(c.facts[1], CardFacts { title: "Can't be put back".into(), lines: vec!["4. Chat: Send a message, “We are going”, to “Ada” (asks you again)".into()], more: None });
    // Once or not at all, and only where the whole list shows.
    for d in [Decision::AllowTask, Decision::AllowAlways] {
        assert!(dispatch::decide(&fx.host.state, &r.id, d, None, None).is_err(), "{d:?}");
    }
    for via in dispatch::DECIDE_SURFACES {
        assert!(dispatch::decide_from(&fx.host.state, &r.id, Decision::AllowOnce, None, None, None, "user", Some(via)).is_err(), "{via}");
    }
}

#[tokio::test]
async fn a_list_that_cannot_be_made_raises_no_question() {
    let fx = fixture();
    for (bad, what) in [
        (change("trips.list.v1", json!({})), "a read"),
        (change("nobody.does.v1", json!({})), "an action that is not there"),
        (change("bills.add.v1", json!({ "amount": "a lot" })), "a wrong input"),
        (change("bills.add.v1", json!({ "price": 3 })), "a field the action does not take"),
    ] {
        let e = list_with(&fx, "run_1", json!({}), json!([change("trips.add.v1", lisbon()), bad])).await.expect_err(what);
        assert_eq!(e.detail.unwrap()["change"], 2, "{what}");
    }
    let many: Vec<Value> = (0..13).map(|_| change("bills.add.v1", rent())).collect();
    assert!(list_with(&fx, "run_1", json!({}), json!(many)).await.is_err());
    assert!(list_with(&fx, "run_1", json!({ "mode": "read" }), json!([change("bills.add.v1", rent())])).await.is_err());
    assert!(fx.host.state.store.request_list(Some(RequestStatus::Pending), 50).unwrap().is_empty());
}

#[tokio::test]
async fn a_listed_change_that_shows_others_something_private_still_asks() {
    let fx = fixture();
    let (name, input) = ("trips.add.v1", json!({ "name": "Lisbon" }));
    let listed = list(&fx, json!([{ "action": name, "input": input }, { "action": "bills.add.v1", "input": { "name": "Hotel" } }])).await;
    yes(&fx, &listed);
    let r = InvokeRequest { private: Some(json!({ "facts": [{ "text": "Lisbon", "from": "your Schedule" }], "seenBy": "Everyone in Launch" })), action: name.into(), input: input.clone(), context: None, task: Some("run_1".into()), wait_ms: 0, stain: None, claim: None, idempotency_key: None, attended: false };
    assert!(matches!(dispatch::invoke_with_mode(&fx.host.state, agent(), r, Some("ask".into())).await.unwrap(), InvokeResponse::Pending { .. }));
    assert_eq!(call_as(&fx, "run_1", "ask", name, input).await, "ran", "the list's own yes is still there");
}

#[tokio::test]
async fn an_app_the_person_closed_to_agents_is_never_on_a_list_or_run_from_one() {
    let fx = fixture();
    let two = || json!([change("trips.add.v1", lisbon()), change("bills.add.v1", rent())]);
    let listed = list(&fx, two()).await;
    yes(&fx, &listed);
    crate::app_limits::set(&fx.host.state, "dev.test.bills", "read").unwrap();
    // Closed after the yes: the yes does not open it.
    assert_eq!(call(&fx, "trips.add.v1", lisbon()).await, "ran");
    assert_eq!(call(&fx, "bills.add.v1", rent()).await, "denied");
    // Closed before: no question about it.
    let e = list_with(&fx, "run_2", json!({}), two()).await.expect_err("a closed app");
    assert!(e.message.contains("Agents may only read Bills"), "{}", e.message);
    assert_eq!(e.detail.unwrap()["change"], 2);
    assert!(fx.host.state.store.request_list(Some(RequestStatus::Pending), 50).unwrap().is_empty());
}

#[tokio::test]
async fn the_app_takes_back_its_own_unanswered_request_and_no_other() {
    let fx = fixture();
    let l = list(&fx, json!([change("trips.add.v1", lisbon()), change("bills.add.v1", rent())])).await;
    let id = l["request"].as_str().unwrap().to_string();
    let take = |app: &'static str, id: String| {
        let state = fx.host.state.clone();
        async move { caps::call(&state, Actor::App { app_id: app.into() }, app.into(), None, "actions.invoke", "withdraw", json!({ "request": id })).await }
    };
    assert!(take("dev.test.bills", id.clone()).await.is_err(), "another app's request");
    assert_eq!(fx.host.state.store.request_get(&id).unwrap().unwrap().status, RequestStatus::Pending);
    match take(AGENT_APP, id.clone()).await.unwrap() { CapOutput::Json(v) => assert_eq!(v, json!({ "status": "expired" })), _ => panic!() }
    assert!(fx.host.state.store.request_list(Some(RequestStatus::Pending), 50).unwrap().is_empty());
    // One that was answered first stays as it was answered.
    let l = list(&fx, json!([change("trips.add.v1", lisbon()), change("bills.add.v1", rent())])).await;
    yes(&fx, &l);
    match take(AGENT_APP, l["request"].as_str().unwrap().into()).await.unwrap() { CapOutput::Json(v) => assert_eq!(v, json!({ "status": "allowed" })), _ => panic!() }
}
