use axum::extract::{DefaultBodyLimit, Path};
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

type Invocations = Arc<Mutex<Vec<Context>>>;

struct StubWorker {
    invocations: Invocations,
}

impl WorkerExecutor for StubWorker {
    fn run(
        &self,
        _app: InstalledApp,
        action: String,
        input: Value,
        _actor: Actor,
        context: Context,
        _task: Option<String>,
        _env: Arc<dyn HostEnv>,
    ) -> BoxFuture<'static, MiniResult<Value>> {
        let inv = self.invocations.clone();
        Box::pin(async move {
            inv.lock().unwrap().push(context);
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
async fn remote_action_rejects_a_stale_or_missing_context_before_dispatch() {
    let h = start_host().await;
    let get_snapshot = || req("GET", format!("{}/api/v1/remote/state", h.base), Some(&h.shell), vec![], None);
    let send_action = |command| req("POST", format!("{}/api/v1/remote/act", h.base), Some(&h.shell), vec![], Some(command));
    let (status, first) = get_snapshot().await;
    assert_eq!(status, 200, "{first}");
    assert_eq!(first["contextBoundActions"], true);
    let command = json!({"op": "invoke_action", "action": "notes.create.v1", "input": {"text": "Remote fixture"}});
    let (status, second) = req("POST", format!("{}/api/v1/local/workspaces", h.base), Some(&h.shell), vec![], Some(json!({"name": "Second"}))).await;
    assert_eq!(status, 200, "{second}");
    let (status, switched) = req("PUT", format!("{}/api/v1/contexts/active", h.base), Some(&h.shell), vec![], Some(json!({"workspace": second["id"]}))).await;
    assert_eq!(status, 200, "{switched}");

    let (status, legacy) = send_action(command.clone()).await;
    assert_eq!(status, 409, "{legacy}");
    assert!(legacy["error"]["message"].as_str().unwrap().contains("update Remote"));

    let mut bound = command;
    bound["context"] = first["context"].clone();
    let (status, stale) = send_action(bound.clone()).await;
    assert_eq!(status, 409, "{stale}");
    assert!(stale["error"]["message"].as_str().unwrap().contains("workspace or project changed"));
    assert!(h.invocations.lock().unwrap().is_empty());

    let (status, current) = get_snapshot().await;
    assert_eq!(status, 200, "{current}");
    assert_eq!(current["context"]["workspace"], second["id"]);
    bound["context"] = current["context"].clone();
    let (status, out) = send_action(bound).await;
    assert_eq!(status, 200, "{out}");
    assert_eq!(out["output"]["ran"], "notes.create.v1");
    assert_eq!(*h.invocations.lock().unwrap(), vec![serde_json::from_value::<Context>(current["context"].clone()).unwrap()]);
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
    let (_, idle) = req("GET", format!("{}/api/v1/remote/pairing", h.base), Some(&h.shell), vec![], None).await;
    let (st, pairing) = req(
        "POST",
        format!("{}/api/v1/remote/pairing/start", h.base),
        Some(&h.shell),
        vec![],
        Some(json!({ "mode": "direct" })),
    )
    .await;
    if idle["directAddresses"].as_array().unwrap().is_empty() {
        assert_eq!(st, 400, "{pairing}");
        assert!(pairing["error"]["message"].as_str().unwrap().contains("same network"));
        return;
    }
    assert_eq!(st, 200, "{pairing}");
    assert_eq!(pairing["active"], true);
    let session_id = pairing["sessionId"].as_str().unwrap().to_string();
    let pair_code = pairing["pairCode"].as_str().unwrap().to_string();

    for invalid in [
        json!({"mode": "relay", "startLocalRelay": true}),
        json!({"mode": "relay"}),
        json!({"mode": "relay", "relayUrl": "http://127.0.0.1:7420"}),
    ] {
        let (st, _) = req("POST", format!("{}/api/v1/remote/pairing/start", h.base), Some(&h.shell), vec![], Some(invalid)).await;
        assert_eq!(st, 400);
    }
    let link = pairing["pairingUrl"].as_str().unwrap();
    let page_url = link.split_once("#pair=").unwrap().0;
    let base = page_url.strip_suffix(&format!("/remote/{session_id}")).unwrap();
    let (ui_status, ui_html) = req("GET", page_url.to_string(), None, vec![], None).await;
    assert_eq!(ui_status, 200);
    assert!(ui_html.as_str().unwrap().contains("mini-remote-bootstrap"));

    let (pair_st, paired) = req(
        "POST",
        format!("{base}/api/v1/remote/client/{session_id}/pair"),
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
        format!("{base}/api/v1/remote/client/{session_id}/command"),
        Some(&client_token),
        vec![],
        Some(json!({
            "op": "invoke_action",
            "action": "notes.create.v1",
            "context": paired["snapshot"]["context"],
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
        format!("{base}/api/v1/remote/client/{session_id}/state"),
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
    starting: Notify,
    release: Notify,
    deleted: Mutex<Vec<String>>,
}

#[tokio::test]
async fn outbound_relay_pump_pushes_snapshots_and_executes_relayed_commands() {
    // The real relay takes 8 MB when a session starts (the phone's interface files go with it) and 4 MB per snapshot
    // (`mini-portal/src/relay.rs`); axum's own 2 MB would refuse what the real one accepts.
    const START_MAX: usize = 8 * 1024 * 1024;
    const SNAPSHOT_MAX: usize = 4 * 1024 * 1024;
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
                        let id = if body["ttlMs"] == 300_000 {
                            m.starting.notify_one();
                            m.release.notified().await;
                            "rs_cancelled"
                        } else {
                            "rs_mock_1"
                        };
                        Json(json!({
                            "sessionId": id,
                            "hostSecret": "rhs_mock_secret",
                            "expiresAt": mini_contract::now_ms() + 3_600_000
                        }))
                    }
                }
            })
            .layer(DefaultBodyLimit::max(START_MAX)),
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
            })
            .layer(DefaultBodyLimit::max(SNAPSHOT_MAX)),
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
            delete({
                let mock = mock.clone();
                move |Path(id): Path<String>| {
                    let mock = mock.clone();
                    async move {
                        mock.deleted.lock().unwrap().push(id);
                        Json(json!({ "ok": true }))
                    }
                }
            }),
        );

