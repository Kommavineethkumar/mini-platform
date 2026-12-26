//! Automation on engine-pack pages (CONTRACT § 3.1.1) against a real headless Chrome: the same fixture scenarios as
//! the desktop engines (`tools/fixtures/automation`), served by a small server in this file. Real host on port 0,
//! real processes. Skipped when `/usr/bin/google-chrome` or the fixtures are not there.

#![cfg(target_os = "linux")]

use futures_util::StreamExt;
use mini_host::mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, MiniError, MiniResult, SideEffect};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Once};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

const CHROME: &str = "/usr/bin/google-chrome";
const PACK: &str = "dev.test.auto.a";
const BROWSER: &str = "dev.test.auto.browser";
const OTHER: &str = "dev.test.auto.other";

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tools/fixtures/automation")
}

fn ready() -> bool {
    let ok = Path::new(CHROME).exists() && fixtures().join("react.html").exists();
    if !ok {
        eprintln!("skipped: {CHROME} or tools/fixtures/automation is missing");
    }
    ok
}

static INIT: Once = Once::new();

fn init() {
    INIT.call_once(|| {
        // SAFETY: set once, before any host in this test binary starts.
        unsafe {
            std::env::set_var("MINI_ENGINE_LOCAL_DEV_TEST_AUTO_A", CHROME);
            std::env::set_var("MINI_ENGINE_IDLE_MS", "60000");
            // Prompts get their safe answer after 4 s (dialogs, permissions) / 8 s (sign-in, files) instead of 60 / 120.
            std::env::set_var("MINI_PROMPT_BACKSTOP_MS", "4000");
            // With a proxy a page keeps the engine's own way out.
            for name in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"] {
                std::env::remove_var(name);
            }
        }
    });
}

// ---------------------------------------------------------------------------------------------- http

#[derive(Debug)]
struct Resp {
    status: u16,
    body: Value,
}

impl Resp {
    /// The contract's name for an error: `detail.code`, else the wire code.
    fn code(&self) -> String {
        let e = &self.body["error"];
        e["detail"]["code"].as_str().or(e["code"].as_str()).unwrap_or("").to_string()
    }
}

async fn call(method: &str, url: String, token: String, body: Option<Value>) -> Resp {
    let method = method.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let auth = format!("Bearer {token}");
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            m => {
                let b = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
                let r = if m == "PUT" { a.put(&url) } else { a.post(&url) };
                r.header("Authorization", &auth).header("Content-Type", "application/json").send(b).unwrap()
            }
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        Resp { status, body: serde_json::from_str(&text).unwrap_or(Value::String(text)) }
    })
    .await
    .unwrap()
}

// ------------------------------------------------------------------------------------- fixture server

type Seen = Arc<Mutex<Vec<(String, String)>>>;

/// Two origins on loopback: `127.0.0.1` (first party) and `localhost` (third party), like `server.mjs`.
struct Web {
    a: u16,
    b: u16,
    seen: Seen,
}

async fn serve(l: tokio::net::TcpListener, own: u16, other: u16, seen: Seen) {
    loop {
        let Ok((mut s, _)) = l.accept().await else { break };
        let seen = seen.clone();
        tokio::spawn(async move {
            let mut buf = vec![0u8; 16384];
            let mut n = 0;
            while !buf[..n].windows(4).any(|w| w == b"\r\n\r\n") {
                match s.read(&mut buf[n..]).await {
                    Ok(0) | Err(_) => return,
                    Ok(k) => n += k,
                }
                if n == buf.len() {
                    return;
                }
            }
            let head = String::from_utf8_lossy(&buf[..n]).into_owned();
            let target = head.split(' ').nth(1).unwrap_or("/").to_string();
            let (path, query) = target.split_once('?').unwrap_or((target.as_str(), ""));
            let header = |name: &str| head.lines().find_map(|l| l.to_ascii_lowercase().starts_with(&format!("{name}:")).then(|| l[name.len() + 1..].trim().to_string())).unwrap_or_default();
            let param = |k: &str| query.split('&').find_map(|kv| kv.strip_prefix(&format!("{k}=")).map(String::from));
            let (status, ctype, extra, body): (u16, &str, String, Vec<u8>) = match path {
                "/_seen" => {
                    let v: Vec<Value> = seen.lock().unwrap().iter().map(|(p, c)| json!({ "path": p, "cookie": c })).collect();
                    (200, "application/json", "Access-Control-Allow-Origin: *\r\n".into(), serde_json::to_vec(&v).unwrap())
                }
                "/pixel" => {
                    seen.lock().unwrap().push((target.clone(), header("cookie")));
                    // SameSite=None; Secure, so a browser that allows third-party cookies keeps it.
                    let extra = param("set").map(|n| format!("Set-Cookie: {n}=1; Path=/; Max-Age=3600; SameSite=None; Secure\r\n")).unwrap_or_default();
                    (200, "image/gif", extra, base64_gif())
                }
                "/secret" => {
                    // Basic ada:lovelace
                    if header("authorization") == "Basic YWRhOmxvdmVsYWNl" {
                        (200, "text/html; charset=utf-8", String::new(), b"<title>Secret</title><h1 id=\"who\">welcome ada</h1>".to_vec())
                    } else {
                        (401, "text/html; charset=utf-8", "WWW-Authenticate: Basic realm=\"Mini test\"\r\n".into(), b"<title>Denied</title><h1 id=\"who\">denied</h1>".to_vec())
                    }
                }
                "/results" => {
                    let q = param("q").unwrap_or_default().replace('+', " ");
                    (200, "text/html; charset=utf-8", String::new(), format!("<!doctype html><title>Results: {q}</title><h1>Results for {q}</h1>").into_bytes())
                }
                p => {
                    let name = if p == "/" { "index.html" } else { p.rsplit('/').next().unwrap_or("index.html") };
                    match std::fs::read_to_string(fixtures().join(name)) {
                        Ok(t) if !name.contains("..") => (
                            200,
                            "text/html; charset=utf-8",
                            String::new(),
                            t.replace("__OTHER__", &format!("http://localhost:{other}")).replace("__SELF__", &format!("http://127.0.0.1:{own}")).into_bytes(),
                        ),
                        _ => (404, "text/html", String::new(), b"<title>Not found</title>".to_vec()),
                    }
                }
            };
            let reason = match status {
                200 => "OK",
                401 => "Unauthorized",
                _ => "Not Found",
            };
            let head = format!("HTTP/1.1 {status} {reason}\r\nContent-Type: {ctype}\r\nCache-Control: no-store\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = s.write_all(head.as_bytes()).await;
            let _ = s.write_all(&body).await;
        });
    }
}

fn base64_gif() -> Vec<u8> {
    vec![
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 0xFF, 0xFF, 0xFF, 0x21, 0xF9, 4, 1, 0, 0, 0, 0, 0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0x44, 0, 0x3B,
    ]
}

async fn web() -> Web {
    let la = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let lb = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let (a, b) = (la.local_addr().unwrap().port(), lb.local_addr().unwrap().port());
    let seen: Seen = Arc::default();
    tokio::spawn(serve(la, a, b, seen.clone()));
    tokio::spawn(serve(lb, b, a, seen.clone()));
    Web { a, b, seen }
}

// ------------------------------------------------------------------------------------------ the host

fn pkg(dir: &Path, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{}.minipkg", manifest["id"].as_str().unwrap()));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn platform() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "linux-arm64"
    } else {
        "linux64"
    }
}

fn manifest(id: &str, engine: bool) -> Value {
    let mut m = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg", "category": "browser",
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
    });
    if engine {
        m["engine"] = json!({
            "protocol": "mini.webview/1", "family": "chromium", "version": "153.0.1",
            "artifacts": { platform(): { "url": "https://example.invalid/engine.zip", "sha256": "0".repeat(64), "size": 1, "entry": "engine/chrome" } },
            "features": { "devtools": "cdp" }, "channel": "developer", "signer": "google-cft", "source": "chrome-for-testing"
        });
    } else {
        m["capabilities"] = json!([{"id": "host.webview", "reason": "Show web pages"}]);
    }
    m
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    web: Web,
    tok: String,
    other: String,
    ev: mpsc::UnboundedReceiver<Value>,
    /// Every event the app got (kept to check that secrets never appear).
    log: Vec<Value>,
}

