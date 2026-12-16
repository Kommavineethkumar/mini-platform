//! Host-managed authenticated Portal SSE, reconnect replay, deduplication and JSON fallback.

use axum::extract::{Path as AxPath, State};
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::response::sse::{Event as SseEvent, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{stream, StreamExt};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::convert::Infallible;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type Shared = Arc<Mutex<Mock>>;
type WsStream = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

#[derive(Default)]
struct Mock {
    head: u64,
    log: Vec<Value>,
    calls: Vec<String>,
    sse: bool,
    drop_first_sse: bool,
    replay_from_start_after_reconnect: bool,
    connections: usize,
    epoch: i64,
    epoch_on_reconnect: Option<i64>,
    resync_head_on_reconnect: Option<u64>,
    /// The epoch the portal answers from its second JSON read on: a restore between the sign-in read and the first poll.
    epoch_after_first_json: Option<i64>,
    json_reads: usize,
}

impl Mock {
    fn push(&mut self, action: &str) -> Value {
        self.head += 1;
        let event = json!({ "seq": self.head, "orgId": "org_1", "type": action, "at": 1_700_000_000_000i64 + self.head as i64,
            "actorId": "u2", "scope": {"kind": "workspace", "workspaceId": "ws_1"},
            "target": {"kind": "task", "id": format!("t_{}", self.head)}, "data": {"title": "Live"} });
        self.log.push(event.clone());
        event
    }
}

async fn events(State(mock): State<Shared>, AxPath(_org): AxPath<String>, headers: HeaderMap, uri: Uri) -> Response {
    assert_eq!(headers.get("authorization").and_then(|v| v.to_str().ok()), Some("Bearer ptok"));
    let query_since = uri.query().and_then(|q| q.split('&').find_map(|p| p.strip_prefix("since=")?.parse::<u64>().ok()));
    let wants_sse = headers.get("accept").and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("text/event-stream"));
    let (sse_enabled, cursor, drop_after_first, epoch, resync_head) = {
        let mut m = mock.lock().unwrap();
        if wants_sse {
            m.connections += 1;
            let connection = m.connections;
            let mut epoch_changed = false;
            if connection > 1 { if let Some(epoch) = m.epoch_on_reconnect.take() { m.epoch = epoch; epoch_changed = true; } }
            let resync_head = if connection > 1 {
                m.resync_head_on_reconnect.take().or_else(|| if epoch_changed { Some(m.head) } else { None })
            } else { None };
            let header_cursor = headers.get("last-event-id").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
            let cursor = header_cursor.or(query_since).unwrap_or(0);
            m.calls.push(format!("sse:since={cursor}"));
            (m.sse, if m.replay_from_start_after_reconnect && connection > 1 { 0 } else { cursor }, m.drop_first_sse && connection == 1, m.epoch, resync_head)
        } else {
            let since = query_since;
            m.json_reads += 1;
            if m.json_reads == 2 { if let Some(epoch) = m.epoch_after_first_json.take() { m.epoch = epoch; } }
            m.calls.push(format!("json:since={}", since.map(|n| n.to_string()).unwrap_or_else(|| "head".into())));
            let events = since.map(|n| m.log.iter().filter(|e| e["seq"].as_u64().unwrap() > n).cloned().collect::<Vec<_>>()).unwrap_or_default();
            let cursor = events.last().and_then(|e| e["seq"].as_u64()).unwrap_or(m.head);
            return (StatusCode::OK, [("content-type", "application/json")], Json(json!({"events": events, "head": m.head, "cursor": cursor, "epoch": m.epoch, "resync": false}))).into_response();
        }
    };
    if !sse_enabled {
        return (StatusCode::OK, [("content-type", "application/json")], Json(json!({"events": [], "head": 0, "cursor": 0, "epoch": epoch, "resync": false}))).into_response();
    }
    let ready = {
        let m = mock.lock().unwrap();
        SseEvent::default().event("ready").data(json!({"orgId":"org_1", "epoch":epoch, "head":m.head, "resync":resync_head.is_some()}).to_string())
    };
    let resync = resync_head.map(|head| SseEvent::default().event("resync").id(head.to_string()).data(json!({"head":head,"reason":"cursor"}).to_string()));
    let body = stream::unfold((mock, cursor, true, 0usize, drop_after_first, resync), move |(mock, mut cursor, first, delivered, drop, resync)| {
        let ready = ready.clone();
        async move {
            if first { return Some((Ok::<_, Infallible>(ready), (mock, cursor, false, delivered, drop, resync))); }
            if drop && delivered > 0 { return None; }
            if let Some(frame) = resync { return Some((Ok::<_, Infallible>(frame), (mock, cursor, false, delivered, drop, None))); }
            loop {
                let next = {
                    let m = mock.lock().unwrap();
                    m.log.iter().find(|e| e["seq"].as_u64().unwrap() > cursor).cloned()
                };
                if let Some(event) = next {
                    cursor = event["seq"].as_u64().unwrap();
                    let frame = SseEvent::default().event(event["type"].as_str().unwrap()).id(cursor.to_string()).data(event.to_string());
                    return Some((Ok::<_, Infallible>(frame), (mock, cursor, false, delivered + 1, drop, None)));
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        }
    });
    Sse::new(body).keep_alive(KeepAlive::new().interval(Duration::from_millis(100))).into_response()
}

async fn mutate(State(mock): State<Shared>, headers: HeaderMap, Json(_): Json<Value>) -> Response {
    if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some("Bearer ptok") { return StatusCode::UNAUTHORIZED.into_response(); }
    let event = mock.lock().unwrap().push("task.created");
    (StatusCode::CREATED, Json(json!({ "task": {"id": event["target"]["id"]} }))).into_response()
}

async fn me(headers: HeaderMap) -> Response {
    if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some("Bearer ptok") { return StatusCode::UNAUTHORIZED.into_response(); }
    Json(json!({"user":{"id":"u1","email":"ada@acme.test","name":"Ada"},"orgs":[{"id":"org_1","name":"Acme","role":"owner","workspaces":[{"id":"ws_1","name":"Engineering","role":"admin","projects":[]}]}]})).into_response()
}

async fn fake_portal(mock: Shared) -> (String, tokio::sync::oneshot::Sender<()>) {
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token":"ptok","user":{"id":"u1","email":b["email"],"name":"Ada"},"device":{"id":"dev_1"}})) }))
        .route("/portal/v1/me", get(me))
        .route("/portal/v1/orgs/{org}/events", get(events))
        .route("/portal/v1/orgs/{org}/tasks", post(mutate))
        .with_state(mock);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move { axum::serve(listener, app).with_graceful_shutdown(async { let _ = stopped.await; }).await.unwrap(); });
    (format!("http://{addr}"), stop)
}

async fn http(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let auth = format!("Bearer {token}");
        let response = match method {
            "GET" => agent.get(&url).header("Authorization", &auth).call().unwrap(),
            "DELETE" => agent.delete(&url).header("Authorization", &auth).call().unwrap(),
            "POST" => agent.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body.unwrap_or(json!({})).to_string()).unwrap(),
            _ => panic!("unsupported test method"),
        };
        let status = response.status().as_u16();
        let body = response.into_body().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&body).unwrap_or(Value::String(body)))
    }).await.unwrap()
}

