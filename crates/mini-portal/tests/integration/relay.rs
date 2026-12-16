use crate::common;
use base64::Engine;
use mini_contract::now_ms;
use mini_portal::relay::sha256_hex;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::time::Duration;

fn b64(s: &str) -> String {
    base64::engine::general_purpose::STANDARD.encode(s.as_bytes())
}

#[test]
fn relay_session_serves_ui_pairs_mobile_streams_sse_and_relays_commands() {
    let p = common::start();
    let root_url = p.portal.as_ref().unwrap().url().to_string();
    let pair_code = "PAIR-7742";
    let pair_hash = sha256_hex(pair_code.as_bytes());
    let now = now_ms();

    // 1. Host creates a relay session with Remote UI assets + initial snapshot.
    let create_res = p
        .agent
        .post(&format!("{}/relay/sessions", p.base))
        .send_json(json!({
            "assets": {
                "index.html": {
                    "contentType": "text/html",
                    "base64": b64("<!doctype html><html><head><title>Remote</title></head><body><script src=\"assets/app.js\"></script></body></html>")
                },
                "assets/app.js": {
                    "contentType": "application/javascript",
                    "base64": b64("window.__REMOTE_LOADED = true;")
                }
            },
            "snapshot": {
                "version": 1,
                "at": now,
                "shell": { "activeAppId": "dev.mini.terminal" }
            },
            "pairCodeHash": pair_hash,
            "pairExpiresAt": now + 600_000
        }))
        .unwrap();
    assert_eq!(create_res.status(), 200);
    let created: Value = create_res.into_body().read_json().unwrap();
    let session_id = created["sessionId"].as_str().unwrap().to_string();
    let host_secret = created["hostSecret"].as_str().unwrap().to_string();

    // 2. Mobile fetches `/remote/{session}` and gets injected bootstrap meta + static assets.
    let mut html_res = p
        .agent
        .get(&format!("{root_url}/remote/{session_id}"))
        .call()
        .unwrap();
    assert_eq!(html_res.status(), 200);
    let html = html_res.body_mut().read_to_string().unwrap();
    assert!(html.contains(r#"name="mini-remote-bootstrap""#), "{html}");
    assert!(html.contains(&format!("/portal/v1/relay/sessions/{session_id}")), "{html}");

    let mut js_res = p
        .agent
        .get(&format!("{root_url}/remote/{session_id}/assets/app.js"))
        .call()
        .unwrap();
    assert_eq!(js_res.status(), 200);
    assert_eq!(
        js_res.body_mut().read_to_string().unwrap(),
        "window.__REMOTE_LOADED = true;"
    );

    // 3. Wrong code is rejected; right code pairs and returns clientToken + initial snapshot.
    let bad_pair = p
        .agent
        .post(&format!("{}/relay/sessions/{session_id}/pair", p.base))
        .send_json(json!({ "code": "WRONG-CODE", "deviceName": "iPhone" }))
        .unwrap();
    assert_eq!(bad_pair.status(), 403);

    let ok_pair = p
        .agent
        .post(&format!("{}/relay/sessions/{session_id}/pair", p.base))
        .send_json(json!({ "code": pair_code, "deviceName": "iPhone Safari" }))
        .unwrap();
    assert_eq!(ok_pair.status(), 200);
    let paired: Value = ok_pair.into_body().read_json().unwrap();
    let client_token = paired["clientToken"].as_str().unwrap().to_string();
    let device_id = paired["deviceId"].as_str().unwrap().to_string();
    assert_eq!(paired["snapshot"]["shell"]["activeAppId"], "dev.mini.terminal");

    // 4. Mobile connects to SSE `/events` and receives initial + live pushed snapshots.
    let sse_url = format!("{}/relay/sessions/{session_id}/events?token={client_token}", p.base);
    let sse_agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(5)))
        .proxy(None)
        .build()
        .into();
    let sse_resp = sse_agent.get(&sse_url).call().unwrap();
    assert_eq!(sse_resp.status(), 200);
    let mut reader = BufReader::new(sse_resp.into_body().into_reader());
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    assert_eq!(line.trim(), "event: snapshot");
    line.clear();
    reader.read_line(&mut line).unwrap();
    assert!(line.contains("dev.mini.terminal"), "{line}");

    // Host pushes a new active app (`dev.mini.agent`) and sees the paired device.
    let put_res = p
        .agent
        .put(&format!("{}/relay/sessions/{session_id}/state", p.base))
        .header("x-relay-host-secret", &host_secret)
        .send_json(json!({
            "snapshot": {
                "version": 1,
                "at": now + 100,
                "shell": { "activeAppId": "dev.mini.agent" }
            }
        }))
        .unwrap();
    assert_eq!(put_res.status(), 200);
    let put_json: Value = put_res.into_body().read_json().unwrap();
    assert_eq!(put_json["devices"].as_array().unwrap().len(), 1);
    assert_eq!(put_json["devices"][0]["id"], device_id);

    // Read blank line + next SSE event.
    let mut saw_agent = false;
    for _ in 0..6 {
        line.clear();
        reader.read_line(&mut line).unwrap();
        if line.contains("dev.mini.agent") {
            saw_agent = true;
            break;
        }
    }
    assert!(saw_agent, "SSE stream received live snapshot update");

    // 5. Command round-trip: mobile sends a command, host polls + answers it.
    let base_clone = p.base.clone();
    let sid_clone = session_id.clone();
    let secret_clone = host_secret.clone();
    let host_worker = std::thread::spawn(move || {
        let host_agent: ureq::Agent = ureq::Agent::config_builder().proxy(None).build().into();
        let poll_res = host_agent
            .get(&format!("{base_clone}/relay/sessions/{sid_clone}/host/poll?waitMs=5000"))
            .header("x-relay-host-secret", &secret_clone)
            .call()
            .unwrap();
        let poll_json: Value = poll_res.into_body().read_json().unwrap();
        let cmd = &poll_json["commands"][0];
        assert_eq!(cmd["command"]["op"], "invoke_action");
        assert_eq!(cmd["command"]["action"], "notes.create.v1");
        let cmd_id = cmd["commandId"].as_str().unwrap();
        host_agent
            .post(&format!("{base_clone}/relay/sessions/{sid_clone}/host/results"))
            .header("x-relay-host-secret", &secret_clone)
            .send_json(json!({
                "commandId": cmd_id,
                "response": { "ok": true, "status": "ok", "output": { "id": "note_42" } }
            }))
            .unwrap();
    });

    let cmd_res = p
        .agent
        .post(&format!("{}/relay/sessions/{session_id}/command", p.base))
        .header("authorization", &format!("Bearer {client_token}"))
        .send_json(json!({
            "op": "invoke_action",
            "action": "notes.create.v1",
            "input": { "text": "Hello from mobile relay" }
        }))
        .unwrap();
    assert_eq!(cmd_res.status(), 200);
    let cmd_json: Value = cmd_res.into_body().read_json().unwrap();
    assert_eq!(cmd_json["ok"], true);
    assert_eq!(cmd_json["output"]["id"], "note_42");
    host_worker.join().unwrap();

    // 6. Revoking the mobile device immediately invalidates its token.
    let rev_res = p
        .agent
        .delete(&format!("{}/relay/sessions/{session_id}/devices/{device_id}", p.base))
        .header("x-relay-host-secret", &host_secret)
        .call()
        .unwrap();
    assert_eq!(rev_res.status(), 200);

    let after_revoke = p
        .agent
        .get(&format!("{}/relay/sessions/{session_id}/state", p.base))
        .header("authorization", &format!("Bearer {client_token}"))
        .call()
        .unwrap();
    assert_eq!(after_revoke.status(), 401);
}