async fn start() -> T {
    start_with(vec![]).await
}

/// `caps` may bring a stand-in for the desktop's native `host.webview` provider.
async fn start_with(caps: Vec<Arc<dyn Capability>>) -> T {
    init();
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).capabilities(caps).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let web = web().await;
    let mut t = T { _dir: dir, host, shell, web, tok: String::new(), other: String::new(), ev: mpsc::unbounded_channel().1, log: vec![] };
    for (id, engine) in [(PACK, true), (BROWSER, false), (OTHER, false)] {
        let p = pkg(&pkgs, &manifest(id, engine));
        let r = t.req("POST", "/api/v1/apps/install", &t.shell.clone(), Some(json!({ "source": { "kind": "file", "path": p }, "scope": { "kind": "user" } }))).await;
        assert_eq!(r.status, 200, "{}", r.body);
        if r.body["status"] == "review" {
            let r = t.req("POST", "/api/v1/apps/install/confirm", &t.shell.clone(), Some(json!({ "reviewId": r.body["review"]["id"], "grants": ["host.webview"] }))).await;
            assert_eq!(r.status, 200, "{id}: {}", r.body);
        }
    }
    for (id, slot) in [(BROWSER, 0), (OTHER, 1)] {
        let r = t.req("POST", &format!("/api/v1/apps/{id}/token"), &t.shell.clone(), Some(json!({ "instance": "i1" }))).await;
        let tok = r.body["token"].as_str().unwrap().to_string();
        if slot == 0 {
            t.tok = tok;
        } else {
            t.other = tok;
        }
    }
    let r = t.req("PUT", "/api/v1/settings", &t.shell.clone(), Some(json!({ "browser.engine": PACK }))).await;
    assert_eq!(r.status, 200, "{}", r.body);
    t.ev = t.events(&t.tok.clone()).await;
    t
}

