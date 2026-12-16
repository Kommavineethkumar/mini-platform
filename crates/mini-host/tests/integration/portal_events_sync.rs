//! Org event sync against a small fake portal (axum): `GET /portal/v1/orgs/{org}/events?since=&limit=` (PORTAL_API.md § Org events).
//!
//! The host's background sync polls the fake portal every ~100 ms (`MINI_PORTAL_EVENTS_POLL_MS`) and the tests watch the host's own
//! event stream (`/api/v1/events`) and the portal's ordered call log:
//! * incremental `seq` progression: no replay of history, in-order `portal.event`s, `portal.invalidate` scopes, a monotonic `since`;
//! * `resync: true`: `/me` is re-read *before* the cursor jumps to `nextSeq`;
//! * `429 rate_limited` + `Retry-After`: no request while the portal asked for quiet, the cursor stays, delivery resumes;
//! * an unreachable portal: the account goes offline, the host keeps serving.

use axum::extract::{Path as AxPath, State};
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::StreamExt;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type WsStream = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

#[derive(Default)]
struct Mock {
    log: Vec<Value>,
    head: u64,
    force_resync: bool,
    limited: u32,
    /// Workspaces `GET /me` reports.
    workspaces: Vec<(String, String)>,
    /// Every events/me request in order: `events:probe` (sign-in), `events:head`, `events:since=N`, `events:429`, `events:resync`, `me`.
    calls: Vec<String>,
}

type Shared = Arc<Mutex<Mock>>;

impl Mock {
    fn push(&mut self, action: &str, actor: &str, workspace: Option<&str>) -> u64 {
        self.head += 1;
        let mut e = json!({
            "seq": self.head, "ts": 1_700_000_000_000u64 + self.head, "action": action, "actorId": actor,
            "targetType": action.split('.').next().unwrap(), "targetId": format!("t_{}", self.head), "detail": {"title": format!("n{}", self.head)},
        });
        if let Some(w) = workspace {
            e["workspaceId"] = json!(w);
        }
        self.log.push(e);
        self.head
    }
    fn count(&self, prefix: &str) -> usize {
        self.calls.iter().filter(|c| c.starts_with(prefix)).count()
    }
    fn sinces(&self) -> Vec<u64> {
        self.calls.iter().filter_map(|c| c.strip_prefix("events:since=")?.parse().ok()).collect()
    }
}

async fn events(State(m): State<Shared>, AxPath(org): AxPath<String>, h: HeaderMap, uri: Uri) -> Response {
    assert_eq!(org, "org_1");
    assert_eq!(h.get("authorization").and_then(|v| v.to_str().ok()), Some("Bearer ptok"));
    let q = uri.query().unwrap_or_default();
    let param = |k: &str| q.split('&').find_map(|p| p.strip_prefix(&format!("{k}=")).map(String::from));
    let since: Option<u64> = param("since").and_then(|v| v.parse().ok());
    let limit: usize = param("limit").and_then(|v| v.parse().ok()).unwrap_or(100);
    let mut m = m.lock().unwrap();
    // The sign-in probe (`limit=1`, no `since`): the host asks for the epoch to remember it, so a later poll can tell a
    // restore from a first sign-in. It is not the poll's baseline, so it is logged apart and leaves the 429 budget alone.
    if since.is_none() && limit == 1 {
        m.calls.push("events:probe".into());
        return Json(json!({"events": [], "nextSeq": m.head, "resync": false})).into_response();
    }
    if m.limited > 0 {
        m.limited -= 1;
        m.calls.push("events:429".into());
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [("retry-after", "1")],
            Json(json!({"error": {"code": "rate_limited", "message": "Too many requests."}})),
        )
            .into_response();
    }
    if m.force_resync || since.is_some_and(|s| s > m.head) {
        m.force_resync = false;
        m.calls.push("events:resync".into());
        return Json(json!({"events": [], "nextSeq": m.head, "resync": true})).into_response();
    }
    let Some(since) = since else {
        m.calls.push("events:head".into());
        return Json(json!({"events": [], "nextSeq": m.head, "resync": false})).into_response();
    };
    m.calls.push(format!("events:since={since}"));
    let page: Vec<Value> = m.log.iter().filter(|e| e["seq"].as_u64().unwrap() > since).take(limit).cloned().collect();
    let next = page.last().map(|e| e["seq"].as_u64().unwrap()).unwrap_or(since);
    Json(json!({"events": page, "nextSeq": next, "resync": false})).into_response()
}