    let h = start_host().await;
    let (_, idle) = req("GET", format!("{}/api/v1/remote/pairing", h.base), Some(&h.shell), vec![], None).await;
    let ips = idle["directAddresses"].as_array().unwrap();
    let Some(ip) = ips.first().and_then(Value::as_str) else {
        let (st, _) = req("POST", format!("{}/api/v1/remote/pairing/start", h.base), Some(&h.shell), vec![], Some(json!({"mode": "relay"}))).await;
        assert_eq!(st, 400, "no reachable team portal on this isolated runner");
        return;
    };
    let listener = tokio::net::TcpListener::bind((ip, 0)).await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    let relay_url = format!("http://{addr}");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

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

    // The original session must still deliver commands if its replacement cannot start.
    let unused = tokio::net::TcpListener::bind((ip, 0)).await.unwrap();
    let unavailable_url = format!("http://{}", unused.local_addr().unwrap());
    drop(unused);
    let (failed, _) = req(
        "POST",
        format!("{}/api/v1/remote/pairing/start", h.base),
        Some(&h.shell),
        vec![],
        Some(json!({ "mode": "relay", "relayUrl": unavailable_url })),
    ).await;
    assert_eq!(failed, 502);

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

    let pending = {
        let base = h.base.clone();
        let shell = h.shell.clone();
        tokio::spawn(async move {
            req("POST", format!("{base}/api/v1/remote/pairing/start"), Some(&shell), vec![],
                Some(json!({ "mode": "relay", "relayUrl": relay_url, "deviceTtlMinutes": 5 }))).await
        })
    };
    tokio::time::timeout(Duration::from_secs(3), mock.starting.notified()).await.unwrap();
    let (_, stopped) = req(
        "POST",
        format!("{}/api/v1/remote/pairing/stop", h.base),
        Some(&h.shell),
        vec![],
        Some(json!({})),
    )
    .await;
    assert_eq!(stopped["active"], false);
    mock.release.notify_one();
    assert_eq!(pending.await.unwrap().0, 409);
    assert_eq!(*mock.deleted.lock().unwrap(), ["rs_mock_1", "rs_cancelled"]);

    drop(h);
}
