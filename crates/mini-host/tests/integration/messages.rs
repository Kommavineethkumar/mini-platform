//! `/api/v1/messages/…` (docs/design/collaboration-framework.md): forwarded to the portal as the person, only for the shell and
//! apps that hold `collab.messages`.

use axum::body::Bytes;
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;

fn package(dir: &Path, id: &str, capabilities: Value) -> std::path::PathBuf {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": id, "version": "0.1.0",
        "publisher": {"id": "acme", "name": "Acme"},
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": capabilities
    });
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", opts).unwrap();
    zip.write_all(manifest.to_string().as_bytes()).unwrap();
    zip.start_file("ui/index.html", opts).unwrap();
    zip.write_all(b"<p>chat</p>").unwrap();
    zip.finish().unwrap();
    out
}

const ONE_ORG: &str = r#"[{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_1", "name": "Eng", "role": "member", "projects": []}]}]"#;

/// Signs anyone in, is in `orgs` (JSON), and echoes what reaches its messaging routes.
async fn echo_portal(orgs: &'static str) -> String {
    let me = move || async move {
        Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "orgs": serde_json::from_str::<Value>(orgs).unwrap()}))
    };
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|| async { Json(json!({"token": "ptok", "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(me))
        .fallback(|method: Method, uri: Uri, headers: HeaderMap, body: Bytes| async move {
            let path = uri.path_and_query().map(|p| p.to_string()).unwrap_or_default();
            if !path.contains("/conversations") && !path.contains("/mailbox") {
                return StatusCode::NOT_FOUND.into_response();
            }
            let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
            let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
            Json(json!({"method": method.as_str(), "path": path, "auth": auth, "body": body})).into_response()
        });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), token.to_string());
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body.unwrap_or(json!({})).to_string()).unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body.unwrap_or(json!({})).to_string()).unwrap(),
        };
        let st = r.status().as_u16();
        let text = r.body_mut().read_to_string().unwrap_or_default();
        (st, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn messages_need_the_collab_messages_grant_and_reach_the_portal_as_the_person() {
    let dir = tempfile::tempdir().unwrap();
    let portal_url = echo_portal(ONE_ORG).await;
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let base = host.url();
    let sh = host.shell_token.clone();
    let u = |p: &str| format!("{base}/api/v1{p}");

    // Not connected yet: answered like an unreachable portal, so a client keeps its queue.
    let (st, r) = call("GET", u("/messages/conversations"), &sh, None).await;
    assert_eq!((st, r["error"]["code"].as_str()), (502, Some("upstream_error")), "{r}");

    let (st, r) = call("POST", u("/accounts"), &sh, Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "x"}))).await;
    assert_eq!(st, 200, "{r}");
    let account = r["id"].as_str().unwrap().to_string();

    // Three apps: one allowed, one that asked and was refused, one that never asked.
    let declares = json!([{"id": "collab.messages", "reason": "Team chat"}]);
    let mut tokens = Vec::new();
    for (id, caps, grants) in [
        ("dev.acme.chat", declares.clone(), json!(["collab.messages"])),
        ("dev.acme.asked", declares, json!([])),
        ("dev.acme.plain", json!([{"id": "storage.kv"}]), json!([])),
    ] {
        let file = package(dir.path(), id, caps);
        let (st, r) = call("POST", u("/apps/install"), &sh, Some(json!({"source": {"kind": "file", "path": file}, "scope": {"kind": "user"}}))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = call("POST", u("/apps/install/confirm"), &sh, Some(json!({"reviewId": r["review"]["id"], "grants": grants}))).await;
            assert_eq!(st, 200, "{r}");
        } else {
            assert_eq!(id, "dev.acme.plain", "collab.messages is never granted without a review");
        }
        let (st, t) = call("POST", u(&format!("/apps/{id}/token")), &sh, Some(json!({"instance": "i1"}))).await;
        assert_eq!(st, 200, "{t}");
        tokens.push(t["token"].as_str().unwrap().to_string());
    }
    let (chat, asked, plain) = (&tokens[0], &tokens[1], &tokens[2]);

    // A third-party app reaches only the org of the context it runs in: none while Mini is in a local workspace.
    let (st, r) = call("GET", u("/messages/conversations"), chat, None).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");
    let (st, r) = call("PUT", u("/contexts/active"), &sh, Some(json!({"account": account, "org": "org_1", "workspace": format!("{account}/ws_1")}))).await;
    assert_eq!(st, 200, "{r}");

    // Denied before the portal is asked.
    let (st, r) = call("GET", u("/messages/conversations"), asked, None).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_granted")), "{r}");
    let (st, r) = call("POST", u("/messages/conversations/cnv_1/messages"), plain, Some(json!({"body": "hi"}))).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_declared")), "{r}");
    let (st, _) = call("GET", u("/messages/mailbox"), "nope", None).await;
    assert_eq!(st, 401);

    // Allowed: forwarded with the person's portal token; only the known query keys go on.
    let (st, v) = call("GET", u("/messages/conversations?kind=mail&evil=1"), chat, None).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!((v["method"].as_str(), v["path"].as_str(), v["auth"].as_str()), (Some("GET"), Some("/portal/v1/orgs/org_1/conversations?kind=mail"), Some("Bearer ptok")));
    // An app's message names the app as its writer by the host's word: a `via` it makes up (or none) is replaced.
    let send = json!({"body": "hello", "clientId": "c_1", "from": "bot:u1/triage", "via": "Ada herself", "viaApp": "dev.mini.capital"});
    let (st, v) = call("POST", u("/messages/conversations/cnv_1/messages?org=org_1"), chat, Some(send.clone())).await;
    assert_eq!((st, v["path"].as_str()), (200, Some("/portal/v1/orgs/org_1/conversations/cnv_1/messages")), "{v}");
    assert_eq!(v["body"], json!({"body": "hello", "clientId": "c_1", "from": "bot:u1/triage", "via": "dev.acme.chat"}), "{v}");
    let (_, v) = call("POST", u("/messages/conversations/cnv_1/messages?org=org_1"), chat, Some(json!({"body": "no via"}))).await;
    assert_eq!(v["body"]["via"], "dev.acme.chat", "{v}");
    let (_, v) = call("GET", u("/messages/conversations/cnv_1/messages?since=4&limit=2&org=org_1"), chat, None).await;
    assert_eq!(v["path"], "/portal/v1/orgs/org_1/conversations/cnv_1/messages?since=4&limit=2");
    let receipt = "/messages/conversations/cnv_1/messages/receipts/canvas-draft-attempt-1";
    let (st, v) = call("GET", u(&format!("{receipt}?account={account}&org=org_1&body=unused")), chat, None).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["path"], "/portal/v1/orgs/org_1/conversations/cnv_1/messages/receipts/canvas-draft-attempt-1");
    assert_eq!(v["method"], "GET");
    assert_eq!(v["auth"], "Bearer ptok");
    assert!(v["body"].is_null());
    assert_eq!(call("GET", u(receipt), asked, None).await.0, 403);
    assert_eq!(call("POST", u(receipt), chat, Some(json!({"body":"must not be forwarded"}))).await.0, 405);
    assert_eq!(call("GET", u("/messages/conversations/cnv_1/messages/receipts/a%2Fb"), chat, None).await.0, 400);

    // Only an id the portal could have made goes on, so it is always one path segment of the conversation.
    for bad in ["..x", "cnv%2F..%2Fx", "cnv.1", "cnv%201"] {
        for path in [format!("/messages/conversations/{bad}"), format!("/messages/conversations/{bad}/messages")] {
            let (st, r) = call("GET", u(&path), chat, None).await;
            assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{path}: {r}");
        }
    }
    // What an app marks as read is read in the shell's inbox too, so the shell is told to count again.
    let mut events = host.background().events();
    let (_, v) = call("POST", u("/messages/conversations/cnv_1/read"), chat, Some(json!({"seq": 3}))).await;
    assert_eq!((v["path"].as_str(), v["body"]["seq"].as_i64()), (Some("/portal/v1/orgs/org_1/conversations/cnv_1/read"), Some(3)));
    let told = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let ev = events.recv().await.unwrap();
            if ev.kind == "inbox.read" {
                break ev;
            }
        }
    }).await.expect("the shell's inbox hears that a conversation was read");
    assert_eq!(told.payload["account"], json!(account));
    let change = json!({"add": ["user:u2"], "remove": ["bot:u1/triage"]});
    let (st, v) = call("POST", u("/messages/conversations/cnv_1/members"), chat, Some(change.clone())).await;
    assert_eq!((st, v["path"].as_str(), v["body"].clone()), (200, Some("/portal/v1/orgs/org_1/conversations/cnv_1/members"), change));
    let (st, r) = call("POST", u("/messages/conversations/cnv_1/members"), plain, Some(json!({"add": []}))).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_declared")), "{r}");
    let (_, v) = call("GET", u("/messages/mailbox?as=bot%3Au1%2Ftriage"), chat, None).await;
    assert_eq!(v["path"], "/portal/v1/orgs/org_1/mailbox?as=bot%3Au1%2Ftriage");
    // An org the person is not connected to reads as offline, too.
    let (st, _) = call("GET", u("/messages/conversations?org=org_9"), chat, None).await;
    assert_eq!(st, 502);

    // The shell needs no grant, and the person's own message goes as they wrote it.
    let (st, v) = call("GET", u("/messages/conversations/cnv_1"), &sh, None).await;
    assert_eq!((st, v["path"].as_str()), (200, Some("/portal/v1/orgs/org_1/conversations/cnv_1")));
    let mine = json!({"body": "from me", "clientId": "c_2"});
    let (st, v) = call("POST", u("/messages/conversations/cnv_1/messages?org=org_1"), &sh, Some(mine.clone())).await;
    assert_eq!((st, v["body"].clone()), (200, mine));
    host.shutdown.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_first_party_apps_reach_messages_of_an_org_other_than_the_one_they_are_open_in() {
    const TWO_ORGS: &str = r#"[{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_1", "name": "Eng", "role": "member", "projects": []}]},
        {"id": "org_2", "name": "Beta", "role": "member", "workspaces": [{"id": "ws_2", "name": "Ops", "role": "member", "projects": []}]}]"#;
    let dir = tempfile::tempdir().unwrap();
    let portal_url = echo_portal(TWO_ORGS).await;
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let base = host.url();
    let sh = host.shell_token.clone();
    let u = |p: &str| format!("{base}/api/v1{p}");
    let (st, r) = call("POST", u("/accounts"), &sh, Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "x"}))).await;
    assert_eq!(st, 200, "{r}");
    let account = r["id"].as_str().unwrap().to_string();
    let (st, r) = call("PUT", u("/contexts/active"), &sh, Some(json!({"account": account, "org": "org_1", "workspace": format!("{account}/ws_1")}))).await;
    assert_eq!(st, 200, "{r}");
    // a third-party app with the grant, and the bundled Portal (which shows any org the person is in)
    let mut tokens = Vec::new();
    for source in [json!({"kind": "file", "path": package(dir.path(), "dev.acme.chat", json!([{"id": "collab.messages", "reason": "Team chat"}]))}), json!({"kind": "catalog", "from": "local", "packageId": "dev.mini.portal"})] {
        let (st, r) = call("POST", u("/apps/install"), &sh, Some(json!({"source": source.clone(), "scope": {"kind": "user"}}))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
            let (st, r) = call("POST", u("/apps/install/confirm"), &sh, Some(json!({"reviewId": r["review"]["id"], "grants": grants}))).await;
            assert_eq!(st, 200, "{r}");
        }
        let id = if source["kind"] == "file" { "dev.acme.chat" } else { "dev.mini.portal" };
        let (st, t) = call("POST", u(&format!("/apps/{id}/token")), &sh, Some(json!({"instance": "i1"}))).await;
        assert_eq!(st, 200, "{t}");
        tokens.push(t["token"].as_str().unwrap().to_string());
    }
    let (chat, portal) = (&tokens[0], &tokens[1]);
    // the org it is open in: allowed
    let (st, v) = call("GET", u(&format!("/messages/conversations?account={account}&org=org_1")), chat, None).await;
    assert_eq!((st, v["path"].as_str()), (200, Some("/portal/v1/orgs/org_1/conversations")), "{v}");
    // another org of the person: refused before the portal is asked, for reading and for sending
    let (st, r) = call("GET", u(&format!("/messages/conversations?account={account}&org=org_2")), chat, None).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");
    let (st, r) = call("POST", u("/messages/conversations/cnv_1/messages?org=org_2"), chat, Some(json!({"body": "hi"}))).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("forbidden")), "{r}");
    let receipt = "/messages/conversations/cnv_1/messages/receipts/canvas-attempt?org=org_2";
    assert_eq!(call("GET", u(receipt), chat, None).await.0, 403);
    let (st, v) = call("GET", u(receipt), portal, None).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["path"], "/portal/v1/orgs/org_2/conversations/cnv_1/messages/receipts/canvas-attempt");
    // Portal and the person reach either
    for token in [portal, &sh] {
        let (st, v) = call("GET", u(&format!("/messages/conversations?account={account}&org=org_2")), token, None).await;
        assert_eq!((st, v["path"].as_str()), (200, Some("/portal/v1/orgs/org_2/conversations")), "{v}");
    }
    host.shutdown.shutdown();
}
