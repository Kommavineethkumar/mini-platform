//! Portal client against a small fake portal (axum) speaking PORTAL_API.md.

use axum::body::Bytes;
use axum::extract::Path as AxPath;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::StreamExt;
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn pkg_bytes(dir: &Path, id: &str) -> Vec<u8> {
    pkg_bytes_with(dir, id, json!([{"id": "storage.kv"}, {"id": "net.fetch", "hosts": ["acme.test"]}]))
}

fn pkg_bytes_with(dir: &Path, id: &str, capabilities: Value) -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": id, "version": "0.1.0",
        "publisher": {"id": "acme", "name": "Acme"},
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": capabilities
    });
    let out: PathBuf = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", opts).unwrap();
    zip.write_all(manifest.to_string().as_bytes()).unwrap();
    zip.start_file("ui/index.html", opts).unwrap();
    zip.write_all(b"<p>req</p>").unwrap();
    zip.finish().unwrap();
    std::fs::read(out).unwrap()
}

fn authed(h: &HeaderMap) -> bool {
    h.get("authorization").and_then(|v| v.to_str().ok()) == Some("Bearer ptok")
}

#[derive(Default)]
struct Seen {
    published: Option<String>,
    catalog_query: Option<String>,
}

async fn fake_portal(pkg: Vec<u8>, seen: Arc<Mutex<Seen>>) -> (String, tokio::sync::oneshot::Sender<()>) {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "owner", "workspaces": [
            {"id": "ws_e", "name": "Engineering", "role": "admin", "projects": [{"id": "prj_1", "name": "Mini 1.4", "role": "manager"}]}
        ]}]
    });
    let s1 = seen.clone();
    let s2 = seen.clone();
    let app = Router::new()
        .route("/portal/v1/auth/login", post(|Json(b): Json<Value>| async move {
            if b["password"] == "right" {
                Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})).into_response()
            } else {
                (StatusCode::UNAUTHORIZED, Json(json!({"error": {"code": "unauthenticated", "message": "Wrong email or password."}}))).into_response()
            }
        }))
        .route("/portal/v1/auth/register", post(|Json(b): Json<Value>| async move {
            assert!(b.get("inviteToken").is_none());
            Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": b["name"]}}))
        }))
        .route("/portal/v1/auth/logout", post(|| async { Json(json!({})) }))
        .route("/portal/v1/me", get(move |h: HeaderMap| { let me = me.clone(); async move {
            if authed(&h) { Json(me).into_response() } else { StatusCode::UNAUTHORIZED.into_response() }
        }}))
        .route("/portal/v1/catalog", get(move |h: HeaderMap, uri: axum::http::Uri| async move {
            assert!(authed(&h));
            s1.lock().unwrap().catalog_query = uri.query().map(String::from);
            Json(json!([{"packageId": "dev.acme.board", "version": "0.1.0", "name": "Team board", "description": "Board",
                "category": "productivity", "scope": {"kind": "org", "id": "org_1"}, "availability": "required",
                "manifest": {"id": "dev.acme.board", "name": "Team board", "version": "0.1.0"}}]))
        }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|AxPath(org): AxPath<String>| async move {
            assert_eq!(org, "org_1");
            Json(json!({"items": [{"packageId": "dev.acme.board", "required": true}, {"packageId": "dev.acme.extra", "required": false}]}))
        }))
        .route("/portal/v1/packages/{id}", get(|| async { Json(json!({"latestVersion": "0.1.0"})) }))
        .route("/portal/v1/packages/{id}/versions/{v}/download", get(move |h: HeaderMap| { let pkg = pkg.clone(); async move {
            assert!(authed(&h));
            ([("content-type", "application/zip")], pkg).into_response()
        }}))
        .route("/portal/v1/packages", post(move |h: HeaderMap, body: Bytes| async move {
            let ct = h.get("content-type").unwrap().to_str().unwrap().to_string();
            assert!(ct.starts_with("multipart/form-data; boundary="));
            let text = String::from_utf8_lossy(&body).to_string();
            assert!(text.contains("name=\"scopeKind\"\r\n\r\nworkspace"));
            assert!(text.contains("filename=\"dev.acme.board-0.1.0.minipkg\""));
            s2.lock().unwrap().published = Some(ct);
            Json(json!({"listing": {"id": "lst_1", "status": "pending"}}))
        }))
        .route("/portal/v1/echo/{*rest}", get(|h: HeaderMap, uri: axum::http::Uri| async move {
            Json(json!({"path": uri.path(), "query": uri.query(), "authed": authed(&h)}))
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move {
        axum::serve(listener, app).with_graceful_shutdown(async { let _ = rx.await; }).await.unwrap();
    });
    (format!("http://{addr}"), tx)
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let method = method.to_string();
    let token = token.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            "DELETE" => a.delete(&url).header("Authorization", &auth).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body.unwrap().to_string()).unwrap(),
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
async fn connect_tree_templates_catalog_proxy_publish_offline() {
    let dir = tempfile::tempdir().unwrap();
    let pkg = pkg_bytes(dir.path(), "dev.acme.board");
    let seen = Arc::new(Mutex::new(Seen::default()));
    let (portal_url, stop_portal) = fake_portal(pkg, seen.clone()).await;
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
    let base = host.url();
    let sh = host.shell_token.clone();
    let u = |p: &str| format!("{base}{p}");

    // wrong password → portal's error comes through
    let (st, r) = call("POST", u("/api/v1/accounts"), &sh, Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "wrong"}))).await;
    assert_eq!(st, 401, "{r}");
    assert_eq!(r["error"]["message"], "Wrong email or password.");
    // first-time sign-up (S8) and plain sign-in land on the same account
    let (st, first) = call("POST", u("/api/v1/accounts"), &sh, Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "right", "name": "Ada", "register": true}))).await;
    assert_eq!(st, 200, "{first}");
    let (st, acct) = call("POST", u("/api/v1/accounts"), &sh, Some(json!({"portalUrl": format!("{portal_url}/"), "email": "ada@acme.test", "password": "right"}))).await;
    assert_eq!(acct["id"], first["id"]);
    assert_eq!(st, 200, "{acct}");
    let acct_id = acct["id"].as_str().unwrap().to_string();
    assert!(!acct.to_string().contains("ptok"), "portal token never leaves the host");
    // token stored in the vault as a portal_token item
    let (_, items) = call("GET", u("/api/v1/vault/items"), &sh, None).await;
    assert!(items.as_array().unwrap().iter().any(|i| i["kind"] == "portal_token"));

    // contexts tree
    let (_, ctx) = call("GET", u("/api/v1/contexts"), &sh, None).await;
    let a = &ctx["accounts"][0];
    assert_eq!(a["status"], "online");
    assert_eq!(a["user"]["email"], "ada@acme.test");
    let ws_id = a["orgs"][0]["workspaces"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(ws_id, format!("{acct_id}/ws_e"));
    assert_eq!(a["orgs"][0]["workspaces"][0]["projects"][0]["id"], "prj_1");

    // switch into the org workspace: required template app gets installed
    let url = format!("ws://{}/api/v1/events?token={sh}", host.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
    // The host says hello once it has subscribed this stream: what happens after it is not missed.
    assert!(ws.next().await.unwrap().unwrap().to_string().contains("hello"));
    let (st, r) = call("PUT", u("/api/v1/contexts/active"), &sh, Some(json!({"account": acct_id, "org": "org_1", "workspace": ws_id, "project": "prj_1"}))).await;
    assert_eq!(st, 200, "{r}");
    let (st, _) = call("PUT", u("/api/v1/contexts/active"), &sh, Some(json!({"account": acct_id, "org": "org_1", "workspace": format!("{acct_id}/ws_nope")}))).await;
    assert_eq!(st, 404);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("no catalog.changed").unwrap().unwrap();
        if let tokio_tungstenite::tungstenite::Message::Text(t) = msg {
            let v: Value = serde_json::from_str(t.as_str()).unwrap();
            if v["type"] == "catalog.changed" {
                assert_eq!(v["installed"][0], "dev.acme.board");
                assert_eq!(v["suggested"][0]["packageId"], "dev.acme.extra");
                break;
            }
        }
    }
    let (_, apps) = call("GET", u("/api/v1/apps"), &sh, None).await;
    let board = apps.as_array().unwrap().iter().find(|a| a["id"] == "dev.acme.board").expect("required app installed").clone();
    assert_eq!(board["required"], true);
    assert_eq!(board["source"], format!("portal:{acct_id}"));
    assert_eq!(board["scope"]["id"], ws_id);
    // not visible in the local workspace
    let local = ctx["local"][0]["id"].as_str().unwrap();
    let (_, apps) = call("GET", u(&format!("/api/v1/apps?workspace={local}")), &sh, None).await;
    assert!(apps.as_array().unwrap().is_empty());

    // catalog merges the portal with the context's org/workspace/project
    let (_, cat) = call("GET", u("/api/v1/catalog"), &sh, None).await;
    let l = cat.as_array().unwrap().iter().find(|l| l["packageId"] == "dev.acme.board").unwrap().clone();
    assert_eq!(l["source"], format!("portal:{acct_id}"));
    assert_eq!(l["installed"], true);
    assert_eq!(l["availability"], "required");
    assert_eq!(l["scopeKind"], "org");
    let q = seen.lock().unwrap().catalog_query.clone().unwrap();
    assert!(q.contains("org=org_1") && q.contains("workspace=ws_e") && q.contains("project=prj_1"), "{q}");

    // install from the portal catalog through the normal path (review because of net.fetch)
    let (st, r) = call("POST", u("/api/v1/apps/install"), &sh, Some(json!({"source": {"kind": "catalog", "from": acct_id, "packageId": "dev.acme.board"}, "scope": {"kind": "project"}}))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "review");
    assert_eq!(r["review"]["scope"]["id"], "prj_1");

    // proxy
    let (st, r) = call("GET", u(&format!("/api/v1/portal/{acct_id}/echo/a/b?x=1")), &sh, None).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["path"], "/portal/v1/echo/a/b");
    assert_eq!(r["query"], "x=1");
    assert_eq!(r["authed"], true);

    // publish → multipart POST /packages
    let path = dir.path().join("dev.acme.board.minipkg");
    let (st, r) = call("POST", u("/api/v1/packages/publish"), &sh, Some(json!({"path": path, "account": acct_id, "scope": {"kind": "workspace", "id": ws_id}}))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["listing"]["status"], "pending");
    assert!(seen.lock().unwrap().published.is_some());

    // inspect: what the package is and asks for, before it is sent (BLD-13 step 3); the file is not installed
    let (st, r) = call("POST", u("/api/v1/packages/inspect"), &sh, Some(json!({"path": path}))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["appId"], "dev.acme.board");
    assert!(r["name"].is_string() && r["version"].is_string(), "{r}");
    assert!(r["capabilities"].as_array().unwrap().iter().all(|c| c["id"].is_string() && c["label"].is_string()), "{r}");
    let (st, _) = call("POST", u("/api/v1/packages/inspect"), &sh, Some(json!({"path": dir.path().join("nope.minipkg")}))).await;
    assert_eq!(st, 404);

    // an app token can publish only with the portal.api grant (CR A1)
    let mut tokens = Vec::new();
    for (id, caps) in [("dev.acme.plain", json!([{"id": "storage.kv"}])), ("dev.acme.portalapp", json!([{"id": "storage.kv"}, {"id": "portal.api", "reason": "Publish"}]))] {
        pkg_bytes_with(dir.path(), id, caps);
        let file = dir.path().join(format!("{id}.minipkg"));
        let (st, r) = call("POST", u("/api/v1/apps/install"), &sh, Some(json!({"source": {"kind": "file", "path": file}, "scope": {"kind": "user"}}))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = call("POST", u("/api/v1/apps/install/confirm"), &sh, Some(json!({"reviewId": r["review"]["id"], "grants": ["portal.api"]}))).await;
            assert_eq!(st, 200, "{r}");
        }
        let (st, t) = call("POST", u(&format!("/api/v1/apps/{id}/token")), &sh, Some(json!({"instance": "i1"}))).await;
        assert_eq!(st, 200, "{t}");
        tokens.push(t["token"].as_str().unwrap().to_string());
    }
    let body = json!({"path": path, "account": acct_id, "scope": {"kind": "workspace", "id": ws_id}});
    let (st, r) = call("POST", u("/api/v1/packages/publish"), &tokens[0], Some(body.clone())).await;
    assert_eq!(st, 403, "an app without portal.api cannot publish: {r}");
    seen.lock().unwrap().published = None;
    let (st, r) = call("POST", u("/api/v1/packages/publish"), &tokens[1], Some(body)).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["listing"]["status"], "pending");
    assert!(seen.lock().unwrap().published.is_some());
    // …and only a package file, not any file on the disk
    let other = dir.path().join("notes.txt");
    std::fs::write(&other, "not a package").unwrap();
    let (st, r) = call("POST", u("/api/v1/packages/publish"), &tokens[1], Some(json!({"path": other, "account": acct_id, "scope": {"kind": "user"}}))).await;
    assert_eq!(st, 400, "{r}");

    for id in ["dev.acme.plain", "dev.acme.portalapp"] {
        let (st, _) = call("DELETE", u(&format!("/api/v1/apps/{id}")), &sh, None).await;
        assert_eq!(st, 200);
    }

    // portal goes away: offline, cached tree still served
    stop_portal.send(()).unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    let (st, r) = call("GET", u(&format!("/api/v1/portal/{acct_id}/echo/x")), &sh, None).await;
    assert_eq!(st, 502, "{r}");
    assert_eq!(r["error"]["code"], "upstream_error");
    let (_, ctx) = call("GET", u("/api/v1/contexts"), &sh, None).await;
    assert_eq!(ctx["accounts"][0]["status"], "offline");
    assert_eq!(ctx["accounts"][0]["orgs"][0]["name"], "Acme");
    let (st, _) = call("GET", u("/api/v1/catalog"), &sh, None).await;
    assert_eq!(st, 200, "catalog tolerates an offline portal");

    // the last personal workspace stays, also while an account is connected: signing out needs somewhere to go
    let personal = ctx["local"][0]["id"].as_str().unwrap();
    assert_eq!(ctx["local"].as_array().unwrap().len(), 1, "{ctx}");
    let (st, r) = call("DELETE", u(&format!("/api/v1/local/workspaces/{personal}")), &sh, None).await;
    assert_eq!((st, r["code"].as_str().or(r["error"]["code"].as_str())), (409, Some("conflict")), "{r}");

    // sign out removes the account, its installs, and falls back to a personal workspace
    let (st, r) = call("DELETE", u(&format!("/api/v1/accounts/{acct_id}")), &sh, None).await;
    assert_eq!(st, 200, "{r}");
    let (_, ctx) = call("GET", u("/api/v1/contexts"), &sh, None).await;
    assert!(ctx["accounts"].as_array().unwrap().is_empty());
    assert!(ctx["active"]["workspace"].as_str().unwrap().starts_with("local:"));
    let (_, apps) = call("GET", u(&format!("/api/v1/apps?account={acct_id}&workspace={ws_id}")), &sh, None).await;
    assert!(apps.as_array().unwrap().is_empty());
    host.stop().await.unwrap();
}