struct Rig { host: RunningHost, mock: Shared, ws: WsStream, seen: Vec<Value>, account: String, portal: String, stop_portal: Option<tokio::sync::oneshot::Sender<()>>, _dir: tempfile::TempDir }

impl Rig {
    async fn start(sse: bool, drop_first_sse: bool, replay: bool) -> Self {
        Self::start_with(sse, drop_first_sse, replay, |_| {}).await
    }

    async fn start_with(sse: bool, drop_first_sse: bool, replay: bool, setup: impl FnOnce(&mut Mock)) -> Self {
        std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
        let dir = tempfile::tempdir().unwrap();
        let mut m = Mock { sse, drop_first_sse, replay_from_start_after_reconnect: replay, epoch: 42, ..Default::default() };
        setup(&mut m);
        let mock = Arc::new(Mutex::new(m));
        let (portal, stop_portal) = fake_portal(mock.clone()).await;
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={}", host.addr, host.shell_token)).await.unwrap();
        let hello = tokio::time::timeout(Duration::from_secs(5), ws.next()).await.unwrap().unwrap().unwrap();
        assert!(hello.to_string().contains("hello"));
        let (status, account) = http("POST", format!("{}/api/v1/accounts", host.url()), host.shell_token.clone(), Some(json!({"portalUrl":portal,"email":"ada@acme.test","password":"x"}))).await;
        assert_eq!(status, 200, "{account}");
        Self { host, mock, ws, seen: Vec::new(), account: account["id"].as_str().unwrap().into(), portal, stop_portal: Some(stop_portal), _dir: dir }
    }

