//! Access for a while, for one call, and on an app's own ask (access.rs): what holds on every call, whatever a screen shows.

use super::*;
use crate::{auth, caps, HostBuilder};
use mini_contract::{CapabilityRequest, Grant, RuleDecision, ScopeKind};

const APP: &str = "dev.test.asker";

struct Fx {
    dir: tempfile::TempDir,
    host: crate::Host,
}
impl Fx {
    fn state(&self) -> &S {
        &self.host.state
    }
}

fn fixture(asks: &[&str]) -> (Fx, InstalledApp) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).capability(std::sync::Arc::new(mini_caps::fs::FsCap)).build().unwrap();
    host.state.store.workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 }).unwrap();
    let mut manifest = dispatch::blank_manifest();
    (manifest.id, manifest.name, manifest.version) = (APP.into(), "Asker".into(), "1.0.0".into());
    manifest.capabilities = asks.iter().map(|c| CapabilityRequest { id: (*c).into(), reason: "x".into(), constraints: Default::default() }).collect();
    let app = InstalledApp {
        id: APP.into(), version: "1.0.0".into(), manifest: manifest.into(), scope: Scope { kind: ScopeKind::User, id: None }, enabled: true, required: false,
        source: "local".into(), sha256: "fixture".into(), installed_at: 1, dir: dir.path().join(APP),
    };
    host.state.store.app_upsert(&app).unwrap();
    (Fx { dir, host }, app)
}

fn me() -> Actor {
    Actor::App { app_id: APP.into() }
}
async fn call(fx: &Fx, actor: Actor) -> MiniResult<mini_contract::CapOutput> {
    call_on(fx.state(), actor).await
}

