//! Shared harness: each test spawns a real portal on port 0 in a temp dir.
#![allow(dead_code)]

use mini_portal::{serve, PortalConfig, RunningPortal};
use serde_json::{json, Value};
use std::io::Write;

pub struct TestPortal {
    pub rt: tokio::runtime::Runtime,
    pub portal: Option<RunningPortal>,
    pub base: String,
    pub agent: ureq::Agent,
    pub _dir: Option<tempfile::TempDir>,
    /// The setup code for the first account of a fresh portal (`None` when it already had an operator).
    pub setup_code: Option<String>,
}

pub fn start_at(
    path: &std::path::Path,
    seed_demo: bool,
    seed_packages: Vec<Vec<u8>>,
) -> TestPortal {
    start_closed(path, seed_demo, seed_packages, None)
}

pub fn start_closed(
    path: &std::path::Path,
    seed_demo: bool,
    seed_packages: Vec<Vec<u8>>,
    closed: Option<bool>,
) -> TestPortal {
    #[cfg(debug_assertions)]
    mini_portal::http::enable_fast_kdf_for_tests();
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let portal = rt
        .block_on(serve(PortalConfig {
            data_dir: path.to_path_buf(),
            listen: "127.0.0.1:0".parse().unwrap(),
            public_url: None,
            seed_demo,
            closed,
            seed_packages,
            federation: None,
            federation_insecure_local: None,
            shared_bots: None,
        }))
        .expect("portal starts");
    // Where it listens, whatever public URL its settings hold.
    let base = format!("http://{}/portal/v1", portal.addr());
    let agent = agent();
    // The code the server printed is not recoverable (only its hash is kept), so make a known one the way an operator would.
    let setup_code = rt
        .block_on(
            portal
                .state()
                .store
                .write(|tx| mini_portal::setup_code::issue(tx)),
        )
        .ok();
    TestPortal {
        rt,
        portal: Some(portal),
        base,
        agent,
        _dir: None,
        setup_code,
    }
}

/// A fresh portal with federation on (`--federation`, and `--federation-insecure-local` when `insecure`), optionally
/// with a public URL.
pub fn start_federated(insecure: bool, public_url: Option<String>) -> TestPortal {
    #[cfg(debug_assertions)]
    mini_portal::http::enable_fast_kdf_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let portal = rt
        .block_on(serve(PortalConfig {
            data_dir: dir.path().to_path_buf(),
            listen: "127.0.0.1:0".parse().unwrap(),
            public_url,
            seed_demo: false,
            closed: Some(false),
            seed_packages: vec![],
            federation: Some(true),
            federation_insecure_local: Some(insecure),
            shared_bots: None,
        }))
        .expect("portal starts");
    // Where it listens, whatever public URL it was given.
    let base = format!("http://{}/portal/v1", portal.addr());
    let agent = agent();
    let setup_code = rt
        .block_on(
            portal
                .state()
                .store
                .write(|tx| mini_portal::setup_code::issue(tx)),
        )
        .ok();
    let p = TestPortal {
        rt,
        portal: Some(portal),
        base,
        agent,
        _dir: Some(dir),
        setup_code,
    };
    // The operator acts as an owner of every org; the people a test makes after this see only their own.
    p.register("operator@portal.test", "Operator", None);
    p
}

pub fn start() -> TestPortal {
    let dir = tempfile::tempdir().unwrap();
    let mut p = start_at(dir.path(), false, vec![]);
    p._dir = Some(dir);
    p
}

impl Drop for TestPortal {
    fn drop(&mut self) {
        if let Some(p) = self.portal.take() {
            self.rt.block_on(p.shutdown());
        }
    }
}

pub type Resp = (u16, Value);

/// Sends a request, sending it again when the kept-alive connection it went out on was already closed. The server may
/// answer an early error (a 401 before it reads the body) on a kept-alive connection and close it just after, when the
/// body had not yet arrived; a request already on its way over that connection is never processed, so sending it again
/// is safe.
fn send_retrying(
    send: impl Fn() -> Result<ureq::http::Response<ureq::Body>, ureq::Error>,
) -> ureq::http::Response<ureq::Body> {
    let mut res = send();
    for _ in 0..3 {
        if matches!(&res, Err(ureq::Error::Io(_))) {
            res = send();
        }
    }
    res.expect("request")
}

