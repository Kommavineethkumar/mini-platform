//! The bot work router (docs/design/company-and-federation.md § 2) against a small fake portal: two hosts of one owner see
//! the same queued task and exactly one claims it and starts the Agent's worker headless; a host without the Agent claims
//! nothing, so the work stays queued for a device that can run it; a host whose Agent gives work back does not take it again
//! at once (not on its own give-back's event either), and deferred work waits for its time. The Agent is the bundled package;
//! its worker is a stub that records what it was asked to run.

use axum::extract::{Path as AxPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, RunStats, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Default)]
struct Portal {
    /// The one task's work: `(state, host)`.
    work: (String, Option<String>),
    claimed_at: Option<i64>,
    /// Every claim attempt: `(host, status)`.
    claims: Vec<(String, u16)>,
    work_reads: usize,
    /// Queued work no host may claim before this time (unix ms).
    deferred_until: Option<i64>,
    /// The org feed: a `task.work` event for each move, naming the host that made it, as the portal's.
    events: Vec<Value>,
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}
type Shared = Arc<Mutex<Portal>>;

fn task(p: &Portal) -> Value {
    json!({
        "id": "t1", "title": "Sort the inbox", "notes": "", "assignee": "bot:u1/b1", "assignedBy": "user:u1", "trust": "owner",
        "workspaceId": "ws_1", "projectId": null, "column": "todo", "depth": 0,
        "work": {"state": p.work.0, "wait": null, "host": p.work.1, "claimedAt": p.claimed_at, "error": null, "deferredUntil": p.deferred_until},
        "bot": {"address": "bot:u1/b1", "name": "Triage", "acceptsFrom": "owner", "workspaceId": "ws_1"},
    })
}

async fn move_work(State(p): State<Shared>, AxPath(id): AxPath<String>, Json(b): Json<Value>) -> Response {
    assert_eq!(id, "t1");
    let mut p = p.lock().unwrap();
    let host = b["host"].as_str().unwrap_or_default().to_string();
    let deferred = p.work.0 == "queued" && p.deferred_until.is_some_and(|t| t > now());
    let premature = p.work.0 == "running" && b["to"] == "claimed" && p.claimed_at.is_some_and(|at| at >= now() - 15 * 60_000);
    let ok = p.work.0 == b["from"].as_str().unwrap_or_default() && !(p.work.0 == "claimed" && p.work.1.as_deref() != Some(&host)) && !deferred && !premature;
    if b["to"] == "claimed" {
        p.claims.push((host.clone(), if ok { 200 } else { 409 }));
    }
    if !ok {
        return (StatusCode::CONFLICT, Json(json!({"error": {"code": "conflict", "message": "moved"}}))).into_response();
    }
    p.work = (b["to"].as_str().unwrap().to_string(), Some(host.clone()));
    p.claimed_at = (b["to"] == "claimed").then(now);
    p.deferred_until = b["deferUntil"].as_i64();
    let seq = p.events.len() + 1;
    p.events.push(json!({"seq": seq, "action": "task.work", "actorId": "u1", "workspaceId": "ws_1",
        "detail": {"assignee": "bot:u1/b1", "owner": "u1", "from": b["from"], "to": b["to"], "byHost": host}}));
    Json(json!({"task": task(&p)})).into_response()
}

async fn fake_portal(p: Shared) -> String {
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(|| async {
            Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_1", "name": "Eng", "role": "member", "projects": []}]}]}))
        }))
        .route("/portal/v1/orgs/{org}/events", get(|State(p): State<Shared>, Query(q): Query<HashMap<String, String>>| async move {
            let p = p.lock().unwrap();
            let since: usize = q.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
            let fresh: Vec<Value> = p.events.iter().skip(since).cloned().collect();
            Json(json!({"events": fresh, "nextSeq": p.events.len(), "resync": false}))
        }))
        .route("/portal/v1/orgs/{org}/work", get(|State(p): State<Shared>| async move {
            let mut p = p.lock().unwrap();
            p.work_reads += 1;
            // The abandoned-run fixture observes one renewal, then no more heartbeats.
            // Start the short remaining interval on the read so slow host setup cannot consume it.
            if p.work.0 == "running" && p.work_reads <= 2 {
                p.claimed_at = Some(now() - 15 * 60_000 + 500);
            }
            let open = p.work.0 != "done";
            Json(json!({"tasks": if open { vec![task(&p)] } else { vec![] }}))
        }))
        .route("/portal/v1/tasks/{id}/work", post(move_work))
        .fallback(|| async { (StatusCode::NOT_FOUND, Json(json!({"error": {"code": "not_found", "message": "no such route"}}))) })
        .with_state(p);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