async fn call_on(state: &S, actor: Actor) -> MiniResult<mini_contract::CapOutput> {
    let here = Context { workspace: "local:ws_home".into(), ..Default::default() };
    caps::call(state, actor, APP.into(), Some(here), "activity.read", "list", json!({ "limit": 1 })).await
}
use mini_contract::Context;
fn refused<T>(r: MiniResult<T>) -> bool {
    matches!(r, Err(e) if e.code == ErrorCode::CapabilityNotGranted)
}
async fn card_up(fx: &Fx) -> ApprovalRequest {
    for _ in 0..200 {
        if let Some(r) = fx.state().store.request_list(Some(RequestStatus::Pending), 50).unwrap().into_iter().find(asked_here) {
            return r;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    panic!("no card");
}
fn asks(fx: &Fx, app: &InstalledApp, cap: &'static str, why: &'static str) -> tokio::task::JoinHandle<MiniResult<Value>> {
    let (s, app) = (fx.state().clone(), app.clone());
    tokio::spawn(async move { ask(&s, &app, cap, why).await })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_yes_is_one_call_however_many_come_at_once() {
    let (fx, _) = fixture(&["activity.read"]);
    let fx = std::sync::Arc::new(fx);
    assert!(refused(call(&fx, me()).await));
    allow_once(fx.state(), APP, "activity.read").unwrap();
    // Not for an agent that acts through the app, and its try does not use the yes up.
    assert!(refused(call(&fx, Actor::Agent { run_id: "r".into(), app_id: APP.into() }).await));
    assert!(refused(call(&fx, Actor::App { app_id: "dev.test.other".into() }).await));
    let all: Vec<_> = (0..16).map(|_| { let s = fx.state().clone(); tokio::spawn(async move { call_on(&s, me()).await }) }).collect();
    let mut yes = 0;
    for t in all {
        match t.await.unwrap() { Ok(_) => yes += 1, e => assert!(refused(e)) }
    }
    assert_eq!(yes, 1);
    // It is no grant, so nothing that reads grants saw one.
    assert!(fx.state().store.grant_list(Some(APP)).unwrap().is_empty());
}

#[tokio::test]
async fn once_is_only_for_what_ends_with_its_answer_and_goes_with_an_update() {
    let (fx, mut app) = fixture(&["activity.read", "host.pty", "host.fs"]);
    assert!(allow_once(fx.state(), APP, "host.pty").is_err());
    assert!(allow_once(fx.state(), APP, "vault").is_err(), "not in its manifest");
    allow_once(fx.state(), APP, "host.fs").unwrap();
    assert!(fx.state().access.take_once(fx.state(), &me(), &app, "host.fs", "watch").is_none());
    assert!(fx.state().access.take_once(fx.state(), &me(), &app, "host.fs", "read").is_some());
    allow_once(fx.state(), APP, "activity.read").unwrap();
    app.sha256 = "another build".into();
    fx.state().store.app_upsert(&app).unwrap();
    assert!(refused(call(&fx, me()).await));
}

#[tokio::test]
async fn a_while_ends_on_the_call_and_leaves_a_no() {
    let (fx, app) = fixture(&["activity.read"]);
    let s = fx.state();
    // An "always" that a request made for every install is there too: it must not come back when the while is over.
    s.store.grant_insert(&Grant { id: "g_req".into(), app_id: APP.into(), capability: "activity.read".into(), constraints: json!({}), scope: Scope { kind: ScopeKind::User, id: None },
        decision: RuleDecision::Allow, granted_by: dispatch::GRANTED_BY_REQUEST.into(), created_at: 1, expires_at: None }).unwrap();
    let (g, _) = apps::allow_capability_in(s, APP, None, "activity.read", Some(now_ms() + 60_000)).unwrap();
    assert!(call(&fx, me()).await.is_ok());
    assert_eq!(standing(s, &app, "activity.read").unwrap()["until"], json!(g.expires_at));
    // The clock runs out: nothing tidies up here, the check itself refuses.
    s.store.grant_delete(&g.id).unwrap();
    s.store.grant_insert(&Grant { expires_at: Some(now_ms() + 80), created_at: now_ms(), ..g }).unwrap();
    assert!(call(&fx, me()).await.is_ok());
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    assert!(refused(call(&fx, me()).await));
    let mut rx = s.events.subscribe();
    tidy(s, &mut HashSet::new()).unwrap();
    let said: Vec<_> = std::iter::from_fn(|| rx.try_recv().ok()).filter(|e| e.kind == "app.event").map(|e| Value::Object(e.payload.clone())).collect();
    assert_eq!(said, vec![json!({ "name": "access", "data": { "capability": "activity.read", "allowed": false } })]);
    assert!(refused(call(&fx, me()).await));
    // And without an end it is what it always was.
    let (g, _) = apps::allow_capability(s, APP, "activity.read").unwrap();
    assert_eq!(g.expires_at, None);
    assert_eq!(s.store.grant_list(Some(APP)).unwrap().iter().filter(|g| g.granted_by == "user").count(), 1);
    for ms in [0, -5, LONGEST_MS * 2] {
        assert!(apps::allow_capability_in(s, APP, None, "activity.read", Some(now_ms() + ms)).is_err());
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_ask_carries_the_apps_own_plain_words_and_the_answer_holds() {
    let (fx, app) = fixture(&["activity.read", "schedule"]);
    let s = fx.state();
    let t = asks(&fx, &app, "activity.read", "To show\n\u{202E}your   week");
    let r = card_up(&fx).await;
    let c = card::of(&r).unwrap();
    assert_eq!(c.because.as_ref().map(|b| (b.text.as_str(), b.by.as_str())), Some(("Asker says: “To show your week”", "app")));
    assert_eq!(c.offers.iter().map(|o| o.id).collect::<Vec<_>>(), [OfferId::Deny, OfferId::Once]);
    // A second one waits its turn, and what a yes for a task would be is not on offer.
    assert!(ask(s, &app, "schedule", "why").await.is_err());
    for lasting in [Decision::AllowTask, Decision::AllowAlways] {
        assert!(dispatch::decide(s, &r.id, lasting, Some(json!({ "expiresInMs": DAY_MS })), None).is_err(), "the card gives nothing that lasts");
    }
    dispatch::decide(s, &r.id, Decision::AllowOnce, None, None).unwrap();
    assert_eq!(t.await.unwrap().unwrap()["state"], "once");
    assert!(call(&fx, me()).await.is_ok());
    assert!(refused(call(&fx, me()).await));

    assert!(s.store.grant_list(Some(APP)).unwrap().iter().all(|g| g.decision != RuleDecision::Allow), "and writes no grant");

    // One call is no thing for reminders: the card has only a no, and how long is chosen on the page.
    let t = asks(&fx, &app, "schedule", "why");
    let r = card_up(&fx).await;
    assert!(dispatch::decide(s, &r.id, Decision::AllowOnce, None, None).is_err());
    dispatch::decide(s, &r.id, Decision::Deny, None, None).unwrap();
    let out = t.await.unwrap().unwrap();
    assert_eq!((out["state"].as_str(), out["answer"].as_str(), out["canAsk"].as_bool()), (Some("off"), Some("no"), Some(false)));
    // After a no, no second card.
    assert_eq!(ask(s, &app, "schedule", "please").await.unwrap()["canAsk"], false);
    assert!(s.store.request_list(Some(RequestStatus::Pending), 50).unwrap().is_empty());
}

#[tokio::test]
async fn an_app_cannot_ask_past_its_manifest_or_for_what_a_card_does_not_decide() {
    let (fx, app) = fixture(&["host.pty", "vault"]);
    for (cap, state) in [("host.fs", "undeclared"), ("host.pty", "off"), ("vault", "off")] {
        let out = ask(fx.state(), &app, cap, "please").await.unwrap();
        assert_eq!((out["state"].as_str(), out["canAsk"].as_bool()), (Some(state), Some(false)), "{cap}");
    }
    assert!(fx.state().store.request_list(Some(RequestStatus::Pending), 50).unwrap().is_empty());
}

/// Over HTTP: who may ask, who may allow, and what the app's page reads.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn only_an_open_view_asks_and_only_the_shell_allows() {
    let (fx, app) = fixture(&["activity.read"]);
    let _dir = fx.dir;
    let host = fx.host.serve().await.unwrap();
    let s = host.state.clone();
    let send = |m: &'static str, path: &str, token: &str, body: Option<Value>| {
        let (url, token) = (format!("{}/api/v1{path}", host.url()), token.to_string());
        async move {
            let r = crate::portal::request(m, url, Some(token), body.map(|b| (b.to_string().into_bytes(), "application/json".into()))).await.unwrap();
            (r.status, serde_json::from_slice::<Value>(&r.body).unwrap_or(Value::Null))
        }
    };
    let view = caps::ViewAuthority { context: Context { workspace: "local:ws_home".into(), ..Default::default() }, scope: app.scope.clone(), sha256: app.sha256.clone(), installed_at: app.installed_at };
    let (in_view, _) = s.mint_token(TokenKind::App, Some(APP), None, json!({ "instance": "v1", "viewAuthority": view }), None).unwrap();
    let (worker, _) = s.mint_token(TokenKind::App, Some(APP), None, json!({}), None).unwrap();
    let (run, _) = s.mint_token(TokenKind::App, Some(APP), None, json!({ "instance": "v1", "surface": "w", "viewAuthority": view }), None).unwrap();
    assert!(auth::resolve(&s, &in_view).is_ok());
    let (agent, _) = s.mint_token(TokenKind::AgentRun, Some(APP), None, json!({ "runId": "r1", "instance": "v1", "viewAuthority": view }), None).unwrap();
    let (remote, _) = s.mint_token(TokenKind::App, Some(APP), None, json!({ "instance": "v1", "viewAuthority": view, "relaySession": "rs_1", "relayScope": "full" }), None).unwrap();
    let body = json!({ "capability": "activity.read", "reason": "x" });
    for (who, token) in [("a worker", &worker), ("a widget", &run), ("the shell", &host.shell_token), ("an agent", &agent), ("a remote session", &remote)] {
        let (status, out) = send("POST", "/access/ask", token, Some(body.clone())).await;
        // A session that is not there is nobody at all (401); one that is, is refused by the rule (below).
        assert!(status == 403 || (who == "a remote session" && status == 401), "{who}: {status} {out}");
    }
    let (status, out) = send("POST", "/access/ask", &in_view, Some(json!({ "capability": "host.fs", "reason": "please" }))).await;
    assert_eq!((status, out["state"].as_str()), (200, Some("undeclared")), "outside its manifest");
    assert!(s.store.request_list(None, 50).unwrap().is_empty(), "nobody was asked anything");
    assert_eq!(send("GET", "/access?capability=activity.read", &in_view, None).await.1["canAsk"], true);
    let allow = format!("/apps/{APP}/grants");
    let hour = json!({ "capability": "activity.read", "forMs": 3_600_000 });
    for token in [&in_view, &worker] {
        assert_eq!(send("POST", &allow, token, Some(hour.clone())).await.0, 403);
        assert_eq!(send("GET", &format!("/apps/{APP}/access"), token, None).await.0, 403);
    }
    assert_eq!(send("POST", &allow, &host.shell_token, Some(json!({ "capability": "activity.read", "decision": "allow" }))).await.0, 400);
    let (status, out) = send("POST", &allow, &host.shell_token, Some(hour)).await;
    assert_eq!(status, 200, "{out}");
    assert_eq!(send("POST", "/cap/activity.read/list", &in_view, Some(json!({ "limit": 1 }))).await.0, 200);
    let page = send("GET", &format!("/apps/{APP}/access"), &host.shell_token, None).await.1;
    assert_eq!((page["uses"][0]["capability"].as_str(), page["uses"][0]["week"].as_u64()), (Some("activity.read"), Some(1)), "{page}");
    // Taken back: the very next call is refused.
    let id = out["grant"]["id"].as_str().unwrap();
    assert_eq!(send("DELETE", &format!("/grants/{id}"), &host.shell_token, None).await.0, 200);
    assert_eq!(send("POST", "/cap/activity.read/list", &in_view, Some(json!({ "limit": 1 }))).await.0, 403);
    host.shutdown.shutdown();
}

/// A remote session is refused by the rule itself, whatever token carries it.
#[test]
fn a_remote_or_read_only_view_cannot_ask() {
    let c = |relay: Option<&str>, read_only| Caller { actor: me(), kind: TokenKind::App, app_id: Some(APP.into()), token_hash: "h".into(), surface: None, read_only, relay_session: relay.map(String::from), instance: Some("v1".into()), view_authority: None };
    assert!(only_here(&c(Some("rs_1"), false)).is_err());
    assert!(only_here(&c(None, true)).is_err());
    assert!(only_here(&c(None, false)).is_ok());
}

/// Taking files back ends the watches that are up: a change after it is not told, though nobody called `unwatch`.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn taking_files_back_ends_a_live_watch() {
    let (fx, _) = fixture(&["host.fs"]);
    let s = fx.state();
    let folder = fx.dir.path().join("watched");
    std::fs::create_dir_all(&folder).unwrap();
    let here = Context { workspace: "local:ws_home".into(), ..Default::default() };
    let fs_grant = Grant { id: "g_fs".into(), app_id: APP.into(), capability: "host.fs".into(), constraints: json!({ "roots": [folder], "mode": "rw" }), scope: Scope { kind: ScopeKind::User, id: None },
        decision: RuleDecision::Allow, granted_by: "user".into(), created_at: 1, expires_at: None };
    s.store.grant_insert(&fs_grant).unwrap();
    let watch = || caps::call(s, me(), APP.into(), Some(here.clone()), "host.fs", "watch", json!({ "path": folder }));
    // "Only once" is for a call that ends with its answer: it opens no watch, and what it began is gone.
    allow_once(s, APP, "host.fs").unwrap();
    s.store.grant_delete("g_fs").unwrap();
    assert!(refused(watch().await));
    assert_eq!(mini_caps::fs::stop_owned_watches(APP), 0, "none is left behind");
    s.store.grant_insert(&fs_grant).unwrap();
    let mut rx = s.events.subscribe();
    let mut changed = |name: &str| {
        std::fs::write(folder.join(name), "x").unwrap();
        let until = std::time::Instant::now() + std::time::Duration::from_millis(1500);
        while std::time::Instant::now() < until {
            while let Ok(e) = rx.try_recv() {
                if e.kind == "fs.changed" { return true; }
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        false
    };
    watch().await.unwrap();
    assert!(changed("one"), "the watch works");
    s.store.grant_delete("g_fs").unwrap();
    apps::access_taken(s, APP, "host.fs").unwrap();
    assert!(!changed("two"), "nothing is told after it was taken back");
    assert!(refused(watch().await));
    // Closing and stopping the app ends them as well. An app may hold 16, and nothing else ended the ones its last pages left behind.
    s.store.grant_insert(&fs_grant).unwrap();
    watch().await.unwrap();
    apps::stop_owned_work(s, APP, "Files", apps::Sweep::Fail).unwrap();
    assert_eq!(mini_caps::fs::stop_owned_watches(APP), 0, "none is left behind by a stopped app");
}

/// The person allows it on the app's page while the card is still up: the app has its answer, and no card is left to answer.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_yes_on_the_apps_page_ends_the_ask() {
    let (fx, app) = fixture(&["activity.read"]);
    let host = fx.host.serve().await.unwrap();
    let s = host.state.clone();
    let asking = { let (s, app) = (s.clone(), app.clone()); tokio::spawn(async move { ask(&s, &app, "activity.read", "To show your week").await }) };
    let card = loop {
        if let Some(r) = s.store.request_list(Some(mini_contract::RequestStatus::Pending), 50).unwrap().into_iter().next() { break r; }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    };
    let body = json!({ "capability": "activity.read", "forMs": 3_600_000 }).to_string().into_bytes();
    let r = crate::portal::request("POST", format!("{}/api/v1/apps/{APP}/grants", host.url()), Some(host.shell_token.clone()), Some((body, "application/json".into()))).await.unwrap();
    assert_eq!(r.status, 200);
    let out = tokio::time::timeout(std::time::Duration::from_secs(10), asking).await.unwrap().unwrap().unwrap();
    assert_eq!(out["state"], "allowed");
    assert_ne!(s.store.request_get(&card.id).unwrap().unwrap().status, mini_contract::RequestStatus::Pending);
    let _ = fx.dir;
}
