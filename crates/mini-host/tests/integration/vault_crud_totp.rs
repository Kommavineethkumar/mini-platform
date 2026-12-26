//! End-to-end contract tests for app vault CRUD, TOTP, and per-use approval.
use futures_util::StreamExt;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::{io::Write, path::{Path, PathBuf}, time::Duration};

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    package_dir: PathBuf,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    let host = HostBuilder::new(&profile).memory_keystore().capabilities(mini_caps::default_capabilities()).port(0).ui_dir(None).write_runtime_file(false).build().unwrap().serve().await.unwrap();
    let package_dir = dir.path().join("packages");
    std::fs::create_dir_all(&package_dir).unwrap();
    T { _dir: dir, shell: host.shell_token.clone(), host, package_dir }
}

fn write_pkg(path: &Path) {
    let file = std::fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.vault", "name": "Vault Client", "version": "1.0.0",
        "publisher": { "id": "test", "name": "Test" }, "entry": { "ui": "ui/index.html", "worker": "worker.js" },
        "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
        "capabilities": [{ "id": "vault", "reason": "Manage vault items and retrieve one-time codes." }]
    });
    for (name, bytes) in [("manifest.json", manifest.to_string().into_bytes()), ("ui/index.html", b"<p>vault</p>".to_vec()), ("worker.js", b"export default {}".to_vec())] {
        zip.start_file(name, options).unwrap();
        zip.write_all(&bytes).unwrap();
    }
    zip.finish().unwrap();
}

async fn request(method: &str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    let method = method.to_string();
    let body_bytes = serde_json::to_vec(&body.unwrap_or(Value::Null)).unwrap();
    tokio::task::spawn_blocking(move || {
        let auth = format!("Bearer {token}");
        let mut attempts = 0;
        let mut response = loop {
            attempts += 1;
            let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
            let res = if method == "GET" {
                agent.get(&url).header("Authorization", &auth).call()
            } else {
                agent.post(&url).header("Authorization", &auth).header("Content-Type", "application/json")
                    .send(body_bytes.clone())
            };
            match res {
                Ok(r) => break r,
                Err(_e) if attempts < 5 => {
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                }
                Err(e) => panic!("request {method} {url} failed after {attempts} attempts: {e}"),
            }
        };
        let status = response.status().as_u16();
        let text = response.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    }).await.unwrap()
}