async fn me(State(m): State<Shared>, h: HeaderMap) -> Response {
    if h.get("authorization").and_then(|v| v.to_str().ok()) != Some("Bearer ptok") {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let mut m = m.lock().unwrap();
    m.calls.push("me".into());
    let ws: Vec<Value> = m.workspaces.iter().map(|(id, name)| json!({"id": id, "name": name, "role": "admin", "projects": []})).collect();
    Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "orgs": [{"id": "org_1", "name": "Acme", "role": "owner", "workspaces": ws}]})).into_response()
}

async fn fake_portal(mock: Shared) -> (String, tokio::sync::oneshot::Sender<()>) {
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move {
            Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}}))
        }))
        .route("/portal/v1/auth/logout", post(|| async { Json(json!({})) }))
        .route("/portal/v1/me", get(me))
        .route("/portal/v1/orgs/{org}/events", get(events))
        .with_state(mock);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move {
        axum::serve(listener, app).with_graceful_shutdown(async { let _ = rx.await; }).await.unwrap();
    });
    (format!("http://{addr}"), tx)
}

async fn http(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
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

struct Rig {
    host: RunningHost,
    mock: Shared,
    stop_portal: Option<tokio::sync::oneshot::Sender<()>>,
    ws: WsStream,
    /// Every host event seen so far, oldest first.
    seen: Vec<Value>,
    account: String,
    _dir: tempfile::TempDir,
}

impl Rig {
    /// A host, a fake portal with `history` events already in its log, one connected account, and the host's event stream open.
    async fn start(history: usize) -> Rig {
        std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
        let dir = tempfile::tempdir().unwrap();
        let mock: Shared = Arc::new(Mutex::new(Mock { workspaces: vec![("ws_e".into(), "Engineering".into())], ..Default::default() }));
        {
            let mut m = mock.lock().unwrap();
            for _ in 0..history {
                m.push("task.create", "u2", Some("ws_e"));
            }
        }
        let (url, stop) = fake_portal(mock.clone()).await;
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={}", host.addr, host.shell_token)).await.unwrap();
        // the stream is live once the host greets us
        let hello = tokio::time::timeout(Duration::from_secs(5), ws.next()).await.expect("no hello").unwrap().unwrap();
        assert!(hello.to_string().contains("hello"), "{hello}");
        let (st, acct) = http(
            "POST",
            format!("{}/api/v1/accounts", host.url()),
            host.shell_token.clone(),
            Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "x"})),
        )
        .await;
        assert_eq!(st, 200, "{acct}");
        Rig { account: acct["id"].as_str().unwrap().to_string(), host, mock, stop_portal: Some(stop), ws, seen: Vec::new(), _dir: dir }
    }

    /// Read host events until `want` matches one (searching those already read first), or fail after `secs`.
    async fn wait_for(&mut self, what: &str, secs: u64, mut want: impl FnMut(&Value) -> bool) -> Value {
        if let Some(i) = self.seen.iter().position(&mut want) {
            return self.seen[i].clone();
        }
        let deadline = tokio::time::Instant::now() + Duration::from_secs(secs.max(30));
        loop {
            let Ok(Some(Ok(msg))) = tokio::time::timeout_at(deadline, self.ws.next()).await else {
                panic!("timed out waiting for {what}; saw {:?}", self.seen.iter().map(|e| e["type"].as_str().unwrap_or("?")).collect::<Vec<_>>());
            };
            if let tokio_tungstenite::tungstenite::Message::Text(t) = msg {
                let v: Value = serde_json::from_str(t.as_str()).unwrap();
                self.seen.push(v.clone());
                if want(&v) {
                    return v;
                }
            }
        }
    }

    /// Keep reading for `ms` (events pile up in `seen`).
    async fn drain(&mut self, ms: u64) {
        let end = tokio::time::Instant::now() + Duration::from_millis(ms);
        while let Ok(Some(Ok(msg))) = tokio::time::timeout_at(end, self.ws.next()).await {
            if let tokio_tungstenite::tungstenite::Message::Text(t) = msg {
                self.seen.push(serde_json::from_str(t.as_str()).unwrap());
            }
        }
    }

    async fn until(&self, what: &str, secs: u64, mut ok: impl FnMut(&Mock) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(secs.max(30));
        while !ok(&self.mock.lock().unwrap()) {
            assert!(Instant::now() < deadline, "timed out waiting for {what}; calls: {:?}", self.mock.lock().unwrap().calls);
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    fn seqs(&self) -> Vec<u64> {
        self.seen.iter().filter(|e| e["type"] == "portal.event").map(|e| e["seq"].as_u64().unwrap()).collect()
    }

    async fn contexts(&self) -> Value {
        http("GET", format!("{}/api/v1/contexts", self.host.url()), self.host.shell_token.clone(), None).await.1
    }
}

fn is(kind: &'static str) -> impl FnMut(&Value) -> bool {
    move |e| e["type"] == kind
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn events_arrive_in_order_from_the_cursor_and_history_is_not_replayed() {
    let mut rig = Rig::start(3).await;
    rig.until("the first poll (no cursor yet)", 10, |m| m.count("events:head") >= 1).await;

    let (a, b, c) = {
        let mut m = rig.mock.lock().unwrap();
        (m.push("task.create", "u2", Some("ws_e")), m.push("snapshot.create", "u2", Some("ws_e")), m.push("member.role", "u1", None))
    };
    assert_eq!((a, b, c), (4, 5, 6));
    rig.wait_for("portal.event seq 6", 10, |e| e["type"] == "portal.event" && e["seq"] == 6).await;
    rig.drain(500).await;

    // exactly the new events, once each, in order; the three that were already there are not replayed
    assert_eq!(rig.seqs(), vec![4, 5, 6], "{:?}", rig.seen);
    let first = rig.seen.iter().find(|e| e["type"] == "portal.event").unwrap();
    assert_eq!(first["account"], rig.account);
    assert_eq!(first["orgId"], "org_1");
    assert_eq!((first["action"].as_str(), first["actorId"].as_str(), first["workspaceId"].as_str(), first["targetType"].as_str()), (Some("task.create"), Some("u2"), Some("ws_e"), Some("task")));
    assert_eq!(first["detail"]["title"], "n4");
    assert_eq!(first["mine"], false);
    let role = rig.seen.iter().find(|e| e["seq"] == 6).unwrap();
    assert_eq!(role["mine"], true, "u1 is the signed-in person");

    // what the events mean for caches: tasks, snapshots, members and the account tree
    let scopes: Vec<String> = rig
        .seen
        .iter()
        .filter(|e| e["type"] == "portal.invalidate")
        .flat_map(|e| e["scopes"].as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()))
        .collect();
    for want in ["tasks", "snapshots", "members", "tree"] {
        assert!(scopes.iter().any(|s| s == want), "no `{want}` invalidation in {scopes:?}");
    }
    let inv = rig.seen.iter().find(|e| e["type"] == "portal.invalidate" && e["scopes"].to_string().contains("tasks")).unwrap();
    assert_eq!(inv["workspaceIds"], json!(["ws_e"]));
    assert!(rig.seen.iter().any(|e| e["type"] == "contexts.changed"), "a membership change refreshes the contexts tree");
    assert!(!rig.seen.iter().any(|e| e["type"] == "catalog.changed"), "no catalog event happened");

    // the cursor only goes up, starts from the portal's head, and ends at 6; nothing is asked twice once caught up
    let m = rig.mock.lock().unwrap();
    let sinces = m.sinces();
    assert_eq!(sinces.first(), Some(&3), "first request after the baseline starts at the head: {:?}", m.calls);
    assert!(sinces.windows(2).all(|w| w[0] <= w[1]), "since went backwards: {sinces:?}");
    assert_eq!(sinces.last(), Some(&6));
    assert_eq!(m.count("events:head"), 1, "the baseline happens once");
    assert!(m.count("me") >= 2, "member.role re-reads /me: {:?}", m.calls);
    drop(m);
    rig.host.shutdown.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_catalog_change_emits_catalog_changed() {
    let mut rig = Rig::start(0).await;
    rig.until("baseline", 10, |m| m.count("events:head") >= 1).await;
    rig.mock.lock().unwrap().push("package.upload", "u2", None);
    let ev = rig.wait_for("catalog.changed", 10, is("catalog.changed")).await;
    assert_eq!((ev["orgId"].as_str(), ev["reason"].as_str()), (Some("org_1"), Some("portal.event")));
    let inv = rig.wait_for("catalog invalidation", 5, |e| e["type"] == "portal.invalidate" && e["scopes"].to_string().contains("catalog")).await;
    assert_eq!(inv["seq"], 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn resync_rereads_me_before_the_cursor_jumps_to_next_seq() {
    let mut rig = Rig::start(2).await;
    rig.until("baseline", 10, |m| m.count("events:head") >= 1).await;
    rig.until("caught up", 10, |m| m.sinces().contains(&2)).await;

    // The portal pruned its log: our cursor (2) is behind what it can replay. It also gained a workspace we have not seen.
    {
        let mut m = rig.mock.lock().unwrap();
        m.head = 50;
        m.force_resync = true;
        m.workspaces.push(("ws_new".into(), "Research".into()));
    }
    let resync = rig.wait_for("portal.resync", 10, is("portal.resync")).await;
    assert_eq!((resync["seq"].as_u64(), resync["orgId"].as_str()), (Some(50), Some("org_1")));
    let inv = rig.wait_for("full invalidation", 5, |e| e["type"] == "portal.invalidate" && e["seq"] == 50).await;
    for want in ["tasks", "snapshots", "members", "catalog", "tree"] {
        assert!(inv["scopes"].to_string().contains(want), "{inv}");
    }

    // new event after the jump
    rig.until("cursor at 50", 10, |m| m.sinces().contains(&50)).await;
    rig.mock.lock().unwrap().push("task.move", "u2", Some("ws_new"));
    rig.wait_for("portal.event 51", 10, |e| e["type"] == "portal.event" && e["seq"] == 51).await;
    assert_eq!(rig.seqs(), vec![51], "events of the gap are not invented");

    // /me was read after the resync answer and before the first request that used the new cursor
    {
        let m = rig.mock.lock().unwrap();
        let i = m.calls.iter().position(|c| c == "events:resync").unwrap();
        let j = m.calls.iter().position(|c| c == "events:since=50").unwrap();
        assert!(
            m.calls[i..j].iter().any(|c| c == "me"),
            "no /me between the resync answer and since=50: {:?}",
            m.calls
        );
    }
    // and the host's tree shows the new workspace
    let ctx = rig.contexts().await;
    let wss: Vec<&str> = ctx["accounts"][0]["orgs"][0]["workspaces"].as_array().unwrap().iter().map(|w| w["portalId"].as_str().unwrap()).collect();
    assert_eq!(wss, vec!["ws_e", "ws_new"]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rate_limited_backs_off_for_retry_after_and_keeps_the_cursor() {
    let mut rig = Rig::start(3).await;
    rig.until("baseline", 10, |m| m.count("events:head") >= 1).await;
    rig.until("polling", 10, |m| m.sinces().contains(&3)).await;
    {
        let mut m = rig.mock.lock().unwrap();
        m.push("task.create", "u2", Some("ws_e"));
        m.limited = 1;
    }
    let limited = rig.wait_for("portal.rate_limited", 10, is("portal.rate_limited")).await;
    let t429 = Instant::now();
    assert_eq!((limited["retryAfterMs"].as_u64(), limited["orgId"].as_str()), (Some(1000), Some("org_1")));
    assert!(rig.seqs().is_empty(), "nothing was delivered by a 429");

    // while the portal asked for quiet there is no request at all
    let asked = rig.mock.lock().unwrap().calls.len();
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert_eq!(rig.mock.lock().unwrap().calls.len(), asked, "the host polled during Retry-After: {:?}", rig.mock.lock().unwrap().calls);

    // after it, the same cursor is used and the event arrives
    rig.wait_for("portal.event 4", 10, |e| {
        e["type"] == "portal.event" && e["seq"] == 4
    })
    .await;
    assert!(
        t429.elapsed() >= Duration::from_millis(350),
        "resumed too early: {:?}",
        t429.elapsed()
    );
    {
        let m = rig.mock.lock().unwrap();
        let i = m.calls.iter().position(|c| c == "events:429").unwrap();
        assert_eq!(m.calls[i - 1], "events:since=3", "{:?}", m.calls);
        assert_eq!(
            m.calls[i + 1],
            "events:since=3",
            "the cursor did not move on a 429: {:?}",
            m.calls
        );
        assert_eq!(m.count("events:429"), 1);
    }
    // the account is still online: a 429 is not an outage
    assert_eq!(rig.contexts().await["accounts"][0]["status"], "online");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_unreachable_portal_marks_the_account_offline_and_the_host_keeps_serving() {
    let mut rig = Rig::start(1).await;
    rig.until("baseline", 10, |m| m.count("events:head") >= 1).await;
    rig.stop_portal.take().unwrap().send(()).unwrap();
    let st = rig.wait_for("portal.status offline", 15, |e| e["type"] == "portal.status" && e["status"] == "offline").await;
    assert_eq!(st["account"], rig.account);
    // a few failed polls later it is still up and answering, and still says offline
    rig.drain(700).await;
    let ctx = rig.contexts().await;
    assert_eq!(ctx["accounts"][0]["status"], "offline");
    assert_eq!(ctx["accounts"][0]["orgs"][0]["workspaces"][0]["portalId"], "ws_e", "the cached tree keeps working");
    assert!(rig.seqs().is_empty());
}
