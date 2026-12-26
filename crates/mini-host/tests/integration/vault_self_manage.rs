//! The first-party Vault app manages its own vault items without a per-use approval (CONTRACT § 3). Everything else
//! that asks for a credential is still asked, and a locked vault still refuses.
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::time::Duration;

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    let host = HostBuilder::new(&profile).memory_keystore().capabilities(mini_caps::default_capabilities()).port(0).ui_dir(None).write_runtime_file(false).build().unwrap().serve().await.unwrap();
    T { _dir: dir, shell: host.shell_token.clone(), host }
}

async fn request(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    let body_bytes = serde_json::to_vec(&body.unwrap_or(Value::Null)).unwrap();
    tokio::task::spawn_blocking(move || {
        let auth = format!("Bearer {token}");
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(20))).build().into();
        let mut attempts = 0;
        let mut response = loop {
            attempts += 1;
            let res = if method == "GET" {
                agent.get(&url).header("Authorization", &auth).call()
            } else {
                agent.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body_bytes.clone())
            };
            match res {
                Ok(r) => break r,
                Err(_) if attempts < 5 => std::thread::sleep(Duration::from_millis(150)),
                Err(e) => panic!("request {method} {url} failed: {e}"),
            }
        };
        let status = response.status().as_u16();
        let text = response.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

impl T {
    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.host.url())
    }
    async fn post(&self, path: &str, token: &str, body: Value) -> (u16, Value) {
        request("POST", self.url(path), token.into(), Some(body)).await
    }
    /// Installs the bundled catalogue package of `id` from a file (identical bytes count as `local`) and returns its app token.
    async fn install_bundled(&self, id: &str) -> String {
        let path = self._dir.path().join(format!("{id}.minipkg"));
        std::fs::write(&path, mini_host::apps::local_package_bytes(id).unwrap()).unwrap();
        let (status, review) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } })).await;
        assert_eq!(status, 200, "{review}");
        let (status, installed) = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": review["review"]["id"], "grants": ["vault"] })).await;
        assert_eq!(status, 200, "{installed}");
        let (status, token) = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "test" })).await;
        assert_eq!(status, 200, "{token}");
        token["token"].as_str().unwrap().to_string()
    }
    async fn pending_requests(&self) -> usize {
        let (status, list) = request("GET", self.url("/api/v1/requests?status=pending"), self.shell.clone(), None).await;
        assert_eq!(status, 200, "{list}");
        list.as_array().map(|a| a.len()).or_else(|| list["requests"].as_array().map(|a| a.len())).unwrap_or_else(|| panic!("{list}"))
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn bundled_vault_manages_its_items_with_no_approval_and_a_locked_vault_still_refuses() {
    let t = start().await;
    let token = t.install_bundled("dev.mini.vault").await;
    let login = json!({ "kind": "login", "name": "Work", "site": "https://example.com", "username": "ava", "password": "NEVER-RETURN-THIS", "totpSecret": "JBSWY3DP" });

    // Nothing answers a request here, so a call that asked would sit until the 10 second client timeout and fail the status check.
    let (status, created) = request("POST", t.url("/api/v1/cap/vault/create"), token.clone(), Some(login)).await;
    assert_eq!(status, 200, "{created}");
    let id = created["id"].as_str().unwrap().to_string();
    let (status, list) = request("POST", t.url("/api/v1/cap/vault/list"), token.clone(), Some(json!({}))).await;
    assert_eq!(status, 200, "{list}");
    assert_eq!(list["items"][0]["id"], id);
    let (status, code) = request("POST", t.url("/api/v1/cap/vault/totpCode"), token.clone(), Some(json!({ "itemId": id }))).await;
    assert_eq!(status, 200, "{code}");
    assert_eq!(code["code"].as_str().unwrap().len(), 6);
    let (status, health) = request("POST", t.url("/api/v1/cap/vault/health"), token.clone(), Some(json!({}))).await;
    assert_eq!(status, 200, "{health}");
    assert_eq!((health["logins"].as_array().unwrap().len(), health["logins"][0]["id"].as_str()), (1, Some(id.as_str())), "{health}");
    assert!(!health.to_string().contains("NEVER-RETURN-THIS"), "{health}");
    assert_eq!(t.pending_requests().await, 0);

    // Locked: the question is skipped but the lock is not.
    assert_eq!(t.post("/api/v1/vault/lock", &t.shell, json!({})).await.0, 200);
    let (status, locked) = request("POST", t.url("/api/v1/cap/vault/totpCode"), token.clone(), Some(json!({ "itemId": id }))).await;
    assert_eq!(status, 403, "{locked}");
    assert!(locked.to_string().contains("locked"), "{locked}");
    let (status, locked) = request("POST", t.url("/api/v1/cap/vault/delete"), token.clone(), Some(json!({ "itemId": id }))).await;
    assert_eq!(status, 403, "{locked}");
    let (status, health) = request("POST", t.url("/api/v1/cap/vault/health"), token.clone(), Some(json!({}))).await;
    assert_eq!((status, health), (200, json!({ "locked": true, "logins": [], "reused": [] })));
    assert_eq!(t.pending_requests().await, 0);

    assert_eq!(t.post("/api/v1/vault/unlock", &t.shell, json!({})).await.0, 200);
    let (status, deleted) = request("POST", t.url("/api/v1/cap/vault/delete"), token, Some(json!({ "itemId": id }))).await;
    assert_eq!(status, 200, "{deleted}");
    assert_eq!(t.pending_requests().await, 0);
    t.host.stop().await.unwrap();
}
