//! Touch ID before a saved login leaves the vault (`mini_host::biometric`), against a real host over HTTP. A file of its
//! own because the gate is installed once per process: here it is a stand-in whose answer each step chooses, so what is
//! proved is the host's side (when it asks, and what a no does). The macOS sheet itself needs a real Mac.
use futures_util::StreamExt;
use mini_host::biometric::{Gate, Outcome};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct Stand {
    answer: Mutex<Outcome>,
    asked: Mutex<Vec<String>>,
}
impl Gate for Stand {
    fn available(&self) -> bool {
        true
    }
    fn authenticate(&self, reason: &str) -> Outcome {
        self.asked.lock().unwrap().push(reason.to_string());
        self.answer.lock().unwrap().clone()
    }
}
impl Stand {
    fn answers(&self, o: Outcome) {
        *self.answer.lock().unwrap() = o;
    }
    fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.asked.lock().unwrap())
    }
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    app: String,
}

async fn send(method: &'static str, url: String, token: String, body: Value) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let bytes = serde_json::to_vec(&body).unwrap();
        let req = match method {
            "PUT" => agent.put(&url),
            "PATCH" => agent.patch(&url),
            _ => agent.post(&url),
        };
        let mut res = req.header("Authorization", &auth).header("Content-Type", "application/json").send(bytes).unwrap();
        let status = res.status().as_u16();
        let text = res.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

impl T {
    async fn shell(&self, method: &'static str, path: &str, body: Value) -> (u16, Value) {
        send(method, format!("{}{path}", self.host.url()), self.shell.clone(), body).await
    }

    /// The app asks the vault for `op`; returns the waiting call and the request it raised.
    async fn ask(&self, op: &str) -> (tokio::task::JoinHandle<(u16, Value)>, String) {
        let ws = format!("{}/api/v1/events?token={}", self.host.url().replacen("http", "ws", 1), self.shell);
        let (mut events, _) = tokio_tungstenite::connect_async(ws).await.unwrap();
        let call = tokio::spawn(send("POST", format!("{}/api/v1/cap/vault/{op}", self.host.url()), self.app.clone(), json!({ "itemId": "vit_none", "webviewId": "wv_none" })));
        let action = format!("cap:vault.{op}");
        let id = tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if let Some(Ok(tokio_tungstenite::tungstenite::Message::Text(t))) = events.next().await {
                    let e: Value = serde_json::from_str(t.as_str()).unwrap();
                    if e["type"] == "request.created" && e["request"]["action"] == action {
                        return e["request"]["id"].as_str().unwrap().to_string();
                    }
                }
            }
        })
        .await
        .expect("the vault call raises a request");
        (call, id)
    }

    async fn decide(&self, id: &str, body: Value) -> (u16, Value) {
        self.shell("POST", &format!("/api/v1/requests/{id}/decide"), body).await
    }
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().capabilities(mini_caps::default_capabilities()).port(0).ui_dir(None).write_runtime_file(false).build().unwrap().serve().await.unwrap();
    let mut t = T { shell: host.shell_token.clone(), host, app: String::new(), _dir: dir };
    let package = t._dir.path().join("keys.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&package).unwrap());
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.keys", "name": "Keys", "version": "1.0.0", "publisher": { "id": "test", "name": "Test" },
        "entry": { "ui": "ui/index.html" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
        "capabilities": [{ "id": "vault", "reason": "Fill logins" }]
    });
    for (name, bytes) in [("manifest.json", manifest.to_string().into_bytes()), ("ui/index.html", b"<p>keys</p>".to_vec())] {
        zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(&bytes).unwrap();
    }
    zip.finish().unwrap();
    let (st, r) = t.shell("POST", "/api/v1/apps/install", json!({ "source": { "kind": "file", "path": package }, "scope": { "kind": "user" } })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.shell("POST", "/api/v1/apps/install/confirm", json!({ "reviewId": r["review"]["id"], "grants": ["vault"] })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.shell("POST", "/api/v1/apps/dev.test.keys/token", json!({ "instance": "test" })).await;
    assert_eq!(st, 200, "{r}");
    t.app = r["token"].as_str().unwrap().to_string();
    t
}

/// One test, in order: the gate and its setting are shared by the whole process.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_saved_login_leaves_only_after_touch_id_when_it_is_on() {
    let gate = Arc::new(Stand { answer: Mutex::new(Outcome::Approved), asked: Mutex::new(vec![]) });
    mini_host::biometric::install(gate.clone());
    let t = start().await;

    // Off (the default): the card alone decides, as before.
    let (call, id) = t.ask("fill").await;
    assert_eq!(t.decide(&id, json!({ "decision": "allow_once" })).await.0, 200);
    assert_ne!(call.await.unwrap().1["error"]["code"], "request_denied");
    assert!(gate.take().is_empty(), "a setting that is off never asks");

    let (st, r) = t.shell("PUT", "/api/v1/data-protection/touch-id", json!({ "enabled": true })).await;
    assert_eq!(st, 200, "{r}");
    gate.take();

    // Cancelled: the yes does not count and the request keeps waiting, so the person can try again or say no.
    let (call, id) = t.ask("fill").await;
    gate.answers(Outcome::Cancelled);
    let (st, r) = t.decide(&id, json!({ "decision": "allow_once" })).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("touch_id_cancelled")), "{r}");
    assert_eq!(gate.take(), ["let \u{201c}Keys\u{201d} use a saved login"]);
    // The island and the remote command route are no way round it.
    let (st, r) = t.decide(&id, json!({ "decision": "allow_once", "via": "island" })).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("touch_id_cancelled")), "{r}");
    let (st, r) = t.shell("POST", "/api/v1/remote/act", json!({ "op": "decide_request", "requestId": id, "decision": "allow_once" })).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("touch_id_cancelled")), "{r}");
    gate.take();
    // A failed fingerprint is a refusal too.
    gate.answers(Outcome::Failed("not recognized".into()));
    let (st, r) = t.decide(&id, json!({ "decision": "allow_once" })).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("touch_id_failed")), "{r}");
    gate.take();
    assert!(!call.is_finished(), "nothing was filled while the request still waits");
    // Approved: this one yes goes through.
    gate.answers(Outcome::Approved);
    assert_eq!(t.decide(&id, json!({ "decision": "allow_once" })).await.0, 200);
    assert_ne!(call.await.unwrap().1["error"]["code"], "request_denied");
    assert_eq!(gate.take().len(), 1);

    // Saying no, and a yes that lets no secret out, never ask for a fingerprint.
    gate.answers(Outcome::Cancelled);
    let (call, id) = t.ask("totpCode").await;
    assert_eq!(t.decide(&id, json!({ "decision": "deny" })).await.0, 200);
    assert_eq!(call.await.unwrap().1["error"]["code"], "request_denied");
    let (call, id) = t.ask("list").await;
    assert_eq!(t.decide(&id, json!({ "decision": "allow_once" })).await.0, 200);
    assert_eq!(call.await.unwrap().0, 200);
    assert!(gate.take().is_empty());

    // A rule that would skip the card asks once, when it is made or changed into one; any other rule does not.
    let rule = |pattern: &str, decision: &str| json!({ "actorKind": "any", "actionPattern": pattern, "decision": decision });
    let (st, r) = t.shell("POST", "/api/v1/rules", rule("cap:vault.*", "allow")).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("touch_id_cancelled")), "{r}");
    gate.take();
    let (st, asks) = t.shell("POST", "/api/v1/rules", rule("cap:vault.fill", "ask")).await;
    assert_eq!(st, 200, "{asks}");
    assert_eq!(t.shell("POST", "/api/v1/rules", rule("notes.*", "allow")).await.0, 200);
    assert!(gate.take().is_empty());
    let (st, _) = t.shell("PATCH", &format!("/api/v1/rules/{}", asks["id"].as_str().unwrap()), json!({ "decision": "allow" })).await;
    assert_eq!(st, 403, "changing an Ask rule into an Allow is the same yes");
    assert_eq!(gate.take(), ["let saved logins be used without asking you"]);
    gate.answers(Outcome::Approved);
    assert_eq!(t.shell("POST", "/api/v1/rules", rule("cap:vault.fill", "allow")).await.0, 200);
    t.host.stop().await.unwrap();
}
