//! Full end-to-end integration test of Mini Remote over a real `mini-portal` Relay Server
//! connected to a real `mini-host` with the real QuickJS worker runtime (`mini-runtime`).

use mini_host::HostBuilder;
use mini_portal::{serve as serve_portal, PortalConfig};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::sync::Arc;
use std::time::Duration;

async fn http_call(
    method: &'static str,
    url: String,
    bearer: Option<String>,
    extra: Vec<(&'static str, String)>,
    body: Option<Value>,
) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .proxy(None)
            .timeout_global(Some(Duration::from_secs(20)))
            .build()
            .into();
        let auth = bearer.map(|t| format!("Bearer {t}"));
        let mut resp = match method {
            "GET" => {
                let mut b = a.get(&url);
                if let Some(ref auth) = auth {
                    b = b.header("Authorization", auth);
                }
                for (k, v) in &extra {
                    b = b.header(*k, v);
                }
                b.call().unwrap()
            }
            "DELETE" => {
                let mut b = a.delete(&url);
                if let Some(ref auth) = auth {
                    b = b.header("Authorization", auth);
                }
                for (k, v) in &extra {
                    b = b.header(*k, v);
                }
                b.call().unwrap()
            }
            "PUT" => {
                let mut b = a.put(&url).header("Content-Type", "application/json");
                if let Some(ref auth) = auth {
                    b = b.header("Authorization", auth);
                }
                for (k, v) in &extra {
                    b = b.header(*k, v);
                }
                b.send(serde_json::to_vec(&body.unwrap_or_else(|| json!({}))).unwrap())
                    .unwrap()
            }
            _ => {
                let mut b = a.post(&url).header("Content-Type", "application/json");
                if let Some(ref auth) = auth {
                    b = b.header("Authorization", auth);
                }
                for (k, v) in &extra {
                    b = b.header(*k, v);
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

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn real_host_and_real_portal_relay_end_to_end() {
    let dir = tempfile::tempdir().unwrap();

    // Start real `mini-host` with QuickJS worker runtime + default capabilities.
    let host = HostBuilder::new(dir.path().join("host"))
        .memory_keystore()
        .write_runtime_file(false)
        .dev(true)
        .port(0)
        .capabilities(mini_host::default_capabilities())
        .worker(Arc::new(mini_runtime::QuickJsExecutor::default()))
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let host_url = host.url();
    let shell_tok = host.shell_token.clone();
    let cli_tok = host.cli_token.clone();

    // Bind the test portal to a phone-facing interface selected by the actual host.
    let (_, idle) = http_call("GET", format!("{host_url}/api/v1/remote/pairing"), Some(shell_tok.clone()), vec![], None).await;
    let ips = idle["directAddresses"].as_array().unwrap();
    let Some(ip) = ips.first().and_then(Value::as_str) else {
        let (st, _) = http_call("POST", format!("{host_url}/api/v1/remote/pairing/start"), Some(shell_tok.clone()), vec![],
            Some(json!({"mode": "relay", "relayUrl": "http://127.0.0.1:7420"}))).await;
        assert_eq!(st, 400, "a phone cannot use the local-only portal on this runner");
        return;
    };
    let portal = serve_portal(PortalConfig {
        data_dir: dir.path().join("portal"),
        listen: format!("{ip}:0").parse().unwrap(),
        public_url: None,
        seed_demo: false,
        closed: Some(false),
        seed_packages: vec![],
        federation: None,
        federation_insecure_local: None,
        shared_bots: None,
    })
    .await
    .unwrap();
    let portal_url = portal.url().to_string();

    // Install bundled Notes + Remote apps so QuickJS executes real worker actions and serves real UI assets!
    for pkg in ["dev.mini.notes", "dev.mini.remote"] {
        let (st, inst) = http_call(
            "POST",
            format!("{host_url}/api/v1/apps/install"),
            Some(shell_tok.clone()),
            vec![],
            Some(json!({
                "source": { "kind": "catalog", "from": "local", "packageId": pkg },
                "trustFirstParty": true
            })),
        )
        .await;
        assert_eq!(st, 200, "install {pkg}: {inst}");
    }

    // Verify `dev.mini.remote` app token authorization vs non-remote app token isolation:
    let (_, rem_tok_res) = http_call(
        "POST",
        format!("{host_url}/api/v1/apps/dev.mini.remote/token"),
        Some(shell_tok.clone()),
        vec![],
        Some(json!({})),
    )
    .await;
    let remote_app_tok = rem_tok_res["token"].as_str().unwrap().to_string();

    let (_, notes_tok_res) = http_call(
        "POST",
        format!("{host_url}/api/v1/apps/dev.mini.notes/token"),
        Some(shell_tok.clone()),
        vec![],
        Some(json!({})),
    )
    .await;
    let notes_app_tok = notes_tok_res["token"].as_str().unwrap().to_string();

    let (ok_st, rem_state) = http_call(
        "GET",
        format!("{host_url}/api/v1/remote/state"),
        Some(remote_app_tok.clone()),
        vec![],
        None,
    )
    .await;
    assert_eq!(ok_st, 200, "{rem_state}");
    assert_eq!(rem_state["version"], 1);

    let (forbid_st, _) = http_call(
        "GET",
        format!("{host_url}/api/v1/remote/state"),
        Some(notes_app_tok),
        vec![],
        None,
    )
    .await;
    assert_eq!(forbid_st, 403, "Non-remote app tokens must not access remote state");

    // Verify `dev.mini.remote`'s real QuickJS worker actions (`remote.pin.v1`, `remote.status.v1`, `remote.widget.status.v1`):
    let (pin_st, pin_out) = http_call(
        "POST",
        format!("{host_url}/api/v1/actions/invoke"),
        Some(shell_tok.clone()),
        vec![],
        Some(json!({
            "action": "remote.pin.v1",
            "input": { "appId": "dev.mini.notes", "actionId": "notes.create.v1", "pinned": true },
            "waitMs": 5000
        })),
    )
    .await;
    assert_eq!(pin_st, 200, "{pin_out}");
    assert_eq!(pin_out["status"], "ok", "{pin_out}");

    let (st_code, status_out) = http_call(
        "POST",
        format!("{host_url}/api/v1/actions/invoke"),
        Some(shell_tok.clone()),
        vec![],
        Some(json!({ "action": "remote.status.v1", "input": {}, "waitMs": 5000 })),
    )
    .await;
    assert_eq!(st_code, 200, "{status_out}");
    assert_eq!(status_out["status"], "ok", "{status_out}");
    assert!(status_out["output"]["text"].as_str().unwrap().chars().count() <= 24);

    let (wid_code, wid_out) = http_call(
        "POST",
        format!("{host_url}/api/v1/actions/invoke"),
        Some(shell_tok.clone()),
        vec![],
        Some(json!({ "action": "remote.widget.status.v1", "input": {}, "waitMs": 5000 })),
    )
    .await;
    assert_eq!(wid_code, 200, "{wid_out}");
    assert_eq!(wid_out["status"], "ok", "{wid_out}");
    assert!(wid_out["output"]["kind"].is_string(), "{wid_out}");

    // 3. Desktop starts Relay Pairing pointed at `portal_url`.
    let (st, pairing) = http_call(
        "POST",
        format!("{host_url}/api/v1/remote/pairing/start"),
        Some(shell_tok.clone()),
        vec![],
        Some(json!({ "mode": "relay", "relayUrl": portal_url })),
    )
    .await;
    assert_eq!(st, 200, "{pairing}");
    assert_eq!(pairing["active"], true);
    assert_eq!(pairing["relayConnected"], true);

    let pairing_link = pairing["pairingUrl"].as_str().unwrap().to_string();
    let (page_url, frag) = pairing_link.split_once("#pair=").expect("pairing link has #pair= code");
    let pair_code = frag.to_string();
    let session_id = pairing["sessionId"].as_str().unwrap().to_string();

    // 4. Mobile browser opens `page_url` on the Portal Relay and gets real Vite-built Remote UI + bootstrap meta + JS bundle.
    let (ui_st, ui_body) = http_call("GET", page_url.to_string(), None, vec![], None).await;
    assert_eq!(ui_st, 200);
    let html = ui_body.as_str().unwrap().to_string();
    assert!(html.contains("mini-remote-bootstrap"), "{html}");
    assert!(html.contains("./assets/index-"), "Expected real Vite bundle in index.html: {html}");
    // The page's first script is the small first-paint boot script; the bundle is the `assets/index-` module after it.
    let js_rel = html
        .split("src=\"./")
        .skip(1)
        .filter_map(|s| s.split('"').next())
        .find(|src| src.starts_with("assets/index-"))
        .expect("Vite script src");
    // The entry may be a few lines that import the page's shared pieces, so the bundle is the entry and every piece the page preloads.
    let pieces = html
        .split("rel=\"modulepreload\" crossorigin href=\"./")
        .skip(1)
        .filter_map(|s| s.split('"').next());
    let mut js_len = 0;
    for rel in std::iter::once(js_rel).chain(pieces) {
        let (js_st, js_body) = http_call(
            "GET",
            format!("{portal_url}/remote/{session_id}/{rel}"),
            None,
            vec![("Origin", "http://192.168.1.42:7420".into())],
            None,
        )
        .await;
        assert_eq!(js_st, 200, "{rel}");
        js_len += js_body.as_str().unwrap_or_default().len();
    }
    assert!(js_len > 10_000, "Expected non-trivial Vite JS bundle");

    // 5. Mobile exchanges `#pair=` code against the Portal Relay.
    let relay_api = format!("{portal_url}/portal/v1/relay/sessions/{session_id}");
    let (pair_st, paired) = http_call(
        "POST",
        format!("{relay_api}/pair"),
        None,
        vec![],
        Some(json!({ "code": pair_code, "deviceName": "Mobile Safari" })),
    )
    .await;
    assert_eq!(pair_st, 200, "{paired}");
    let client_token = paired["clientToken"].as_str().unwrap().to_string();
    let device_id = paired["deviceId"].as_str().unwrap().to_string();

    // 6. Mobile opens SSE stream on Portal Relay, then Desktop switches focused app -> Mobile receives live update!
    let sse_url = format!("{relay_api}/events?token={client_token}");
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
    let sse_handle = std::thread::spawn(move || {
        let a: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(8)))
            .proxy(None)
            .build()
            .into();
        let resp = a.get(&sse_url).call().unwrap();
        ready_tx.send(()).unwrap();
        let mut reader = BufReader::new(resp.into_body().into_reader());
        let mut line = String::new();
        for _ in 0..20 {
            line.clear();
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                break;
            }
            if line.contains("Project Roadmap") {
                return true;
            }
        }
        false
    });

    ready_rx.await.expect("mobile event stream connected");
    let (put_st, _) = http_call(
        "PUT",
        format!("{host_url}/api/v1/remote/shell-state"),
        Some(shell_tok.clone()),
        vec![],
        Some(json!({
            "activeAppId": "dev.mini.notes",
            "focusedItemId": "p_notes",
            "openViews": [
                { "id": "p_notes", "appId": "dev.mini.notes", "viewId": "main", "slot": "pane", "title": "Project Roadmap", "focused": true }
            ],
            "activities": [],
            "statusItems": [],
            "presenting": false
        })),
    )
    .await;
    assert_eq!(put_st, 200);
    assert!(sse_handle.join().unwrap(), "Mobile SSE received live desktop focus update over Relay");

    // 7. Mobile invokes `notes.create.v1` over the Relay -> executes in QuickJS on Desktop -> returns created note ID!
    let (cmd_st, cmd_out) = http_call(
        "POST",
        format!("{relay_api}/command"),
        Some(client_token.clone()),
        vec![],
        Some(json!({
            "op": "invoke_action",
            "action": "notes.create.v1",
            // An action names the workspace and project it was chosen in, as Remote's state reported them.
            "context": rem_state["context"].clone(),
            "input": { "text": "Ship Mini Remote\nWorks over relay!" }
        })),
    )
    .await;
    assert_eq!(cmd_st, 200, "{cmd_out}");
    assert_eq!(cmd_out["ok"], true, "{cmd_out}");
    let note_id = cmd_out["output"]["id"].as_str().expect("QuickJS Notes worker created note");
    assert!(!note_id.is_empty());

    // 8. External agent raises an approval request -> Mobile approves it over the Relay!
    let (_, pending_inv) = http_call(
        "POST",
        format!("{host_url}/api/v1/actions/invoke"),
        Some(cli_tok),
        vec![("x-mini-as-agent", "ClaudeCode".into())],
        Some(json!({
            "action": "notes.create.v1",
            "input": { "text": "Agent note needing approval" },
            "waitMs": 50
        })),
    )
    .await;
    assert_eq!(pending_inv["status"], "pending", "{pending_inv}");
    let req_id = pending_inv["request"].as_str().unwrap().to_string();

    let (dec_st, dec_out) = http_call(
        "POST",
        format!("{relay_api}/command"),
        Some(client_token.clone()),
        vec![],
        Some(json!({
            "op": "decide_request",
            "requestId": req_id,
            "decision": "allow_once"
        })),
    )
    .await;
    assert_eq!(dec_st, 200, "{dec_out}");
    assert_eq!(dec_out["ok"], true);

    // 9. Desktop revokes the mobile device -> SSE immediately emits `event: revoked` and Relay denies further commands.
    let revoke_sse_url = format!("{relay_api}/events?token={client_token}");
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
    let revoke_sse = std::thread::spawn(move || {
        let a: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(8)))
            .proxy(None)
            .build()
            .into();
        let resp = a.get(&revoke_sse_url).call().unwrap();
        ready_tx.send(()).unwrap();
        let mut reader = BufReader::new(resp.into_body().into_reader());
        let mut line = String::new();
        for _ in 0..30 {
            line.clear();
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                break;
            }
            if line.contains("event: revoked") {
                return true;
            }
        }
        false
    });
    ready_rx.await.expect("mobile event stream connected");

    let (rev_st, _) = http_call(
        "DELETE",
        format!("{host_url}/api/v1/remote/pairing/devices/{device_id}"),
        Some(shell_tok),
        vec![],
        None,
    )
    .await;
    assert_eq!(rev_st, 200);
    assert!(revoke_sse.join().unwrap(), "Mobile SSE received instant `event: revoked` frame");

    let (denied_st, _) = http_call(
        "POST",
        format!("{relay_api}/command"),
        Some(client_token),
        vec![],
        Some(json!({ "op": "set_dnd", "enabled": true })),
    )
    .await;
    assert_eq!(denied_st, 401);

    portal.shutdown().await;
    drop(host);
}