/// The client the tests call a portal with. Each call opens a connection of its own: a refusal can be answered before the
/// call's body has arrived, the server then ends that connection, and a next call on it would fail with "Peer disconnected"
/// when the computer is busy.
fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().http_status_as_error(false).proxy(None).max_idle_connections(0).build().into()
}

impl TestPortal {
    pub fn call(&self, method: &str, path: &str, token: Option<&str>, body: Option<Value>) -> Resp {
        let url = format!("{}{}", self.base, path);
        let auth = token.map(|t| format!("Bearer {t}"));
        let send = || match method {
            "GET" | "DELETE" => {
                let mut r = if method == "GET" {
                    self.agent.get(&url)
                } else {
                    self.agent.delete(&url)
                };
                if let Some(a) = &auth {
                    r = r.header("Authorization", a);
                }
                r.call()
            }
            _ => {
                let mut r = match method {
                    "POST" => self.agent.post(&url),
                    "PUT" => self.agent.put(&url),
                    _ => self.agent.patch(&url),
                };
                if let Some(a) = &auth {
                    r = r.header("Authorization", a);
                }
                r.send_json(body.clone().unwrap_or(json!({})))
            }
        };
        let res = send_retrying(send);
        let status = res.status().as_u16();
        let bytes = res.into_body().read_to_vec().unwrap();
        (
            status,
            if bytes.is_empty() {
                Value::Null
            } else {
                serde_json::from_slice(&bytes).unwrap_or(Value::Null)
            },
        )
    }
    pub fn get(&self, path: &str, t: &str) -> Resp {
        self.call("GET", path, Some(t), None)
    }
    pub fn post(&self, path: &str, t: &str, body: Value) -> Resp {
        self.call("POST", path, Some(t), Some(body))
    }
    pub fn put(&self, path: &str, t: &str, body: Value) -> Resp {
        self.call("PUT", path, Some(t), Some(body))
    }
    pub fn patch(&self, path: &str, t: &str, body: Value) -> Resp {
        self.call("PATCH", path, Some(t), Some(body))
    }
    pub fn delete(&self, path: &str, t: &str) -> Resp {
        self.call("DELETE", path, Some(t), None)
    }
    /// Multipart upload of a `.minipkg` to `POST /packages`.
    pub fn upload(&self, token: &str, pkg: &[u8], fields: &[(&str, &str)]) -> Resp {
        let boundary = "----miniportaltestboundary";
        let mut body = Vec::new();
        for (k, v) in fields {
            write!(
                body,
                "--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n"
            )
            .unwrap();
        }
        write!(body, "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"app.minipkg\"\r\nContent-Type: application/zip\r\n\r\n").unwrap();
        body.extend_from_slice(pkg);
        write!(body, "\r\n--{boundary}--\r\n").unwrap();
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .proxy(None)
            .build()
            .into();
        let res = agent
            .post(&format!("{}/packages", self.base))
            .header("Authorization", &format!("Bearer {token}"))
            .content_type(format!("multipart/form-data; boundary={boundary}"))
            .send(&body[..])
            .expect("upload");
        let status = res.status().as_u16();
        let v: Value =
            serde_json::from_slice(&res.into_body().read_to_vec().unwrap()).unwrap_or(Value::Null);
        (status, v)
    }

    pub fn ok(&self, r: Resp) -> Value {
        assert_eq!(r.0, 200, "unexpected response: {}", r.1);
        r.1
    }
    pub fn register(&self, email: &str, name: &str, invite: Option<&str>) -> (String, Value) {
        let v = self.ok(self.call(
            "POST",
            "/auth/register",
            None,
            Some(json!({"email": email, "name": name, "password": "correct horse", "inviteToken": invite, "setupCode": self.setup_code})),
        ));
        (v["token"].as_str().unwrap().to_string(), v)
    }
    /// Signs in someone who registered with [`Self::register`] again; returns the new token.
    pub fn login(&self, email: &str) -> String {
        let v = self.ok(self.call("POST", "/auth/login", None, Some(json!({"email": email, "password": "correct horse"}))));
        v["token"].as_str().unwrap().to_string()
    }
    /// Invites `email` with `role` and workspaces, registers them; returns (token, userId).
    pub fn join(
        &self,
        admin: &str,
        org: &str,
        email: &str,
        role: &str,
        ws: &[&str],
    ) -> (String, String) {
        let inv = self.ok(self.post(
            &format!("/orgs/{org}/invites"),
            admin,
            json!({"email": email, "role": role, "workspaceIds": ws}),
        ));
        let (t, v) = self.register(
            email,
            email.split('@').next().unwrap(),
            inv["token"].as_str(),
        );
        (t, v["user"]["id"].as_str().unwrap().to_string())
    }
}