    async fn wait_for(&mut self, predicate: impl Fn(&Value) -> bool, timeout: Duration) -> Value {
        if let Some(event) = self.seen.iter().find(|e| predicate(e)) { return event.clone(); }
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            let message = tokio::time::timeout_at(deadline, self.ws.next()).await.unwrap_or_else(|_| panic!("host event timed out; portal calls: {:?}", self.mock.lock().unwrap().calls)).unwrap().unwrap();
            if let Ok(value) = serde_json::from_str::<Value>(message.to_text().unwrap()) {
                if predicate(&value) { self.seen.push(value.clone()); return value; }
                self.seen.push(value);
            }
        }
    }

    async fn wait_call(&self, call: &str) {
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                if self.mock.lock().unwrap().calls.iter().any(|c| c == call) { return; }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        }).await.unwrap_or_else(|_| panic!("portal did not receive {call}; calls: {:?}", self.mock.lock().unwrap().calls));
    }

    async fn mutate(&self) -> Instant {
        let started = Instant::now();
        let (status, body) = http("POST", format!("{}/api/v1/portal/{}/orgs/org_1/tasks", self.host.url(), self.account), self.host.shell_token.clone(), Some(json!({"title":"Live"}))).await;
        assert_eq!(status, 201, "{body}");
        started
    }

    async fn finish(self) {
        if let Some(stop) = self.stop_portal { let _ = stop.send(()); }
        self.host.shutdown.shutdown();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn portal_mutation_reaches_host_over_sse_with_scoped_invalidation() {
    let mut rig = Rig::start(true, false, false).await;
    rig.wait_call("sse:since=0").await;
    let started = rig.mutate().await;
    let event = rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    let invalidate = rig.wait_for(|e| e["type"] == "portal.invalidate" && e["seq"] == 1, Duration::from_secs(1)).await;
    let latency = started.elapsed();
    println!("authenticated SSE event and invalidation delivered in {} ms", latency.as_millis());
    assert_eq!(event["action"], "task.created");
    assert_eq!(invalidate["scopes"], json!(["tasks"]));
    assert!(latency < Duration::from_millis(500), "SSE delivery took {latency:?}");
    assert!(rig.mock.lock().unwrap().calls.iter().any(|c| c == "sse:since=0"));
    rig.finish().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sse_reconnect_resumes_last_event_id_and_drops_replayed_duplicates() {
    let mut rig = Rig::start(true, true, true).await;
    rig.wait_call("sse:since=0").await;
    let started = rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if rig.mock.lock().unwrap().calls.iter().any(|c| c == "sse:since=1") { break; }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }).await.expect("SSE did not reconnect with cursor 1");
    rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 2, Duration::from_secs(3)).await;
    let seqs: Vec<u64> = rig.seen.iter().filter(|e| e["type"] == "portal.event").filter_map(|e| e["seq"].as_u64()).collect();
    assert_eq!(seqs, [1, 2], "replayed event was duplicated: {seqs:?}");
    assert!(started.elapsed() < Duration::from_secs(3));
    rig.finish().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn json_only_portal_automatically_uses_the_poll_fallback() {
    let mut rig = Rig::start(false, false, false).await;
    rig.wait_call("sse:since=0").await;
    rig.wait_call("json:since=0").await;
    let started = rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    assert!(started.elapsed() < Duration::from_secs(2));
    let calls = rig.mock.lock().unwrap().calls.clone();
    assert!(calls.iter().any(|c| c == "sse:since=0"));
    assert!(calls.iter().any(|c| c == "json:since=0"));
    rig.finish().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn changed_portal_epoch_refreshes_the_me_tree_and_invalidates_every_scope() {
    let mut rig = Rig::start(true, true, false).await;
    rig.wait_call("sse:since=0").await;
    rig.mock.lock().unwrap().epoch_on_reconnect = Some(43);
    rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    let resync = rig.wait_for(|e| e["type"] == "portal.resync", Duration::from_secs(3)).await;
    assert_eq!(resync["seq"], 1);
    // A new epoch may be a restore: the room drivers re-send what the portal no longer has (PORTAL_API.md).
    assert_eq!(resync["restored"], true);
    let invalidate = rig.wait_for(|e| e["type"] == "portal.invalidate" && e["seq"] == 1 && e["scopes"].as_array().is_some_and(|s| s.len() == 6), Duration::from_secs(1)).await;
    assert_eq!(invalidate["scopes"], json!(["tasks", "snapshots", "members", "catalog", "tree", "policy"]));
    assert!(rig.mock.lock().unwrap().calls.iter().any(|c| c == "sse:since=1"));
    rig.finish().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_first_sign_in_is_not_a_restore() {
    // Sign-in saves the portal's epoch, so the first poll meets an epoch it knows: no `restored` signal, so no room
    // re-sends (a false signal could bring back a room another member deleted; docs/release/open-items.md).
    let mut rig = Rig::start(false, false, false).await;
    rig.wait_call("json:since=0").await;
    rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    assert!(rig.seen.iter().all(|e| e["type"] != "portal.resync"), "{:?}", rig.seen);
    rig.finish().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_account_added_back_to_an_unchanged_portal_is_not_a_restore() {
    let mut rig = Rig::start(false, false, false).await;
    rig.wait_call("json:since=0").await;
    let url = format!("{}/api/v1/accounts/{}", rig.host.url(), rig.account);
    let (status, body) = http("DELETE", url, rig.host.shell_token.clone(), None).await;
    assert_eq!(status, 200, "{body}");
    let portal = rig.portal.clone();
    let (status, account) = http("POST", format!("{}/api/v1/accounts", rig.host.url()), rig.host.shell_token.clone(), Some(json!({"portalUrl":portal,"email":"ada@acme.test","password":"x"}))).await;
    assert_eq!(status, 200, "{account}");
    rig.account = account["id"].as_str().unwrap().into();
    // Wait for the re-added account's first poll past its baseline, so the write below is an event it reads.
    let since_zero = |m: &Shared| m.lock().unwrap().calls.iter().filter(|c| c.ends_with(":since=0")).count();
    let before = since_zero(&rig.mock);
    tokio::time::timeout(Duration::from_secs(3), async { while since_zero(&rig.mock) == before { tokio::time::sleep(Duration::from_millis(5)).await; } }).await.expect("the re-added account polled");
    rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    assert!(rig.seen.iter().all(|e| e["type"] != "portal.resync"), "{:?}", rig.seen);
    rig.finish().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_portal_restored_before_the_first_poll_is_still_a_restore() {
    // Writes are acknowledged by the ops call, not the feed: a host whose feed missed the pre-restore portal entirely (it was
    // in back-off) first polls the restored portal. The epoch saved at sign-in is what tells it the acknowledged writes may
    // be missing (collab.e2e.mjs rollout-rehearsal failed 7 of 39 runs before the check). The re-send itself is the SDK's
    // job (sdk/js/test/collab-restore.test.ts).
    let mut rig = Rig::start_with(false, false, false, |m| m.epoch_after_first_json = Some(43)).await;
    let resync = rig.wait_for(|e| e["type"] == "portal.resync", Duration::from_secs(5)).await;
    assert_eq!(resync["restored"], true, "{resync}");
    assert_eq!(resync["orgId"], "org_1");
    // The epoch is saved now: the feed carries on as usual, with no second check.
    rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    assert_eq!(rig.seen.iter().filter(|e| e["type"] == "portal.resync").count(), 1, "{:?}", rig.seen);
    rig.finish().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_restored_portal_already_past_our_cursor_is_still_a_restore() {
    // A restored portal keeps writing; once its head passes our old cursor it answers an ordinary page, no `resync`.
    let mut rig = Rig::start(false, false, false).await;
    rig.wait_call("json:since=0").await;
    rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    {
        let mut m = rig.mock.lock().unwrap();
        m.epoch += 1;
        m.push("task.create");
        m.push("task.create");
    }
    rig.mutate().await;
    let resync = rig.wait_for(|e| e["type"] == "portal.resync", Duration::from_secs(5)).await;
    assert_eq!(resync["restored"], true);
    assert_eq!(resync["seq"], 4, "jumps to the restored portal's head, not through events of the old feed");
    rig.finish().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn explicit_resync_frame_refreshes_even_when_head_matches_cursor() {
    let mut rig = Rig::start(true, true, false).await;
    rig.wait_call("sse:since=0").await;
    rig.mock.lock().unwrap().resync_head_on_reconnect = Some(1);
    rig.mutate().await;
    rig.wait_for(|e| e["type"] == "portal.event" && e["seq"] == 1, Duration::from_secs(3)).await;
    let resync = rig.wait_for(|e| e["type"] == "portal.resync" && e["seq"] == 1, Duration::from_secs(3)).await;
    assert_eq!(resync["orgId"], "org_1");
    // Same epoch: the portal only dropped part of its feed, it did not lose acknowledged writes.
    assert_eq!(resync["restored"], false);
    let invalidate = rig.wait_for(|e| e["type"] == "portal.invalidate" && e["seq"] == 1 && e["scopes"].as_array().is_some_and(|s| s.len() == 6), Duration::from_secs(1)).await;
    assert_eq!(invalidate["scopes"], json!(["tasks", "snapshots", "members", "catalog", "tree", "policy"]));
    rig.finish().await;
}
