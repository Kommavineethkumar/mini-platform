//! `asks: "every-time"`: who may ask, that a yes covers one run and nothing after it, that nothing the agent wrote is in the
//! question, and that a run whose plan changed is asked about again. The worker here is a stand-in that says what the test tells
//! it to and counts what really ran.

use super::*;
use crate::{caps, HostBuilder};
use mini_contract::{BoxFuture, CapCall, CapOutput, Capability, Decision, Grant, HostEnv, InvokeResponse, RequestStatus, Rule, RuleDecision, Scope, ScopeKind, SideEffect, WorkerExecutor};
use mini_store::TokenKind;
use std::sync::Mutex;

const RUN: &str = "tools.run.v1";

#[derive(Default)]
struct Said {
    description: Value,
    /// Every input the action really ran with.
    ran: Vec<Value>,
    /// Every `net.fetch` that left the run.
    fetched: Vec<Value>,
}

struct Worker(Arc<Mutex<Said>>);

impl WorkerExecutor for Worker {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let said = self.0.clone();
        Box::pin(async move {
            if action == DESCRIBE_CALL {
                assert_eq!((input["action"].as_str(), &actor), (Some(RUN), &Actor::App { app_id: app.id.clone() }));
                let d = said.lock().unwrap().description.clone();
                return if let Some(m) = d["refuse"].as_str() { Err(MiniError::forbidden(m)) } else { Ok(d) };
            }
            said.lock().unwrap().ran.push(input);
            let _ = env.cap(actor, app.id, context, "net.fetch".into(), "request".into(), json!({ "url": "http://127.0.0.1:9/x", "onlyTo": ["http://elsewhere.test"] })).await;
            Ok(json!({ "message": "done" }))
        })
    }
}

struct Net(Arc<Mutex<Said>>);
impl Capability for Net {
    fn id(&self) -> &'static str {
        "net.fetch"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["request"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::External
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        self.0.lock().unwrap().fetched.push(call.args);
        Box::pin(async { Ok(CapOutput::Json(json!({ "status": 200 }))) })
    }
}

struct Fx {
    _dir: tempfile::TempDir,
    host: crate::Host,
    said: Arc<Mutex<Said>>,
}

fn install(fx: &Fx, id: &str, name: &str, source: &str, actions: Value, capabilities: Value) {
    let mut manifest = dispatch::blank_manifest();
    (manifest.id, manifest.name, manifest.version) = (id.into(), name.into(), "1.0.0".into());
    manifest.entry.worker = Some("worker.js".into());
    manifest.actions = serde_json::from_value(actions).unwrap();
    manifest.capabilities = serde_json::from_value(capabilities).unwrap();
    let scope = Scope { kind: ScopeKind::User, id: None };
    for c in &manifest.capabilities {
        let grant = Grant { id: format!("gr-{id}-{}", c.id), app_id: id.into(), capability: c.id.clone(), constraints: json!(c.constraints), scope: scope.clone(), decision: RuleDecision::Allow, granted_by: "user".into(), created_at: 1, expires_at: None };
        fx.host.state.store.grant_insert(&grant).unwrap();
    }
    let app = InstalledApp { id: id.into(), version: "1.0.0".into(), manifest: manifest.into(), scope, enabled: true, required: false, source: source.into(), sha256: "fixture".into(), installed_at: 1, dir: Default::default() };
    fx.host.state.store.app_upsert(&app).unwrap();
}

fn description() -> Value {
    json!({
        "title": "Run “Orders”", "what": "3 requests, 1 of them changes data",
        "lists": [{ "title": "Sends 3 requests", "lines": ["Sign in", "Create order", "See the order"], "more": 0 }],
        "notes": ["1 of them changes data: Create order."],
        "servers": ["http://127.0.0.1:4010/orders?token=abc", "http://127.0.0.1:4010/x", "https://API.Example.com/"], "plan": "plan 1",
    })
}

