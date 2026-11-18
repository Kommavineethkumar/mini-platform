//! The bot work router (docs/design/company-and-federation.md § 2) against a small fake portal: two hosts of one owner see
//! the same queued task and exactly one claims it and starts the Agent's worker headless; a host without the Agent claims
//! nothing, so the work stays queued for a device that can run it. The Agent is the bundled package; its worker is a stub
//! that records what it was asked to run.

use axum::extract::{Path as AxPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, RunStats, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Default)]
struct Portal {
    /// The one task's work: `(state, host)`.
    work: (String, Option<String>),
    /// Every claim attempt: `(host, status)`.
    claims: Vec<(String, u16)>,
    work_reads: usize,
}
type Shared = Arc<Mutex<Portal>>;

fn task(p: &Portal) -> Value {
    json!({
        "id": "t1", "title": "Sort the inbox", "notes": "", "assignee": "bot:u1/b1", "assignedBy": "user:u1", "assignerInScope": true,
        "workspaceId": "ws_1", "projectId": null, "column": "todo", "depth": 0,
        "work": {"state": p.work.0, "wait": null, "host": p.work.1, "claimedAt": 1, "error": null},
        "bot": {"address": "bot:u1/b1", "name": "Triage", "acceptsFrom": "owner", "workspaceId": "ws_1"},
    })
}

async fn move_work(State(p): State<Shared>, AxPath(id): AxPath<String>, Json(b): Json<Value>) -> Response {
    assert_eq!(id, "t1");
    let mut p = p.lock().unwrap();
    let host = b["host"].as_str().unwrap_or_default().to_string();
    let ok = p.work.0 == b["from"].as_str().unwrap_or_default() && !(p.work.0 == "claimed" && p.work.1.as_deref() != Some(&host));
    if b["to"] == "claimed" {
        p.claims.push((host.clone(), if ok { 200 } else { 409 }));
    }
    if !ok {
        return (StatusCode::CONFLICT, Json(json!({"error": {"code": "conflict", "message": "moved"}}))).into_response();
    }
    p.work = (b["to"].as_str().unwrap().to_string(), Some(host));
    Json(json!({"task": task(&p)})).into_response()
}

async fn fake_portal(p: Shared) -> String {
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(|| async {
            Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_1", "name": "Eng", "role": "member", "projects": []}]}]}))
        }))
        .route("/portal/v1/orgs/{org}/events", get(|| async { Json(json!({"events": [], "nextSeq": 0, "resync": false})) }))
        .route("/portal/v1/orgs/{org}/work", get(|State(p): State<Shared>| async move {
            let mut p = p.lock().unwrap();
            p.work_reads += 1;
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

/// The Agent's worker: it holds bot `b1`, and records each piece of work it is given with the host that asked.
struct Agent {
    host: String,
    log: Log,
}

impl WorkerExecutor for Agent {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let f = self.run_measured(app, action, input, actor, context, task, env);
        Box::pin(async move { f.await.map(|(v, _)| v) })
    }
    fn run_measured(&self, _app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        let (log, host) = (self.log.clone(), self.host.clone());
        Box::pin(async move {
            let out = match action.as_str() {
                "agent.bots.list.v1" => json!({"bots": [{"id": "b1", "title": "Triage"}]}),
                "agent.bot.work.v1" => {
                    // started as the Agent, in the bot's team workspace
                    assert!(matches!(&actor, Actor::App { app_id } if app_id == "dev.mini.agent"), "{actor:?}");
                    assert_eq!((context.org.as_deref(), context.workspace.ends_with("/ws_1")), (Some("org_1"), true), "{context:?}");
                    log.lock().unwrap().push((host, action.clone(), input.clone()));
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
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .port(0)
        .worker(Arc::new(Agent { host: name.into(), log: log.clone() }))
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
    let (st, acct) = http("POST", format!("{}/api/v1/accounts", host.url()), shell, Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "x"}))).await;
    assert_eq!(st, 200, "{acct}");
    (host, dir)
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