type Log = Arc<Mutex<Vec<(String, String, Value)>>>;

/// The Agent's worker: it holds bot `b1`, and records each piece of work it is given with the host that asked. With
/// `gives_back`, every run fails before it starts (as an Agent that cannot run here would), so the router gives the claim back.
struct Agent {
    host: String,
    log: Log,
    gives_back: bool,
}

impl WorkerExecutor for Agent {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let f = self.run_measured(app, action, input, actor, context, task, env);
        Box::pin(async move { f.await.map(|(v, _)| v) })
    }
    fn run_measured(&self, _app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        let (log, host, gives_back) = (self.log.clone(), self.host.clone(), self.gives_back);
        Box::pin(async move {
            let out = match action.as_str() {
                "agent.bots.list.v1" => json!({"bots": [{"id": "b1", "title": "Triage"}]}),
                "agent.bot.work.v1" => {
                    // started as the Agent, in the bot's team workspace
                    assert!(matches!(&actor, Actor::App { app_id } if app_id == "dev.mini.agent"), "{actor:?}");
                    assert_eq!((context.org.as_deref(), context.workspace.ends_with("/ws_1")), (Some("org_1"), true), "{context:?}");
                    log.lock().unwrap().push((host, action.clone(), input.clone()));
                    if gives_back && input["op"] == "run" {
                        return Err(mini_contract::MiniError::internal("the Agent could not start here"));
                    }
                    json!({"taskId": input["taskId"], "outcome": "done"})
                }
                _ => json!({}),
            };
            Ok((out, RunStats { cpu_micros: 1_000, heap_bytes: 1024 }))
        })
    }
}

async fn http(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body.unwrap_or(json!({})).to_string()).unwrap(),
        };
        let st = r.status().as_u16();
        let text = r.body_mut().read_to_string().unwrap_or_default();
        (st, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[derive(Clone, Copy, PartialEq)]
enum Agentness {
    /// The bundled Agent with every grant it asks for.
    Granted,
    /// The bundled Agent, without `portal.api`.
    NoPortal,
    None,
}

/// A host whose worker is the stub Agent; the bundled Agent, if any, is installed before the account joins.
async fn host(name: &str, url: &str, log: &Log, agent: Agentness) -> (RunningHost, tempfile::TempDir) {
    host_with(name, url, log, agent, false).await
}

async fn host_with(name: &str, url: &str, log: &Log, agent: Agentness, gives_back: bool) -> (RunningHost, tempfile::TempDir) {
    let (host, dir) = unjoined(name, log, agent, gives_back).await;
    join(&host, url).await;
    (host, dir)
}

/// A host with the stub Agent (and the bundled one, as `agent` says) that has not joined the portal yet.
async fn unjoined(name: &str, log: &Log, agent: Agentness, gives_back: bool) -> (RunningHost, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .worker(Arc::new(Agent { host: name.into(), log: log.clone(), gives_back }))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let shell = host.shell_token.clone();
    if agent != Agentness::None {
        let (st, r) = http("POST", format!("{}/api/v1/apps/install", host.url()), shell.clone(), Some(json!({"source": {"kind": "catalog", "from": "local", "packageId": "dev.mini.agent"}, "scope": {"kind": "user"}}))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
            assert!(grants.contains(&json!("portal.api")), "the Agent asks for portal.api: {grants:?}");
            let grants: Vec<Value> = grants.into_iter().filter(|g| agent == Agentness::Granted || g != "portal.api").collect();
            let (st, c) = http("POST", format!("{}/api/v1/apps/install/confirm", host.url()), shell.clone(), Some(json!({"reviewId": r["review"]["id"], "grants": grants}))).await;
            assert_eq!(st, 200, "{c}");
        }
    }
    (host, dir)
}

/// The owner signs the host in to the portal: from then on its router follows the org.
async fn join(host: &RunningHost, url: &str) {
    let (st, acct) = http("POST", format!("{}/api/v1/accounts", host.url()), host.shell_token.clone(), Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "x"}))).await;
    assert_eq!(st, 200, "{acct}");
}

