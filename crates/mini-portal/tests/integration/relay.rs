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

/// The page a desktop brings has an origin of its own, so the browser sends `Origin: null` for all it loads and asks.
#[test]
fn the_phone_page_has_an_origin_of_its_own_and_still_reaches_its_session() {
    let p = common::start();
    let root = p.portal.as_ref().unwrap().url().to_string();
    let host = root.split_once("://").unwrap().1.to_string();
    let file = |content_type: &str, text: &str| json!({ "contentType": content_type, "base64": b64(text) });
    let created: Value = p
        .agent
        .post(&format!("{}/relay/sessions", p.base))
        .send_json(json!({
            "assets": {
                "index.html": file("text/html", "<!doctype html><html><head><title>Remote</title></head><body></body></html>"),
                "assets/app.js": file("application/javascript", "1;"),
                "assets/app.css": file("text/css", "a{}"),
                "icon.svg": file("image/svg+xml", "<svg xmlns='http://www.w3.org/2000/svg'/>"),
                "more/page.html": file("text/html", "<p>Another page</p>"),
                "assets/named.js": file("text/html", "2;"),
                "plain": file("text/html", "<p>No ending</p>"),
            },
            "snapshot": { "version": 1, "shell": {} },
            "pairCodeHash": sha256_hex(b"PAIR-1"),
            "pairExpiresAt": now_ms() + 600_000
        }))
        .unwrap()
        .into_body()
        .read_json()
        .unwrap();
    let sid = created["sessionId"].as_str().unwrap().to_string();
    let get = |url: String| p.agent.get(&url).header("origin", "null").call().unwrap();
    let head = |r: &ureq::http::Response<ureq::Body>, name: &str| r.headers().get(name).map(|v| v.to_str().unwrap().to_string()).unwrap_or_default();

    for path in ["", "/", "/index.html"] {
        let mut page = get(format!("{root}/remote/{sid}{path}"));
        let policy = head(&page, "content-security-policy");
        let sandbox: Vec<&str> = policy.split(';').next().unwrap().split_whitespace().collect();
        assert_eq!(sandbox[0], "sandbox", "{policy}");
        assert!(sandbox.contains(&"allow-scripts") && sandbox.contains(&"allow-forms") && sandbox.contains(&"allow-modals"), "{policy}");
        assert!(!policy.contains("allow-same-origin"), "{policy}");
        assert!(policy.contains(&format!("connect-src 'self' http://{host}")), "{policy}");
        assert_eq!(head(&page, "x-content-type-options"), "nosniff");
        let html = page.body_mut().read_to_string().unwrap();
        // Before any script of the page itself, so that an older desktop's page keeps its pairing over a reload too.
        assert!(html.find("miniRemoteKept").unwrap() < html.find("<title>").unwrap(), "{html}");
    }

    // Each file goes by its name, whatever type came with it, and none but the page itself opens as a page.
    for (path, kind) in [
        ("assets/app.js", "text/javascript"),
        ("assets/named.js", "text/javascript"),
        ("assets/app.css", "text/css"),
        ("icon.svg", "image/svg+xml"),
        ("more/page.html", "application/octet-stream"),
        ("plain", "application/octet-stream"),
    ] {
        let r = get(format!("{root}/remote/{sid}/{path}"));
        assert_eq!(r.status(), 200, "{path}");
        assert!(head(&r, "content-type").starts_with(kind), "{path}: {}", head(&r, "content-type"));
        assert_eq!(head(&r, "x-content-type-options"), "nosniff", "{path}");
        assert!(head(&r, "content-security-policy").starts_with("sandbox;"), "{path}");
        // A module script and a font load only where the answer names the asking origin.
        assert_eq!(head(&r, "access-control-allow-origin"), "null", "{path}");
    }

    // Pairing, state, the live stream and commands answer that origin, and the browser may send the phone's token.
    let api = format!("{}/relay/sessions/{sid}", p.base);
    for (path, method) in [("pair", "POST"), ("command", "POST"), ("state", "GET"), ("command/c1", "DELETE")] {
        let ask = ureq::http::Request::builder()
            .method("OPTIONS")
            .uri(format!("{api}/{path}"))
            .header("origin", "null")
            .header("access-control-request-method", method)
            .header("access-control-request-headers", "authorization,content-type")
            .body(())
            .unwrap();
        let r = p.agent.run(ask).unwrap();
        assert_eq!(head(&r, "access-control-allow-origin"), "null", "{path}");
        assert!(head(&r, "access-control-allow-methods").contains(method), "{path}");
        assert!(head(&r, "access-control-allow-headers").contains("authorization"), "{path}");
    }
    let mut paired = p.agent.post(&format!("{api}/pair")).header("origin", "null").send_json(json!({ "code": "PAIR-1" })).unwrap();
    assert_eq!(head(&paired, "access-control-allow-origin"), "null");
    let token = paired.body_mut().read_json::<Value>().unwrap()["clientToken"].as_str().unwrap().to_string();
    let live = get(format!("{api}/events?token={token}"));
    assert_eq!((live.status().as_u16(), head(&live, "access-control-allow-origin").as_str()), (200, "null"));
    // The portal's other routes do not answer it.
    let other = get(format!("{}/meta", p.base));
    assert_eq!(head(&other, "access-control-allow-origin"), "");
}