impl T {
    async fn req(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> Resp {
        call(m, format!("{}{p}", self.host.url()), tok.to_string(), body).await
    }
    async fn wv(&self, op: &str, body: Value) -> Resp {
        self.req("POST", &format!("/api/v1/cap/host.webview/{op}"), &self.tok, Some(body)).await
    }
    async fn ok(&self, op: &str, body: Value) -> Value {
        let r = self.wv(op, body).await;
        assert_eq!(r.status, 200, "{op}: {}", r.body);
        r.body
    }
    async fn events(&self, tok: &str) -> mpsc::UnboundedReceiver<Value> {
        let (ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={tok}", self.host.addr)).await.unwrap();
        let (tx, mut rx) = ws.split();
        let (etx, erx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            let _keep = tx;
            while let Some(Ok(m)) = rx.next().await {
                if let Some(v) = m.to_text().ok().and_then(|t| serde_json::from_str::<Value>(t).ok()) {
                    if etx.send(v).is_err() {
                        break;
                    }
                }
            }
        });
        erx
    }
    fn page(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.web.a)
    }
    /// Like `wait`, but an event already read by an earlier wait counts.
    async fn seen(&mut self, what: &str, secs: u64, pred: impl Fn(&Value) -> bool) -> Value {
        if let Some(v) = self.log.iter().find(|v| pred(v)) {
            return v.clone();
        }
        self.wait(what, secs, pred).await
    }
    async fn wait(&mut self, what: &str, secs: u64, pred: impl Fn(&Value) -> bool) -> Value {
        let deadline = Instant::now() + Duration::from_secs(secs);
        loop {
            match tokio::time::timeout(deadline.saturating_duration_since(Instant::now()), self.ev.recv()).await {
                Ok(Some(v)) => {
                    self.log.push(v.clone());
                    if pred(&v) {
                        return v;
                    }
                }
                _ => panic!("timed out waiting for {what}"),
            }
        }
    }
    async fn open(&mut self, url: &str, visible: bool) -> String {
        let r = self.ok("create", json!({ "url": url, "bounds": {"x":0,"y":0,"w":800,"h":600}, "viewInstance": "v1", "visible": visible })).await;
        let id = r["id"].as_str().unwrap().to_string();
        assert!(id.starts_with("cr_"), "{r}");
        id
    }
    async fn loaded(&mut self, id: &str, part: &str) {
        let (id, part) = (id.to_string(), part.to_string());
        self.wait(&format!("loaded {part}"), 30, move |e| e["event"] == "loaded" && e["id"] == id.as_str() && e["url"].as_str().is_some_and(|u| u.contains(&part))).await;
    }
    async fn goto(&mut self, id: &str, url: &str) {
        self.ok("navigate", json!({ "id": id, "url": url })).await;
        let part = url.split("127.0.0.1:").nth(1).and_then(|r| r.split_once('/')).map(|x| format!("/{}", x.1)).unwrap_or_default();
        self.loaded(id, &part).await;
    }
    async fn eval(&self, id: &str, js: &str) -> Value {
        self.ok("eval", json!({ "id": id, "script": js })).await["result"].clone()
    }
    async fn until(&self, id: &str, js: &str, what: &str) -> Value {
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let v = self.eval(id, js).await;
            if v.as_bool().unwrap_or(false) || (v.is_string() && !v.as_str().unwrap().is_empty()) {
                return v;
            }
            assert!(Instant::now() < deadline, "timed out waiting for {what}: {v}");
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    async fn snapshot(&self, id: &str) -> Value {
        self.ok("snapshot", json!({ "id": id })).await
    }
    async fn input(&self, id: &str, a: Value) -> Resp {
        let mut b = a;
        b["id"] = json!(id);
        self.wv("input", b).await
    }
}

/// The ref of the first node with this role and name.
fn find(snap: &Value, role: &str, name: &str) -> String {
    snap["nodes"].as_array().unwrap().iter().find(|n| n["role"] == role && n["name"] == name).unwrap_or_else(|| panic!("no {role} {name:?} in {snap}"))["ref"].as_str().unwrap().to_string()
}

// ---------------------------------------------------------------------------------------------- tests

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn snapshot_fill_frames_console_and_network() {
    if !ready() {
        return;
    }
    let mut t = start().await;

    // The registry says what this engine can do.
    let reg = t.req("GET", "/api/v1/engines", &t.shell.clone(), None).await.body;
    let pack = reg["engines"].as_array().unwrap().iter().find(|e| e["id"] == PACK).unwrap();
    let f = &pack["features"]["automation"];
    assert_eq!((f["snapshot"].clone(), f["trustedInput"].clone(), f["frames"].clone(), f["network"].clone(), f["isolatedWorld"].clone()), (json!(true), json!(true), json!(true), json!("full"), json!(true)), "{f}");
    assert_eq!(f["inspect"], true, "the engine can inspect; developer mode decides whether it does");
    assert_eq!(reg["developerMode"], false);
    assert_eq!(reg["developerModeAllowed"], true);

    // A React-style controlled input: fill reaches the framework's state.
    let id = t.open(&t.page("/react.html"), true).await;
    t.loaded(&id, "/react.html").await;

    // ER1: DRM comes from asking the running browser, not from the manifest (the manifest here claims none).
    let deadline = Instant::now() + Duration::from_secs(15);
    let features = loop {
        let reg = t.req("GET", "/api/v1/engines", &t.shell.clone(), None).await.body;
        let f = reg["engines"].as_array().unwrap().iter().find(|e| e["id"] == PACK).unwrap()["features"].clone();
        if f["drmProbed"] == true || Instant::now() > deadline {
            break f;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    };
    assert_eq!(features["drmProbed"], true, "the browser was asked: {features}");
    assert!(features["drm"].as_array().unwrap().iter().all(|k| k.as_str().is_some_and(|k| k.starts_with("com."))), "{features}");
    let snap = t.snapshot(&id).await;
    assert_eq!(snap["title"], "Controlled input");
    assert!(snap["documentId"].as_str().unwrap().len() >= 5);
    let name = find(&snap, "textbox", "Name");
    let pw = snap["nodes"].as_array().unwrap().iter().find(|n| n["role"] == "textbox" && n["name"] == "Password").unwrap();
    assert!(pw.get("value").is_none(), "password values are never returned: {pw}");
    let r = t.input(&id, json!({ "action": "fill", "ref": name, "text": "Ada" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["trusted"], false);
    assert_eq!(t.eval(&id, "document.getElementById('state').textContent").await, "state:Ada", "the framework saw the value");
    t.ok("input", json!({ "id": id, "action": "check", "ref": find(&snap, "checkbox", "I agree") })).await;
    t.ok("input", json!({ "id": id, "action": "select", "ref": find(&snap, "combobox", "Colour"), "values": ["Blue"] })).await;
    let r = t.ok("input", json!({ "id": id, "action": "click", "ref": find(&snap, "button", "Save") })).await;
    assert_eq!(r["trusted"], true);
    assert_eq!(t.eval(&id, "document.getElementById('saved').textContent").await, "saved:Ada agree=true color=b");

    // Refs: unknown is not_found, one from an older document is stale_ref.
    let r = t.input(&id, json!({ "action": "click", "ref": "garbage" })).await;
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"), "{}", r.body);
    t.goto(&id, &t.page("/search.html")).await;
    let r = t.input(&id, json!({ "action": "click", "ref": name })).await;
    assert_eq!((r.status, r.code().as_str()), (409, "stale_ref"), "{}", r.body);
    let r = t.input(&id, json!({ "action": "click", "ref": "zzzzz-1" })).await;
    assert_eq!(r.code(), "stale_ref", "{}", r.body);
    assert_eq!(t.wv("snapshot", json!({ "id": id, "maxNodes": 0 })).await.code(), "bad_args");

    // Frames: a same-origin and a cross-origin (out-of-process) iframe.
    t.goto(&id, &t.page("/frames.html")).await;
    let fr = t.ok("frames", json!({ "id": id })).await;
    let frames = fr["frames"].as_array().unwrap();
    assert_eq!(frames.len(), 3, "{fr}");
    let main = frames.iter().find(|f| f.get("parentId").is_none()).unwrap();
    assert_eq!(main["crossOrigin"], false);
    let same = frames.iter().find(|f| f["name"] == "same").unwrap();
    let other = frames.iter().find(|f| f["name"] == "other").unwrap();
    assert_eq!((same["crossOrigin"].clone(), same["parentId"].clone()), (json!(false), main["frameId"].clone()));
    assert_eq!((other["crossOrigin"].clone(), other["origin"].clone(), other["parentId"].clone()), (json!(true), json!(format!("http://localhost:{}", t.web.b)), main["frameId"].clone()), "{fr}");
    let snap = t.ok("snapshot", json!({ "id": id, "bounds": true })).await;
    assert_eq!(snap["frames"].as_array().unwrap().len(), 3);
    let nodes = snap["nodes"].as_array().unwrap();
    let inner: Vec<&Value> = nodes.iter().filter(|n| n["name"] == "Inner button").collect();
    assert_eq!(inner.len(), 2, "the cross-origin frame is read too: {snap}");
    let other_node = nodes.iter().find(|n| n["role"] == "iframe" && n["name"] == "other").unwrap();
    assert_eq!(other_node["frame"], other["frameId"]);
    assert!(other_node["children"].as_array().is_some_and(|c| inner.iter().any(|i| c.contains(&i["ref"]))), "{other_node}");
    // Bounds of nodes in the out-of-process frame are in top-viewport pixels (the frame sits right of 400px? no: below the buttons).
    let cross_btn = inner.iter().find(|i| other_node["children"].as_array().unwrap().contains(&i["ref"])).unwrap();
    assert!(cross_btn["bounds"]["y"].as_f64().unwrap() > 40.0, "{cross_btn}");
    // The cross-origin button is clickable (native input is routed into the frame).
    let r = t.ok("input", json!({ "id": id, "action": "click", "ref": cross_btn["ref"] })).await;
    assert_eq!(r["trusted"], true);
    // A snapshot of just that frame.
    let sub = t.ok("snapshot", json!({ "id": id, "frameId": other["frameId"] })).await;
    assert_eq!(sub["nodes"].as_array().unwrap().len(), 1, "{sub}");
    assert_eq!(t.wv("snapshot", json!({ "id": id, "frameId": "nope" })).await.code(), "not_found");

    // Network: the cross-origin frame's own document is in the log (its session attaches after the request starts).
    let inner_url = format!("http://localhost:{}/inner.html", t.web.b);
    let net_deadline = Instant::now() + Duration::from_secs(10);
    let net = loop {
        let net = t.ok("network", json!({ "id": id })).await;
        if net["entries"].as_array().is_some_and(|arr| arr.iter().any(|e| e["url"].as_str().is_some_and(|u| u.starts_with(&inner_url)))) || Instant::now() > net_deadline {
            break net;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    let inner_doc = net["entries"].as_array().unwrap().iter().find(|e| e["url"].as_str().is_some_and(|u| u.starts_with(&inner_url))).unwrap_or_else(|| panic!("the cross-origin iframe's document is missing from network: {net}"));
    assert_eq!((inner_doc["type"].clone(), inner_doc["status"].clone(), inner_doc["method"].clone()), (json!("document"), json!(200), json!("GET")), "{inner_doc}");

    // Console and network.
    t.goto(&id, &t.page("/console.html")).await;
    let id2 = id.clone();
    t.seen("console error event", 10, move |e| e["event"] == "console" && e["id"] == id2.as_str() && e["level"] == "error").await;
    let deadline = Instant::now() + Duration::from_secs(10);
    let con = loop {
        let c = t.ok("console", json!({ "id": id })).await;
        if c["entries"].as_array().unwrap().iter().any(|e| e["text"].as_str().is_some_and(|x| x.contains("Uncaught Error: uncaught boom"))) || Instant::now() > deadline {
            break c;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    let es = con["entries"].as_array().unwrap();
    let err = es.iter().find(|e| e["level"] == "error" && e["text"].as_str().unwrap().contains("mini-test-error")).unwrap_or_else(|| panic!("{con}"));
    assert!(err["text"].as_str().unwrap().contains("{a: 1}"), "{err}");
    assert!(err["source"].as_str().unwrap().contains("/console.html") && err["line"].as_u64().unwrap() > 0, "{err}");
    assert!(es.iter().any(|e| e["level"] == "warning" && e["text"] == "careful 42"), "{con}");
    assert!(es.iter().any(|e| e["level"] == "log" && e["text"] == "hello log"), "{con}");
    assert!(es.iter().any(|e| e["text"].as_str().unwrap().contains("Uncaught Error: uncaught boom")), "{con}");
    let only = t.ok("console", json!({ "id": id, "levels": ["error"] })).await;
    assert!(only["entries"].as_array().unwrap().iter().all(|e| e["level"] == "error"));
    let next = con["next"].as_u64().unwrap();
    assert!(t.ok("console", json!({ "id": id, "since": next })).await["entries"].as_array().unwrap().is_empty());
    assert_eq!(t.wv("console", json!({ "id": id, "levels": ["loud"] })).await.code(), "bad_args");
    let deadline = Instant::now() + Duration::from_secs(10);
    let net = loop {
        let n = t.ok("network", json!({ "id": id })).await;
        let have = |part: &str| n["entries"].as_array().unwrap().iter().any(|e| e["url"].as_str().unwrap().contains(part));
        if have("/pixel?probe=net") || Instant::now() > deadline {
            break n;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    assert_eq!(net["complete"], true);
    let ne = net["entries"].as_array().unwrap();
    let doc = ne.iter().find(|e| e["type"] == "document" && e["url"].as_str().unwrap().ends_with("/console.html")).unwrap_or_else(|| panic!("{net}"));
    assert_eq!((doc["method"].clone(), doc["status"].clone()), (json!("GET"), json!(200)));
    assert!(doc["bytes"].as_u64().unwrap() > 0 && doc["ms"].is_u64());
    let px = ne.iter().find(|e| e["url"].as_str().unwrap().contains("/pixel?probe=net")).unwrap_or_else(|| panic!("{net}"));
    assert_eq!((px["type"].clone(), px["status"].clone()), (json!("fetch"), json!(200)));

    // Ownership: another app can use none of it.
    for (op, body) in [("snapshot", json!({ "id": id })), ("frames", json!({ "id": id })), ("console", json!({ "id": id })), ("network", json!({ "id": id })), ("input", json!({ "id": id, "action": "hover", "point": {"x":1,"y":1} })), ("capture", json!({ "id": id, "area": "fullPage" })), ("inspect", json!({ "id": id }))] {
        let r = t.req("POST", &format!("/api/v1/cap/host.webview/{op}"), &t.other.clone(), Some(body)).await;
        assert_eq!(r.status, 403, "{op}: {}", r.body);
    }
    // Inspecting needs developer mode, and says so.
    let r = t.wv("inspect", json!({ "id": id })).await;
    assert_eq!((r.status, r.code().as_str()), (403, "forbidden"), "{}", r.body);
    assert_eq!(r.body["error"]["detail"]["reason"], "developer_mode_off", "{}", r.body);
    // The built-in engine's pages are gated by the same door, before the window is asked anything.
    let r = t.wv("inspect", json!({ "id": "wv_builtin" })).await;
    assert_eq!((r.status, r.body["error"]["detail"]["reason"].clone()), (403, json!("developer_mode_off")), "{}", r.body);
    // The setting is the person's alone: an app cannot write it, and only a boolean is accepted.
    let r = t.req("PUT", "/api/v1/settings", &t.tok.clone(), Some(json!({ "developer.mode": true }))).await;
    assert_eq!(r.status, 403, "{}", r.body);
    let r = t.req("PUT", "/api/v1/settings", &t.shell.clone(), Some(json!({ "developer.mode": "yes" }))).await;
    assert_eq!(r.status, 400, "{}", r.body);
    // The desktop-only ops are not for apps
    for op in ["devtools.window", "devtools.mode"] {
        let r = t.wv(op, json!({ "enabled": true, "url": "http://127.0.0.1:1/devtools/inspector.html" })).await;
        // headless there is no such op at all (404); with a window it is forbidden (403, tested in mini-desktop)
        assert!(matches!(r.status, 403 | 404), "{op}: {}", r.body);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn developer_mode_preserves_browser_process_and_live_document() {
    if !ready() { return; }
    let mut t = start().await;
    let id = t.open(&t.page("/react.html"), true).await;
    t.loaded(&id,"/react.html").await;
    t.ok("eval",json!({"id":id,"script":"window.liveMarker = {value:42}; true"})).await;
    let running = |reg: &Value| reg["engines"].as_array().unwrap().iter().find(|e|e["id"]==PACK).unwrap()["running"][0]["pid"].clone();
    let pid=running(&t.req("GET","/api/v1/engines",&t.shell,None).await.body);
    assert_eq!(t.req("PUT","/api/v1/settings",&t.tok,Some(json!({"developer.mode":true}))).await.status,403);
    for enabled in [true,false] {
        let r=t.req("PUT","/api/v1/settings",&t.shell,Some(json!({"developer.mode":enabled}))).await;
        assert_eq!(r.status,200,"{}",r.body);
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(running(&t.req("GET","/api/v1/engines",&t.shell,None).await.body),pid);
        assert_eq!(t.ok("eval",json!({"id":id,"script":"window.liveMarker.value"})).await["result"],42);
    }
    let act=t.req("GET","/api/v1/activity?limit=50",&t.shell,None).await.body;
    let rows=act.as_array().cloned().or_else(||act["events"].as_array().cloned()).unwrap_or_default();
    assert_eq!(rows.iter().filter(|r|r["kind"]=="settings.developerMode").count(),2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn native_input_works_on_background_pages_and_dialogs_wait_for_answers() {
    if !ready() {
        return;
    }
    let mut t = start().await;

    // A page nobody is looking at (no frames stream): the click is still a real one.
    let id = t.open(&t.page("/click.html"), false).await;
    t.loaded(&id, "/click.html").await;
    let snap = t.snapshot(&id).await;
    let go = find(&snap, "button", "Go");
    let r = t.ok("input", json!({ "id": id, "action": "click", "ref": go })).await;
    assert_eq!(r["trusted"], true);
    t.until(&id, "document.title === 'clicked trusted=true'", "a trusted click").await;
    // Typing sends key events per character.
    let field = find(&snap, "textbox", "Field");
    t.ok("input", json!({ "id": id, "action": "type", "ref": field, "text": "ab" })).await;
    let log = t.eval(&id, "document.getElementById('log').textContent").await;
    assert!(log.as_str().unwrap().contains("key-a:true") && log.as_str().unwrap().contains("input:true"), "{log}");
    assert_eq!(t.eval(&id, "document.getElementById('field').value").await, "ab");
    t.ok("input", json!({ "id": id, "action": "type", "ref": field, "text": "Z", "clear": true })).await;
    assert_eq!(t.eval(&id, "document.getElementById('field').value").await, "Z", "clear replaces the old text");
    t.ok("input", json!({ "id": id, "action": "press", "key": "Control+a" })).await;
    t.ok("input", json!({ "id": id, "action": "press", "key": "Backspace" })).await;
    assert_eq!(t.eval(&id, "document.getElementById('field').value").await, "", "a chord and a key");
    // Scroll, hover, double and right click.
    t.ok("input", json!({ "id": id, "action": "scroll", "delta": {"x": 0, "y": 400} })).await;
    t.until(&id, "window.scrollY > 100", "the wheel scroll").await;
    for a in [json!({ "action": "hover", "ref": go }), json!({ "action": "dblclick", "ref": go }), json!({ "action": "rightclick", "point": {"x": 5, "y": 5} })] {
        let r = t.input(&id, a.clone()).await;
        assert_eq!((r.status, r.body["trusted"].clone()), (200, json!(true)), "{a}: {}", r.body);
    }
    // events xor action.
    assert_eq!(t.wv("input", json!({ "id": id, "events": [], "action": "hover", "point": {"x":1,"y":1} })).await.code(), "bad_args");
    assert_eq!(t.wv("input", json!({ "id": id })).await.code(), "bad_args");
    assert_eq!(t.input(&id, json!({ "action": "click" })).await.code(), "bad_args");
    assert_eq!(t.input(&id, json!({ "action": "press", "key": "Hyper+q" })).await.code(), "bad_args");

    // Search: type, then Enter; the page navigates.
    t.goto(&id, &t.page("/search.html")).await;
    let snap = t.snapshot(&id).await;
    let q = find(&snap, "searchbox", "Search");
    t.ok("input", json!({ "id": id, "action": "type", "ref": q, "text": "mini browser" })).await;
    let r = t.ok("input", json!({ "id": id, "action": "press", "key": "Enter" })).await;
    assert_eq!(r["navigated"], true, "Enter submitted the form: {r}");
    t.loaded(&id, "/results").await;
    assert_eq!(t.eval(&id, "document.title").await, "Results: mini browser");

    // Capture areas.
    t.goto(&id, &t.page("/click.html")).await;
    let vp = t.ok("capture", json!({ "id": id })).await;
    assert_eq!((vp["mime"].clone(), vp["width"].clone(), vp["height"].clone(), vp["scale"].clone()), (json!("image/png"), json!(800), json!(600), json!(1.0)), "viewport");
    assert_eq!(vp["png"], vp["data"], "the § 3.6 shape is still there");
    let full = t.ok("capture", json!({ "id": id, "area": "fullPage", "format": "jpeg", "quality": 60 })).await;
    assert_eq!(full["mime"], "image/jpeg");
    assert!(full["height"].as_u64().unwrap() >= 3000, "{}", full["height"]);
    let part = t.ok("capture", json!({ "id": id, "area": {"x": 0, "y": 0, "w": 100, "h": 50} })).await;
    assert_eq!((part["width"].clone(), part["height"].clone()), (json!(100), json!(50)));
    let el = t.ok("capture", json!({ "id": id, "area": { "ref": find(&t.snapshot(&id).await, "button", "Go") } })).await;
    assert!(el["width"].as_u64().unwrap() > 20 && el["height"].as_u64().unwrap() > 10, "{}", el["width"]);
    assert_eq!(t.wv("capture", json!({ "id": id, "area": "everything" })).await.code(), "bad_args");

    // Dialogs: the click returns, the page waits, a snapshot refuses, and the answer reaches the page.
    t.goto(&id, &t.page("/dialogs.html")).await;
    let snap = t.snapshot(&id).await;
    let started = Instant::now();
    let r = t.ok("input", json!({ "id": id, "action": "click", "ref": find(&snap, "button", "Confirm") })).await;
    assert_eq!(r["trusted"], true);
    assert!(started.elapsed() < Duration::from_secs(10), "the click did not wait for the dialog");
    let d = t.wait("dialog", 10, |e| e["event"] == "dialog").await;
    assert_eq!((d["kind"].clone(), d["message"].clone()), (json!("confirm"), json!("Delete everything?")), "{d}");
    let rq = d["requestId"].as_str().unwrap().to_string();
    let r = t.wv("snapshot", json!({ "id": id })).await;
    assert_eq!((r.status, r.body["error"]["detail"]["reason"].clone()), (409, json!("dialog_open")), "{}", r.body);
    assert_eq!(t.wv("answerDialog", json!({ "id": id, "requestId": "rq_nope", "accept": true })).await.code(), "not_found");
    assert_eq!(t.wv("answerAuth", json!({ "id": id, "requestId": rq, "cancel": true })).await.code(), "bad_args", "the wrong kind of answer");
    t.ok("answerDialog", json!({ "id": id, "requestId": rq, "accept": true })).await;
    assert_eq!(t.wv("answerDialog", json!({ "id": id, "requestId": rq, "accept": true })).await.code(), "not_found", "answered once");
    t.until(&id, "document.getElementById('out').textContent === 'confirm:true'", "the confirm result").await;
    // Dismissing, and a prompt with text.
    let snap = t.snapshot(&id).await;
    t.ok("input", json!({ "id": id, "action": "click", "ref": find(&snap, "button", "Confirm") })).await;
    let d = t.wait("second dialog", 10, |e| e["event"] == "dialog").await;
    t.ok("answerDialog", json!({ "id": id, "requestId": d["requestId"], "accept": false })).await;
    t.until(&id, "document.getElementById('out').textContent === 'confirm:false'", "the dismissed confirm").await;
    t.ok("input", json!({ "id": id, "action": "click", "ref": find(&snap, "button", "Prompt") })).await;
    let d = t.wait("prompt", 10, |e| e["event"] == "dialog" && e["kind"] == "prompt").await;
    assert_eq!(d["defaultText"], "Grace");
    t.ok("answerDialog", json!({ "id": id, "requestId": d["requestId"], "accept": true, "text": "Zed" })).await;
    t.until(&id, "document.getElementById('out').textContent === 'prompt:Zed'", "the prompt text").await;
    t.ok("input", json!({ "id": id, "action": "click", "ref": find(&snap, "button", "Alert") })).await;
    let d = t.wait("alert", 10, |e| e["event"] == "dialog" && e["kind"] == "alert").await;
    t.ok("answerDialog", json!({ "id": id, "requestId": d["requestId"], "accept": true })).await;
    t.until(&id, "document.getElementById('out').textContent === 'alert:done'", "the alert").await;
}

/// Pages are tabs of one window, and Chrome draws only the one in front. A page behind it is pictured at once all the same, also
/// right after it went somewhere, and the page a person looks at goes on drawing meanwhile.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_page_behind_another_is_pictured_at_once_and_the_one_in_front_goes_on() {
    if !ready() {
        return;
    }
    let mut t = start().await;
    // First with nothing but the blank page the host keeps ready in front, which draws nothing itself. A picture of the whole page
    // or of a part changes the page's size for a moment, and the next one needs a new frame: that is the one that could wait.
    let behind = t.open(&t.page("/click.html"), false).await;
    t.loaded(&behind, "/click.html").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let mut slow = Vec::new();
    for n in 0..8 {
        t.goto(&behind, &t.page(if n % 2 == 0 { "/search.html" } else { "/click.html" })).await;
        for area in [json!("viewport"), json!("fullPage"), json!({"x": 0, "y": 0, "w": 100, "h": 50}), json!({"x": 10, "y": 10, "w": 60, "h": 30})] {
            let at = Instant::now();
            t.ok("capture", json!({ "id": behind, "area": area })).await;
            slow.push(at.elapsed());
        }
    }
    // Chrome gives up waiting for a frame after some three seconds; one slow picture on a busy computer is not that.
    assert!(slow.iter().filter(|d| **d > Duration::from_secs(2)).count() <= 1, "pictures waited for a frame: {slow:?}");

    let front = t.open(&t.page("/search.html"), true).await;
    t.loaded(&front, "/search.html").await;
    t.eval(&front, "window.n=0;(function f(){window.n++;requestAnimationFrame(f)})();true").await;
    for path in ["/search.html", "/click.html", "/search.html"] {
        let before = t.eval(&front, "window.n").await.as_u64().unwrap();
        t.goto(&behind, &t.page(path)).await;
        let shot = t.ok("capture", json!({ "id": behind })).await;
        assert_eq!((shot["width"].clone(), shot["height"].clone()), (json!(800), json!(600)));
        t.until(&front, &format!("window.n > {before} + 5"), "the page in front goes on drawing").await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn fixture_c_ac2_site_permissions_and_http_auth() {
    assert!(ready(), "AC-2 requires real Chrome and the automation pages");
    let mut t = start().await;
    check_site_permissions_and_http_auth(&mut t).await;
}

async fn check_site_permissions_and_http_auth(t: &mut T) -> (String, String) {
    // HTTP auth: the request is reported, cancelling shows the 401 page, answering logs in.
    let id = t.open(&t.page("/secret"), true).await;
    let a = t.wait("authRequest", 20, |e| e["event"] == "authRequest").await;
    assert_eq!((a["scheme"].clone(), a["realm"].clone(), a["isProxy"].clone(), a["host"].clone()), (json!("basic"), json!("Mini test"), json!(false), json!(format!("127.0.0.1:{}", t.web.a))), "{a}");
    assert_eq!(t.wv("answerAuth", json!({ "id": id, "requestId": "wrong-request", "username": "ada", "password": "lovelace" })).await.code(), "not_found");
    t.ok("answerAuth", json!({ "id": id, "requestId": a["requestId"], "cancel": true })).await;
    t.loaded(&id, "/secret").await;
    assert_eq!(t.eval(&id, "document.getElementById('who').textContent").await, "denied");
    assert_eq!(t.wv("answerAuth", json!({ "id": id, "requestId": a["requestId"], "username": "ada", "password": "lovelace" })).await.code(), "not_found");
    t.ok("navigate", json!({ "id": id, "url": t.page("/secret?again=1") })).await;
    let a = t.wait("second authRequest", 20, |e| e["event"] == "authRequest").await;
    assert_eq!(t.wv("answerAuth", json!({ "id": id, "requestId": a["requestId"], "username": "ada" })).await.code(), "bad_args", "a password is required");
    t.ok("answerAuth", json!({ "id": id, "requestId": a["requestId"], "username": "ada", "password": "lovelace" })).await;
    t.loaded(&id, "/secret?again=1").await;
    assert_eq!(t.eval(&id, "document.getElementById('who').textContent").await, "welcome ada", "401 answered");
    assert_eq!(t.eval(&id, "document.title").await, "Secret");
    assert!(!serde_json::to_string(&t.log).unwrap().contains("lovelace"), "the password is in no event");

    // Permissions: the page asks, the person answers, the browser enforces.
    t.goto(&id, &t.page("/media.html")).await;
    let snap = t.snapshot(&id).await;
    let mic = find(&snap, "button", "Microphone");
    t.ok("input", json!({ "id": id, "action": "click", "ref": mic })).await;
    let p = t.wait("permission", 15, |e| e["event"] == "permission").await;
    assert_eq!((p["permission"].clone(), p["origin"].clone()), (json!("microphone"), json!(format!("http://127.0.0.1:{}", t.web.a))), "{p}");
    assert_eq!(t.wv("answerPermission", json!({ "id": id, "requestId": "wrong-request", "allow": true })).await.code(), "not_found");
    t.ok("answerPermission", json!({ "id": id, "requestId": p["requestId"], "allow": false })).await;
    let out = t.until(&id, "(() => { const o = document.getElementById('out').textContent; return o !== 'asking' && o !== 'idle' ? o : ''; })()", "a denied request").await;
    // The page is refused: NotAllowedError, or NotFoundError on a machine with no microphone (Chrome checks devices first).
    assert!(out.as_str().unwrap().starts_with("error:"), "denied means the page is refused: {out}");
    t.eval(&id, "navigator.permissions.query({name:'microphone'}).then(s => { window.__ps = s.state; })").await;
    assert_eq!(t.until(&id, "window.__ps", "the permission state").await, "denied", "the browser's own state says denied");
    t.eval(&id, "document.getElementById('out').textContent = 'idle'").await;
    // Allowed: the browser lets the call through (this machine has no microphone, which is a different error).
    t.ok("input", json!({ "id": id, "action": "click", "ref": mic })).await;
    let p = t.wait("second permission", 15, |e| e["event"] == "permission").await;
    t.ok("answerPermission", json!({ "id": id, "requestId": p["requestId"], "allow": true, "remember": true })).await;
    let out = t.until(&id, "(() => { const o = document.getElementById('out').textContent; return o !== 'asking' && o !== 'idle' && o !== 'denied-seen' ? o : ''; })()", "an allowed request").await;
    t.eval(&id, "window.__ps = ''; navigator.permissions.query({name:'microphone'}).then(s => { window.__ps = s.state; })").await;
    assert_eq!(t.until(&id, "window.__ps", "the permission state").await, "granted", "allowed and remembered ({out})");
    (id, mic)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn fixture_c_ac3_third_party_cookie_allow_and_block() {
    assert!(ready(), "AC-3 requires real Chrome and the automation pages");
    let mut t = start().await;
    let id = t.open("about:blank", true).await;
    for (policy, phase) in [("allow", "initial"), ("block", "blocked"), ("allow", "restored")] {
        t.ok("setStorePolicy", json!({ "store": "personal", "thirdPartyCookies": policy })).await;
        t.goto(&id, &t.page(&format!("/cookie.html?set={phase}"))).await;
        t.until(&id, "document.title === 'pixel loaded'", "the third-party cookie setter").await;
        if policy == "block" {
            t.eval(&id, "document.cookie = 'first_party=1; Path=/'").await;
        }
        t.goto(&id, &t.page(&format!("/cookie.html?probe={phase}"))).await;
        t.until(&id, "document.title === 'pixel loaded'", "the third-party cookie probe").await;
        if policy == "block" {
            assert_eq!(t.eval(&id, "document.cookie.split('; ').includes('first_party=1')").await, true, "first-party cookie under Block");
        }
        let path = format!("/pixel?probe={phase}");
        let seen = t.web.seen.lock().unwrap();
        let (_, header) = seen.iter().find(|(p, _)| p == &path).expect("missing third-party probe request");
        let has = |pair| header.split(';').any(|c| c.trim() == pair);
        assert_eq!(has("initial=1"), policy == "allow", "{phase}: Cookie header {header:?}");
        assert!(!has("blocked=1"), "{phase}: cookie set under Block was sent: {header:?}");
        if phase == "restored" {
            assert!(has("restored=1"), "new cookie after restoring Allow: {header:?}");
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn auth_permissions_file_choosers_and_cookie_policy() {
    if !ready() {
        return;
    }
    let mut t = start().await;

    let (id, mic) = check_site_permissions_and_http_auth(&mut t).await;
    // A remembered decision is applied without asking again.
    while t.ev.try_recv().is_ok() {}
    t.eval(&id, "document.getElementById('out').textContent = 'idle'").await;
    t.ok("input", json!({ "id": id, "action": "click", "ref": mic })).await;
    t.until(&id, "(() => { const o = document.getElementById('out').textContent; return o !== 'asking' && o !== 'idle' ? o : ''; })()", "the remembered answer").await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    while let Ok(e) = t.ev.try_recv() {
        assert_ne!(e["event"], "permission", "asked again: {e}");
    }

    // File chooser: reported with what the input accepts; the app cannot pick files here (no host dialog), and can cancel.
    t.goto(&id, &t.page("/files.html")).await;
    let snap = t.snapshot(&id).await;
    t.ok("input", json!({ "id": id, "action": "click", "ref": find(&snap, "button", "Upload") })).await;
    let c = t.wait("fileChooser", 15, |e| e["event"] == "fileChooser").await;
    assert_eq!((c["multiple"].clone(), c["accept"].clone()), (json!(true), json!(["image/png", ".txt"])), "{c}");
    let r = t.wv("answerFileChooser", json!({ "id": id, "requestId": c["requestId"], "pick": true })).await;
    assert_eq!((r.status, r.code().as_str()), (422, "unsupported"), "{}", r.body);
    assert_eq!(t.wv("answerFileChooser", json!({ "id": id, "requestId": c["requestId"] })).await.code(), "bad_args");
    let r = t.ok("answerFileChooser", json!({ "id": id, "requestId": c["requestId"], "cancel": true })).await;
    assert_eq!(r["picked"], 0);
    assert_eq!(t.eval(&id, "document.getElementById('f').files.length").await, 0);

    // Third-party cookies: allowed by the store policy, then blocked, on the same open page.
    let cookie = |t: &T, name: &str| {
        let seen = t.web.seen.lock().unwrap();
        seen.iter().rev().find(|(p, _)| p.contains(&format!("probe=1&n={name}"))).map(|(_, c)| c.clone())
    };
    t.ok("setStorePolicy", json!({ "store": "personal", "thirdPartyCookies": "allow" })).await;
    let sid = t.open("about:blank", true).await; // a page created after the policy
    for (policy, name) in [("allow", "ca"), ("block", "cb")] {
        t.ok("setStorePolicy", json!({ "store": "personal", "thirdPartyCookies": policy })).await;
        t.goto(&sid, &t.page(&format!("/cookie.html?set={name}"))).await;
        t.until(&sid, "document.title === 'pixel loaded'", "the third-party image").await;
        t.goto(&sid, &t.page(&format!("/cookie.html?probe=1&n={name}"))).await;
        t.until(&sid, "document.title === 'pixel loaded'", "the probe image").await;
        let sent = cookie(&t, name).unwrap_or_else(|| panic!("the probe request was not seen"));
        if policy == "allow" {
            assert!(sent.contains(&format!("{name}=1")), "third-party cookie sent under allow: {sent:?}");
        } else {
            assert!(!sent.contains(&format!("{name}=1")), "third-party cookie blocked: {sent:?}");
        }
    }
    assert_eq!(t.wv("setStorePolicy", json!({ "store": "personal", "thirdPartyCookies": "maybe" })).await.code(), "bad_args");
    // On create, too.
    let r = t.ok("create", json!({ "url": t.page("/cookie.html?set=cc"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v2", "thirdPartyCookies": "allow" })).await;
    let cid = r["id"].as_str().unwrap().to_string();
    t.until(&cid, "document.title === 'pixel loaded'", "the create-policy image").await;
    t.goto(&cid, &t.page("/cookie.html?probe=1&n=cc")).await;
    t.until(&cid, "document.title === 'pixel loaded'", "the create-policy probe").await;
    assert!(cookie(&t, "cc").unwrap().contains("cc=1"), "thirdPartyCookies on create");

    // Overlay: draws in the page's isolated world, ignores pointer events, and clears.
    t.goto(&id, &t.page("/click.html")).await;
    let snap = t.snapshot(&id).await;
    let go = find(&snap, "button", "Go");
    t.ok("overlay", json!({ "id": id, "highlight": go, "label": "Agent", "cursor": {"x": 50, "y": 50}, "frame": "agent" })).await;
    // The overlay lives in a closed shadow root, so the page can neither see nor reach it, and it does not block clicks.
    assert_eq!(t.eval(&id, "document.body.children.length + document.documentElement.children.length").await.as_u64().unwrap() >= 2, true);
    t.ok("input", json!({ "id": id, "action": "click", "ref": go })).await;
    t.until(&id, "document.title === 'clicked trusted=true'", "a click through the overlay").await;
    t.ok("overlay", json!({ "id": id, "clear": true })).await;
    assert_eq!(t.wv("overlay", json!({ "id": id })).await.code(), "bad_args");
}

/// An agent op issued while a dialog is open must not hang until the 20 s CDP limit or the 60 s backstop: through the router it
/// answers at once (`conflict` / `dialog_open`) for everything that needs the paused page, and ops that read host-side buffers work.
/// (The Browser app turns this into `blocked_by_dialog` before it calls any op; see apps/browser/src/agentPrompts.ts.)
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ops_issued_during_an_open_dialog_return_promptly() {
    if !ready() {
        return;
    }
    let mut t = start().await;
    let id = t.open(&t.page("/dialogs.html"), false).await;
    t.loaded(&id, "/dialogs.html").await;
    let snap = t.snapshot(&id).await;
    let go = find(&snap, "button", "Confirm");
    t.ok("input", json!({ "id": id, "action": "click", "ref": go })).await;
    let d = t.wait("dialog", 10, |e| e["event"] == "dialog").await;
    let rq = d["requestId"].as_str().unwrap().to_string();

    let quick = Duration::from_secs(2);
    for (op, body) in [
        ("snapshot", json!({ "id": id })),
        ("frames", json!({ "id": id })),
        ("capture", json!({ "id": id })),
        ("input", json!({ "id": id, "action": "hover", "point": {"x": 5, "y": 5} })),
        ("input", json!({ "id": id, "action": "fill", "ref": find(&snap, "button", "Alert"), "text": "x" })),
    ] {
        let started = Instant::now();
        let r = t.wv(op, body).await;
        assert!(started.elapsed() < quick, "{op} waited {:?} behind the dialog", started.elapsed());
        assert_eq!((r.status, r.body["error"]["detail"]["reason"].clone()), (409, json!("dialog_open")), "{op}: {}", r.body);
    }
    // Host-side buffers do not need the paused page.
    for (op, body) in [("console", json!({ "id": id })), ("network", json!({ "id": id }))] {
        let started = Instant::now();
        let r = t.wv(op, body).await;
        assert!(started.elapsed() < quick, "{op} waited {:?} behind the dialog", started.elapsed());
        assert_eq!(r.status, 200, "{op}: {}", r.body);
    }
    // `overlay` and `eval` answer `dialog_open` at once too (checked in held_prompts_outlive_the_backstop_…).
    t.ok("answerDialog", json!({ "id": id, "requestId": rq, "accept": false })).await;
}


/// A stand-in for the desktop: it offers the host-internal `files.pick` op and answers with one file, so the Chromium
/// pack's `answerFileChooser {pick: true}` runs end to end (the real dialog is checked on a desktop).
struct FakeDesktop {
    file: PathBuf,
    asked: Arc<Mutex<Vec<(Actor, Value)>>>,
}

impl Capability for FakeDesktop {
    fn id(&self) -> &'static str {
        "host.webview"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["files.pick"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::Local
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let (file, asked) = (self.file.clone(), self.asked.clone());
        Box::pin(async move {
            if call.op != "files.pick" {
                return Err(MiniError::not_found("no such op"));
            }
            asked.lock().unwrap().push((call.actor.clone(), json!({ "app": call.app_id, "args": call.args })));
            if !matches!(call.actor, Actor::System) {
                return Err(MiniError::forbidden("system only"));
            }
            Ok(CapOutput::Json(json!({ "paths": [file.display().to_string()] })))
        })
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn file_chooser_pick_runs_through_the_hosts_dialog_and_the_app_never_sees_the_path() {
    if !ready() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("secret-report.txt");
    std::fs::write(&file, "hello").unwrap();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let mut t = start_with(vec![Arc::new(FakeDesktop { file: file.clone(), asked: asked.clone() })]).await;

    // The registry says a picker exists.
    let reg = t.req("GET", "/api/v1/engines", &t.shell.clone(), None).await.body;
    let pack = reg["engines"].as_array().unwrap().iter().find(|e| e["id"] == PACK).unwrap();
    assert_eq!(pack["features"]["automation"]["filePicker"], true, "{pack}");

    let id = t.open(&t.page("/files.html"), true).await;
    t.loaded(&id, "/files.html").await;
    let snap = t.snapshot(&id).await;
    t.ok("input", json!({ "id": id, "action": "click", "ref": find(&snap, "button", "Upload") })).await;
    let c = t.wait("fileChooser", 15, |e| e["event"] == "fileChooser").await;
    let r = t.ok("answerFileChooser", json!({ "id": id, "requestId": c["requestId"], "pick": true })).await;
    assert_eq!(r["picked"], 1, "{r}");
    assert_eq!(t.eval(&id, "document.getElementById('f').files.length").await, 1);
    assert_eq!(t.eval(&id, "document.getElementById('f').files[0].name").await, "secret-report.txt");
    // The dialog was asked by Mini itself, for this app's window, with what the input accepts.
    {
        let a = asked.lock().unwrap();
        assert_eq!(a.len(), 1);
        assert!(matches!(a[0].0, Actor::System));
        assert_eq!((a[0].1["app"].clone(), a[0].1["args"]["viewInstance"].clone(), a[0].1["args"]["multiple"].clone()), (json!(BROWSER), json!("i1"), json!(true)), "the token's view, not the create body's: {:?}", a[0].1);
        assert_eq!(a[0].1["args"]["accept"], json!(["image/png", ".txt"]));
    }
    // Neither the reply nor any event carries a path.
    let seen = serde_json::to_string(&t.log).unwrap() + &r.to_string();
    assert!(!seen.contains("secret-report") && !seen.contains(dir.path().to_str().unwrap()), "a path leaked: {seen}");
    // The request is used up; cancelling a second chooser still works.
    assert_eq!(t.wv("answerFileChooser", json!({ "id": id, "requestId": c["requestId"], "pick": true })).await.code(), "not_found");
    // The dialog op is Mini's own: an app cannot call it, with or without a page.
    for body in [json!({ "multiple": true }), json!({ "id": id })] {
        let r = t.wv("files.pick", body).await;
        assert_eq!((r.status, r.code().as_str()), (403, "forbidden"), "{}", r.body);
    }
    assert_eq!(asked.lock().unwrap().len(), 1, "no second dialog");
}

/// `holdPrompt` keeps a prompt past its backstop (4 s here instead of 60 s), up to 30 minutes; one that is not held is
/// dismissed at the backstop. `overlay` and `eval` answer `dialog_open` at once.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn held_prompts_outlive_the_backstop_and_eval_and_overlay_do_not_wait_behind_a_dialog() {
    if !ready() {
        return;
    }
    let mut t = start().await;
    let id = t.open(&t.page("/dialogs.html"), true).await;
    t.loaded(&id, "/dialogs.html").await;
    let snap = t.snapshot(&id).await;
    let confirm = find(&snap, "button", "Confirm");

    // 1. A dialog that is held lives on, and refuses overlay and eval at once.
    t.ok("input", json!({ "id": id, "action": "click", "ref": confirm })).await;
    let d = t.wait("dialog", 10, |e| e["event"] == "dialog").await;
    let rq = d["requestId"].as_str().unwrap().to_string();
    let opened = Instant::now();
    let quick = Duration::from_secs(2);
    for (op, body) in [
        ("overlay", json!({ "id": id, "cursor": {"x": 5, "y": 5} })),
        ("overlay", json!({ "id": id, "clear": true })),
        ("eval", json!({ "id": id, "script": "1 + 1" })),
        ("find", json!({ "id": id, "text": "x" })),
    ] {
        let started = Instant::now();
        let r = t.wv(op, body).await;
        assert!(started.elapsed() < quick, "{op} waited {:?} behind the dialog", started.elapsed());
        assert_eq!((r.status, r.body["error"]["detail"]["reason"].clone()), (409, json!("dialog_open")), "{op}: {}", r.body);
    }
    // holdPrompt: strangers and nonsense are refused, the owner's request is held.
    assert_eq!(t.req("POST", "/api/v1/cap/host.webview/holdPrompt", &t.other.clone(), Some(json!({ "id": id, "requestId": rq }))).await.status, 403);
    assert_eq!(t.wv("holdPrompt", json!({ "id": id, "requestId": "rq_nope" })).await.code(), "not_found");
    assert_eq!(t.wv("holdPrompt", json!({ "id": id })).await.code(), "bad_args");
    tokio::time::sleep(Duration::from_millis(2500).saturating_sub(opened.elapsed())).await;
    t.ok("holdPrompt", json!({ "id": id, "requestId": rq })).await; // due at about 6.5 s instead of 4 s
    tokio::time::sleep(Duration::from_millis(5000).saturating_sub(opened.elapsed())).await;
    assert!(opened.elapsed() > Duration::from_millis(4500), "past the original backstop");
    let r = t.wv("frames", json!({ "id": id })).await;
    assert_eq!(r.body["error"]["detail"]["reason"], "dialog_open", "still open after its backstop: {}", r.body);
    t.ok("answerDialog", json!({ "id": id, "requestId": rq, "accept": true })).await;
    t.until(&id, "document.getElementById('out').textContent === 'confirm:true'", "the held dialog's answer").await;
    assert_eq!(t.wv("holdPrompt", json!({ "id": id, "requestId": rq })).await.code(), "not_found", "answered prompts are gone");

    // 2. A dialog nobody holds is dismissed at the backstop.
    t.eval(&id, "document.getElementById('out').textContent = 'idle'").await;
    t.ok("input", json!({ "id": id, "action": "click", "ref": confirm })).await;
    let d = t.wait("second dialog", 10, |e| e["event"] == "dialog").await;
    let rq2 = d["requestId"].as_str().unwrap().to_string();
    let t1 = Instant::now();
    loop {
        // `eval` answers `dialog_open` while the dialog is up, then works once the backstop dismissed it.
        let r = t.wv("eval", json!({ "id": id, "script": "document.getElementById('out').textContent" })).await;
        if r.status == 200 {
            assert_eq!(r.body["result"], "confirm:false", "dismissed means cancelled");
            break;
        }
        assert_eq!(r.body["error"]["detail"]["reason"], "dialog_open", "{}", r.body);
        assert!(t1.elapsed() < Duration::from_secs(12), "never dismissed");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(t1.elapsed() > Duration::from_secs(2), "not dismissed early: {:?}", t1.elapsed());
    assert_eq!(t.wv("answerDialog", json!({ "id": id, "requestId": rq2, "accept": true })).await.code(), "not_found");
}

#[tokio::test]
async fn a_page_that_stays_out_keeps_its_document_and_the_other_site_is_never_asked() {
    if !ready() {
        return;
    }
    let mut t = start().await;
    let there = |t: &T, tag: &str| format!("http://localhost:{}/pixel?tag={tag}", t.web.b);
    let asked = |t: &T, tag: &str| t.web.seen.lock().unwrap().iter().any(|(p, _)| p.contains(tag));
    let create = json!({ "url": t.page("/react.html"), "bounds": {"x":0,"y":0,"w":800,"h":600}, "viewInstance": "v1", "visible": false });
    let mut kept = create.clone();
    kept["stayOut"] = json!({ "sites": ["localhost"] });

    // Without it a page's own script goes where it likes.
    let free = t.ok("create", create).await["id"].as_str().unwrap().to_string();
    t.loaded(&free, "/react.html").await;
    let url = there(&t, "free");
    t.eval(&free, &format!("location.href = {url:?}; 1")).await;
    for _ in 0..100 {
        if asked(&t, "free") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(asked(&t, "free"));

    let id = t.ok("create", kept).await["id"].as_str().unwrap().to_string();
    t.loaded(&id, "/react.html").await;
    let (frame, top) = (there(&t, "frame"), there(&t, "top"));
    t.eval(&id, &format!("(() => {{ const f = document.createElement('iframe'); f.src = {frame:?}; document.body.append(f); return 1 }})()")).await;
    t.eval(&id, &format!("location.href = {top:?}; 1")).await;
    let mut row = Value::Null;
    for _ in 0..100 {
        row = t.ok("list", json!({})).await["webviews"].as_array().unwrap().iter().find(|r| r["id"] == id.as_str()).cloned().unwrap();
        if row["stayedOut"].is_string() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(row["stayedOut"], "site", "{row}");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!asked(&t, "frame") && !asked(&t, "top"), "{:?}", t.web.seen.lock().unwrap());
    // No error page took its place: it still reads as the page it was.
    assert!(t.eval(&id, "location.pathname").await.as_str().unwrap().ends_with("/react.html"));
    t.ok("close", json!({ "id": id })).await;
    t.ok("close", json!({ "id": free })).await;
}

/// A page that stays out of the person's network has a way out of its own, where every connection is looked at. It needs a page on a
/// public address of this machine and a public name that leads to 127.0.0.1, both of which only a prepared one has
/// (tools/e2e/page-watch.mjs says how); anywhere else this is left out.
#[tokio::test]
async fn what_a_page_loads_and_a_name_that_leads_inside_reach_nothing_on_the_own_network() {
    const PUBLIC: &str = "93.184.216.34";
    const INSIDE: &str = "inside.mini-watch.example";
    if !ready() {
        return;
    }
    let prepared = tokio::net::lookup_host((INSIDE, 80)).await.is_ok_and(|mut a| a.next().is_some_and(|a| a.ip().is_loopback()));
    let Ok(l) = tokio::net::TcpListener::bind((PUBLIC, 0)).await else {
        eprintln!("skipped: {PUBLIC} is not an address of this machine");
        return;
    };
    if !prepared {
        eprintln!("skipped: {INSIDE} does not lead here");
        return;
    }
    let mut t = start().await;
    let at = l.local_addr().unwrap().port();
    tokio::spawn(serve(l, at, at, t.web.seen.clone()));
    let asked = |t: &T| t.web.seen.lock().unwrap().iter().filter(|(p, _)| p.starts_with("/pixel")).map(|(p, _)| p.clone()).collect::<Vec<_>>();
    let id = t.ok("create", json!({ "url": format!("http://{PUBLIC}:{at}/react.html"), "bounds": {"x":0,"y":0,"w":800,"h":600}, "viewInstance": "v1", "visible": false, "private": true, "stayOut": { "ownNetwork": true } })).await["id"].as_str().unwrap().to_string();
    t.loaded(&id, "/react.html").await;
    // From its own site a picture comes as ever; from this machine none does, whatever name it is asked by.
    for (host, port) in [(PUBLIC, at), ("127.0.0.1", t.web.a), ("localhost", t.web.a), (INSIDE, t.web.a)] {
        t.eval(&id, &format!("new Image().src = 'http://{host}:{port}/pixel?from={host}'; fetch('http://{host}:{port}/pixel?fetch={host}', {{ mode: 'no-cors' }}).catch(() => 0); 1")).await;
    }
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let mut came = asked(&t);
    came.sort();
    assert_eq!(came, [format!("/pixel?fetch={PUBLIC}"), format!("/pixel?from={PUBLIC}")]);
    t.eval(&id, &format!("location.href = 'http://{INSIDE}:{}/pixel?top'; 1", t.web.a)).await;
    let mut row = Value::Null;
    for _ in 0..100 {
        row = t.ok("list", json!({})).await["webviews"].as_array().unwrap().iter().find(|r| r["id"] == id.as_str()).cloned().unwrap();
        if row["stayedOut"].is_string() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(row["stayedOut"], "ownNetwork", "{row}");
    assert_eq!(asked(&t).len(), 2);
    t.ok("close", json!({ "id": id })).await;

    // A private page the person opened keeps the engine's own way out, and is held to nothing.
    let free = t.ok("create", json!({ "url": t.page("/react.html"), "bounds": {"x":0,"y":0,"w":800,"h":600}, "viewInstance": "v1", "visible": false, "private": true })).await["id"].as_str().unwrap().to_string();
    t.loaded(&free, "/react.html").await;
    t.eval(&free, &format!("new Image().src = 'http://{INSIDE}:{}/pixel?free'; 1", t.web.b)).await;
    for _ in 0..100 {
        if asked(&t).len() == 3 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(asked(&t).contains(&"/pixel?free".to_string()));
    t.ok("close", json!({ "id": free })).await;

    // A page in the person's own store shares it, sign-ins and way out, with their other pages: only its addresses are held.
    let own = t.ok("create", json!({ "url": format!("http://{PUBLIC}:{at}/react.html"), "bounds": {"x":0,"y":0,"w":800,"h":600}, "viewInstance": "v1", "visible": false, "stayOut": { "ownNetwork": true } })).await["id"].as_str().unwrap().to_string();
    t.loaded(&own, "/react.html").await;
    t.eval(&own, "document.cookie = 'mine=1; path=/'; 1").await;
    let beside = t.ok("create", json!({ "url": format!("http://{PUBLIC}:{at}/react.html"), "bounds": {"x":0,"y":0,"w":800,"h":600}, "viewInstance": "v1", "visible": false })).await["id"].as_str().unwrap().to_string();
    t.loaded(&beside, "/react.html").await;
    assert!(t.eval(&beside, "document.cookie").await.as_str().unwrap().contains("mine=1"));
    for id in [own, beside] {
        t.ok("close", json!({ "id": id })).await;
    }
}