async fn until(what: &str, secs: u64, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while !ok() {
        assert!(Instant::now() < end, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_hosts_of_one_owner_claim_a_queued_task_once_and_run_it_headless() {
    std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
    let portal: Shared = Arc::new(Mutex::new(Portal { work: ("queued".into(), None), ..Default::default() }));
    let url = fake_portal(portal.clone()).await;
    let log: Log = Default::default();
    let (a, b) = tokio::join!(host("a", &url, &log, Agentness::Granted), host("b", &url, &log, Agentness::Granted));
    until("both hosts to read the owner's queue and one to run the task", 30, || portal.lock().unwrap().work_reads >= 2 && log.lock().unwrap().iter().any(|(_, _, i)| i["op"] == "run")).await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    let p = portal.lock().unwrap();
    let won: Vec<&(String, u16)> = p.claims.iter().filter(|(_, s)| *s == 200).collect();
    assert_eq!(won.len(), 1, "exactly one claim wins: {:?}", p.claims);
    // (each host also has the Agent read its bots' mail once, on its first look at the org)
    let runs: Vec<_> = log.lock().unwrap().iter().filter(|(_, _, i)| i["op"] == "run").cloned().collect();
    assert_eq!(runs.len(), 1, "the task ran once: {runs:?}");
    let (_ran_on, action, input) = &runs[0];
    assert_eq!(action, "agent.bot.work.v1");
    assert_eq!((input["op"].as_str(), input["taskId"].as_str()), (Some("run"), Some("t1")));
    // the worker is told the claiming host's name, which is what the portal holds
    assert_eq!(input["host"].as_str(), Some(won[0].0.as_str()));
    assert_eq!(p.work.1.as_deref(), input["host"].as_str());
    drop((a, b));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn without_the_agent_or_its_portal_grant_nothing_is_claimed_and_the_work_stays_queued() {
    std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
    for (name, agent) in [("c", Agentness::None), ("d", Agentness::NoPortal)] {
        let portal: Shared = Arc::new(Mutex::new(Portal { work: ("queued".into(), None), ..Default::default() }));
        let url = fake_portal(portal.clone()).await;
        let log: Log = Default::default();
        let (_h, _d) = host(name, &url, &log, agent).await;
        until("the host to read the owner's queue", 30, || portal.lock().unwrap().work_reads >= 1).await;
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let p = portal.lock().unwrap();
        assert!(p.claims.is_empty(), "{name}: claimed: {:?}", p.claims);
        assert_eq!(p.work.0, "queued");
        assert!(log.lock().unwrap().iter().all(|(_, _, i)| i["op"] != "run"), "{name}: ran work");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_host_that_gives_work_back_does_not_take_it_again_at_once_even_on_its_own_event() {
    std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
    let portal: Shared = Arc::new(Mutex::new(Portal { work: ("queued".into(), None), ..Default::default() }));
    let url = fake_portal(portal.clone()).await;
    let log: Log = Default::default();
    let (_h, _d) = host_with("e", &url, &log, Agentness::Granted, true).await;
    until("the host to claim the task and give it back", 30, || {
        let p = portal.lock().unwrap();
        p.work.0 == "queued" && p.claims.iter().any(|(_, s)| *s == 200)
    })
    .await;
    // the give-back is on the feed, naming this host; the feed is polled every 100 ms
    tokio::time::sleep(Duration::from_millis(2500)).await;
    let p = portal.lock().unwrap();
    assert!(p.events.iter().any(|e| e["detail"]["to"] == "queued" && e["detail"]["from"] == "claimed"), "{:?}", p.events);
    let claims = p.claims.iter().filter(|(_, s)| *s == 200).count();
    assert_eq!(claims, 1, "claimed again after giving it back: {:?}", p.claims);
    assert_eq!(p.work.0, "queued", "left for another device");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_quiet_feed_still_recovers_abandoned_work_after_its_last_renewal() {
    std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
    let portal: Shared = Arc::new(Mutex::new(Portal { work: ("running".into(), Some("v2:earlier".into())), ..Default::default() }));
    let url = fake_portal(portal.clone()).await;
    let log: Log = Default::default();
    let (_h, _d) = host("recovery", &url, &log, Agentness::Granted).await;
    until("the abandoned run to be reclaimed with no feed activity", 30, || log.lock().unwrap().iter().any(|(_, _, i)| i["op"] == "run")).await;
    let p = portal.lock().unwrap();
    assert!(p.work_reads >= 3, "the renewed attempt must be checked again");
    assert_eq!(p.claims.len(), 1, "no premature claim: {:?}", p.claims);
    assert_eq!(p.claims[0].1, 200);
    assert!(p.claims[0].0.starts_with("v2:"));
    assert_ne!(p.claims[0].0, "v2:earlier");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn deferred_work_waits_for_its_time_and_the_router_wakes_for_it() {
    std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
    // Long enough that a busy computer has the host up, and its queue read, well before.
    let due = now() + 6000;
    let portal: Shared = Arc::new(Mutex::new(Portal { work: ("queued".into(), None), deferred_until: Some(due), ..Default::default() }));
    let url = fake_portal(portal.clone()).await;
    let log: Log = Default::default();
    let (_h, _d) = host("f", &url, &log, Agentness::Granted).await;
    until("the host to read the owner's queue", 30, || portal.lock().unwrap().work_reads >= 1).await;
    tokio::time::sleep(Duration::from_millis(1000)).await;
    let claims = portal.lock().unwrap().claims.clone();
    assert!(now() < due, "the host took too long to come up for this test to tell");
    assert!(claims.is_empty(), "claimed before its time: {claims:?}");
    // nothing else happens on the feed: the router wakes itself when the time comes
    until("the deferred task to be claimed and run", 15, || log.lock().unwrap().iter().any(|(_, _, i)| i["op"] == "run")).await;
    let p = portal.lock().unwrap();
    assert_eq!(p.claims.iter().filter(|(_, s)| *s == 200).count(), 1, "{:?}", p.claims);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn pause_background_work_holds_the_router_and_the_pull_it_passed_over_runs_when_it_ends() {
    std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
    let portal: Shared = Arc::new(Mutex::new(Portal { work: ("queued".into(), None), ..Default::default() }));
    let url = fake_portal(portal.clone()).await;
    let log: Log = Default::default();
    let (h, _d) = unjoined("g", &log, Agentness::Granted, false).await;
    // paused before the host follows the org: its first look at the queue (and the bots' mail) waits for the pause to end
    h.background().pause(30).await;
    join(&h, &url).await;
    tokio::time::sleep(Duration::from_millis(2000)).await;
    {
        let p = portal.lock().unwrap();
        assert_eq!((p.work_reads, p.claims.len()), (0, 0), "the router read the queue or claimed while paused: {:?}", p.claims);
        assert!(log.lock().unwrap().is_empty(), "the Agent was started while paused: {:?}", log.lock().unwrap());
    }
    // Resume: the pull it passed over is made once, and the task is claimed and run
    h.background().resume();
    until("the task to be claimed and run after Resume", 15, || log.lock().unwrap().iter().any(|(_, _, i)| i["op"] == "run")).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let p = portal.lock().unwrap();
    assert_eq!(p.claims.iter().filter(|(_, s)| *s == 200).count(), 1, "{:?}", p.claims);
    assert_eq!(log.lock().unwrap().iter().filter(|(_, _, i)| i["op"] == "mail").count(), 1, "the bots' mail is read once after the pause: {:?}", log.lock().unwrap());
}