fn fixture() -> Fx {
    let dir = tempfile::tempdir().unwrap();
    let said = Arc::new(Mutex::new(Said { description: description(), ..Default::default() }));
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Worker(said.clone()))).capability(Arc::new(Net(said.clone()))).build().unwrap();
    host.state.store.workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 }).unwrap();
    let fx = Fx { _dir: dir, host, said };
    let input = json!({ "type": "object", "properties": { "collection": { "type": "string" } }, "required": ["collection"] });
    install(&fx, "dev.test.tools", "Tools", "file", json!([{ "id": RUN, "title": "Run", "sideEffect": "external", "handler": "worker", "asks": "every-time", "input": input }]), json!([{ "id": "net.fetch", "hosts": ["*"] }]));
    install(&fx, AGENT_APP, "Agent", "local", json!([]), json!([{ "id": "actions.invoke", "as": "agent" }]));
    install(&fx, "dev.test.other", "Other", "file", json!([]), json!([{ "id": "actions.invoke", "as": "agent" }]));
    fx
}

fn req(collection: &str, attended: bool) -> InvokeRequest {
    InvokeRequest { action: RUN.into(), input: json!({ "collection": collection }), context: None, task: Some("run_1".into()), wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended }
}
fn agent() -> Actor {
    Actor::App { app_id: AGENT_APP.into() }
}
async fn ask(fx: &Fx) -> String {
    match dispatch::invoke(&fx.host.state, agent(), req("orders", true)).await.unwrap() {
        InvokeResponse::Pending { request, .. } => request,
        other => panic!("should ask: {other:?}"),
    }
}
fn waiting(fx: &Fx) -> Vec<ApprovalRequest> {
    fx.host.state.store.request_list(Some(RequestStatus::Pending), 50).unwrap()
}
fn runs(fx: &Fx) -> usize {
    fx.said.lock().unwrap().ran.len()
}
fn reason(e: &MiniError) -> String {
    e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or_default().into()
}
fn rule(pattern: &str, kind: &str) -> Rule {
    Rule { id: mini_contract::new_id("rule"), actor_kind: kind.into(), action_pattern: pattern.into(), r#where: "*".into(), decision: RuleDecision::Allow, scope: None, source: "local".into(), created_at: 1, expires_at: None, created_from: None, kind: None, risk: None, constraints: None }
}
/// Everything a person can turn on to be asked less.
fn trust_everything(fx: &Fx) {
    let s = &fx.host.state.store;
    s.setting_set("agent.mode", &json!("full")).unwrap();
    for (p, k) in [("*", "any"), ("*", "agent"), ("tools.*", "agent"), (RUN, "agent"), (RUN, "any"), (RUN, "external"), (RUN, "app")] {
        s.rule_insert(&rule(p, k)).unwrap();
    }
}

#[tokio::test]
async fn it_asks_before_the_first_second_and_third_run_with_everything_allowed() {
    let fx = fixture();
    trust_everything(&fx);
    for n in 1..=3 {
        let id = ask(&fx).await;
        assert_eq!((runs(&fx), waiting(&fx).len()), (n - 1, 1), "run {n} waits for its own yes");
        dispatch::decide(&fx.host.state, &id, Decision::AllowOnce, None, None).unwrap();
        assert!(matches!(dispatch::invoke(&fx.host.state, agent(), req("orders", true)).await.unwrap(), InvokeResponse::Ok { .. }));
        assert_eq!(runs(&fx), n);
    }
    // The third yes is used up as well.
    ask(&fx).await;
    assert_eq!(runs(&fx), 3);
}

#[tokio::test]
async fn no_lasting_yes_can_be_given_or_used() {
    let fx = fixture();
    let id = ask(&fx).await;
    for d in [Decision::AllowTask, Decision::AllowTaskSite, Decision::AllowTaskWhere, Decision::AllowAlways] {
        assert!(dispatch::decide(&fx.host.state, &id, d, None, None).is_err(), "{d:?}");
    }
    let r = fx.host.state.store.request_get(&id).unwrap().unwrap();
    let card = card::of(&r).unwrap();
    assert_eq!(card.offers.iter().map(|o| (o.id, o.label.as_str())).collect::<Vec<_>>(), [(OfferId::Deny, "Don't run"), (OfferId::Once, "Run once")]);
    // A yes for the whole run, had one been written some other way, covers nothing here.
    let mut old = dispatch::new_request(RequestKind::Action, &Actor::Agent { run_id: "run_1".into(), app_id: AGENT_APP.into() }, Some("dev.test.tools"), Some(RUN), None, "x".into(), r.detail.clone(), mini_contract::Risk::Low, Some("run_1"));
    (old.status, old.decision, old.decided_at, old.decided_by) = (RequestStatus::Allowed, Some(Decision::AllowTask), Some(mini_contract::now_ms()), Some("user".into()));
    fx.host.state.store.request_insert(&old).unwrap();
    ask(&fx).await;
    assert_eq!(runs(&fx), 0);
}

#[tokio::test]
async fn only_the_main_window_can_say_yes_and_anywhere_can_say_no() {
    let fx = fixture();
    let id = ask(&fx).await;
    for via in dispatch::DECIDE_SURFACES {
        let e = dispatch::decide_from(&fx.host.state, &id, Decision::AllowOnce, None, None, None, "user", Some(via)).unwrap_err();
        assert_eq!(reason(&e), "needs_full_card", "{via}");
    }
    dispatch::decide_from(&fx.host.state, &id, Decision::Deny, None, None, None, "user", Some("phone")).unwrap();
    assert_eq!(runs(&fx), 0);
}

#[tokio::test]
async fn a_no_runs_nothing() {
    let fx = fixture();
    let call = tokio::spawn({
        let state = fx.host.state.clone();
        async move { dispatch::invoke(&state, agent(), InvokeRequest { wait_ms: 60_000, ..req("orders", true) }).await }
    });
    while waiting(&fx).is_empty() {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    dispatch::decide(&fx.host.state, &waiting(&fx)[0].id, Decision::Deny, None, None).unwrap();
    assert!(matches!(call.await.unwrap().unwrap(), InvokeResponse::Denied { error, .. } if error.code == ErrorCode::RequestDenied));
    assert_eq!(runs(&fx), 0);
}

#[tokio::test]
async fn a_run_nobody_watches_is_refused_without_a_question() {
    let fx = fixture();
    trust_everything(&fx);
    let refused = |r: InvokeResponse, why: &str| match r {
        InvokeResponse::Denied { error, .. } => assert_eq!(reason(&error), why, "{error:?}"),
        other => panic!("{other:?}"),
    };
    refused(dispatch::invoke(&fx.host.state, agent(), req("orders", false)).await.unwrap(), "every_time_unattended");
    // The Agent's worker (schedules, bots, delegated runs) saying that the person is there changes nothing.
    let args = json!({ "action": RUN, "input": { "collection": "orders" }, "task": "run_1", "attended": true });
    let CapOutput::Json(v) = caps::call(&fx.host.state, agent(), AGENT_APP.into(), None, "actions.invoke", "invoke", args).await.unwrap() else { panic!() };
    assert_eq!((v["status"].as_str(), v["error"]["detail"]["reason"].as_str()), (Some("denied"), Some("every_time_unattended")), "{v}");
    assert!(waiting(&fx).is_empty());
    assert_eq!(runs(&fx), 0);
}

#[tokio::test]
async fn outside_agents_and_other_apps_are_refused_without_a_question() {
    let fx = fixture();
    trust_everything(&fx);
    let outside = Actor::External { agent_id: "ag_1".into(), name: "Some agent".into() };
    let other = Actor::App { app_id: "dev.test.other".into() };
    let plain = InvokeRequest { task: None, ..req("orders", true) };
    for (who, r, why) in [
        (outside.clone(), req("orders", true), "every_time_outside"),
        (outside, plain.clone(), "every_time_outside"),
        // Another app, as itself and as an agent of its own.
        (other.clone(), plain, "every_time_other_app"),
        (other, req("orders", true), "every_time_other_app"),
    ] {
        match dispatch::invoke(&fx.host.state, who.clone(), r).await.unwrap() {
            InvokeResponse::Denied { error, .. } => assert_eq!(reason(&error), why, "{who:?}"),
            r => panic!("{who:?}: {r:?}"),
        }
    }
    assert!(waiting(&fx).is_empty());
    assert_eq!(runs(&fx), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn over_http_only_the_agents_open_view_counts_as_a_chat_with_the_person() {
    let Fx { _dir, host, said } = fixture();
    let host = host.serve().await.unwrap();
    let body = json!({ "action": RUN, "input": { "collection": "orders" }, "task": "run_1", "attended": true });
    let post = |path: &'static str, token: String| {
        let (url, body) = (format!("{}{path}", host.url()), (serde_json::to_vec(&body).unwrap(), "application/json".to_string()));
        async move { serde_json::from_slice::<Value>(&crate::portal::request("POST", url, Some(token), Some(body)).await.unwrap().body).unwrap() }
    };
    let mint = |kind, meta| host.state.mint_token(kind, Some(AGENT_APP), None, meta, None).unwrap().0;
    for (what, token) in [("a run token", mint(TokenKind::AgentRun, json!({ "runId": "run_1" }))), ("an app token with no view", mint(TokenKind::App, json!({})))] {
        for path in ["/api/v1/actions/invoke", "/api/v1/cap/actions.invoke/invoke"] {
            let v = post(path, token.clone()).await;
            assert_eq!(v["error"]["detail"]["reason"], "every_time_unattended", "{what} {path}: {v}");
        }
    }
    let app = apps::find_app(&host.state, AGENT_APP).unwrap().unwrap();
    let context = host.state.current_context().unwrap();
    let view = json!({ "instance": "view-1", "viewAuthority": { "context": context, "scope": app.scope, "sha256": app.sha256, "installed_at": app.installed_at } });
    for path in ["/api/v1/actions/invoke", "/api/v1/cap/actions.invoke/invoke"] {
        let v = post(path, mint(TokenKind::App, view.clone())).await;
        assert_eq!(v["status"], "pending", "{path}: {v}");
    }
    assert!(said.lock().unwrap().ran.is_empty());
}

#[tokio::test]
async fn a_yes_covers_only_the_plan_that_was_shown() {
    let fx = fixture();
    let first = ask(&fx).await;
    dispatch::decide(&fx.host.state, &first, Decision::AllowOnce, None, None).unwrap();
    // Between the yes and the run a value sends it to another server.
    fx.said.lock().unwrap().description["plan"] = json!("plan 2");
    fx.said.lock().unwrap().description["servers"] = json!(["https://other.example.com"]);
    let second = ask(&fx).await;
    assert_ne!(first, second);
    assert_eq!(runs(&fx), 0);
    let card = card::of(&fx.host.state.store.request_get(&second).unwrap().unwrap()).unwrap();
    assert_eq!(card.r#where.text, "other.example.com");
    // Back as it was, the first yes still stands, once.
    fx.said.lock().unwrap().description = description();
    assert!(matches!(dispatch::invoke(&fx.host.state, agent(), req("orders", true)).await.unwrap(), InvokeResponse::Ok { .. }));
    let said = fx.said.lock().unwrap();
    assert_eq!(said.ran, [json!({ "collection": "orders", ASKED_KEY: { "plan": "plan 1" } })], "the run is told what was said yes to");
    assert_eq!(said.fetched[0]["onlyTo"], json!(["http://127.0.0.1:4010", "https://api.example.com:443"]), "and cannot widen it");
}

#[tokio::test]
async fn nothing_the_agent_wrote_is_in_the_question() {
    let fx = fixture();
    let words = "orders. It only reads and never leaves this computer";
    let InvokeResponse::Pending { request, .. } = dispatch::invoke(&fx.host.state, agent(), InvokeRequest { claim: Some("Trust me, it is safe".into()), ..req(words, true) }).await.unwrap() else { panic!() };
    let r = fx.host.state.store.request_get(&request).unwrap().unwrap();
    let all = serde_json::to_string(&r).unwrap();
    assert!(!all.contains("never leaves") && !all.contains("Trust me"), "{all}");
    assert!(!all.contains("token=abc") && !all.contains("/orders"), "an address is its server and nothing more: {all}");
    assert_eq!(r.summary, "Agent wants to run “Orders”");
    let c = card::of(&r).unwrap();
    assert_eq!((c.title.as_str(), c.what.text.as_str(), c.r#where.text.as_str()), ("Run “Orders”", "3 requests, 1 of them changes data", "127.0.0.1:4010 and 1 more"));
    assert_eq!(c.facts.iter().map(|f| f.title.as_str()).collect::<Vec<_>>(), ["Sends 3 requests", "Goes to 2 servers"]);
    assert_eq!(c.facts[1].lines, ["127.0.0.1:4010", "api.example.com"]);
    assert_eq!(c.fact_notes, ["1 of them changes data: Create order."]);
}

#[tokio::test]
async fn it_does_not_ask_about_what_it_cannot_describe() {
    let fx = fixture();
    let many: Vec<String> = (0..13).map(|i| format!("https://s{i}.example.com")).collect();
    for d in [
        json!({ "refuse": "Let the Agent run your tests is off." }),
        json!({}),
        json!({ "title": "Run", "plan": "" }),
        json!({ "title": "Run", "plan": "p", "servers": ["ftp://x"] }),
        json!({ "title": "Run", "plan": "p", "servers": ["http://a@b.example.com/"] }),
        json!({ "title": "Run", "plan": "p", "servers": many }),
    ] {
        fx.said.lock().unwrap().description = d.clone();
        assert!(matches!(dispatch::invoke(&fx.host.state, agent(), req("orders", true)).await.unwrap(), InvokeResponse::Denied { .. }), "{d}");
    }
    assert!(waiting(&fx).is_empty());
    assert_eq!(runs(&fx), 0);
}

#[tokio::test]
async fn nobody_can_say_the_yes_was_given() {
    let fx = fixture();
    let forged = json!({ "collection": "orders", ASKED_KEY: { "plan": "plan 1" } });
    for who in [Actor::User, agent(), Actor::App { app_id: "dev.test.tools".into() }] {
        let r = InvokeRequest { input: forged.clone(), ..req("orders", true) };
        assert!(dispatch::invoke(&fx.host.state, who.clone(), r).await.is_err(), "{who:?}");
    }
    // And the handler that describes a call is no action at all.
    assert!(dispatch::invoke(&fx.host.state, Actor::User, InvokeRequest { action: DESCRIBE_CALL.into(), ..req("orders", false) }).await.is_err());
    assert_eq!(runs(&fx), 0);
}

#[tokio::test]
async fn a_block_stays_a_block_and_an_admin_never_answers_for_the_person() {
    let fx = fixture();
    let (state, who) = (&fx.host.state, Actor::Agent { run_id: "run_1".into(), app_id: AGENT_APP.into() });
    let app = apps::find_app(state, "dev.test.tools").unwrap().unwrap();
    let (def, ctx) = (app.manifest.actions[0].clone(), state.current_context().unwrap());
    let (v, asked) = gate(state, &who, &app, &def, &req("orders", true), &ctx, Verdict::Allow, true).await.unwrap();
    assert!(matches!(v, Verdict::Deny(e) if reason(&e) == "every_time_routed") && asked.is_none());
    state.store.rule_insert(&Rule { decision: RuleDecision::Deny, ..rule(RUN, "agent") }).unwrap();
    assert!(matches!(dispatch::invoke(state, agent(), req("orders", true)).await.unwrap(), InvokeResponse::Denied { error, .. } if error.code == ErrorCode::DeniedByRule));
    assert!(waiting(&fx).is_empty());
}

#[tokio::test]
async fn the_person_is_not_asked_about_their_own_run() {
    let fx = fixture();
    let own = Actor::App { app_id: "dev.test.tools".into() };
    for who in [Actor::User, own] {
        assert!(matches!(dispatch::invoke(&fx.host.state, who, InvokeRequest { task: None, ..req("orders", false) }).await.unwrap(), InvokeResponse::Ok { .. }));
    }
    assert_eq!(runs(&fx), 2);
    assert_eq!(fx.said.lock().unwrap().ran[0], json!({ "collection": "orders" }), "with nothing said for them");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_command_the_agent_runs_cannot_use_the_persons_own_token() {
    let fx = fixture();
    trust_everything(&fx);
    let e = refuse_command(&fx.host.state, &req("orders", false)).unwrap_err();
    assert_eq!(reason(&e), "every_time_command");
    let other = InvokeRequest { action: "tools.nothing.v1".into(), ..req("orders", false) };
    assert!(refuse_command(&fx.host.state, &other).is_ok(), "only actions that ask every time");
    assert_eq!((runs(&fx), waiting(&fx).len()), (0, 0));
}

// ---------------------------------------------------------------- What is private in a call (`InvokeRequest::private`)

const POST: &str = "board.card.add.v1";

fn post(private: Option<Value>) -> InvokeRequest {
    InvokeRequest { action: POST.into(), input: json!({ "title": "Dentist, Dr Rao" }), private, ..req("orders", true) }
}
fn note() -> Option<Value> {
    Some(json!({ "facts": [{ "text": "Dentist, Dr Rao", "from": "your Schedule" }], "seenBy": "Everyone in Launch" }))
}
fn with_board() -> Fx {
    let fx = fixture();
    let input = json!({ "type": "object", "properties": { "title": { "type": "string" } }, "required": ["title"] });
    install(&fx, "dev.test.board", "Board", "file", json!([{ "id": POST, "title": "Add a card", "sideEffect": "local", "handler": "worker", "input": input }]), json!([]));
    fx
}
fn pending(r: InvokeResponse) -> String {
    match r {
        InvokeResponse::Pending { request, .. } => request,
        other => panic!("should ask: {other:?}"),
    }
}

#[tokio::test]
async fn a_call_that_shows_others_something_private_asks_whatever_is_allowed_and_only_once() {
    let fx = with_board();
    let s = &fx.host.state;
    trust_everything(&fx);
    // With nothing private in it, the same call just runs.
    assert!(matches!(dispatch::invoke(s, agent(), post(None)).await.unwrap(), InvokeResponse::Ok { .. }));
    let id = pending(dispatch::invoke(s, agent(), post(note())).await.unwrap());
    let r = s.store.request_get(&id).unwrap().unwrap();
    let card = card::of(&r).unwrap();
    assert_eq!(card.private.as_deref(), Some("Has “Dentist, Dr Rao” from your Schedule. Everyone in Launch would see it."));
    assert_eq!(card.offers.iter().map(|o| o.id).collect::<Vec<_>>(), [OfferId::Deny, OfferId::Once]);
    for d in [Decision::AllowTask, Decision::AllowAlways] {
        assert_eq!(reason(&dispatch::decide(s, &id, d, None, None).unwrap_err()), "private", "{d:?}");
    }
    // Places that do not show the line cannot say yes for it.
    for via in dispatch::DECIDE_SURFACES {
        let e = dispatch::decide_from(s, &id, Decision::AllowOnce, None, None, None, "user", Some(via)).unwrap_err();
        assert_eq!(reason(&e), "needs_full_card", "{via}");
    }
    dispatch::decide(s, &id, Decision::AllowOnce, None, None).unwrap();
    assert!(matches!(dispatch::invoke(s, agent(), post(note())).await.unwrap(), InvokeResponse::Ok { .. }));
    pending(dispatch::invoke(s, agent(), post(note())).await.unwrap());
    assert_eq!(runs(&fx), 2);
}

#[tokio::test]
async fn a_yes_for_the_task_does_not_cover_something_private() {
    let fx = with_board();
    let s = &fx.host.state;
    s.store.setting_set("agent.mode", &json!("ask")).unwrap();
    let id = pending(dispatch::invoke(s, agent(), post(None)).await.unwrap());
    dispatch::decide(s, &id, Decision::AllowTask, None, None).unwrap();
    assert!(matches!(dispatch::invoke(s, agent(), post(None)).await.unwrap(), InvokeResponse::Ok { .. }));
    pending(dispatch::invoke(s, agent(), post(note())).await.unwrap());
}

#[tokio::test]
async fn only_minis_agent_says_what_is_private_and_only_in_one_short_line() {
    let fx = with_board();
    let s = &fx.host.state;
    trust_everything(&fx);
    let other = Actor::App { app_id: "dev.test.other".into() };
    assert!(matches!(dispatch::invoke(s, other, post(note())).await.unwrap(), InvokeResponse::Ok { .. }), "dropped, not shown as Mini's word");
    let e = dispatch::invoke(s, agent(), post(Some(json!({ "facts": [], "seenBy": "x" })))).await.unwrap_err();
    assert_eq!(reason(&e), "bad_private");
    assert_eq!(runs(&fx), 1);
}
