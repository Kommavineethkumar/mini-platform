//! The org model gateway on a real host (port 0) and a fake portal: the host caches the org's public gateway summary
//! (`core:portal_gateway`) when an account connects and again on `gateway.updated`, lends it to `ModelCap` as gateway providers
//! (portal token as bearer, `X-Mini-Workspace`), keeps `models.allowOwnKeys: false` from blocking the gateway while it still blocks
//! personal keys, and forgets it when the account is removed.

use axum::extract::{Path as AxPath, State};
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::response::sse::{Event as SseEvent, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

struct NoWorker;
impl WorkerExecutor for NoWorker {
    fn run(&self, _a: InstalledApp, _action: String, _input: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async { Ok(json!({})) })
    }
}

#[derive(Default)]
struct Mock {
    gateway: Value,
    policy: Value,
    /// `gateway.updated` and friends, with ascending seq.
    events: Vec<Value>,
    /// What reached `POST …/gateway/v1/messages`: (lowercased header block, body).
    messages: Vec<(String, Value)>,
    gateway_gets: usize,
    /// Serve events over SSE (and nothing on the JSON feed past the baseline), so only a live frame can deliver them.
    sse: bool,
    sse_connections: usize,
}
type Shared = Arc<Mutex<Mock>>;

const SSE: &str = "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":5,\"output_tokens\":1}}}\n\n\
event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n\
event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"hello from the org\"}}\n\n\
event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n\
event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":4}}\n\n\
event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n";

fn gateway(enabled: bool) -> Value {
    json!({"gateway": {"enabled": enabled, "defaultModel": "claude-sonnet-5-5", "allowedModels": ["claude-sonnet-5-5", "claude-haiku-5-5"],
        "providers": [{"id": "gwp_1", "kind": "anthropic", "keySet": true}], "monthlyBudgetMicros": 5_000_000}, "canManage": false, "usage": {}})
}

fn pol(j: Value) -> Value {
    json!({"version": 1, "publishedAt": 1, "publishedBy": {"id": "u0", "name": "Admin", "email": null}, "json": j})
}

async fn messages(State(m): State<Shared>, h: HeaderMap, Json(b): Json<Value>) -> Response {
    let head: String = h.iter().map(|(k, v)| format!("{}: {}\n", k.as_str(), v.to_str().unwrap_or_default())).collect::<String>().to_ascii_lowercase();
    m.lock().unwrap().messages.push((head, b));
    ([("content-type", "text/event-stream")], SSE).into_response()
}