pub struct World {
    pub op: String,
    pub org: String,
    pub eng: String,
    pub support: String,
    pub project: String,
}

pub fn world(p: &TestPortal) -> World {
    let (op, _) = p.register("admin@acme.test", "Admin", None);
    let id = |v: Value, k: &str| v[k]["id"].as_str().unwrap().to_string();
    let org = id(
        p.ok(p.post("/orgs", &op, json!({"name": "Acme", "slug": "acme"}))),
        "org",
    );
    let eng = id(
        p.ok(p.post(
            &format!("/orgs/{org}/workspaces"),
            &op,
            json!({"name": "Engineering"}),
        )),
        "workspace",
    );
    let support = id(
        p.ok(p.post(
            &format!("/orgs/{org}/workspaces"),
            &op,
            json!({"name": "Support"}),
        )),
        "workspace",
    );
    let project = id(
        p.ok(p.post(
            &format!("/workspaces/{eng}/projects"),
            &op,
            json!({"name": "Mini 1.4"}),
        )),
        "project",
    );
    World {
        op,
        org,
        eng,
        support,
        project,
    }
}

pub struct Crew {
    pub w: World,
    pub priya: String, // workspace admin of Engineering (org member)
    pub priya_id: String,
    pub rahul: String, // member of Engineering
    pub rahul_id: String,
    pub lena: String,     // guest in Engineering
    pub outsider: String, // org member, not in Engineering
}

pub fn crew(p: &TestPortal) -> Crew {
    let w = world(p);
    let (priya, priya_id) = p.join(&w.op, &w.org, "priya@acme.test", "member", &[&w.eng]);
    p.ok(p.put(
        &format!("/workspaces/{}/members", w.eng),
        &w.op,
        json!({"members": [{"userId": priya_id, "role": "admin"}]}),
    ));
    let (rahul, rahul_id) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[&w.eng]);
    let (lena, _) = p.join(&w.op, &w.org, "lena@acme.test", "guest", &[&w.eng]);
    let (outsider, _) = p.join(&w.op, &w.org, "olga@acme.test", "member", &[&w.support]);
    Crew {
        w,
        priya,
        priya_id,
        rahul,
        rahul_id,
        lena,
        outsider,
    }
}

pub fn ids(v: &Value, key: &str) -> Vec<String> {
    v[key]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap_or("").to_string())
        .collect()
}

pub fn column_titles(board: &Value, column: &str) -> Vec<String> {
    board["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|t| t["column"] == column)
        .map(|t| t["title"].as_str().unwrap().to_string())
        .collect()
}

/// A package that declares organization settings.
pub fn settings_package(id: &str, settings: Value) -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Sample", "version": "1.0.0",
        "publisher": {"id": "t", "name": "T"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "orgSettings": settings,
    });
    mini_portal::scan::build_package(&[
        ("manifest.json", &serde_json::to_vec(&manifest).unwrap()),
        ("ui/index.html", b"<html></html>"),
    ])
    .unwrap()
}

pub fn audience_package(id: &str, audience: &str) -> Vec<u8> {
    let manifest = serde_json::to_vec(&json!({
        "schema": "mini.app/v1", "id": id, "name": "Audience app", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [], "audience": audience,
    }))
    .unwrap();
    mini_portal::scan::build_package(&[
        ("manifest.json", &manifest),
        ("ui/index.html", b"<html></html>"),
    ])
    .unwrap()
}