impl T {
    fn url(&self, path: &str) -> String { format!("{}{path}", self.host.url()) }
    async fn post(&self, path: &str, token: &str, body: Value) -> (u16, Value) { request("POST", self.url(path), token.into(), Some(body)).await }
    async fn install_app(&self) -> String {
        let package = self.package_dir.join("vault.minipkg");
        write_pkg(&package);
        let (status, review) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": package }, "scope": { "kind": "user" } })).await;
        assert_eq!(status, 200, "{review}");
        let (status, installed) = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": review["review"]["id"], "grants": ["vault"] })).await;
        assert_eq!(status, 200, "{installed}");
        let (status, token) = self.post("/api/v1/apps/dev.test.vault/token", &self.shell, json!({ "instance": "test" })).await;
        assert_eq!(status, 200, "{token}");
        token["token"].as_str().unwrap().to_string()
    }
    async fn deny_call(&self, events: &mut (impl futures_util::Stream<Item = Result<tokio_tungstenite::tungstenite::Message, tokio_tungstenite::tungstenite::Error>> + Unpin), call: tokio::task::JoinHandle<(u16, Value)>, op: &str) -> (u16, Value, Value) {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        let event = loop {
            let message = tokio::time::timeout_at(deadline, events.next()).await.expect("request event timed out").unwrap().unwrap();
            if let tokio_tungstenite::tungstenite::Message::Text(text) = message {
                let event: Value = serde_json::from_str(text.as_str()).unwrap();
                if event["type"] == "request.created" && event["request"]["action"] == format!("cap:vault.{op}") { break event; }
            }
        };
        let request = event["request"].clone();
        assert_eq!(request["kind"], "credential");
        match op {
            "create" => {
                assert!(request["summary"].as_str().unwrap().contains("add login"));
                let args = &request["detail"]["args"];
                for secret_field in ["password", "totpSecret", "notes"] { assert!(args.get(secret_field).is_none()); }
            }
            "delete" => assert!(request["summary"].as_str().unwrap().contains("delete a saved item")),
            "totpCode" => assert!(request["summary"].as_str().unwrap().contains("current 2FA code")),
            _ => unreachable!(),
        }
        let (status, result) = self.post(&format!("/api/v1/requests/{}/decide", request["id"].as_str().unwrap()), &self.shell, json!({ "decision": "deny" })).await;
        assert_eq!(status, 200, "{result}");
        let (status, response) = call.await.unwrap();
        (status, response, request)
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn app_vault_crud_totp_approvals_are_clear_and_secrets_stay_private() {
    let t = start().await;
    let token = t.install_app().await;
    let mut events = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={}", t.host.addr, t.shell)).await.unwrap().0;
    // The host says hello once it has subscribed this stream: what happens after it is not missed.
    assert!(events.next().await.unwrap().unwrap().to_string().contains("hello"));

    let login = json!({ "kind": "login", "name": "Work", "site": "https://example.com", "username": "ava", "password": "NEVER-RETURN-THIS", "totpSecret": "JBSWY3DP", "notes": "PRIVATE-NOTE" });
    let call = tokio::spawn(request("POST", t.url("/api/v1/cap/vault/create"), token.clone(), Some(login.clone())));
    let (status, _, _) = t.deny_call(&mut events, call, "create").await;
    assert_eq!(status, 403);
    for (op, args) in [("totpCode", json!({ "itemId": "vit_missing" })), ("delete", json!({ "id": "vit_missing" }))] {
        let call = tokio::spawn(request("POST", t.url(&format!("/api/v1/cap/vault/{op}")), token.clone(), Some(args)));
        let (status, _, _) = t.deny_call(&mut events, call, op).await;
        assert_eq!(status, 403);
    }

    for op in ["create", "list", "totpCode", "delete"] {
        let (status, result) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "any", "actionPattern": format!("cap:vault.{op}"), "decision": "allow" })).await;
        assert_eq!(status, 200, "{result}");
    }
    let (status, created) = request("POST", t.url("/api/v1/cap/vault/create"), token.clone(), Some(login)).await;
    assert_eq!(status, 200, "{created}");
    assert_eq!(created["name"], "Work");
    assert_eq!(created["hasTotp"], true);
    let item_id = created["id"].as_str().unwrap().to_string();
    let encoded = created.to_string();
    assert!(!encoded.contains("NEVER-RETURN-THIS"));
    assert!(!encoded.contains("PRIVATE-NOTE"));

    let list = request("POST", t.url("/api/v1/cap/vault/list"), token.clone(), Some(json!({}))).await;
    assert_eq!(list.0, 200, "{}", list.1);
    assert_eq!(list.1["items"][0]["id"], item_id);
    assert_eq!(list.1["items"][0]["hasTotp"], true);

    let (status, code) = request("POST", t.url("/api/v1/cap/vault/totpCode"), token.clone(), Some(json!({ "itemId": item_id.clone() }))).await;
    assert_eq!(status, 200, "{code}");
    assert_eq!(code["code"].as_str().unwrap().len(), 6);
    assert!(code["period"].as_u64().unwrap() > 0);
    assert!(code["secondsRemaining"].as_u64().unwrap() > 0);
    assert!(!code.to_string().contains("JBSWY3DP"));

    let (status, deleted) = request("POST", t.url("/api/v1/cap/vault/delete"), token, Some(json!({ "itemId": item_id }))).await;
    assert_eq!(status, 200, "{deleted}");
    assert_eq!(deleted["ok"], true);
    assert_eq!(deleted["id"], item_id);
    assert_eq!(t.host.stop().await.unwrap(), ());
}
