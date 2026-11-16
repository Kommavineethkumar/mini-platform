use axum::extract::Path;
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use mini_contract::{
    Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor,
};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;

type Invocations = Arc<Mutex<Vec<(String, String, Value)>>>;

struct StubWorker {
    invocations: Invocations,
}

impl WorkerExecutor for StubWorker {
    fn run(
        &self,
        app: InstalledApp,
        action: String,
        input: Value,
        _actor: Actor,
        _context: Context,
        _task: Option<String>,
        _env: Arc<dyn HostEnv>,
    ) -> BoxFuture<'static, MiniResult<Value>> {
        let inv = self.invocations.clone();
        Box::pin(async move {
            inv.lock().unwrap().push((app.id, action.clone(), input.clone()));
            Ok(json!({ "ran": action, "echo": input }))
        })
    }
}

struct Harness {
    _dir: tempfile::TempDir,
    _host: RunningHost,
    base: String,
    shell: String,
    cli: String,
    invocations: Invocations,
}

async fn start_host() -> Harness {
    let dir = tempfile::tempdir().unwrap();
    let invocations: Invocations = Default::default();
    let host = HostBuilder::new(dir.path().join("profile"))
        .memory_keystore()
        .write_runtime_file(false)
        .dev(true)
        .port(0)
        .capabilities(mini_host::default_capabilities())
        .worker(Arc::new(StubWorker {
            invocations: invocations.clone(),
        }))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let base = format!("http://127.0.0.1:{}", host.addr.port());
    let shell = host.shell_token.clone();
    let cli = host.cli_token.clone();

    // Install bundled Notes app so there is a real app with actions to invoke.
    let (_, res) = req(
        "POST",
        format!("{base}/api/v1/apps/install"),
        Some(&shell),
        vec![],
        Some(json!({
            "source": { "kind": "catalog", "from": "local", "packageId": "dev.mini.notes" },
            "trustFirstParty": true
        })),
    )
    .await;
    assert_eq!(res["status"], "installed", "{res}");

    Harness {
        _dir: dir,
        _host: host,
        base,
        shell,
        cli,
        invocations,
    }
}