// ---------------------------------------------------------------- server-sent events

use std::io::BufRead;
use std::sync::mpsc;
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct SseFrame {
    pub id: Option<String>,
    pub event: String,
    pub data: String,
    /// A `: comment` line (the keepalive).
    pub comment: Option<String>,
}

impl SseFrame {
    pub fn json(&self) -> Value {
        serde_json::from_str(&self.data).unwrap_or(Value::Null)
    }
}

/// An open `text/event-stream` read on a background thread.
pub struct SseClient {
    pub status: u16,
    pub content_type: String,
    rx: mpsc::Receiver<SseFrame>,
}

impl SseClient {
    /// Next frame (comments included), or `None` after `within` or when the stream ended.
    pub fn next(&self, within: Duration) -> Option<SseFrame> {
        self.rx.recv_timeout(within).ok()
    }

    /// Next real event (comments skipped).
    pub fn next_event(&self, within: Duration) -> Option<SseFrame> {
        let end = Instant::now() + within;
        loop {
            let left = end.checked_duration_since(Instant::now())?;
            let f = self.next(left)?;
            if f.comment.is_none() {
                return Some(f);
            }
        }
    }

    /// Events until one named `event` arrives (inclusive); `None` when it does not show up in time.
    pub fn collect_until(&self, event: &str, within: Duration) -> Option<Vec<SseFrame>> {
        let end = Instant::now() + within;
        let mut out = Vec::new();
        loop {
            let f = self.next_event(end.checked_duration_since(Instant::now())?)?;
            let done = f.event == event;
            out.push(f);
            if done {
                return Some(out);
            }
        }
    }

    /// Everything that arrives within `within`.
    pub fn collect_for(&self, within: Duration) -> Vec<SseFrame> {
        let end = Instant::now() + within;
        let mut out = Vec::new();
        while let Some(left) = end.checked_duration_since(Instant::now()) {
            match self.rx.recv_timeout(left) {
                Ok(f) => out.push(f),
                Err(_) => break,
            }
        }
        out
    }

    /// Did the server end the stream within `within`?
    pub fn ended(&self, within: Duration) -> bool {
        let end = Instant::now() + within;
        loop {
            let Some(left) = end.checked_duration_since(Instant::now()) else {
                return false;
            };
            match self.rx.recv_timeout(left) {
                Err(mpsc::RecvTimeoutError::Disconnected) => return true,
                Err(mpsc::RecvTimeoutError::Timeout) => return false,
                Ok(_) => {}
            }
        }
    }
}

pub const WAIT: Duration = Duration::from_secs(5);

impl TestPortal {
    /// Opens `GET path` as an event stream. Returns once the response head has arrived.
    pub fn sse(&self, path: &str, token: &str, last_event_id: Option<&str>) -> SseClient {
        let mut req = self
            .agent
            .get(&format!("{}{}", self.base, path))
            .header("Accept", "text/event-stream")
            .header("Authorization", &format!("Bearer {token}"));
        if let Some(id) = last_event_id {
            req = req.header("Last-Event-ID", id);
        }
        let res = req.call().expect("sse request");
        let status = res.status().as_u16();
        let content_type = res
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let (tx, rx) = mpsc::channel();
        if status == 200 {
            std::thread::spawn(move || {
                let reader = std::io::BufReader::new(res.into_body().into_reader());
                let (mut id, mut event, mut data) = (None, String::new(), Vec::<String>::new());
                for line in reader.lines() {
                    let Ok(line) = line else { break };
                    if line.is_empty() {
                        if !event.is_empty() || !data.is_empty() {
                            let f = SseFrame {
                                id: id.take(),
                                event: std::mem::take(&mut event),
                                data: data.join("\n"),
                                comment: None,
                            };
                            data.clear();
                            if tx.send(f).is_err() {
                                return;
                            }
                        }
                    } else if let Some(c) = line.strip_prefix(':') {
                        let f = SseFrame {
                            id: None,
                            event: String::new(),
                            data: String::new(),
                            comment: Some(c.trim().to_string()),
                        };
                        if tx.send(f).is_err() {
                            return;
                        }
                    } else if let Some(v) = line.strip_prefix("id:") {
                        id = Some(v.trim().to_string());
                    } else if let Some(v) = line.strip_prefix("event:") {
                        event = v.trim().to_string();
                    } else if let Some(v) = line.strip_prefix("data:") {
                        data.push(v.strip_prefix(' ').unwrap_or(v).to_string());
                    }
                }
            });
        }
        SseClient {
            status,
            content_type,
            rx,
        }
    }