async fn events(State(shared): State<Shared>, headers: HeaderMap, uri: Uri) -> Response {
    let wants_sse = headers.get("accept").and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("text/event-stream"));
    if wants_sse && shared.lock().unwrap().sse {
        let head = {
            let mut m = shared.lock().unwrap();
            m.sse_connections += 1;
            m.events.last().map(|e| e["seq"].as_u64().unwrap()).unwrap_or(0)
        };
        let ready = SseEvent::default().event("ready").data(json!({"orgId": "org_1", "epoch": 1, "head": head, "resync": false}).to_string());
        let body = futures_util::stream::unfold((shared, head, Some(ready)), |(shared, mut cursor, first)| async move {
            if let Some(ready) = first { return Some((Ok::<_, std::convert::Infallible>(ready), (shared, cursor, None))); }
            loop {
                let next = shared.lock().unwrap().events.iter().find(|e| e["seq"].as_u64().unwrap() > cursor).cloned();
                if let Some(event) = next {
                    cursor = event["seq"].as_u64().unwrap();
                    let frame = SseEvent::default().event("gateway.updated").id(cursor.to_string()).data(event.to_string());
                    return Some((Ok(frame), (shared, cursor, None)));
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        });
        return Sse::new(body).keep_alive(KeepAlive::new().interval(Duration::from_millis(100))).into_response();
    }
    let m = shared.lock().unwrap();
    if m.sse && uri.query().unwrap_or_default().contains("since=") {
        return Json(json!({"events": [], "nextSeq": 0, "resync": false})).into_response();
    }
    let head = m.events.last().map(|e| e["seq"].as_u64().unwrap()).unwrap_or(0);
    let since: Option<u64> = uri.query().unwrap_or_default().split('&').find_map(|p| p.strip_prefix("since=")).and_then(|v| v.parse().ok());
    let Some(since) = since else { return Json(json!({"events": [], "nextSeq": head, "resync": false})).into_response() };
    let page: Vec<Value> = m.events.iter().filter(|e| e["seq"].as_u64().unwrap() > since).cloned().collect();
    Json(json!({"events": page, "nextSeq": head.max(since), "resync": false})).into_response()
}

async fn fake_portal(mock: Shared) -> (String, tokio::sync::oneshot::Sender<()>) {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": []}]}]
    });
    let (m1, m2) = (mock.clone(), mock.clone());
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/auth/logout", post(|| async { Json(json!({})) }))
        .route("/portal/v1/me", get(move || { let me = me.clone(); async move { Json(me) } }))
        .route("/portal/v1/orgs/{org}/policy", get(move |AxPath(_o): AxPath<String>| { let s = m1.clone(); async move { Json(json!({"orgId": "org_1", "policies": s.lock().unwrap().policy.clone()})) } }))
        .route("/portal/v1/orgs/{org}/skills", get(|| async { Json(json!({"skills": []})) }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|| async { Json(json!({"items": []})) }))
        .route("/portal/v1/orgs/{org}/gateway", get(move |AxPath(org): AxPath<String>| { let s = m2.clone(); async move {
            if org != "org_1" { return StatusCode::NOT_FOUND.into_response(); }
            let mut g = s.lock().unwrap();
            g.gateway_gets += 1;
            Json(g.gateway.clone()).into_response()
        }}))
        .route("/portal/v1/orgs/{org}/gateway/v1/messages", post(messages))
        .route("/portal/v1/orgs/{org}/events", get(events))
        .route("/portal/v1/catalog", get(|| async { Json(json!([])) }))
        .with_state(mock);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move { axum::serve(listener, app).with_graceful_shutdown(async { let _ = rx.await; }).await.unwrap() });
    (format!("http://{addr}"), tx)
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let b = || serde_json::to_vec(&body.clone().unwrap_or(json!({}))).unwrap();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            "DELETE" => a.delete(&url).header("Authorization", &token).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b()).unwrap(),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(b()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

fn pkg(dir: &Path, manifest: &Value) -> PathBuf {
    let out = dir.join("app.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("worker.js", "export default {};".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

struct Rig {
    host: RunningHost,
    mock: Shared,
    app: String,
    account: String,
    ctx: Context,
    stop_portal: Option<tokio::sync::oneshot::Sender<()>>,
    _dir: tempfile::TempDir,
}

impl Rig {
    async fn start(policy: Value) -> Rig {
        Rig::start_with(policy, false).await
    }

    /// `sse`: the portal serves its event feed over SSE from the very first request. It must be decided before the account connects:
    /// the host settles on a transport when its watcher first opens the feed, and a portal that answered that first request with JSON
    /// is not asked for SSE again for minutes (a transport switch mid-test would be a race against the watcher's first request).
    async fn start_with(policy: Value, sse: bool) -> Rig {
        std::env::set_var("MINI_PORTAL_EVENTS_POLL_MS", "100");
        let dir = tempfile::tempdir().unwrap();
        let mock: Shared = Arc::new(Mutex::new(Mock { gateway: gateway(true), policy, sse, ..Default::default() }));
        let (url, stop) = fake_portal(mock.clone()).await;
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).capability(Arc::new(mini_caps::model::ModelCap::default())).worker(Arc::new(NoWorker)).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        let base = host.url();
        // an app that may use models
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        let manifest = json!({
            "schema": "mini.app/v1", "id": "dev.test.chat", "name": "Chat", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "capabilities": [{"id": "model", "reason": "Talk"}]
        });
        let path = pkg(&dir.path().join("pkgs"), &manifest);
        let (st, r) = call("POST", format!("{base}/api/v1/apps/install"), &shell, Some(json!({"source": {"kind": "file", "path": path}}))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] != "installed" {
            let (st, r) = call("POST", format!("{base}/api/v1/apps/install/confirm"), &shell, Some(json!({"reviewId": r["review"]["id"], "grants": ["model"]}))).await;
            assert_eq!(st, 200, "{r}");
        }
        let (st, acct) = call("POST", format!("{base}/api/v1/accounts"), &shell, Some(json!({"portalUrl": url, "email": "ada@acme.test", "password": "x"}))).await;
        assert_eq!(st, 200, "{acct}");
        let account = acct["id"].as_str().unwrap().to_string();
        let ctx = Context { account: Some(account.clone()), org: Some("org_1".into()), workspace: format!("{account}/ws_e"), project: None };
        let (st, r) = call("PUT", format!("{base}/api/v1/contexts/active"), &shell, Some(json!({"account": account, "org": "org_1", "workspace": ctx.workspace}))).await;
        assert_eq!(st, 200, "{r}");
        let (st, tok) = call("POST", format!("{base}/api/v1/apps/dev.test.chat/token"), &shell, Some(json!({"instance": "i1"}))).await;
        assert_eq!(st, 200, "{tok}");
        let app = tok["token"].as_str().unwrap().to_string();
        Rig { host, mock, app, account, ctx, stop_portal: Some(stop), _dir: dir }
    }

    async fn model(&self, op: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}/api/v1/cap/model/{op}", self.host.url()), &self.app, Some(body)).await
    }
    fn cached(&self) -> Option<Value> {
        self.host.env().kv_get("core:portal_gateway", &format!("{}/org_1", self.account)).unwrap()
    }
    fn policy(&self) -> Value {
        self.host.env().org_policy(&self.ctx)
    }
    async fn until(&self, what: &str, mut ok: impl FnMut(&Rig) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(30);
        while !ok(self) {
            assert!(Instant::now() < deadline, "timed out waiting for {what}; cached: {:?}", self.cached());
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    }
    async fn refresh(&self) {
        let (st, r) = call("POST", format!("{}/api/v1/accounts/{}/refresh", self.host.url(), self.account), &self.host.shell_token, None).await;
        assert_eq!(st, 200, "{r}");
    }
}

fn hi() -> Value {
    json!({"messages": [{"role": "user", "content": "hi"}], "stream": false})
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_gateway_is_cached_offered_to_the_model_capability_and_used_with_the_portal_token() {
    let rig = Rig::start(json!({})).await;

    // cached at connect, with the public shape only
    let c = rig.cached().expect("summary cached when the account connected");
    assert_eq!((c["orgId"].as_str(), c["accountId"].as_str(), c["enabled"].as_bool()), (Some("org_1"), Some(rig.account.as_str()), Some(true)));
    assert_eq!(c["workspaceIds"], json!(["ws_e"]));
    assert_eq!(c["providers"], json!([{"id": "gwp_1", "kind": "anthropic", "keySet": true}]));
    assert_eq!(c["allowedModels"], json!(["claude-sonnet-5-5", "claude-haiku-5-5"]));
    assert!(c["tokenItem"].as_str().is_some() && c.get("monthlyBudgetMicros").is_none());

    // org_policy carries the synthesized provider, the allow-list and the default
    let p = rig.policy();
    let g = &p["gatewayProviders"][0];
    assert_eq!((g["kind"].as_str(), g["gateway"].as_bool(), g["apiKeyField"].as_str()), (Some("anthropic"), Some(true), Some("token")));
    assert!(g["baseUrl"].as_str().unwrap().ends_with("/portal/v1/orgs/org_1/gateway"), "{g}");
    assert_eq!(g["headers"], json!({"X-Mini-Workspace": "ws_e", "X-Mini-Provider-Kind": "anthropic"}));
    assert_eq!(p["gatewayAllowedModels"], json!(["claude-sonnet-5-5", "claude-haiku-5-5"]));
    assert_eq!(p["models"]["defaultModel"], "gateway-anthropic/claude-sonnet-5-5");
    // outside the org nothing is offered
    let local = Context { workspace: "local:ws_x".into(), ..Default::default() };
    assert!(rig.host.env().org_policy(&local).get("gatewayProviders").is_none());

    // `model/models` lists it; `complete` reaches the portal with the portal token and the workspace header
    let (st, r) = rig.model("models", json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert!(r["models"].as_array().unwrap().iter().any(|m| m["provider"] == "gateway-anthropic" && m["id"] == "claude-haiku-5-5" && m["gateway"] == true), "{r}");
    let (st, r) = rig.model("complete", hi()).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["text"], "hello from the org", "{r}");
    let (head, body) = rig.mock.lock().unwrap().messages[0].clone();
    assert!(head.contains("authorization: bearer ptok"), "{head}");
    assert!(head.contains("x-mini-workspace: ws_e"), "{head}");
    assert!(!head.contains("x-api-key"), "{head}");
    assert_eq!(body["model"], "claude-sonnet-5-5", "the org's default model");

    // the admin's allow-list is enforced here too, before anything is sent
    let (st, r) = rig.model("complete", json!({"provider": "gateway-anthropic", "model": "claude-opus-5-5", "messages": [{"role": "user", "content": "hi"}], "stream": false})).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(rig.mock.lock().unwrap().messages.len(), 1);
    let _ = rig.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn allow_own_keys_false_keeps_the_gateway_and_blocks_a_personal_key() {
    let rig = Rig::start(json!({"models": pol(json!({"allowOwnKeys": false}))})).await;
    rig.host.env().kv_set("core:models", "providers", &json!([{"id": "mine", "kind": "anthropic", "apiKeyItem": "vit_nothing", "models": ["claude-own"]}])).unwrap();
    let (st, r) = rig.model("complete", json!({"provider": "mine", "model": "claude-own", "messages": [{"role": "user", "content": "hi"}], "stream": false})).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["detail"]["policy"], "models.allowOwnKeys", "{r}");
    let (st, r) = rig.model("complete", hi()).await;
    assert_eq!(st, 200, "the gateway is the org's own: {r}");
    assert_eq!(rig.mock.lock().unwrap().messages.len(), 1);
    let _ = rig.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_gateway_updated_event_refreshes_the_summary_and_signing_out_forgets_it() {
    let rig = Rig::start(json!({})).await;
    assert!(rig.policy().get("gatewayProviders").is_some());
    // let the first poll take its baseline, then the admin turns the gateway off
    tokio::time::sleep(Duration::from_millis(400)).await;
    {
        let mut m = rig.mock.lock().unwrap();
        m.gateway = gateway(false);
        m.events.push(json!({"seq": 1, "ts": 1_700_000_000_000u64, "action": "gateway.updated", "actorId": "u2", "targetType": "gateway", "targetId": "org_1", "detail": {}}));
    }
    rig.until("the summary to follow the event", |r| r.cached().is_some_and(|c| c["enabled"] == false)).await;
    let p = rig.policy();
    assert!(p.get("gatewayProviders").is_none() && p["models"].get("defaultModel").is_none(), "{p}");
    let (st, r) = rig.model("complete", hi()).await;
    assert_ne!(st, 200, "a switched-off gateway is not offered: {r}");
    assert!(rig.mock.lock().unwrap().messages.is_empty());

    // on again (found at the next refresh), then sign out
    rig.mock.lock().unwrap().gateway = gateway(true);
    rig.refresh().await;
    assert!(rig.cached().is_some_and(|c| c["enabled"] == true));
    let (st, r) = call("DELETE", format!("{}/api/v1/accounts/{}", rig.host.url(), rig.account), &rig.host.shell_token, None).await;
    assert_eq!(st, 200, "{r}");
    assert!(rig.cached().is_none(), "the summary goes with the account");
    let _ = rig.host.stop().await;
    drop(rig.stop_portal);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_live_sse_gateway_updated_frame_refreshes_the_summary_at_once() {
    let rig = Rig::start_with(json!({}), true).await;
    // wait for the host's event stream to connect over SSE; from here on only an SSE frame can deliver an event
    rig.until("the SSE event stream", |r| r.mock.lock().unwrap().sse_connections > 0).await;
    assert!(rig.cached().is_some_and(|c| c["enabled"] == true));
    {
        let mut m = rig.mock.lock().unwrap();
        m.gateway = gateway(false);
        m.events.push(json!({"seq": 1, "ts": 1_700_000_000_000u64, "action": "gateway.updated", "actorId": "u2", "targetType": "gateway", "targetId": "org_1", "detail": {}}));
    }
    rig.until("the SSE gateway.updated frame to refresh the summary", |r| r.cached().is_some_and(|c| c["enabled"] == false)).await;
    assert!(rig.policy().get("gatewayProviders").is_none());
    let _ = rig.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_accounts_sharing_an_org_id_keep_separate_summaries() {
    let rig = Rig::start(json!({})).await;
    let other = format!("{}_other", rig.account);
    rig.host.env().kv_set("core:portal_gateway", &format!("{other}/org_1"), &json!({"accountId": other, "orgId": "org_1", "enabled": true})).unwrap();
    rig.refresh().await;
    assert!(rig.cached().is_some());
    assert!(rig.host.env().kv_get("core:portal_gateway", &format!("{other}/org_1")).unwrap().is_some(), "another account's row is not touched by this account's sync");
    let _ = rig.host.stop().await;
}