async fn req(
    method: &str,
    url: String,
    bearer: Option<&str>,
    extra_headers: Vec<(&str, &str)>,
    body: Option<Value>,
) -> (u16, Value) {
    let method = method.to_string();
    let auth = bearer.map(|t| format!("Bearer {t}"));
    let headers: Vec<(String, String)> = extra_headers
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .proxy(None)
            .timeout_global(Some(Duration::from_secs(15)))
            .build()
            .into();
        let mut resp = match method.as_str() {
            "GET" => {
                let mut b = a.get(&url);
                if let Some(ref auth) = auth {
                    b = b.header("Authorization", auth);
                }
                for (k, v) in &headers {
                    b = b.header(k, v);
                }
                b.call().unwrap()
            }
            "DELETE" => {
                let mut b = a.delete(&url);
                if let Some(ref auth) = auth {
                    b = b.header("Authorization", auth);
                }
                for (k, v) in &headers {
                    b = b.header(k, v);
                }
                b.call().unwrap()
            }
            "PUT" => {
                let mut b = a.put(&url).header("Content-Type", "application/json");
                if let Some(ref auth) = auth {
                    b = b.header("Authorization", auth);
                }
                for (k, v) in &headers {
                    b = b.header(k, v);
                }
                b.send(serde_json::to_vec(&body.unwrap_or_else(|| json!({}))).unwrap())
                    .unwrap()
            }
            _ => {
                let mut b = a.post(&url).header("Content-Type", "application/json");
                if let Some(ref auth) = auth {
                    b = b.header("Authorization", auth);
                }
                for (k, v) in &headers {
                    b = b.header(k, v);
                }
                b.send(serde_json::to_vec(&body.unwrap_or_else(|| json!({}))).unwrap())
                    .unwrap()
            }
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn shell_mirror_state_remote_actions_approvals_and_direct_mobile_pairing() {
    let h = start_host().await;

    // 1. Shell mirrors active app, open views, and live topbar activity.
    let (st, _) = req(
        "PUT",
        format!("{}/api/v1/remote/shell-state", h.base),
        Some(&h.shell),
        vec![],
        Some(json!({
            "activeAppId": "dev.mini.notes",
            "focusedItemId": "pane_1",
            "openViews": [
                { "id": "pane_1", "appId": "dev.mini.notes", "viewId": "main", "slot": "pane", "title": "3 notes", "focused": true }
            ],
            "activities": [
                { "key": "dev.mini.notes/sync", "appId": "dev.mini.notes", "appName": "Notes", "id": "sync", "kind": "progress", "title": "Syncing", "progress": 0.5 }
            ],
            "statusItems": [],
            "presenting": false
        })),
    )
    .await;
    assert_eq!(st, 200);

    // 2. Read RemoteSnapshot and verify open views, active app, and installed Notes actions.
    let (st, snap) = req(
        "GET",
        format!("{}/api/v1/remote/state", h.base),
        Some(&h.shell),
        vec![],
        None,
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(snap["shell"]["activeAppId"], "dev.mini.notes");
    assert_eq!(snap["shell"]["activities"][0]["title"], "Syncing");
    assert!(
        snap["apps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["id"] == "dev.mini.notes" && !a["actions"].as_array().unwrap().is_empty()),
        "{snap}"
    );

    // 3. Raise a pending approval request from an external CLI agent (`notes.create.v1` is `local`, Ask mode asks),
    //    see it in RemoteSnapshot, and approve it via `/api/v1/remote/act`!
    let (_, invoke_pending) = req(
        "POST",
        format!("{}/api/v1/actions/invoke", h.base),
        Some(&h.cli),
        vec![("x-mini-as-agent", "DemoBot")],
        Some(json!({
            "action": "notes.create.v1",
            "input": { "text": "Buy coffee" },
            "waitMs": 50
        })),
    )
    .await;
    assert_eq!(invoke_pending["status"], "pending", "{invoke_pending}");
    let req_id = invoke_pending["request"].as_str().unwrap().to_string();

    let (_, snap_with_req) = req(
        "GET",
        format!("{}/api/v1/remote/state", h.base),
        Some(&h.shell),
        vec![],
        None,
    )
    .await;
    assert!(
        snap_with_req["requests"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == req_id),
        "{snap_with_req}"
    );

    let (st, decide_out) = req(
        "POST",
        format!("{}/api/v1/remote/act", h.base),
        Some(&h.shell),
        vec![],
        Some(json!({
            "op": "decide_request",
            "requestId": req_id,
            "decision": "allow_once"
        })),
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(decide_out["ok"], true);

    // 4. Start Direct Mobile Pairing, fetch `/remote/{session}`, pair, run an action from mobile, then revoke!
    let (st, pairing) = req(
        "POST",
        format!("{}/api/v1/remote/pairing/start", h.base),
        Some(&h.shell),
        vec![],
        Some(json!({ "mode": "direct" })),
    )
    .await;
    assert_eq!(st, 200, "{pairing}");
    assert_eq!(pairing["active"], true);
    let session_id = pairing["sessionId"].as_str().unwrap().to_string();
    let pair_code = pairing["pairCode"].as_str().unwrap().to_string();

    let (ui_status, ui_html) = req(
        "GET",
        format!("{}/remote/{session_id}", h.base),
        None,
        vec![],
        None,
    )
    .await;
    assert_eq!(ui_status, 200);
    assert!(ui_html.as_str().unwrap().contains("mini-remote-bootstrap"));

    let (pair_st, paired) = req(
        "POST",
        format!("{}/api/v1/remote/client/{session_id}/pair", h.base),
        None,
        vec![],
        Some(json!({ "code": pair_code, "deviceName": "Pixel Phone" })),
    )
    .await;
    assert_eq!(pair_st, 200, "{paired}");
    let client_token = paired["clientToken"].as_str().unwrap().to_string();
    let device_id = paired["deviceId"].as_str().unwrap().to_string();

    let (cmd_st, cmd_out) = req(
        "POST",
        format!("{}/api/v1/remote/client/{session_id}/command", h.base),
        Some(&client_token),
        vec![],
        Some(json!({
            "op": "invoke_action",
            "action": "notes.create.v1",
            "input": { "text": "Created from paired phone" }
        })),
    )
    .await;
    assert_eq!(cmd_st, 200, "{cmd_out}");
    assert_eq!(cmd_out["ok"], true);
    assert_eq!(cmd_out["output"]["ran"], "notes.create.v1");
    assert_eq!(h.invocations.lock().unwrap().len(), 1);

    // Revoke device and confirm mobile token is rejected immediately.
    let (rev_st, _) = req(
        "DELETE",
        format!("{}/api/v1/remote/pairing/devices/{device_id}", h.base),
        Some(&h.shell),
        vec![],
        None,
    )
    .await;
    assert_eq!(rev_st, 200);

    let (after_st, _) = req(
        "GET",
        format!("{}/api/v1/remote/client/{session_id}/state", h.base),
        Some(&client_token),
        vec![],
        None,
    )
    .await;
    assert_eq!(after_st, 401);

    drop(h);
}

// Minimal in-process mock Relay Server matching `/portal/v1/relay/sessions*` to test outbound Relay Pump.
#[derive(Default)]
struct MockRelay {
    snapshots: Mutex<Vec<Value>>,
    commands: Mutex<VecDeque<Value>>,
    results: Mutex<HashMap<String, Value>>,
    notify: Notify,
}

#[tokio::test]
async fn outbound_relay_pump_pushes_snapshots_and_executes_relayed_commands() {
    let mock = Arc::new(MockRelay::default());
    let m1 = mock.clone();
    let app = Router::new()
        .route(
            "/portal/v1/relay/sessions",
            post({
                let m = m1.clone();
                move |Json(body): Json<Value>| {
                    let m = m.clone();
                    async move {
                        m.snapshots.lock().unwrap().push(body["snapshot"].clone());
                        Json(json!({
                            "sessionId": "rs_mock_1",
                            "hostSecret": "rhs_mock_secret",
                            "expiresAt": mini_contract::now_ms() + 3_600_000
                        }))
                    }
                }
            }),
        )
        .route(
            "/portal/v1/relay/sessions/{id}/state",
            put({
                let m = m1.clone();
                move |Path(_id): Path<String>, Json(body): Json<Value>| {
                    let m = m.clone();
                    async move {
                        m.snapshots.lock().unwrap().push(body["snapshot"].clone());
                        Json(json!({
                            "ok": true,
                            "devices": [{
                                "id": "rd_phone",
                                "name": "iPhone",
                                "pairedAt": 1000,
                                "lastSeenAt": 2000,
                                "via": "relay"
                            }]
                        }))
                    }
                }
            }),
        )
        .route(
            "/portal/v1/relay/sessions/{id}/host/poll",
            get({
                let m = m1.clone();
                move |Path(_id): Path<String>| {
                    let m = m.clone();
                    async move {
                        let notified = m.notify.notified();
                        if m.commands.lock().unwrap().is_empty() {
                            let _ = tokio::time::timeout(Duration::from_millis(500), notified).await;
                        }
                        let cmds: Vec<Value> = m.commands.lock().unwrap().drain(..).collect();
                        Json(json!({
                            "commands": cmds,
                            "devices": [{
                                "id": "rd_phone",
                                "name": "iPhone",
                                "pairedAt": 1000,
                                "lastSeenAt": 2000,
                                "via": "relay"
                            }]
                        }))
                    }
                }
            }),
        )
        .route(
            "/portal/v1/relay/sessions/{id}/host/results",
            post({
                let m = m1.clone();
                move |Path(_id): Path<String>, Json(body): Json<Value>| {
                    let m = m.clone();
                    async move {
                        let id = body["commandId"].as_str().unwrap_or_default().to_string();
                        m.results.lock().unwrap().insert(id, body["response"].clone());
                        Json(json!({ "ok": true }))
                    }
                }
            }),
        )
        .route(
            "/portal/v1/relay/sessions/{id}",
            delete(|Path(_id): Path<String>| async { Json(json!({ "ok": true })) }),
        );

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    let relay_url = format!("http://{addr}");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let h = start_host().await;

    // Start Relay Pairing against `relay_url`.
    let (st, pairing) = req(
        "POST",
        format!("{}/api/v1/remote/pairing/start", h.base),
        Some(&h.shell),
        vec![],
        Some(json!({ "mode": "relay", "relayUrl": relay_url })),
    )
    .await;
    assert_eq!(st, 200, "{pairing}");
    assert_eq!(pairing["mode"], "relay");
    assert_eq!(pairing["relayConnected"], true);
    assert!(pairing["pairingUrl"]
        .as_str()
        .unwrap()
        .starts_with(&format!("{relay_url}/remote/rs_mock_1#pair=")));

    // Enqueue a relayed command (`set_dnd`) and verify `mini-host` executes it and returns the result!
    mock.commands.lock().unwrap().push_back(json!({
        "commandId": "rcmd_test_1",
        "deviceId": "rd_phone",
        "command": { "op": "set_dnd", "enabled": true }
    }));
    mock.notify.notify_waiters();

    for _ in 0..40 {
        if mock.results.lock().unwrap().contains_key("rcmd_test_1") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let res = mock.results.lock().unwrap().get("rcmd_test_1").cloned().expect("relay command answered");
    assert_eq!(res["ok"], true);

    // Wait briefly for pushed snapshot to reflect DND = true!
    let mut saw_dnd = false;
    for _ in 0..40 {
        if mock
            .snapshots
            .lock()
            .unwrap()
            .iter()
            .any(|s| s["shell"]["dnd"]["enabled"] == true)
        {
            saw_dnd = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(saw_dnd, "Updated DND state pushed to relay");

    let (_, stopped) = req(
        "POST",
        format!("{}/api/v1/remote/pairing/stop", h.base),
        Some(&h.shell),
        vec![],
        Some(json!({})),
    )
    .await;
    assert_eq!(stopped["active"], false);

    drop(h);
}