    /// GET with the response headers.
    pub fn get_with_headers(
        &self,
        path: &str,
        token: Option<&str>,
        headers: &[(&str, &str)],
    ) -> (u16, Vec<(String, String)>, Value) {
        let res = send_retrying(|| {
            let mut req = self.agent.get(&format!("{}{}", self.base, path));
            if let Some(t) = token {
                req = req.header("Authorization", &format!("Bearer {t}"));
            }
            for (k, v) in headers {
                req = req.header(*k, *v);
            }
            req.call()
        });
        let status = res.status().as_u16();
        let hs = res
            .headers()
            .iter()
            .map(|(k, v)| (k.as_str().to_string(), v.to_str().unwrap_or("").to_string()))
            .collect();
        let bytes = res.into_body().read_to_vec().unwrap();
        (
            status,
            hs,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    /// POST JSON with the response headers.
    pub fn post_with_headers(
        &self,
        path: &str,
        token: Option<&str>,
        body: Value,
    ) -> (u16, Vec<(String, String)>, Value) {
        let res = send_retrying(|| {
            let mut req = self.agent.post(&format!("{}{}", self.base, path));
            if let Some(t) = token {
                req = req.header("Authorization", &format!("Bearer {t}"));
            }
            req.send_json(body.clone())
        });
        let status = res.status().as_u16();
        let hs = res
            .headers()
            .iter()
            .map(|(k, v)| (k.as_str().to_string(), v.to_str().unwrap_or("").to_string()))
            .collect();
        let bytes = res.into_body().read_to_vec().unwrap();
        (
            status,
            hs,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }
}

// Run against a pinned executable built from earlier Portal source.
// Start it first: loading a DB already migrated by newer code would be a downgrade, not a rolling upgrade.
pub struct EarlierPortal(std::process::Child);

impl Drop for EarlierPortal {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub fn start_earlier_portal(binary: &std::path::Path) -> (TestPortal, EarlierPortal, std::net::SocketAddr) {
    let dir = tempfile::tempdir().unwrap();
    let listen = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let output = dir.path().join("startup.txt");
    let child = EarlierPortal(std::process::Command::new(binary).arg(dir.path()).arg(listen.to_string())
        .stdin(std::process::Stdio::null()).stdout(std::fs::File::create(&output).unwrap())
        .stderr(std::process::Stdio::null()).spawn().expect("start pinned earlier Portal fixture"));
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
    let setup_code = loop {
        let banner = std::fs::read_to_string(&output).unwrap_or_default();
        if banner.contains("partner-compat-ready") {
            break banner.lines().find_map(|line| line.trim().strip_prefix("Setup code: ")).map(str::to_owned)
                .expect("earlier fixture issued a one-use setup code");
        }
        assert!(std::time::Instant::now() < deadline, "earlier fixture did not become ready");
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    std::fs::remove_file(output).unwrap();
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None)
        .timeout_global(Some(std::time::Duration::from_secs(6))).build().into();
    let p = TestPortal { rt, portal: None, base: format!("http://{listen}/portal/v1"), agent, _dir: Some(dir), setup_code: Some(setup_code) };
    (p, child, listen)
}

pub fn bring_earlier_portal_current(p: &mut TestPortal, child: EarlierPortal, listen: std::net::SocketAddr) {
    drop(child);
    let reopened = p.rt.block_on(mini_portal::serve(mini_portal::PortalConfig {
        data_dir: p._dir.as_ref().unwrap().path().to_path_buf(),
        listen, public_url: Some(format!("http://{listen}")), seed_demo: false, closed: Some(false),
        seed_packages: vec![], federation: Some(true), federation_insecure_local: Some(true), shared_bots: None,
    })).expect("upgrade earlier disposable Portal on the same identity");
    p.portal = Some(reopened);
}
