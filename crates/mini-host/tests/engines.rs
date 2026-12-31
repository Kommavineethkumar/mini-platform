//! Browser engines (CONTRACT § 3.6): the engine registry, artifact downloads, and `host.webview`
//! pages on a real headless Chrome (a local Chrome stands in for a downloaded pack via
//! `MINI_ENGINE_LOCAL_<ID>`). Real host on port 0, real processes, a local test web server.

// Linux runs the full suite; macOS runs the Retina frame test. Both skip without local Chrome.
#![cfg(any(target_os = "linux", target_os = "macos"))]
#![cfg_attr(target_os = "macos", allow(dead_code))]

use futures_util::StreamExt;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use sha2::Digest;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, Once, OnceLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

#[cfg(target_os = "linux")]
const CHROME: &str = "/usr/bin/google-chrome";
#[cfg(target_os = "macos")]
const CHROME: &str = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

fn have_chrome() -> bool {
    let ok = Path::new(CHROME).exists();
    if !ok {
        eprintln!("skipped: {CHROME} is not installed");
    }
    ok
}
const PACK_A: &str = "dev.test.cr.a";
const PACK_B: &str = "dev.test.cr.b";
const PACK_BAD: &str = "dev.test.dl.bad";
const PACK_GOOD: &str = "dev.test.dl.good";
const BROWSER: &str = "dev.test.browser";
const OTHER: &str = "dev.test.other";
const VERSION: &str = "153.0.1";

static INIT: Once = Once::new();
static WORK_DIR: OnceLock<Mutex<Option<tempfile::TempDir>>> = OnceLock::new();

extern "C" fn clean_work_dir() {
    if let Some(dir) = WORK_DIR.get() {
        drop(dir.lock().unwrap_or_else(|e| e.into_inner()).take());
    }
}

fn work_dir() -> PathBuf {
    let dir = WORK_DIR.get_or_init(|| {
        let dir = tempfile::Builder::new().prefix("mini-engines-test-").tempdir().unwrap();
        // Static values are not dropped by Rust; keep the shared fixture until all tests have exited.
        assert_eq!(unsafe { libc::atexit(clean_work_dir) }, 0);
        Mutex::new(Some(dir))
    });
    dir.lock().unwrap().as_ref().unwrap().path().to_path_buf()
}

#[test]
fn shared_fixture_survives_concurrent_use() {
    init();
    let dir = work_dir();
    let threads: Vec<_> = (0..8).map(|_| std::thread::spawn(|| {
        init();
        assert!(work_dir().join("engine.zip").is_file());
    })).collect();
    for thread in threads {
        thread.join().unwrap();
    }
    assert!(dir.join("engine.zip").is_file());
}

/// A zip with `engine/chrome`, a script that runs the machine's Chrome (stands in for CfT).
fn artifact() -> (PathBuf, String, u64) {
    let p = work_dir().join("engine.zip");
    let bytes = std::fs::read(&p).unwrap();
    (p, hex::encode(sha2::Sha256::digest(&bytes)), bytes.len() as u64)
}

fn init() {
    INIT.call_once(|| {
        let dir = work_dir();
        std::fs::create_dir_all(&dir).unwrap();
        let zp = dir.join("engine.zip");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&zp).unwrap());
        let opts = zip::write::SimpleFileOptions::default().unix_permissions(0o755);
        zip.add_directory("engine/", opts).unwrap();
        zip.start_file("engine/chrome", opts).unwrap();
        zip.write_all(format!("#!/bin/sh\nexec \"{CHROME}\" \"$@\"\n").as_bytes()).unwrap();
        zip.start_file("engine/README", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(&vec![b'x'; 300_000]).unwrap();
        zip.finish().unwrap();
        // Engines that do not run: one that ends at once (like a program macOS refuses), and one that works once `ok` exists.
        std::fs::write(dir.join("exits.sh"), "#!/bin/sh\necho 'FATAL: no display' >&2\nexit 3\n").unwrap();
        std::fs::write(
            dir.join("flaky.sh"),
            format!("#!/bin/sh\nif [ -e \"$(dirname \"$0\")/ok\" ]; then exec \"{CHROME}\" \"$@\"; fi\necho 'FATAL: not yet' >&2\nexit 3\n"),
        )
        .unwrap();
        for f in ["exits.sh", "flaky.sh"] {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir.join(f), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let url = format!("file://{}", zp.display());
        // SAFETY: set once, before any host in this test binary starts.
        unsafe {
            std::env::set_var("MINI_ENGINE_IDLE_MS", "1500");
            std::env::set_var("MINI_TEST_BROWSER_APP", BROWSER);
            std::env::set_var("XDG_DOWNLOAD_DIR",dir.join("downloads"));
            std::env::set_var("MINI_ENGINE_LOCAL_DEV_TEST_CR_A", CHROME);
            std::env::set_var("MINI_ENGINE_LOCAL_DEV_TEST_CR_B", CHROME);
            std::env::set_var("MINI_ENGINE_LOCAL_DEV_TEST_CR_EXITS", dir.join("exits.sh"));
            std::env::set_var("MINI_ENGINE_LOCAL_DEV_TEST_CR_FLAKY", dir.join("flaky.sh"));
            std::env::set_var("MINI_ENGINE_ARTIFACT_DEV_TEST_DL_BAD", &url);
            std::env::set_var("MINI_ENGINE_ARTIFACT_DEV_TEST_DL_GOOD", &url);
        }
    });
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    pkgs: PathBuf,
    profile: PathBuf,
    web: u16,
}

#[derive(Debug)]
struct Resp {
    status: u16,
    body: Value,
}

async fn call(method: &str, url: String, token: String, body: Option<Value>) -> Resp {
    let method = method.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let auth = format!("Bearer {token}");
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            "DELETE" => a.delete(&url).header("Authorization", &auth).call().unwrap(),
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

async fn start() -> T { start_with(None).await }

async fn start_with(system:Option<std::sync::Arc<dyn mini_contract::Capability>>) -> T {
    init();
    let dir = tempfile::tempdir().unwrap();
    // Like a Mac's "~/Library/Application Support/Mini": spaces in the profile path, which becomes part of the engine's
    // program path, its profile directory argument and its log lines.
    let profile = dir.path().join("Application Support").join("Mini profile");
    let mut builder = HostBuilder::new(&profile).memory_keystore().port(0).ui_dir(None);
    if let Some(system)=system {builder=builder.capability(system);}
    let host=builder.build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    let web = web_server().await;
    T { _dir: dir, host, shell, pkgs, profile, web }
}

impl T {
    async fn req(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> Resp {
        call(m, format!("{}{p}", self.host.url()), tok.to_string(), body).await
    }
    async fn get(&self, p: &str, tok: &str) -> Resp {
        self.req("GET", p, tok, None).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> Resp {
        self.req("POST", p, tok, Some(body)).await
    }
    async fn wv(&self, tok: &str, op: &str, body: Value) -> Resp {
        self.post(&format!("/api/v1/cap/host.webview/{op}"), tok, body).await
    }
    async fn install(&self, manifest: Value) {
        let id = manifest["id"].as_str().unwrap().to_string();
        let pkg = pkg(&self.pkgs, &manifest);
        let r = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        if r.body["status"] == "review" {
            let r = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r.body["review"]["id"], "grants": ["host.webview"] })).await;
            assert_eq!(r.status, 200, "{id}: {}", r.body);
        }
    }
    async fn app_token(&self, id: &str) -> String {
        self.view_token(id, Some("i1")).await
    }
    /// An app token minted for view `instance` (as the shell mints one per frame), or unbound (`None`).
    async fn view_token(&self, id: &str, instance: Option<&str>) -> String {
        let body = instance.map_or_else(|| json!({}), |i| json!({ "instance": i }));
        let r = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, body).await;
        assert_eq!(r.status, 200, "{}", r.body);
        r.body["token"].as_str().unwrap().to_string()
    }
    async fn engines(&self) -> Value {
        let r = self.get("/api/v1/engines", &self.shell).await;
        assert_eq!(r.status, 200, "{}", r.body);
        r.body
    }
    async fn engine(&self, id: &str) -> Value {
        self.engines().await["engines"].as_array().unwrap().iter().find(|e| e["id"] == id).cloned().unwrap_or(Value::Null)
    }
    async fn set_engine(&self, id: &str) -> Resp {
        self.req("PUT", "/api/v1/settings", &self.shell, Some(json!({ "browser.engine": id }))).await
    }
    fn page(&self, path: &str) -> String {
        format!("http://localhost:{}{path}", self.web)
    }
    /// Events for a token, on a channel.
    async fn events(&self, tok: &str) -> mpsc::UnboundedReceiver<Value> {
        let url = format!("ws://{}/api/v1/events?token={tok}", self.host.addr);
        let (ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        let (_tx, mut rx) = ws.split();
        let (etx, erx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            let _keep = _tx;
            while let Some(Ok(m)) = rx.next().await {
                if let Ok(t) = m.to_text() {
                    if let Ok(v) = serde_json::from_str::<Value>(t) {
                        if etx.send(v).is_err() {
                            break;
                        }
                    }
                }
            }
        });
        erx
    }
}

async fn wait_for(rx: &mut mpsc::UnboundedReceiver<Value>, what: &str, secs: u64, pred: impl Fn(&Value) -> bool) -> Value {
    let start = Instant::now();
    let deadline = start + Duration::from_secs(secs);
    // Every event passed over while waiting, with its arrival time, so a timeout shows what the page did instead.
    let mut seen = Vec::new();
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match tokio::time::timeout(left, rx.recv()).await {
            Ok(Some(v)) if pred(&v) => return v,
            Ok(Some(v)) => seen.push(format!("+{}ms {v}", start.elapsed().as_millis())),
            Ok(None) => panic!("events closed while waiting for {what}; seen:\n{}", seen.join("\n")),
            Err(_) => panic!("timed out waiting for {what}; seen:\n{}", seen.join("\n")),
        }
    }
}

fn pkg(dir: &Path, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{}.minipkg", manifest["id"].as_str().unwrap()));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn platform() -> &'static str {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "mac-arm64"
    } else if cfg!(target_os = "macos") {
        "mac-x64"
    } else if cfg!(target_arch = "aarch64") {
        "linux-arm64"
    } else {
        "linux64"
    }
}

fn pack_manifest(id: &str, sha: &str, size: u64) -> Value {
    json!({
        "schema": "mini.app/v1", "id": id, "name": format!("Engine {id}"), "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg", "category": "browser",
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Status", "slots": ["pane"]}],
        "engine": {
            "protocol": "mini.webview/1", "family": "chromium", "version": VERSION,
            "artifacts": { platform(): { "url": "https://example.invalid/engine.zip", "sha256": sha, "size": size, "entry": "engine/chrome" } },
            "features": { "devtools": "cdp", "extensions": null, "widevine": false },
            "channel": "developer", "signer": "google-cft", "source": "chrome-for-testing"
        }
    })
}

fn app_manifest(id: &str) -> Value {
    json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg", "category": "browser",
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "host.webview", "reason": "Show web pages"}]
    })
}

const PAGE: &str = r#"<!doctype html><title>start</title>
<body style="margin:0"><button id="b" style="position:fixed;left:0;top:0;width:100%;height:100%"
onclick="window.clicks=(window.clicks||0)+1;document.title='clicked '+window.clicks">click me</button></body>"#;

/// A page with a same-origin (same-process) iframe: its document shares the page's session and is reached only
/// through its own execution context.
/// Left half: opens a window by script and says what it hears from it. Right half: a plain link.
const OPENS: &str = r#"<!doctype html><title>opens</title><body style="margin:0"><button id="b" style="position:fixed;left:0;top:0;width:200px;height:300px" onclick="window.w=window.open('/sign-in','signin','width=300,height=200')">open</button><a href="/linked" style="position:fixed;left:200px;top:0;width:200px;height:300px;background:#eee">link</a><script>onmessage=(e)=>{document.title='heard '+e.data}</script></body>"#;
/// The file of one address three ways: a link for a new tab, a script's window, and a plain link.
const OPENS_FILE: &str = r#"<!doctype html><title>files</title><body style="margin:0"><style>body>*{position:fixed;top:0;width:100px;height:300px}</style><a href="/window-file" target="_blank" style="left:0">new tab</a><button style="left:100px" onclick="window.open('/window-file')">window</button><a href="/window-file" style="left:200px">link</a></body>"#;
const MEDIA_HOST: &str = r#"<!doctype html><title>media</title><body><iframe id="f1" src="/media-child"></iframe></body>"#;

const ANIM: &str = r#"<!doctype html><title>anim</title><body style="margin:0">
<div id="d" style="position:absolute;width:80px;height:80px;background:#36c"></div>
<script>let t=0;function f(){t++;const d=document.getElementById('d');d.style.left=(t*7%320)+'px';d.style.top=(t*3%220)+'px';d.style.background='hsl('+(t*5%360)+',70%,50%)';requestAnimationFrame(f)}f()</script>"#;

/// `/` a full-page button, `/anim` an animation, `/set` sets cookies (one httpOnly), `/echo` shows the Cookie header.
async fn web_server() -> u16 {
    let l = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = l.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let Ok((mut s, _)) = l.accept().await else { break };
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
                let path = head.split(' ').nth(1).unwrap_or("/").to_string();
                let cookie = head.lines().find_map(|l| l.strip_prefix("Cookie: ").or_else(|| l.strip_prefix("cookie: "))).unwrap_or("").to_string();
                let (extra, body) = match path.as_str() {
                    "/anim" => (String::new(), ANIM.to_string()),
                    "/set" => (
                        "Set-Cookie: sid=abc123; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600\r\nSet-Cookie: pref=dark; Path=/; Max-Age=3600\r\n".to_string(),
                        "<!doctype html><title>set</title>cookies set".to_string(),
                    ),
                    "/echo" => (String::new(), format!("<!doctype html><title>echo</title><pre id=c>{cookie}</pre>")),
                    "/media-host" => (String::new(), MEDIA_HOST.to_string()),
                    "/media-child" => (String::new(), "<!doctype html><title>child</title>same-process child".to_string()),
                    "/opens" => (String::new(), OPENS.to_string()),
                    "/opens-file" => (String::new(), OPENS_FILE.to_string()),
                    "/window-file" => ("Content-Disposition: attachment; filename=mini-window-file.txt\r\n".to_string(), "the file".to_string()),
                    "/sign-in" => (String::new(), "<!doctype html><title>sign in</title><script>addEventListener('click',()=>{opener.postMessage('signed in','*');close()})</script>sign in".to_string()),
                    // The page of another site, as the button of a sign-in service is.
                    p if p.starts_with("/holds?") => (String::new(), format!("<!doctype html><title>holds</title><body style=margin:0><iframe style='border:0;width:400px;height:300px' src='{}'></iframe>", &p[7..])),
                    _ => (String::new(), PAGE.to_string()),
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = s.write_all(resp.as_bytes()).await;
            });
        }
    });
    port
}

fn alive(pid: u64) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

async fn wait_loaded(rx: &mut mpsc::UnboundedReceiver<Value>, id: &str, url_part: &str) {
    let id = id.to_string();
    let part = url_part.to_string();
    wait_for(rx, &format!("loaded {url_part}"), 30, move |e| {
        e["type"] == "webview.event" && e["id"] == id.as_str() && e["event"] == "loaded" && e["url"].as_str().is_some_and(|u| u.contains(&part))
    })
    .await;
}

/// Waits until the page is at exactly `url`: the frame navigated there and loaded there. `wait_loaded` is not enough
/// between history steps: "/" is part of every URL, and each load reports `loaded` more than once, so an extra `loaded` of
/// the page being left can satisfy it while the step is still committing, and Chrome refuses a step sent then.
///
/// The two may arrive in either order: `loaded` is sent as Chrome reports the load, while `navigated` is sent once the
/// page's history has been read back from Chrome, so on a busy machine the load can be reported first. Waiting for
/// `navigated` and then for `loaded` skipped that `loaded` and timed out (Task 11a: the engines.rs gate failures).
async fn wait_arrived(rx: &mut mpsc::UnboundedReceiver<Value>, id: &str, url: &str) {
    let mut missing = vec!["navigated", "loaded"];
    while !missing.is_empty() {
        let e = wait_for(rx, &format!("{} {url}", missing.join(" and ")), 30, |e| {
            e["type"] == "webview.event"
                && e["id"] == id
                && e["url"].as_str() == Some(url)
                && e["event"].as_str().is_some_and(|k| missing.contains(&k))
        })
        .await;
        missing.retain(|k| e["event"] != *k);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn history_reports_navigation_and_noop() {
    if !have_chrome() { return; }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let mut ev = t.events(&tok).await;
    let r = t.wv(&tok, "create", json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/").await;
    let r = t.wv(&tok, "forward", json!({ "id": id })).await;
    assert_eq!(r.body["navigated"], false, "{}", r.body);
    let r = t.wv(&tok, "navigate", json!({ "id": id, "url": t.page("/second") })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    wait_arrived(&mut ev, &id, &t.page("/second")).await;
    let r = t.wv(&tok, "back", json!({ "id": id })).await;
    assert_eq!(r.body["navigated"], true, "{}", r.body);
    wait_arrived(&mut ev, &id, &t.page("/")).await;
    let r = t.wv(&tok, "forward", json!({ "id": id })).await;
    assert_eq!(r.body["navigated"], true, "{}", r.body);
    wait_arrived(&mut ev, &id, &t.page("/second")).await;
    let r = t.wv(&tok, "forward", json!({ "id": id })).await;
    assert_eq!(r.body["navigated"], false, "{}", r.body);
    // A user can reverse direction immediately. Don't wait for any event between the two commands.
    for _ in 0..8 {
        for op in ["back", "forward"] {
            let r = t.wv(&tok, op, json!({ "id": id })).await;
            assert_eq!(r.body["navigated"], true, "{op}: {}", r.body);
        }
        wait_arrived(&mut ev, &id, &t.page("/second")).await;
    }
    assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    t.host.shutdown.shutdown();
}

#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn pages_stream_frames_take_input_and_stay_owned() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    t.install(app_manifest(OTHER)).await;
    let tok = t.app_token(BROWSER).await;
    let other = t.app_token(OTHER).await;

    // Registry: the built-in engine (no window in this host) and the pack, usable through the local override.
    let reg = t.engines().await;
    assert_eq!(reg["current"], "system");
    let sys = &reg["engines"][0];
    assert_eq!(sys["id"], "system");
    assert_eq!(sys["builtIn"], true);
    assert_eq!(sys["available"], false, "mini serve has no built-in engine: {sys}");
    let a = t.engine(PACK_A).await;
    assert_eq!(a["family"], "chromium");
    assert_eq!(a["downloaded"], true, "{a}");
    assert_eq!(a["available"], true, "{a}");
    assert_eq!(a["features"]["devtools"], "cdp");
    assert_eq!(a["channel"], "developer");
    assert_eq!(a["signer"], "google-cft");
    // Apps with host.webview may list engines; the app token of an app without it may not.
    assert_eq!(t.get("/api/v1/engines", &tok).await.status, 200);

    // Without an engine (and no window) create fails as before; the setting is validated.
    let r = t.wv(&tok, "create", json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 422, "{}", r.body);
    assert_eq!(t.set_engine("dev.no.such").await.status, 400);
    let r = t.set_engine(PACK_A).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["browser.engine"], PACK_A);

    let mut ev = t.events(&tok).await;
    let mut ev_other = t.events(&other).await;
    let started = Instant::now();
    let r = t.wv(&tok, "create", json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    assert!(id.starts_with("cr_"), "{id}");
    assert_eq!(r.body["engine"], PACK_A);
    eprintln!("cold create (engine start + page): {:?}", started.elapsed());

    // Frames arrive for the owner only (they may come before `loaded`); acks keep them coming.
    let (mut frame, mut loaded) = (None, false);
    let deadline = Instant::now() + Duration::from_secs(30);
    while frame.is_none() || !loaded {
        let e = tokio::time::timeout(deadline.saturating_duration_since(Instant::now()), ev.recv()).await.expect("frame and loaded").unwrap();
        if e["id"] != id.as_str() {
            continue;
        }
        if e["type"] == "webview.frame" && frame.is_none() {
            frame = Some(e);
        } else if e["event"] == "loaded" {
            loaded = true;
        }
    }
    let f = frame.unwrap();
    // A page that is at rest by the time its stream starts, as on a busy computer, sends its sharp resting picture first.
    assert!(f["mime"] == "image/jpeg" || f["mime"] == "image/png", "{}", f["mime"]);
    assert!(f["data"].as_str().unwrap().len() > 100);
    assert!(f["seq"].as_u64().unwrap() >= 1);
    assert_eq!(t.wv(&tok, "frameAck", json!({ "id": id, "seq": f["seq"] })).await.status, 200);

    // A click streamed in as input reaches the page.
    let r = t
        .wv(&tok, "input", json!({ "id": id, "events": [
            { "type": "mouse", "action": "move", "x": 200, "y": 150 },
            { "type": "mouse", "action": "down", "x": 200, "y": 150, "button": "left", "buttons": 1, "clickCount": 1 },
            { "type": "mouse", "action": "up", "x": 200, "y": 150, "button": "left", "buttons": 0, "clickCount": 1 }
        ] }))
        .await;
    assert_eq!(r.status, 200, "{}", r.body);
    // Streamed input is not answered by the page, so the click may still be on its way when the call is.
    let clicked = Instant::now();
    loop {
        let r = t.wv(&tok, "eval", json!({ "id": id, "script": "window.clicks || 0" })).await;
        if r.body["result"] == 1 { break; }
        assert!(r.body["result"] == 0 && clicked.elapsed() < Duration::from_secs(10), "{}", r.body);
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let idc = id.clone();
    wait_for(&mut ev, "title event", 10, move |e| e["event"] == "title" && e["id"] == idc.as_str() && e["title"] == "clicked 1").await;
    // Keys type into the page.
    t.wv(&tok, "eval", json!({ "id": id, "script": "document.body.innerHTML='<input id=i autofocus>'; document.getElementById('i').focus(); true" })).await;
    t.wv(&tok, "input", json!({ "id": id, "events": [ { "type": "key", "action": "down", "key": "h", "code": "KeyH", "keyCode": 72 }, { "type": "key", "action": "up", "key": "h", "code": "KeyH", "keyCode": 72 }, { "type": "text", "text": "i!" } ] })).await;
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": "document.getElementById('i').value" })).await;
    assert_eq!(r.body["result"], "hi!", "{}", r.body);
    let r = t.wv(&tok, "input", json!({ "id": id, "events": [ { "type": "raw", "method": "Browser.close" } ] })).await;
    assert_eq!(r.status, 400, "no raw CDP: {}", r.body);

    // Ownership: another app can neither drive nor see the page, nor get its frames or events.
    for (op, body) in [
        ("navigate", json!({ "id": id, "url": t.page("/x") })),
        ("eval", json!({ "id": id, "script": "1" })),
        ("input", json!({ "id": id, "events": [] })),
        ("frameAck", json!({ "id": id, "seq": 1 })),
        ("capture", json!({ "id": id })),
        ("close", json!({ "id": id })),
    ] {
        let r = t.wv(&other, op, body).await;
        assert_eq!(r.status, 403, "{op}: {}", r.body);
    }
    let r = t.wv(&other, "list", json!({})).await;
    assert_eq!(r.body["webviews"], json!([]), "{}", r.body);
    let r = t.wv(&tok, "list", json!({})).await;
    assert_eq!(r.body["webviews"][0]["id"], id.as_str());
    // Cookie ops are host-internal.
    let r = t.wv(&tok, "cookies.export", json!({ "store": "personal" })).await;
    assert_eq!(r.status, 403, "{}", r.body);

    // Frame rate and memory on an animated page, acking each frame as it is drawn.
    // Resizing and showing again while frames stream must restart the stream, not fail.
    let r = t.wv(&tok, "setBounds", json!({ "id": id, "bounds": {"x":0,"y":0,"w":800,"h":500} })).await;
    assert_eq!(r.status, 200, "setBounds while streaming: {}", r.body);
    let r = t.wv(&tok, "show", json!({ "id": id })).await;
    assert_eq!(r.status, 200, "show while streaming: {}", r.body);
    t.wv(&tok, "navigate", json!({ "id": id, "url": t.page("/anim") })).await;
    wait_loaded(&mut ev, &id, "/anim").await;
    let mut frames = 0u64;
    let mut bytes = 0usize;
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_secs(4) {
        match tokio::time::timeout(Duration::from_millis(500), ev.recv()).await {
            Ok(Some(e)) if e["type"] == "webview.frame" && e["id"] == id.as_str() => {
                frames += 1;
                bytes += e["data"].as_str().map(|d| d.len()).unwrap_or(0);
                t.wv(&tok, "frameAck", json!({ "id": id, "seq": e["seq"] })).await;
            }
            _ => {}
        }
    }
    let fps = frames as f64 / t0.elapsed().as_secs_f64();
    let a = t.engine(PACK_A).await;
    let run = &a["running"][0];
    let mem = run["stats"]["memoryBytes"].as_u64().unwrap_or(0);
    eprintln!(
        "MEASURE fps={fps:.1} frames={frames} avgFrameKB={:.1} engineProcesses={} enginePSS_MB={:.0}",
        bytes as f64 / frames.max(1) as f64 / 1024.0 * 0.75,
        run["stats"]["processes"],
        mem as f64 / 1048576.0
    );
    assert!(frames >= 5, "frames should keep coming while acked (got {frames})");
    assert_eq!(run["store"], "personal");
    let pid = run["pid"].as_u64().unwrap();
    // Without acks the stream pauses after the window (4 frames), and an ack resumes it.
    tokio::time::sleep(Duration::from_millis(300)).await;
    while ev.try_recv().is_ok() {}
    t.wv(&tok, "show", json!({ "id": id })).await;
    let mut unacked = Vec::new();
    let mut mimes = Vec::new();
    let mut generation = None;
    let t1 = Instant::now();
    while t1.elapsed() < Duration::from_millis(1500) {
        if let Ok(Some(e)) = tokio::time::timeout(Duration::from_millis(200), ev.recv()).await {
            if e["type"] == "webview.frame" && e["id"] == id.as_str() {
                // A last picture of the stream before `show` can still be on its way: only the newest stream counts.
                if e["generation"].as_u64() > generation {
                    generation = e["generation"].as_u64();
                    unacked.clear();
                    mimes.clear();
                }
                unacked.push(e["seq"].as_u64().unwrap());
                mimes.push(e["mime"].as_str().unwrap_or("").to_owned());
            }
        }
    }
    // `show` starts a fresh stream: the host's window (4, RAW_FRAME_WINDOW) plus the frames Chrome itself keeps in
    // flight (2 more here) bound what arrives before the app acks; then the stream must pause.
    // The window is already 1500 ms long, far past the host's 220 ms resting-frame delay: the page is stalled by
    // flow control, not at rest, so the host must not add a resting (PNG) frame of its own to an app that is behind.
    assert!(!unacked.is_empty() && unacked.len() <= 6, "flow control: {unacked:?} {mimes:?}");
    assert!(mimes.iter().all(|m| m == "image/jpeg"), "no resting frame while the app is behind: {unacked:?} {mimes:?}");
    t.wv(&tok, "frameAck", json!({ "id": id, "seq": unacked.last().unwrap() })).await;
    let idc = id.clone();
    let last = *unacked.last().unwrap();
    wait_for(&mut ev, "frames after the ack", 5, move |e| e["type"] == "webview.frame" && e["id"] == idc.as_str() && e["seq"].as_u64().unwrap() > last).await;
    let rss_kb: u64 = std::fs::read_to_string("/proc/self/status").unwrap().lines().find(|l| l.starts_with("VmRSS:")).and_then(|l| l.split_whitespace().nth(1)?.parse().ok()).unwrap_or(0);
    eprintln!("MEASURE hostProcessRSS_MB={:.0} (test binary incl. the host)", rss_kb as f64 / 1024.0);
    t.wv(&tok, "hide", json!({ "id": id })).await;
    let r = t.wv(&tok, "capture", json!({ "id": id })).await;
    assert!(r.body["png"].as_str().unwrap().starts_with("iVBOR"), "png: {}", r.status);
    let r = t.wv(&tok, "back", json!({ "id": id })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let r = t.wv(&tok, "list", json!({})).await;
        if r.body["webviews"][0]["url"] == t.page("/").as_str() {
            break;
        }
        assert!(Instant::now() < deadline, "back did not go back: {}", r.body);
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    // The other app saw none of this.
    while let Ok(e) = ev_other.try_recv() {
        assert!(e["type"] != "webview.frame" && e["type"] != "webview.event", "leaked to another app: {e}");
    }

    // Close → `closed`; with no pages left the engine stops after the idle time (1.5 s here).
    assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    let idc = id.clone();
    wait_for(&mut ev, "closed", 10, move |e| e["event"] == "closed" && e["id"] == idc.as_str()).await;
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let a = t.engine(PACK_A).await;
        if a["running"].as_array().unwrap().is_empty() && !alive(pid) {
            break;
        }
        assert!(Instant::now() < deadline, "engine did not stop when idle: {a}");
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    assert!(t.profile.join("engines").join(PACK_A).join("profiles/personal").is_dir());
}

#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn switch_carries_cookies_across_engines() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(pack_manifest(PACK_B, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    let mut ev = t.events(&tok).await;
    let mut shell_ev = t.events(&t.shell).await;

    // Sign in on engine A (a cookie set by the server, one of them httpOnly).
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let r = t.wv(&tok, "create", json!({ "url": t.page("/set"), "bounds": {"x":0,"y":0,"w":300,"h":200}, "viewInstance": "v1", "visible": false })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/set").await;
    t.wv(&tok, "close", json!({ "id": id })).await;

    // Switch to B with migration.
    let r = t.post("/api/v1/engines/switch", &t.shell, json!({ "to": PACK_B })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    eprintln!("switch A→B: {}", r.body);
    assert_eq!(r.body["from"], PACK_A);
    assert_eq!(r.body["to"], PACK_B);
    assert!(r.body["cookies"]["moved"].as_u64().unwrap() >= 2, "{}", r.body);
    assert_eq!(r.body["notMoved"], json!(["localStorage", "indexedDB", "serviceWorkers", "cache"]));
    assert_eq!(r.body["warnings"], json!([]), "{}", r.body);
    wait_for(&mut shell_ev, "engine.changed", 10, |e| e["type"] == "engine.changed" && e["from"] == PACK_A && e["to"] == PACK_B).await;
    assert_eq!(t.engines().await["current"], PACK_B);

    // On B (now the default) the server sees both cookies; the page cannot read the httpOnly one.
    let r = t.wv(&tok, "create", json!({ "url": t.page("/echo"), "bounds": {"x":0,"y":0,"w":300,"h":200}, "viewInstance": "v1", "visible": false })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["engine"], PACK_B);
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/echo").await;
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": "document.getElementById('c').textContent" })).await;
    let sent = r.body["result"].as_str().unwrap_or_default().to_string();
    assert!(sent.contains("sid=abc123") && sent.contains("pref=dark"), "cookies on B: {sent:?}");
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": "document.cookie" })).await;
    let visible = r.body["result"].as_str().unwrap_or_default().to_string();
    assert!(visible.contains("pref=dark") && !visible.contains("sid="), "httpOnly kept: {visible:?}");
    t.wv(&tok, "close", json!({ "id": id })).await;

    // Switching to the built-in engine: its cookie ops live in mini-desktop; here there is none.
    let r = t.post("/api/v1/engines/switch", &t.shell, json!({ "to": "system" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["cookies"]["moved"], 0);
    let w = r.body["warnings"].as_array().unwrap();
    assert!(!w.is_empty() && w[0].as_str().unwrap().contains("cannot hand over"), "{}", r.body);
    assert_eq!(t.engines().await["current"], "system");
    // Without migration nothing is moved and nothing warns.
    let r = t.post("/api/v1/engines/switch", &t.shell, json!({ "to": PACK_A, "migrate": false })).await;
    assert_eq!(r.body["cookies"]["moved"], 0);
    assert_eq!(r.body["warnings"], json!([]));
    // Only the shell may switch; unknown engines are refused.
    assert_eq!(t.post("/api/v1/engines/switch", &tok, json!({ "to": PACK_B })).await.status, 403);
    assert_eq!(t.post("/api/v1/engines/switch", &t.shell, json!({ "to": "dev.nope" })).await.status, 400);
}

#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn downloads_verify_unpack_and_free_disk() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    let (_, sha, size) = {
        init();
        artifact()
    };
    let mut ev = t.events(&t.shell).await;
    t.install(pack_manifest(PACK_BAD, &"ab".repeat(32), size)).await;
    t.install(pack_manifest(PACK_GOOD, &sha, size)).await;
    let bad = t.engine(PACK_BAD).await;
    assert_eq!(bad["downloaded"], false);
    assert_eq!(bad["downloadBytes"], size);
    // Not downloaded yet: it cannot be the engine.
    assert_eq!(t.set_engine(PACK_GOOD).await.status, 400);

    // A hash mismatch is refused and nothing is left behind.
    let r = t.post(&format!("/api/v1/engines/{PACK_BAD}/download"), &t.shell, json!({})).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let e = wait_for(&mut ev, "error", 30, |e| e["type"] == "engine.progress" && e["id"] == PACK_BAD && e["phase"] == "error").await;
    assert!(e["error"].as_str().unwrap().contains("sha256"), "{e}");
    let bad = t.engine(PACK_BAD).await;
    assert_eq!(bad["downloaded"], false);
    assert_eq!(bad["download"]["phase"], "error");
    assert!(!t.profile.join("engines").join(PACK_BAD).join(VERSION).exists());
    assert!(!t.profile.join("engines").join(PACK_BAD).join(".download").exists());

    let r = t.post(&format!("/api/v1/engines/{PACK_GOOD}/download"), &t.shell, json!({})).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let mut phases = Vec::new();
    loop {
        let e = wait_for(&mut ev, "ready", 30, |e| e["type"] == "engine.progress" && e["id"] == PACK_GOOD).await;
        let p = e["phase"].as_str().unwrap().to_string();
        assert_ne!(p, "error", "{e}");
        phases.push(p.clone());
        if p == "ready" {
            break;
        }
    }
    assert!(phases.contains(&"verifying".to_string()) && phases.contains(&"unpacking".to_string()), "{phases:?}");
    let good = t.engine(PACK_GOOD).await;
    assert_eq!(good["downloaded"], true, "{good}");
    assert!(!t.profile.join("engines").join(PACK_GOOD).join(".download").exists());
    assert!(good["diskBytes"].as_u64().unwrap() >= 300_000, "{good}");
    let exe = t.profile.join("engines").join(PACK_GOOD).join(VERSION).join("engine/chrome");
    assert!(exe.is_file());
    {
        use std::os::unix::fs::PermissionsExt;
        assert_ne!(std::fs::metadata(&exe).unwrap().permissions().mode() & 0o111, 0, "the entry stays executable");
    }
    // A second POST is a no-op.
    let r = t.post(&format!("/api/v1/engines/{PACK_GOOD}/download"), &t.shell, json!({})).await;
    assert_eq!(r.body["phase"], "ready");

    // Chrome for Testing is offered to everyone (D22), not only in developer mode: the registry says it is available.
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    let open = t.engine(PACK_GOOD).await;
    assert_eq!(open["available"], true, "{open}");
    assert!(open.get("reason").map_or(true, |r| r.is_null()), "{open}");

    // The unpacked engine runs.
    let r = t.wv(&tok, "create", json!({ "engine": PACK_GOOD, "url": t.page("/"), "bounds": {"x":0,"y":0,"w":300,"h":200}, "viewInstance": "v1", "private": true })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": "navigator.userAgent" })).await;
    assert!(r.body["result"].as_str().unwrap_or_default().contains("Chrome"), "{}", r.body);
    assert!(t.profile.join("engines").join(PACK_GOOD).join("private").read_dir().unwrap().count() == 1, "a private store is temporary");

    // Only the shell downloads; DELETE frees the artifact (and stops the engine), the pack stays.
    assert_eq!(t.post(&format!("/api/v1/engines/{PACK_GOOD}/download"), &tok, json!({})).await.status, 403);
    let r = t.req("DELETE", &format!("/api/v1/engines/{PACK_GOOD}/download"), &t.shell, None).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert!(r.body["freedBytes"].as_u64().unwrap() >= 300_000, "{}", r.body);
    assert_eq!(r.body["stopped"], 1);
    let good = t.engine(PACK_GOOD).await;
    assert_eq!(good["downloaded"], false);
    assert!(good["running"].as_array().unwrap().is_empty());
    assert!(!exe.exists());
}

/// EUX7: a fresh profile already has a row for each engine pack the bundled catalogue offers, `installed: false` with this
/// computer's download size from the catalogue, so the shell need not merge the catalogue itself. Installing the pack
/// leaves one row for it, now `installed: true`. Needs no Chrome: nothing is downloaded or started.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn catalog_engine_packs_are_listed_before_they_are_installed() {
    const CR: &str = "dev.mini.engine.chromium";
    let t = start().await;
    let catalog = t.get("/api/v1/catalog?local=1", &t.shell).await;
    assert_eq!(catalog.status, 200, "{}", catalog.body);
    let Some(entry) = catalog.body.as_array().unwrap().iter().find(|e| e["packageId"] == CR).cloned() else {
        eprintln!("skipped: the bundled catalogue of this build has no {CR} (run node tools/build-js.mjs)");
        return;
    };
    let size = entry["manifest"]["engine"]["artifacts"][platform()]["size"].clone();
    let body = t.engines().await;
    assert_eq!(body["catalogPacks"], true, "{body}");
    let rows = |b: &Value| b["engines"].as_array().unwrap().iter().filter(|e| e["id"] == CR).cloned().collect::<Vec<_>>();
    let before = rows(&body);
    assert_eq!(before.len(), 1, "{body}");
    let cr = &before[0];
    assert_eq!(
        (cr["installed"].clone(), cr["downloaded"].clone(), cr["builtIn"].clone(), cr["offscreen"].clone(), cr["family"].clone(), cr["selected"].clone()),
        (json!(false), json!(false), json!(false), json!(true), json!("chromium"), json!(false)),
        "{cr}"
    );
    assert_eq!(cr["label"], entry["manifest"]["name"], "{cr}");
    assert_eq!(cr["version"], entry["manifest"]["engine"]["version"], "{cr}");
    assert!(size.as_u64().is_some_and(|n| n > 0), "the catalogue has a build for {}: {entry}", platform());
    assert_eq!(cr["downloadBytes"], size, "{cr}");
    assert_eq!(cr["features"]["drm"], json!([]), "DRM is never taken from the manifest");
    assert_eq!(cr["features"]["drmProbed"], false);
    assert!(cr["running"].as_array().is_some_and(|r| r.is_empty()), "{cr}");
    // Not installed, so the setting cannot point at it yet.
    assert_eq!(t.set_engine(CR).await.status, 400);

    let r = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "catalog", "packageId": CR }, "scope": { "kind": "user" } })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    if r.body["status"] == "review" {
        let r = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r.body["review"]["id"], "grants": [] })).await;
        assert_eq!(r.status, 200, "{}", r.body);
    }
    let after = rows(&t.engines().await);
    assert_eq!(after.len(), 1, "one row once installed: {after:?}");
    assert_eq!((after[0]["installed"].clone(), after[0]["downloadBytes"].clone()), (json!(true), size), "{}", after[0]);
}

/// ER1: an engine far behind Chrome's security updates is flagged in the registry and refused at launch; a recent one only
/// carries its date. A manifest with a malformed pin or date is not accepted as an engine at all.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stale_engines_are_flagged_and_not_started() {
    let t = start().await;
    let sha = "ab".repeat(32);
    let mut old = pack_manifest("dev.test.cr.old", &sha, 1000);
    old["engine"]["minUpstream"] = json!("2020-01-01");
    old["engine"].as_object_mut().unwrap().remove("source");
    let mut fresh = pack_manifest("dev.test.cr.fresh", &sha, 1000);
    fresh["engine"]["minUpstream"] = json!(today());
    fresh["engine"].as_object_mut().unwrap().remove("source");
    t.install(old).await;
    t.install(fresh).await;
    t.install(app_manifest(BROWSER)).await;
    let old = t.engine("dev.test.cr.old").await;
    assert_eq!((old["stale"].clone(), old["available"].clone(), old["minUpstream"].clone()), (json!("refused"), json!(false), json!("2020-01-01")), "{old}");
    assert!(old["staleDays"].as_i64().unwrap() > 2000 && old["warning"].as_str().unwrap().contains("will not start"), "{old}");
    assert_eq!(old["features"]["drm"], json!([]), "DRM is never taken from the manifest");
    assert_eq!(old["features"]["drmProbed"], false);
    let fresh = t.engine("dev.test.cr.fresh").await;
    assert_eq!(fresh["stale"], "ok", "{fresh}");
    assert_eq!(old["startsUntil"], "2020-02-12", "the last day it was started: {old}");
    assert!(fresh.get("warning").is_none_or(|w| w.is_null()), "{fresh}");
    let tok = t.app_token(BROWSER).await;
    let r = t.wv(&tok, "create", json!({ "engine": "dev.test.cr.old", "url": "about:blank", "bounds": {"x":0,"y":0,"w":300,"h":200}, "viewInstance": "v1" })).await;
    assert_eq!((r.status, r.body["error"]["detail"]["reason"].clone()), (409, json!("stale")), "{}", r.body);
}

/// Today as `YYYY-MM-DD` (UTC).
fn today() -> String {
    let days = (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() / 86_400) as i64;
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// An engine that cannot start is never a page that silently does not open: the check, a page and a switch all say why (with the
/// exit status and the end of its log in `detail`), Settings' registry row keeps the reason, a switch to it is refused before the
/// Browser is pointed at it, and once it works "Try again" clears the reason.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_engine_that_cannot_start_says_why_and_a_switch_to_it_is_refused() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    let (broken, flaky) = ("dev.test.cr.exits", "dev.test.cr.flaky");
    t.install(pack_manifest(broken, &"0".repeat(64), 1)).await;
    t.install(pack_manifest(flaky, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert!(t.engine(broken).await["startError"].is_null());

    // "Try again" in Settings: the same start a page would make, with the reason.
    let r = t.post(&format!("/api/v1/engines/{broken}/check"), &t.shell, json!({})).await;
    assert_eq!(r.status, 502, "{}", r.body);
    let (msg, d) = (r.body["error"]["message"].as_str().unwrap(), &r.body["error"]["detail"]);
    assert!(msg.contains("stopped while starting") && msg.contains("exit code 3") && msg.contains("(FATAL: no display)") && msg.contains("Built-in"), "{msg}");
    assert_eq!((d["reason"].as_str(), d["cause"].as_str(), d["exit"].as_i64()), (Some("engine_start"), Some("exited"), Some(3)), "{d}");
    assert!(d["logTail"].as_str().unwrap().contains("FATAL: no display"), "{d}");
    // Only the shell may start an engine to find out.
    assert_eq!(t.post(&format!("/api/v1/engines/{broken}/check"), &tok, json!({})).await.status, 403);

    // The row keeps the reason for Settings.
    let row = t.engine(broken).await;
    assert!(row["startError"]["message"].as_str().unwrap().contains("exit code 3"), "{row}");
    assert_eq!(row["startError"]["cause"], "exited");

    // A page in that engine gets the same words.
    let r = t.wv(&tok, "create", json!({ "engine": broken, "url": t.page("/"), "bounds": {"x":0,"y":0,"w":300,"h":200}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 502, "{}", r.body);
    assert!(r.body["error"]["message"].as_str().unwrap().contains("exit code 3"), "{}", r.body);

    // A switch to it is refused, and Mini stays where it was.
    let r = t.post("/api/v1/engines/switch", &t.shell, json!({ "to": broken })).await;
    assert_eq!(r.status, 502, "{}", r.body);
    assert!(r.body["error"]["message"].as_str().unwrap().starts_with("Mini did not switch: "), "{}", r.body);
    assert_eq!(r.body["error"]["detail"]["stayed"], true);
    assert_eq!(t.engines().await["current"], "system");

    // It starts once the cause is gone; "Try again" clears the reason and a switch now works.
    std::fs::write(work_dir().join("ok"), "").unwrap();
    let r = t.post(&format!("/api/v1/engines/{flaky}/check"), &t.shell, json!({})).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["ok"], true);
    assert!(r.body["product"].as_str().unwrap().contains("Chrome"), "{}", r.body);
    assert!(t.engine(flaky).await["startError"].is_null());
    let r = t.post("/api/v1/engines/switch", &t.shell, json!({ "to": flaky })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(t.engines().await["current"], flaky);
    // Back to Built-in without migration works even though the engine just left cannot hand over cookies.
    let r = t.post("/api/v1/engines/switch", &t.shell, json!({ "to": "system", "migrate": false })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let _ = std::fs::remove_file(work_dir().join("ok"));
}

/// A browser from an earlier run of Mini that was never stopped (no parent-death signal on macOS) holds the profile; the next
/// start stops it, tied to the profile by its lock and its command line, and starts normally.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_browser_left_running_by_an_earlier_run_is_stopped_before_the_next_start() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    // "An earlier run": a real Chrome on this very profile, outside the host's control.
    let user_data = t.profile.join("engines").join(PACK_A).join("profiles").join("personal");
    std::fs::create_dir_all(&user_data).unwrap();
    let mut orphan = std::process::Command::new(CHROME)
        .args(["--headless=new", "--no-sandbox", "--remote-debugging-port=0", "--no-first-run"])
        .arg(format!("--user-data-dir={}", user_data.display()))
        .arg("about:blank")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(20);
    while std::fs::symlink_metadata(user_data.join("SingletonLock")).is_err() {
        assert!(Instant::now() < deadline, "the first browser never took the profile");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let r = t.wv(&tok, "create", json!({ "engine": PACK_A, "url": "about:blank", "bounds": {"x":0,"y":0,"w":300,"h":200}, "viewInstance": "v1", "visible": false })).await;
    assert_eq!(r.status, 200, "the new start took the profile over: {}", r.body);
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if orphan.try_wait().unwrap().is_some() {
            break;
        }
        assert!(Instant::now() < deadline, "the browser of the earlier run is still alive");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let _ = orphan.kill();
}

/// A frame says what its picture is: pixels / scale is the page's size in CSS pixels, whatever size the browser really made the
/// picture at (a Retina Mac's browser makes it twice as large; Linux's headless browser does not).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn frames_report_the_real_size_of_the_picture_at_a_display_scale_of_two() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let mut ev = t.events(&tok).await;
    let r = t.wv(&tok, "create", json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "scale": 2, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    // The very first picture can still be of the browser's default window; the page settles at its own size within a few frames.
    let size_ok = |e: &Value| {
        let (w, h, s) = (e["width"].as_f64().unwrap_or(0.0), e["height"].as_f64().unwrap_or(0.0), e["scale"].as_f64().unwrap_or(0.0));
        s > 0.0 && (w / s).round() == 400.0 && (h / s).round() == 300.0
    };
    let deadline = Instant::now() + Duration::from_secs(30);
    let f = loop {
        let e = tokio::time::timeout(deadline.saturating_duration_since(Instant::now()), ev.recv()).await.expect("a frame of the page at its own size").unwrap();
        if e["type"] != "webview.frame" || e["id"] != id.as_str() {
            continue;
        }
        if size_ok(&e) {
            break e;
        }
        // Keep the flow going: acknowledge what is not the one we want, and ask for a fresh picture (a still page sends none on its own).
        t.wv(&tok, "frameAck", json!({ "id": id, "seq": e["seq"] })).await;
        t.wv(&tok, "show", json!({ "id": id })).await;
    };
    let s = f["scale"].as_f64().unwrap();
    let pixels = mini_host::engines::chromium::jpeg_size(f["data"].as_str().unwrap()).unwrap();
    assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    t.host.shutdown.shutdown();
    assert_eq!((f["width"].as_u64().unwrap(), f["height"].as_u64().unwrap()), (pixels.0 as u64, pixels.1 as u64));
    if cfg!(target_os = "macos") {
        assert_eq!((pixels, s), ((800, 600), 2.0), "Retina JPEG must be 2x, not just report the correct CSS size");
    } else {
        assert!(s == 1.0 || s == 2.0, "scale is what the picture is: {s}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn app_websocket_receives_runtime_progress_and_settings_engine_changes() {
    let t=start().await;
    let (_,sha,size)=artifact();
    t.install(pack_manifest(PACK_GOOD,&sha,size)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok=t.app_token(BROWSER).await;
    let mut events=t.events(&tok).await;
    let r=t.post(&format!("/api/v1/engines/{PACK_GOOD}/download"),&t.shell,json!({})).await;
    assert_eq!(r.status,200,"{}",r.body);
    let progress=wait_for(&mut events,"app progress",30,|e|e["type"]=="engine.progress"&&e["phase"]=="ready").await;
    assert_eq!(progress["id"],PACK_GOOD);
    assert!(progress.get("path").is_none());
    let r=t.set_engine(PACK_GOOD).await;
    assert_eq!(r.status,200,"{}",r.body);
    let changed=wait_for(&mut events,"app engine change",5,|e|e["type"]=="engine.changed").await;
    assert_eq!(changed["from"],"system");
    assert_eq!(changed["to"],PACK_GOOD);
    let r=t.post(&format!("/api/v1/engines/{PACK_GOOD}/cancel"),&t.shell,json!({})).await;
    assert_eq!(r.body["cancelled"],false);
    assert_eq!(t.engine(PACK_GOOD).await["downloaded"],true);
    assert_eq!(t.wv(&tok,"syncCookies",json!({"fromEngine":"system","toEngine":PACK_GOOD,"store":"personal"})).await.status,403);
    t.host.shutdown.shutdown();
}

/// Drive a page's frame stream like the Browser does: ack every frame, but `lag` of them behind. Returns every frame up to
/// the point where the stream was quiet for `quiet` after a resting PNG.
async fn frames_until_quiet(t: &T, tok: &str, ev: &mut mpsc::UnboundedReceiver<Value>, id: &str, lag: usize, quiet: Duration) -> Vec<Value> {
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut seen: Vec<Value> = Vec::new();
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        // Quiet counts once the resting PNG is there: before it, silence only says that a busy computer is still drawing or taking it.
        let rested = seen.iter().any(|e| e["mime"] == "image/png");
        match tokio::time::timeout(if rested { quiet.min(left) } else { left }, ev.recv()).await {
            Err(_) if Instant::now() < deadline => return seen,
            Err(_) => panic!("the stream never went quiet on a PNG: {:?}", seen.iter().map(|e| (e["seq"].as_u64(), e["mime"].as_str())).collect::<Vec<_>>()),
            Ok(None) => panic!("event stream closed"),
            Ok(Some(e)) if e["type"] == "webview.frame" && e["id"] == id => {
                seen.push(e);
                // Ack all but the newest `lag` frames; the Browser acks a frame once it has drawn it.
                if seen.len() > lag {
                    let acked = &seen[seen.len() - 1 - lag];
                    t.wv(tok, "frameAck", json!({ "id": id, "seq": acked["seq"], "generation": acked["generation"] })).await;
                }
            }
            Ok(Some(_)) => {}
        }
    }
}

/// The stream came to rest on a resting PNG after a few frames: at most one more round of it (Chrome can still be settling the
/// page's first picture or the size of its own capture's), not the endless cycle of captures that its own frames used to
/// start (a frame after the capture aborted the next one, or overdrew its PNG, and was followed by another capture).
fn pngs_then_quiet(seen: &[Value]) -> bool {
    seen.last().is_some_and(|e| e["mime"] == "image/png") && seen.iter().filter(|e| e["mime"] == "image/png").count() <= 2 && seen.len() <= 8
}

/// A page at rest ends up showing one sharp PNG, and stays quiet: Chrome's own frames of taking the picture (a screenshot
/// makes it produce a transient frame and a copy of the page a moment later) neither stop the PNG from arriving nor
/// overdraw it and start another round. Once with the app all caught up, and once with one frame always outstanding (the
/// engine's ack window still has room for the PNG then).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_page_at_rest_gets_its_png_and_its_own_capture_does_not_undo_it() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let mut ev = t.events(&tok).await;
    for lag in [0usize, 1] {
        let r = t.wv(&tok, "create", json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        let id = r.body["id"].as_str().unwrap().to_string();
        let seen = frames_until_quiet(&t, &tok, &mut ev, &id, lag, Duration::from_millis(1500)).await;
        let shape: Vec<_> = seen.iter().map(|e| (e["seq"].as_u64().unwrap(), e["mime"].as_str().unwrap().to_owned())).collect();
        assert!(pngs_then_quiet(&seen), "lag {lag}: the page settles on its PNG: {shape:?}");
        // The page is settled now. A fresh stream of it (`show`) sends its picture, then the resting PNG, and then nothing.
        assert_eq!(t.wv(&tok, "show", json!({ "id": id })).await.status, 200);
        let seen = frames_until_quiet(&t, &tok, &mut ev, &id, lag, Duration::from_millis(1500)).await;
        let shape: Vec<_> = seen.iter().map(|e| (e["seq"].as_u64().unwrap(), e["mime"].as_str().unwrap().to_owned())).collect();
        assert!(pngs_then_quiet(&seen), "lag {lag}: the page settles on its PNG again: {shape:?}");
        assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    }
}

#[derive(Default)]
struct InspectorSystem(std::sync::Arc<Mutex<Vec<mini_contract::CapCall>>>);
impl mini_contract::Capability for InspectorSystem {
    fn id(&self)->&'static str {"host.webview"}
    fn ops(&self)->&'static [&'static str] {&["devtools.mode","devtools.window","devtools.close"]}
    fn op_side_effect(&self,_:&str)->mini_contract::SideEffect {mini_contract::SideEffect::Local}
    fn call(&self,call:mini_contract::CapCall)->mini_contract::BoxFuture<'static,mini_contract::MiniResult<mini_contract::CapOutput>> {
        self.0.lock().unwrap().push(call);
        Box::pin(async {Ok(mini_contract::CapOutput::Json(json!({})))})
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn chromium_presenter_edit_hit_test_history_and_live_developer_toggle() {
    if !have_chrome(){return;}
    let system=std::sync::Arc::new(InspectorSystem::default());
    let t=start_with(Some(system.clone())).await;
    t.install(pack_manifest(PACK_A,&"0".repeat(64),1)).await;
    t.install(app_manifest(BROWSER)).await;
    t.install(app_manifest(OTHER)).await;
    let tok=t.view_token(BROWSER,Some("old")).await;
    let fresh=t.view_token(BROWSER,Some("new")).await;
    let other=t.app_token(OTHER).await;
    let mut events=t.events(&tok).await;
    let r=t.wv(&tok,"create",json!({"engine":PACK_A,"url":t.page("/"),"bounds":{"x":0,"y":0,"w":400,"h":300},"viewInstance":"forged","visible":true})).await;
    assert_eq!(r.status,200,"{}",r.body);
    let id=r.body["id"].as_str().unwrap();
    wait_loaded(&mut events,id,"/").await;
    let r=t.wv(&tok,"eval",json!({"id":id,"script":"document.body.innerHTML='<input id=edit value=hello style=\"position:absolute;left:0;top:0;width:200px;height:30px\"><a href=\"https://example.com\" style=\"position:absolute;left:0;top:60px\">link</a>';window.keep=123;edit.focus();edit.select();true"})).await;
    assert_eq!(r.status,200,"{}",r.body);
    let copied=t.wv(&tok,"edit",json!({"id":id,"command":"copy"})).await;
    assert_eq!(copied.body["text"],"hello","{}",copied.body);
    assert_eq!(t.wv(&tok,"edit",json!({"id":id,"command":"paste","text":"world"})).await.status,200);
    assert_eq!(t.wv(&tok,"eval",json!({"id":id,"script":"edit.value"})).await.body["result"],"world");
    let hit=t.wv(&tok,"hitTest",json!({"id":id,"x":10,"y":10})).await;
    assert_eq!(hit.body["isEditable"],true,"{}",hit.body);
    assert_eq!(t.wv(&other,"hitTest",json!({"id":id,"x":10,"y":10})).await.status,403);
    // A right-click: the answer says when the page took it for a menu of its own, and only for the click just made.
    let right=|x:i32,y:i32| json!({"id":id,"events":[{"type":"mouse","action":"down","x":x,"y":y,"button":"right","clickCount":1},{"type":"mouse","action":"up","x":x,"y":y,"button":"right","clickCount":1}]});
    assert_eq!(t.wv(&tok,"eval",json!({"id":id,"script":"document.querySelector('a').addEventListener('contextmenu',(e)=>e.preventDefault());true"})).await.status,200);
    for (y,taken) in [(68,json!(true)),(150,Value::Null),(68,json!(true))] {
        assert_eq!(t.wv(&tok,"input",right(8,y)).await.status,200);
        let hit=t.wv(&tok,"hitTest",json!({"id":id,"x":8,"y":y,"menu":true})).await;
        assert_eq!(hit.body["menuTaken"],taken,"{}",hit.body);
        assert_eq!(hit.body["linkUrl"].is_string(),y==68,"{}",hit.body);
    }
    let boundary=t.wv(&tok,"forward",json!({"id":id})).await;
    assert_eq!(boundary.body["navigated"],false);
    assert_eq!(boundary.body["canGoForward"],false);
    let before=t.engine(PACK_A).await["running"][0]["pid"].clone();
    for enabled in [true,false] {
        assert_eq!(t.req("PUT","/api/v1/settings",&t.shell,Some(json!({"developer.mode":enabled}))).await.status,200);
        if enabled {
            assert_eq!(t.wv(&tok,"inspect",json!({"id":id,"mode":"point","x":10,"y":10})).await.status,200);
            let call=system.0.lock().unwrap().iter().rev().find(|c|c.op=="devtools.window").unwrap().clone();
            assert_eq!(call.args["pageId"],id);
            assert!(call.args["title"].as_str().unwrap().starts_with("Developer Tools — "));
            let url=call.args["url"].as_str().unwrap().to_string();
            let status=tokio::task::spawn_blocking(move||ureq::get(url).call().unwrap().status().as_u16()).await.unwrap();
            assert_eq!(status,200);
            assert_eq!(t.wv(&tok,"inspect",json!({"id":id,"mode":"pick"})).await.status,200);
        }
        assert_eq!(t.engine(PACK_A).await["running"][0]["pid"],before);
        assert_eq!(t.wv(&tok,"eval",json!({"id":id,"script":"window.keep"})).await.body["result"],123);
    }
    // The old view cannot adopt the page for another view by naming it in a header or the body.
    let spoof=|token:String,header:&'static str| { let (url,id)=(format!("{}/api/v1/cap/host.webview/adopt",t.host.url()),id.to_owned()); async move {
        tokio::task::spawn_blocking(move||{let a:ureq::Agent=ureq::Agent::config_builder().http_status_as_error(false).build().into();
            a.post(&url).header("Authorization",&format!("Bearer {token}")).header("instance",header).send_json(json!({"id":id,"instance":"new","viewInstance":"new"})).unwrap().status().as_u16()}).await.unwrap() } };
    assert_eq!(spoof(tok.clone(),"new").await,403,"a header naming another view than the token's is refused");
    // A fresh presenter adopts with its own view's token; a forged body field does not change the bound view.
    let (url,token,body)=(format!("{}/api/v1/cap/host.webview/adopt",t.host.url()),fresh.clone(),json!({"id":id,"instance":"forged"}));
    let adopted:Value=tokio::task::spawn_blocking(move||ureq::post(url).header("Authorization",&format!("Bearer {token}")).header("instance","new").send_json(body).unwrap().body_mut().read_json().unwrap()).await.unwrap();
    assert_eq!(adopted["adopted"],true);
    assert!(adopted["generation"].as_u64().unwrap()>1);
    assert_eq!(adopted["kind"],"offscreen");
    assert_eq!(t.wv(&tok,"frameAck",json!({"id":id,"seq":u64::MAX,"generation":0})).await.status,200);
    // Like the Browser, the new view acks the frames it draws: only an app that has caught up gets the resting frame
    // (a page stalled by unacked frames is not at rest, and the host does not add frames to an app that is behind).
    let png = {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let e = tokio::time::timeout(left, events.recv()).await.expect("timed out waiting for resting PNG").unwrap();
            if e["type"] != "webview.frame" || e["id"] != id || e["generation"] != adopted["generation"] {
                continue;
            }
            if e["mime"] == "image/png" {
                break e;
            }
            t.wv(&tok, "frameAck", json!({ "id": id, "seq": e["seq"], "generation": e["generation"] })).await;
        }
    };
    assert!(png["width"].as_u64().unwrap()>0);
    // The page is bound to "new" now: the old view's token is refused; the new view's (as the SDK sends it) goes.
    assert_eq!(t.wv(&tok,"setMuted",json!({"id":id,"muted":true})).await.status,403);
    let (url,token,body)=(format!("{}/api/v1/cap/host.webview/setMuted",t.host.url()),fresh.clone(),json!({"id":id,"muted":true}));
    let muted:Value=tokio::task::spawn_blocking(move||ureq::post(url).header("Authorization",&format!("Bearer {token}")).header("X-Mini-Instance","new").send_json(body).unwrap().body_mut().read_json().unwrap()).await.unwrap();
    assert_eq!(muted["muted"],true);
    let muted=t.wv(&tok,"eval",json!({"id":id,"script":"var audio=new Audio();document.body.append(audio);audio.muted=false;audio.muted"})).await;
    assert_eq!(muted.body["result"],true,"{}",muted.body);
    assert_eq!(t.wv(&tok,"eval",json!({"id":id,"script":"const link=document.createElement('a');link.href=URL.createObjectURL(new Blob(['download payload']));link.download='mini-host-test.txt';link.click();true"})).await.status,200);
    let download=wait_for(&mut events,"completed download",10,|e|e["event"]=="download"&&e["state"]=="completed"&&e["id"]==id).await;
    let path=PathBuf::from(download["path"].as_str().unwrap());
    assert!(path.starts_with(work_dir().join("downloads")));
    assert_eq!(std::fs::read_to_string(&path).unwrap(),"download payload");
    assert_eq!(t.wv(&tok,"eval",json!({"id":id,"script":format!("var popup=window.open('about:blank');setTimeout(()=>popup.location.href='{}',20);true",t.page("/"))})).await.status,200);
    let popup=wait_for(&mut events,"deferred popup URL",10,|e|e["event"]=="newWindow"&&e["id"]==id).await;
    assert_eq!(popup["url"],t.page("/"));
    assert_eq!(popup["engine"],PACK_A);
    assert_eq!(popup["store"],"personal");
    assert_eq!(t.wv(&tok,"close",json!({"id":id,"viewInstance":"new"})).await.status,403,"the old view's token cannot close the adopted page");
    assert_eq!(t.wv(&fresh,"close",json!({"id":id})).await.status,200);
    t.host.shutdown.shutdown();
}

async fn press(t: &T, tok: &str, id: &str, x: u32, y: u32, button: &str, modifiers: u32) {
    let ev = |action: &str| json!({ "type": "mouse", "action": action, "x": x, "y": y, "button": button, "buttons": 0, "clickCount": 1, "modifiers": modifiers });
    let r = t.wv(tok, "input", json!({ "id": id, "events": [ev("move"), ev("down"), ev("up")] })).await;
    assert_eq!(r.status, 200, "{}", r.body);
}

/// "Sign in with …" opens a window, and when the person is done there it tells the page that opened it and closes itself.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_window_that_a_script_opens_stays_in_touch_with_its_page() {
    if !have_chrome() { return; }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let tok = t.app_token(BROWSER).await;
    let mut ev = t.events(&tok).await;
    let bounds = json!({"x":0,"y":0,"w":400,"h":300});
    // The button is on the page itself, and in a frame of another site inside it.
    let framed = format!("/holds?http://127.0.0.1:{}/opens", t.web);
    for (n, at) in ["/opens", framed.as_str()].into_iter().enumerate() {
        let r = t.wv(&tok, "create", json!({ "url": t.page(at), "bounds": bounds, "viewInstance": "i1", "popups": true })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        let id = r.body["id"].as_str().unwrap().to_string();
        wait_loaded(&mut ev, &id, "/opens").await;
        if at != "/opens" {
            // Its document is there before the engine sends the mouse to it.
            for _ in 0..50 {
                let r = t.wv(&tok, "hitTest", json!({ "id": id, "x": 300, "y": 100 })).await;
                if r.body["linkUrl"].is_string() { break; }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            tokio::time::sleep(Duration::from_millis(700)).await;
        }
        press(&t, &tok, &id, 100, 100, "left", 0).await;
        let opened = wait_for(&mut ev, "newWindow", 10, |e| e["event"] == "newWindow" && e["id"] == id.as_str()).await;
        assert!(opened["url"].as_str().unwrap().ends_with("/sign-in"), "{opened}");
        let popup = opened["popup"].as_str().unwrap_or_else(|| panic!("round {n}: the window was not kept: {opened}")).to_string();
        let listed = t.wv(&tok, "list", json!({})).await.body;
        assert!(!listed["webviews"].as_array().unwrap().iter().any(|w| w["id"] == popup.as_str()), "no tab has it yet: {listed}");
        let taken = t.wv(&tok, "create", json!({ "url": opened["url"], "bounds": bounds, "viewInstance": "i1", "popups": true, "popup": popup })).await;
        assert_eq!(taken.status, 200, "{}", taken.body);
        assert_eq!(taken.body["id"], popup.as_str());
        assert_eq!(taken.body["url"], opened["url"]);
        let again = t.wv(&tok, "create", json!({ "url": opened["url"], "bounds": bounds, "viewInstance": "i1", "popup": popup })).await;
        assert_eq!(again.status, 404, "taken once: {}", again.body);
        t.wv(&tok, "show", json!({ "id": popup })).await;
        press(&t, &tok, &popup, 100, 100, "left", 0).await;
        let closed = wait_for(&mut ev, "the window closes itself", 10, |e| e["event"] == "closed" && e["id"] == popup.as_str()).await;
        assert_eq!(closed["reason"], "target_closed");
        if at == "/opens" {
            wait_for(&mut ev, "the opener hears", 10, |e| e["event"] == "title" && e["id"] == id.as_str() && e["title"] == "heard signed in").await;
        } else {
            let frames = t.wv(&tok, "frames", json!({ "id": id })).await.body.to_string();
            assert!(frames.contains("/opens"), "{frames}");
        }
        t.wv(&tok, "close", json!({ "id": id })).await;
    }
    t.host.shutdown.shutdown();
}

/// The hand over a link and what a right-click offers for it are the same in a frame of another site (a payment form, an embedded page).
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_pointer_and_a_right_click_see_into_a_frame_of_another_site() {
    if !have_chrome() { return; }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let tok = t.app_token(BROWSER).await;
    let mut ev = t.events(&tok).await;
    let once = format!("/holds?http://127.0.0.1:{}/opens", t.web);
    let twice = format!("/holds?http://127.0.0.1:{}/holds?{}", t.web, t.page("/opens"));
    for at in [once, twice] {
        let r = t.wv(&tok, "create", json!({ "url": t.page(&at), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "i1" })).await;
        let id = r.body["id"].as_str().unwrap().to_string();
        let mut hit = Value::Null;
        for _ in 0..50 {
            hit = t.wv(&tok, "hitTest", json!({ "id": id, "x": 300, "y": 100 })).await.body;
            if hit["linkUrl"].is_string() { break; }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(hit["linkUrl"].as_str().is_some_and(|u| u.ends_with("/linked")), "{at}: {hit}");
        assert_eq!((&hit["linkText"], &hit["frame"]), (&json!("link"), &Value::Null), "{hit}");
        let over = json!({ "type": "mouse", "action": "move", "x": 300, "y": 100, "button": "none", "buttons": 0, "clickCount": 0, "modifiers": 0 });
        t.wv(&tok, "input", json!({ "id": id, "events": [over] })).await;
        wait_for(&mut ev, "the hand", 10, |e| e["event"] == "cursor" && e["id"] == id.as_str() && e["cursor"] == "pointer").await;
        t.wv(&tok, "close", json!({ "id": id })).await;
    }
    t.host.shutdown.shutdown();
}

/// Ctrl (or Cmd), Shift and the middle button open a link in a new tab, as in any browser. The engine names no opener for such a window.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_link_pressed_with_a_key_or_the_middle_button_opens_a_new_tab() {
    if !have_chrome() { return; }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let tok = t.app_token(BROWSER).await;
    let mut ev = t.events(&tok).await;
    let r = t.wv(&tok, "create", json!({ "url": t.page("/opens"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "i1", "popups": true })).await;
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/opens").await;
    for (button, modifiers, behind) in [("left", 2, true), ("middle", 0, true), ("left", 8, false)] {
        press(&t, &tok, &id, 300, 100, button, modifiers).await;
        let e = wait_for(&mut ev, &format!("newWindow for {button} {modifiers}"), 10, |e| e["event"] == "newWindow" && e["id"] == id.as_str()).await;
        assert_eq!(e["url"], t.page("/linked"));
        assert_eq!(e.get("popup"), None);
        assert_eq!(e["behind"].as_bool().unwrap_or(false), behind, "{e}");
    }
    let page = t.wv(&tok, "eval", json!({ "id": id, "script": "location.pathname" })).await;
    assert_eq!(page.body["result"], "/opens", "the page itself stays");
    t.host.shutdown.shutdown();
}

/// A site that takes its time does not hold up the page that opens it, and when it fails after all the page still says so.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_slow_site_does_not_hold_up_its_page_and_its_late_failure_is_told() {
    if !have_chrome() { return; }
    let t=start().await;
    t.install(pack_manifest(PACK_A,&"0".repeat(64),1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok=t.view_token(BROWSER,Some("pane-1")).await;
    let mut events=t.events(&tok).await;
    // Start the engine first, so that only the site is timed below.
    assert_eq!(t.wv(&tok,"create",json!({"engine":PACK_A,"url":"about:blank","bounds":{"x":0,"y":0,"w":400,"h":300},"visible":false,"viewInstance":"pane-1"})).await.status,200);
    // It takes the connection, says nothing for three seconds, and hangs up.
    let slow=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url=format!("http://127.0.0.1:{}/",slow.local_addr().unwrap().port());
    tokio::spawn(async move { while let Ok((socket,_))=slow.accept().await { tokio::spawn(async move { tokio::time::sleep(Duration::from_secs(3)).await; drop(socket); }); } });
    let at=Instant::now();
    let made=t.wv(&tok,"create",json!({"engine":PACK_A,"url":url,"bounds":{"x":0,"y":0,"w":400,"h":300},"visible":false,"viewInstance":"pane-1"})).await;
    assert_eq!(made.status,200,"{}",made.body);
    assert!(at.elapsed()<Duration::from_secs(2),"create waited for the site: {:?}",at.elapsed());
    assert_eq!(made.body.get("navigationError"),None,"{}",made.body);
    let id=made.body["id"].as_str().unwrap();
    let error=wait_for(&mut events,"late navigation error",20,|e|e["event"]=="loadError"&&e["id"]==id).await;
    assert_eq!(error["url"],url);
    assert!(error["error"].as_str().unwrap().contains("net::ERR_"),"{error}");
    // Chrome puts its own error page up after it says so.
    wait_for(&mut events,"Chrome's error page",10,|e|e["event"]=="loaded"&&e["id"]==id).await;
    // Stopped before a site speaks (this one never takes the connection up), the page says that it stays and is not loading.
    let silent=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let r=t.wv(&tok,"navigate",json!({"id":id,"url":format!("http://127.0.0.1:{}/",silent.local_addr().unwrap().port())})).await;
    assert_eq!(r.status,200,"{}",r.body);
    let r=t.wv(&tok,"stop",json!({"id":id})).await;
    assert_eq!(r.status,200,"{}",r.body);
    wait_for(&mut events,"the stopped page to say it stays",10,|e|e["event"]=="navigated"&&e["id"]==id&&e["loading"]==false).await;
    t.host.shutdown.shutdown();
}

/// A download goes on after its tab is closed, and can still be cancelled then.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_download_is_cancelled_after_its_tab_is_closed() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    if !have_chrome() { return; }
    let t=start().await;
    t.install(pack_manifest(PACK_A,&"0".repeat(64),1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok=t.view_token(BROWSER,Some("pane-1")).await;
    let mut events=t.events(&tok).await;
    // A file that never ends.
    let slow=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url=format!("http://127.0.0.1:{}/big.bin",slow.local_addr().unwrap().port());
    tokio::spawn(async move { while let Ok((mut socket,_))=slow.accept().await { tokio::spawn(async move {
        let _=socket.read(&mut [0u8;4096]).await;
        let _=socket.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ncontent-disposition: attachment; filename=never-ends.bin\r\ncontent-length: 900000000\r\n\r\n").await;
        while socket.write_all(&[7u8;8192]).await.is_ok() { tokio::time::sleep(Duration::from_millis(100)).await; }
    }); } });
    let made=t.wv(&tok,"create",json!({"engine":PACK_A,"url":t.page("/"),"bounds":{"x":0,"y":0,"w":400,"h":300},"visible":false,"viewInstance":"pane-1"})).await;
    let id=made.body["id"].as_str().unwrap().to_owned();
    wait_arrived(&mut events,&id,&t.page("/")).await;
    assert_eq!(t.wv(&tok,"eval",json!({"id":id,"script":format!("setTimeout(()=>{{location.href='{url}'}},0);true")})).await.status,200);
    let begun=wait_for(&mut events,"the download",10,|e|e["event"]=="download"&&e["state"]=="started").await;
    let download=begun["downloadId"].as_str().unwrap().to_owned();
    assert_eq!(t.wv(&tok,"close",json!({"id":id})).await.status,200);
    assert_eq!(t.wv(&tok,"cancelDownload",json!({"id":id,"downloadId":"another"})).await.status,404);
    let r=t.wv(&tok,"cancelDownload",json!({"id":id,"downloadId":download})).await;
    assert_eq!(r.status,200,"{}",r.body);
    wait_for(&mut events,"its end",10,|e|e["event"]=="download"&&e["downloadId"]==download.as_str()&&e["state"]!="started"&&e["state"]!="progress").await;
    assert_eq!(t.wv(&tok,"cancelDownload",json!({"id":id,"downloadId":download})).await.status,404,"it is over");
    t.host.shutdown.shutdown();
}

/// A file whose link opens a new window: no page ever shows in that window, so the download belongs to the page that asked, under its own name.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_that_opens_in_a_window_is_a_download_of_the_page_that_asked() {
    if !have_chrome() { return; }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let tok = t.app_token(BROWSER).await;
    let mut ev = t.events(&tok).await;
    let r = t.wv(&tok, "create", json!({ "url": t.page("/opens-file"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "i1", "popups": true })).await;
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/opens-file").await;
    let mut folder = PathBuf::new();
    let mut unnamed = vec![];
    for (what, x) in [("a link for a new tab", 50), ("a script's window", 150)] {
        press(&t, &tok, &id, x, 100, "left", 0).await;
        let begun = wait_for(&mut ev, what, 10, |e| e["event"] == "download" && e["state"] == "started").await;
        assert_eq!(begun["id"], id.as_str(), "{what}: {begun}");
        unnamed.push(begun["downloadId"].as_str().unwrap().to_string());
        let done = wait_for(&mut ev, what, 10, |e| e["event"] == "download" && e["state"] == "completed").await;
        let path = PathBuf::from(done["path"].as_str().unwrap());
        assert!(path.file_name().unwrap().to_str().unwrap().starts_with("mini-window-file"), "{what}: {done}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "the file");
        std::fs::remove_file(&path).unwrap();
        folder = path.parent().unwrap().into();
    }
    // With Ctrl the app opens the address in a tab of its own, which gets the file: the window's own copy goes.
    // (Other tests save here too: only copies of this file count.)
    let files = || std::fs::read_dir(&folder).unwrap().flatten().filter(|f| f.metadata().is_ok_and(|m| m.len() == 8)).map(|f| f.file_name()).collect::<std::collections::BTreeSet<_>>();
    let before = files();
    assert!(!unnamed.iter().any(|n| before.contains(std::ffi::OsStr::new(n))), "{before:?}");
    for _ in 0..3 {
        press(&t, &tok, &id, 250, 100, "left", 2).await;
        wait_for(&mut ev, "newWindow", 10, |e| e["event"] == "newWindow" && e["id"] == id.as_str()).await;
    }
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(files(), before, "nothing without a name is left in the folder");
    t.host.shutdown.shutdown();
}

/// Nobody asks the host for the address of a link, a form, Back or Reload, so its failure is not the answer to anything.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_followed_link_that_does_not_open_is_told_and_a_page_that_opens_or_is_stopped_is_not() {
    if !have_chrome() { return; }
    let t=start().await;
    t.install(pack_manifest(PACK_A,&"0".repeat(64),1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok=t.view_token(BROWSER,Some("pane-1")).await;
    let mut events=t.events(&tok).await;
    let made=t.wv(&tok,"create",json!({"engine":PACK_A,"url":t.page("/"),"bounds":{"x":0,"y":0,"w":400,"h":300},"visible":false,"viewInstance":"pane-1"})).await;
    let id=made.body["id"].as_str().unwrap().to_owned();
    wait_arrived(&mut events,&id,&t.page("/")).await;
    let follow=|url: String| t.wv(&tok,"eval",json!({"id":id,"script":format!("setTimeout(()=>{{const a=document.createElement('a');a.href='{url}';document.body.append(a);a.click()}},0);true")}));
    let failed=|e: &Value| e["event"]=="loadError"&&e["id"]==id.as_str();

    let refusing=tokio::net::TcpSocket::new_v4().unwrap();
    refusing.bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let port=refusing.local_addr().unwrap().port();
    let gone=format!("http://127.0.0.1:{port}/page");
    assert_eq!(follow(gone.clone()).await.status,200);
    let error=wait_for(&mut events,"the link's failure",10,failed).await;
    assert_eq!(error["url"],gone);
    assert!(error["error"].as_str().unwrap().contains("net::ERR_CONNECTION_REFUSED"),"{error}");
    let there=wait_for(&mut events,"the address that did not open",10,|e|e["event"]=="navigated"&&e["id"]==id.as_str()).await;
    assert_eq!((&there["url"],&there["opened"]),(&json!(gone),&json!(false)));

    // Reload says it again; Back opens the page before it and says nothing.
    let r=t.wv(&tok,"reload",json!({"id":id})).await;
    assert_eq!(r.status,200,"{}",r.body);
    assert_eq!(wait_for(&mut events,"the reload's failure",10,failed).await["url"],gone);
    assert_eq!(t.wv(&tok,"back",json!({"id":id})).await.status,200);
    let back=wait_for(&mut events,"the page before it",10,|e|failed(e)||(e["event"]=="navigated"&&e["url"]==t.page("/").as_str())).await;
    assert_eq!((&back["event"],&back["opened"]),(&json!("navigated"),&json!(true)),"{back}");

    // A link to a site that never speaks, stopped by the person, is no failure.
    let silent=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    assert_eq!(follow(format!("http://127.0.0.1:{}/",silent.local_addr().unwrap().port())).await.status,200);
    wait_for(&mut events,"the link to start loading",10,|e|e["event"]=="loading"&&e["id"]==id.as_str()).await;
    assert_eq!(t.wv(&tok,"stop",json!({"id":id})).await.status,200);
    assert_eq!(t.wv(&tok,"navigate",json!({"id":id,"url":t.page("/two")})).await.status,200);
    let next=wait_for(&mut events,"the next page",10,|e|failed(e)||(e["event"]=="navigated"&&e["url"]==t.page("/two").as_str())).await;
    assert_eq!((&next["event"],&next["opened"]),(&json!("navigated"),&json!(true)),"{next}");
    t.host.shutdown.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn create_binds_header_reports_navigation_failure_and_updates_inspector_title() {
    if !have_chrome() { return; }
    let system=std::sync::Arc::new(InspectorSystem::default());
    let t=start_with(Some(system.clone())).await;
    t.install(pack_manifest(PACK_A,&"0".repeat(64),1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok=t.view_token(BROWSER,Some("pane-1")).await;
    let forger=t.view_token(BROWSER,Some("forged")).await;
    let mut events=t.events(&tok).await;
    // A local port that is held and does not listen refuses connections. One let go could be taken by another test's server.
    let refusing=tokio::net::TcpSocket::new_v4().unwrap();
    refusing.bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let bad_url=format!("http://127.0.0.1:{}/",refusing.local_addr().unwrap().port());
    let (endpoint,token,body)=(format!("{}/api/v1/cap/host.webview/create",t.host.url()),tok.clone(),json!({"engine":PACK_A,"url":bad_url,"bounds":{"x":0,"y":0,"w":400,"h":300},"visible":false,"viewInstance":"forged"}));
    let created:Value=tokio::task::spawn_blocking(move||ureq::post(endpoint).header("Authorization",&format!("Bearer {token}")).header("instance","pane-1").send_json(body).unwrap().body_mut().read_json().unwrap()).await.unwrap();
    let id=created["id"].as_str().unwrap();
    let error=wait_for(&mut events,"initial navigation error",10,|e|e["event"]=="loadError"&&e["id"]==id).await;
    assert!(error["error"].as_str().unwrap().contains("ERR_CONNECTION_REFUSED"),"{error}");
    // The caller is told too, unless Chrome took more than 100 ms to say so, as on a busy computer (`NAV_ANSWER_GRACE`; the unit test
    // `an_address_that_fails_at_once_reaches_the_caller…` holds that part without a clock).
    if created.get("navigationError").is_some() {
        assert_eq!((&created["loading"],&created["navigationError"]),(&json!(false),&error["error"]),"{created}");
    }
    assert_eq!(error["url"],bad_url);
    assert_eq!(t.wv(&forger,"hide",json!({"id":id,"viewInstance":"pane-1"})).await.status,403,"another view's token, whatever its body says");
    assert_eq!(t.wv(&tok,"hide",json!({"id":id,"viewInstance":"forged"})).await.status,200,"the body does not rename the caller's view");
    assert_eq!(t.req("PUT","/api/v1/settings",&t.shell,Some(json!({"developer.mode":true}))).await.status,200);
    assert_eq!(t.wv(&tok,"navigate",json!({"id":id,"url":t.page("/")})).await.status,200);
    // Chrome's own error page has loaded too, and "/" is in its address as well: wait for this very page, or the title below is given to
    // the one that is leaving.
    wait_arrived(&mut events,id,&t.page("/")).await;
    assert_eq!(t.wv(&tok,"inspect",json!({"id":id})).await.status,200);
    system.0.lock().unwrap().clear();
    assert_eq!(t.wv(&tok,"eval",json!({"id":id,"script":"document.title='Live inspector title';true"})).await.status,200);
    tokio::time::timeout(Duration::from_secs(10),async {
        loop {
            if system.0.lock().unwrap().iter().any(|c|c.op=="devtools.window"&&c.args["pageId"]==id&&c.args["title"]=="Developer Tools — Live inspector title") {break;}
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }).await.unwrap();
    let calls=system.0.lock().unwrap().clone();
    let updates:Vec<_>=calls.iter().filter(|c|c.op=="devtools.window").collect();
    assert!(!updates.is_empty());
    for update in updates {
        assert_eq!(update.args["updateOnly"],true);
        assert_eq!(update.args["pageId"],id);
        assert!(update.args.get("url").is_none());
    }
    assert_eq!(t.wv(&tok,"close",json!({"id":id,"viewInstance":"pane-1"})).await.status,200);
    t.host.shutdown.shutdown();
}

/// Records every forwarded call and answers `{}`: stands in for the desktop's native webview.
#[derive(Default)]
struct RecordingSystem(std::sync::Arc<Mutex<Vec<mini_contract::CapCall>>>);
impl mini_contract::Capability for RecordingSystem {
    fn id(&self)->&'static str {"host.webview"}
    fn ops(&self)->&'static [&'static str] {&["navigate","back","forward","reload","stop","setBounds","show","hide","close","setMuted","adopt","input","edit"]}
    fn op_side_effect(&self,_:&str)->mini_contract::SideEffect {mini_contract::SideEffect::Local}
    fn call(&self,call:mini_contract::CapCall)->mini_contract::BoxFuture<'static,mini_contract::MiniResult<mini_contract::CapOutput>> {
        self.0.lock().unwrap().push(call);
        Box::pin(async {Ok(mini_contract::CapOutput::Json(json!({})))})
    }
}

/// The SDK→HTTP boundary: the shell mints each frame's app token for its view instance, and `HostClient` sends that
/// instance as `X-Mini-Instance` too. Every page-scoped op must reach the engine with the token's view (`viewInstance`):
/// a header naming another view is refused, a body never renames the caller, and an app token minted for no view cannot
/// act for one, or one view (or a frame of the same app holding a plain token) could drive another view's page.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn page_ops_carry_the_token_view_to_the_engine() {
    let system=std::sync::Arc::new(RecordingSystem::default());
    let t=start_with(Some(system.clone())).await;
    t.install(app_manifest(BROWSER)).await;
    let pane=t.view_token(BROWSER,Some("pane-1")).await;
    let unbound=t.view_token(BROWSER,None).await;
    let send=|token:&str,op:&str,header:Option<&str>,body:Value| {
        let (url,token,header)=(format!("{}/api/v1/cap/host.webview/{op}",t.host.url()),token.to_owned(),header.map(str::to_owned));
        async move {
            tokio::task::spawn_blocking(move||{
                let a:ureq::Agent=ureq::Agent::config_builder().http_status_as_error(false).build().into();
                let mut r=a.post(&url).header("Authorization",&format!("Bearer {token}"));
                if let Some(h)=header { r=r.header("X-Mini-Instance",&h); }
                r.send_json(body).unwrap().status().as_u16()
            }).await.unwrap()
        }
    };
    let recorded=||system.0.lock().unwrap().len();
    let last=||system.0.lock().unwrap().last().cloned().unwrap();
    let plain=json!({"id":"wv_native","url":"https://example.org/","bounds":{"x":0,"y":0,"w":10,"h":10},"muted":true});
    let forged=json!({"id":"wv_native","url":"https://example.org/","bounds":{"x":0,"y":0,"w":10,"h":10},"muted":true,"viewInstance":"pane-2","instance":"pane-2"});
    for op in ["navigate","back","forward","reload","stop","setBounds","show","hide","close","setMuted","adopt"] {
        // Exactly what the SDK sends: the view's token and header, no identity in the body.
        assert_eq!(send(&pane,op,Some("pane-1"),plain.clone()).await,200,"{op}");
        let call=last();
        assert_eq!((call.op.as_str(),call.args["viewInstance"].clone()),(op,json!("pane-1")),"{op} carries the token's view");
        // Body forgery, with or without the header: the token's view still reaches the engine, and nothing else does.
        for header in [Some("pane-1"),None] {
            assert_eq!(send(&pane,op,header,forged.clone()).await,200,"{op} {header:?}");
            let call=last();
            assert_eq!(call.args["viewInstance"],"pane-1","{op} {header:?}: the body does not rename the caller");
            if op=="adopt" { assert_eq!(call.args["instance"],"pane-1","adopt binds the token's view"); }
            else { assert!(call.args.get("instance").is_none(),"{op}: no second identity field reaches the engine"); }
        }
        // View spoofing: a header naming another view than the token's is refused before the engine sees it.
        let before=recorded();
        assert_eq!(send(&pane,op,Some("pane-2"),plain.clone()).await,403,"{op}: spoofed header");
        // An app token minted for no view cannot act for one, whatever it names.
        assert_eq!(send(&unbound,op,Some("pane-1"),forged.clone()).await,403,"{op}: unbound token with a header");
        assert_eq!(send(&unbound,op,None,forged.clone()).await,403,"{op}: unbound token with a forged body");
        assert_eq!(recorded(),before,"{op}: nothing refused reached the engine");
    }
    // `input` and `edit` act on the page's content: an app's call is bound to its token's view exactly like the ops
    // above (the listing used to omit them, so a stale view could type into a page adopted away from it).
    for (op,body) in [("input",json!({"id":"wv_native","action":"click","point":{"x":5,"y":5}})),("edit",json!({"id":"wv_native","command":"selectAll"}))] {
        let mut forged_body=body.clone();
        forged_body["viewInstance"]=json!("pane-2");
        forged_body["instance"]=json!("pane-2");
        assert_eq!(send(&pane,op,Some("pane-1"),body.clone()).await,200,"{op}");
        let call=last();
        assert_eq!((call.op.as_str(),call.args["viewInstance"].clone()),(op,json!("pane-1")),"{op} carries the token's view");
        for header in [Some("pane-1"),None] {
            assert_eq!(send(&pane,op,header,forged_body.clone()).await,200,"{op} {header:?}");
            let call=last();
            assert_eq!(call.args["viewInstance"],"pane-1","{op} {header:?}: the body does not rename the caller");
            assert!(call.args.get("instance").is_none(),"{op}: no second identity field reaches the engine");
        }
        let before=recorded();
        assert_eq!(send(&pane,op,Some("pane-2"),body.clone()).await,403,"{op}: spoofed header");
        assert_eq!(send(&unbound,op,Some("pane-1"),forged_body.clone()).await,403,"{op}: unbound token with a header");
        assert_eq!(send(&unbound,op,None,forged_body.clone()).await,403,"{op}: unbound token with a forged body");
        assert_eq!(recorded(),before,"{op}: nothing refused reached the engine");
    }
    // A header that is present but invalid is refused, not ignored; so are two headers that disagree.
    let before=recorded();
    assert_eq!(send(&pane,"navigate",Some(&"x".repeat(129)),plain.clone()).await,400);
    let (url,token)=(format!("{}/api/v1/cap/host.webview/navigate",t.host.url()),pane.clone());
    let two=tokio::task::spawn_blocking(move||{
        let a:ureq::Agent=ureq::Agent::config_builder().http_status_as_error(false).build().into();
        a.post(&url).header("Authorization",&format!("Bearer {token}")).header("instance","pane-1").header("X-Mini-Instance","pane-2")
            .send_json(json!({"id":"wv_native","url":"https://example.org/"})).unwrap().status().as_u16()
    }).await.unwrap();
    assert_eq!(two,400);
    assert_eq!(recorded(),before,"nothing reached the engine");
    // The claim itself is validated when the shell mints it, instead of being truncated into another view's id.
    let r=t.post(&format!("/api/v1/apps/{BROWSER}/token"),&t.shell,json!({"instance":"x".repeat(129)})).await;
    assert_eq!(r.status,400,"{}",r.body);
    t.host.shutdown.shutdown();
}

/// Run `body` in the realm of same-origin iframe `frame` of page `id` (its own globals, hook and media prototypes).
async fn in_frame(t: &T, tok: &str, id: &str, frame: &str, body: &str) -> Value {
    let script = format!("new Promise(r=>{{const f=document.getElementById({frame:?});const go=()=>r(f.contentWindow.eval({body:?}));f.contentDocument?.readyState==='complete'&&f.contentWindow.location.href!=='about:blank'?go():f.addEventListener('load',go,{{once:true}})}})");
    let r = t.wv(tok, "eval", json!({ "id": id, "script": script })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    r.body["result"].clone()
}

/// Regression (review P1): a same-process iframe got the media hook with the state baked in at setup (`false`), and a
/// `setMuted` that ran before the iframe's context was tracked reached only known contexts; the setup's reconciliation
/// then went to the default (main-frame) context only, so the iframe stayed audible. Each newly reported page context
/// is now set to the latest mute state. The mute is issued while the page is still being set up and loaded (the race
/// window: it is not forced, so a run may also take the already-ordered path), and an iframe added after the mute is
/// checked too; WebAudio from the iframe is the audible signal, with an unmuted positive control.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_same_process_iframe_follows_the_page_mute_and_its_audio_is_reported_only_when_unmuted() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let mut ev = t.events(&tok).await;
    let r = t.wv(&tok, "create", json!({ "url": t.page("/media-host"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    let muted = t.wv(&tok, "setMuted", json!({ "id": id, "muted": true })).await;
    assert_eq!(muted.status, 200, "{}", muted.body);
    wait_loaded(&mut ev, &id, "/media-host").await;
    // An iframe created after the mute: a fresh document and context.
    let added = t.wv(&tok, "eval", json!({ "id": id, "script": "const f=document.createElement('iframe');f.id='f2';f.src='/media-child';document.body.append(f);true" })).await;
    assert_eq!(added.status, 200, "{}", added.body);
    // The reconciliation is posted, not awaited: give the frames a bounded moment to receive it.
    let muted_js = "!!window.__miniAudio && (()=>{const a=new Audio();a.muted=false;return a.muted})()";
    for frame in ["f1", "f2"] {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let v = in_frame(&t, &tok, &id, frame, muted_js).await;
            if v == true { break; }
            assert!(Instant::now() < deadline, "{frame}: a same-process iframe's media is not muted after setMuted: {v}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    // WebAudio in the first iframe (quiet: the meter threshold is 1e-4). Muted: never reported audible.
    let tone = "(()=>{const c=new AudioContext();const o=c.createOscillator();const g=c.createGain();g.gain.value=0.002;o.connect(g);g.connect(c.destination);o.start();window.__tone=c;c.resume();return true})()";
    assert_eq!(in_frame(&t, &tok, &id, "f1", tone).await, true);
    let quiet = tokio::time::timeout(Duration::from_millis(1500), async {
        loop {
            match ev.recv().await {
                Some(e) if e["event"] == "audible" && e["id"] == id.as_str() && e["audible"] == true => return e,
                Some(_) => continue,
                None => std::future::pending::<()>().await,
            }
        }
    }).await;
    assert!(quiet.is_err(), "a muted page reported its iframe audible: {quiet:?}");
    assert_eq!(in_frame(&t, &tok, &id, "f1", "window.__tone.state").await, "running", "the positive control needs running audio");
    // Positive control: unmuted, the same iframe tone is reported; muted again, it is not.
    assert_eq!(t.wv(&tok, "setMuted", json!({ "id": id, "muted": false })).await.status, 200);
    wait_for(&mut ev, "the iframe's tone reported audible", 10, |e| e["event"] == "audible" && e["id"] == id.as_str() && e["audible"] == true).await;
    assert_eq!(t.wv(&tok, "setMuted", json!({ "id": id, "muted": true })).await.status, 200);
    wait_for(&mut ev, "muted again", 10, |e| e["event"] == "audible" && e["id"] == id.as_str() && e["audible"] == false).await;
    assert_eq!(in_frame(&t, &tok, &id, "f2", muted_js).await, true);
    assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    t.host.shutdown.shutdown();
}

/// The page-side screen-share tracker, run against real Chrome tracks (a canvas capture stands in for the screen,
/// which no headless run can pick): the real `stop` fires no `ended`, and a real clone keeps the share alive.
const PAGE_SHARE: &str = include_str!("../../../assets/automation/page-share.js");

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_share_tracker_follows_real_tracks_through_stop_and_clone() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let mut ev = t.events(&tok).await;
    let r = t.wv(&tok, "create", json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/").await;
    let script = format!(
        "(async()=>{{const sent=[];const send=p=>sent.push(p.sharing);const canvas=document.createElement('canvas');canvas.getContext('2d').fillRect(0,0,4,4);\
         class MD{{}};MD.prototype.getDisplayMedia=()=>Promise.resolve(canvas.captureStream());\
         ({PAGE_SHARE})({{MediaDevices:MD,MediaStream,MediaStreamTrack,setInterval:window.setInterval.bind(window),clearInterval:window.clearInterval.bind(window)}},send);\
         const s=await new MD().getDisplayMedia({{video:true}});const track=s.getVideoTracks()[0];const copy=track.clone();track.stop();\
         const afterStop=sent.slice();copy.stop();return JSON.stringify({{afterStop,all:sent,states:[track.readyState,copy.readyState]}})}})()"
    );
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": script })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let result = r.body["result"].as_str().unwrap_or_default().to_owned();
    let got: Value = serde_json::from_str(&result).unwrap();
    assert_eq!(got["afterStop"], json!([true]), "the clone keeps sharing after the original's stop(): {got}");
    assert_eq!(got["all"], json!([true, false]), "{got}");
    assert_eq!(got["states"], json!(["ended", "ended"]), "{got}");
    assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    t.host.shutdown.shutdown();
}

/// A screen-capture request that gives no stream (the headless engine has no picker, so it stays unanswered, or a
/// person cancels or refuses) is never reported as sharing, and the page keeps its own `getDisplayMedia`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_screen_capture_request_that_gives_no_stream_is_never_reported_as_sharing() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let mut ev = t.events(&tok).await;
    let r = t.wv(&tok, "create", json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/").await;
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": "typeof navigator.mediaDevices.getDisplayMedia + ':' + typeof window.__miniAudio" })).await;
    assert_eq!(r.body["result"], "function:object", "the hook is installed and the page keeps the function: {}", r.body);
    let asked = t.wv(&tok, "eval", json!({ "id": id, "script": "navigator.mediaDevices.getDisplayMedia({video:true}).catch(()=>{});true" })).await;
    assert_eq!(asked.status, 200, "{}", asked.body);
    let sharing = tokio::time::timeout(Duration::from_millis(2500), async {
        loop {
            match ev.recv().await {
                Some(e) if e["event"] == "sharing" && e["id"] == id.as_str() => return e,
                Some(_) => continue,
                None => std::future::pending::<()>().await,
            }
        }
    }).await;
    assert!(sharing.is_err(), "a request without a stream was reported as sharing: {sharing:?}");
    assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    t.host.shutdown.shutdown();
}

/// Regression (review P1): an iframe that navigates reports its new document's context before `Page.frameNavigated`,
/// and the host used to forget it on that navigation, so a later `setMuted` missed the frame while answering success.
/// `setMuted` now answers `confirmed` only once every document applied the state: right after that answer (no polling),
/// the frames' real media elements are muted. Under a JavaScript dialog the page cannot answer: the mute says `pending`
/// promptly and a `muteState` event confirms it once the dialog is answered.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn set_muted_confirms_real_frame_media_after_an_iframe_navigates_and_reports_pending_under_a_dialog() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let mut ev = t.events(&tok).await;
    let r = t.wv(&tok, "create", json!({ "url": t.page("/media-host"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/media-host").await;
    // The iframe commits a new document (its context is reported before its navigation).
    assert_eq!(in_frame(&t, &tok, &id, "f1", "location.href.includes('/media-child')").await, true);
    let navigated = "new Promise(r=>{const f=document.getElementById('f1');f.addEventListener('load',()=>r(f.contentWindow.location.search),{once:true});f.src='/media-child?next'})";
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": navigated })).await;
    assert_eq!((r.status, r.body["result"].clone()), (200, json!("?next")), "{}", r.body);
    // Real media state of the frame's document: an element the page tries to unmute stays muted while the page is muted.
    let element_muted = "(()=>{const a=document.body.querySelector('audio')||document.body.appendChild(document.createElement('audio'));a.muted=false;return a.muted})()";
    let muted = t.wv(&tok, "setMuted", json!({ "id": id, "muted": true, "requestId": "real-mute" })).await;
    assert_eq!(muted.status, 200, "{}", muted.body);
    assert_eq!((muted.body["state"].clone(), muted.body["ok"].clone(), muted.body["requestId"].clone()), (json!("confirmed"), json!(true), json!("real-mute")), "{}", muted.body);
    assert!(muted.body["documents"].as_u64().unwrap() >= 2, "the main document and the navigated iframe: {}", muted.body);
    assert_eq!(in_frame(&t, &tok, &id, "f1", element_muted).await, true, "confirmed, but the navigated iframe's media is not muted");
    let main = t.wv(&tok, "eval", json!({ "id": id, "script": element_muted })).await;
    assert_eq!(main.body["result"], true, "{}", main.body);
    // A dialog withholds the page's answers: the unmute is pending, then confirmed by an event once it is answered.
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": "setTimeout(()=>alert('hold'),0);true" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let d = wait_for(&mut ev, "the dialog", 10, |e| e["event"] == "dialog" && e["id"] == id.as_str()).await;
    let started = Instant::now();
    let unmuted = t.wv(&tok, "setMuted", json!({ "id": id, "muted": false, "requestId": "real-unmute" })).await;
    assert_eq!(unmuted.status, 200, "{}", unmuted.body);
    assert_eq!((unmuted.body["state"].clone(), unmuted.body["ok"].clone(), unmuted.body["requestId"].clone()), (json!("pending"), json!(false), json!("real-unmute")), "{}", unmuted.body);
    assert!(started.elapsed() < Duration::from_secs(3), "the mute waited on the dialog: {:?}", started.elapsed());
    let answered = t.wv(&tok, "answerDialog", json!({ "id": id, "requestId": d["requestId"], "accept": true })).await;
    assert_eq!(answered.status, 200, "{}", answered.body);
    let state = wait_for(&mut ev, "the mute's outcome", 10, |e| e["event"] == "muteState" && e["id"] == id.as_str()).await;
    assert_eq!((state["muted"].clone(), state["state"].clone(), state["requestId"].clone()), (json!(false), json!("confirmed"), json!("real-unmute")), "{state}");
    assert_eq!(in_frame(&t, &tok, &id, "f1", element_muted).await, false, "unmute confirmed, but the iframe's media is still muted");
    assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    t.host.shutdown.shutdown();
}

/// A tiny page server on IPv6 loopback, an origin (`http://[::1]:<port>`) the host's CORS rule does not grant. `None`
/// where IPv6 loopback is unavailable.
async fn ipv6_page_server() -> Option<u16> {
    let l = tokio::net::TcpListener::bind(("::1", 0)).await.ok()?;
    let port = l.local_addr().ok()?.port();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = l.accept().await {
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf).await;
                let body = "<!doctype html><title>v6</title>v6";
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
            });
        }
    });
    Some(port)
}

/// The CORS layer as a real browser exercises it (not a hand-built `OPTIONS`): a page on another loopback origin calls
/// the host with `Authorization`, a JSON body and `X-Mini-Instance`, which Chromium must preflight; the preflight and the
/// real requests succeed, and the page reads the answers. From an origin the host does not grant, the browser blocks it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_real_browser_preflights_and_completes_cross_origin_calls_naming_the_view_instance() {
    if !have_chrome() {
        return;
    }
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    let tok = t.app_token(BROWSER).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let mut ev = t.events(&tok).await;
    let host = format!("http://127.0.0.1:{}", t.host.addr.port());
    let calls = format!(
        r#"(async()=>{{try{{
            const mint=await fetch({mint:?},{{method:'POST',headers:{{'Authorization':'Bearer '+{shell:?},'Content-Type':'application/json','X-Mini-Instance':'dev'}},body:JSON.stringify({{instance:'dev'}})}});
            const token=(await mint.json()).token;
            const status=await fetch({status:?},{{headers:{{'Authorization':'Bearer '+token,'X-Mini-Instance':'dev'}}}});
            return JSON.stringify({{origin:location.origin,mint:mint.status,token:typeof token,status:status.status,body:await status.text()}});
        }}catch(e){{return JSON.stringify({{origin:location.origin,error:String(e)}})}}}})()"#,
        mint = format!("{host}/api/v1/apps/{BROWSER}/token"),
        shell = t.shell,
        status = format!("{host}/api/v1/status"),
    );
    let r = t.wv(&tok, "create", json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":400,"h":300}, "viewInstance": "v1" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "localhost").await;
    let run = |id: String| { let calls = calls.clone(); let t = &t; let tok = tok.clone(); async move {
        let r = t.wv(&tok, "eval", json!({ "id": id, "script": calls })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        serde_json::from_str::<Value>(r.body["result"].as_str().unwrap()).unwrap()
    } };
    let ok = run(id.clone()).await;
    assert_eq!(ok["origin"], format!("http://localhost:{}", t.web), "the page must be cross-origin to the host: {ok}");
    assert_eq!((ok["mint"].as_u64(), ok["token"].as_str(), ok["status"].as_u64()), (Some(200), Some("string"), Some(200)), "{ok}");
    assert!(ok.get("error").is_none(), "{ok}");
    // A foreign origin: Chromium blocks the preflighted call itself (the page sees only a network error).
    if let Some(v6) = ipv6_page_server().await {
        let url = format!("http://[::1]:{v6}/");
        assert_eq!(t.wv(&tok, "navigate", json!({ "id": id, "url": url })).await.status, 200);
        wait_loaded(&mut ev, &id, "[::1]").await;
        let denied = run(id.clone()).await;
        assert_eq!(denied["origin"], format!("http://[::1]:{v6}"), "{denied}");
        assert!(denied["error"].as_str().is_some_and(|e| e.contains("TypeError")), "a foreign origin must not pass CORS: {denied}");
    } else {
        eprintln!("skipped the foreign-origin half: no IPv6 loopback");
    }
    assert_eq!(t.wv(&tok, "close", json!({ "id": id })).await.status, 200);
    t.host.shutdown.shutdown();
}

/// Prompt 33: a personal profile and two project profiles on one Chromium pack, against a local site. Each keeps its own
/// cookies and site storage, keeps them across an engine restart (reopening Mini), and clearing one project profile
/// leaves the others alone. Runs on macOS and Linux wherever Chrome is installed.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn project_profiles_keep_cookies_and_storage_apart_and_clear_alone() {
    if !have_chrome() {
        return;
    }
    const MINI_BROWSER: &str = BROWSER; // stands in for dev.mini.browser (MINI_TEST_BROWSER_APP)
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(MINI_BROWSER)).await;
    t.install(app_manifest(OTHER)).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let tok = t.app_token(MINI_BROWSER).await;
    let mut ev = t.events(&tok).await;
    let bounds = json!({"x":0,"y":0,"w":300,"h":200});
    // (label, extra create arguments, store name)
    let stores: [(&str, Value, &str); 3] = [
        ("personal", json!({}), "personal"),
        ("acme", json!({ "project": "acme" }), "project-acme"),
        ("beta", json!({ "project": "beta" }), "project-beta"),
    ];
    let open = |extra: &Value, path: &str| {
        let mut b = json!({ "url": t.page(path), "bounds": bounds, "viewInstance": "v1", "visible": false });
        for (k, v) in extra.as_object().unwrap() {
            b[k] = v.clone();
        }
        b
    };
    let read = "document.cookie + '|' + (localStorage.getItem('who') || '')";

    // Sign in to the same site in each profile.
    for (label, extra, _) in &stores {
        let r = t.wv(&tok, "create", open(extra, "/")).await;
        assert_eq!(r.status, 200, "{label}: {}", r.body);
        let id = r.body["id"].as_str().unwrap().to_string();
        wait_loaded(&mut ev, &id, "/").await;
        let script = format!("document.cookie='who={label}; Path=/; Max-Age=3600'; localStorage.setItem('who','{label}'); true");
        assert_eq!(t.wv(&tok, "eval", json!({ "id": id, "script": script })).await.status, 200);
        t.wv(&tok, "close", json!({ "id": id })).await;
    }
    let check = |label: &str, got: &str, want_cookie: bool| {
        let (cookie, storage) = got.split_once('|').unwrap_or((got, ""));
        if want_cookie {
            assert_eq!((cookie, storage), (format!("who={label}").as_str(), label), "{label} sees another profile's site state");
        } else {
            assert_eq!((cookie, storage), ("", ""), "{label} was cleared but still has site state");
        }
    };
    let look = |extra: Value| {
        let body = open(&extra, "/");
        let (t, tok) = (&t, &tok);
        async move {
        let r = t.wv(tok, "create", body).await;
        assert_eq!(r.status, 200, "{}", r.body);
        r.body["id"].as_str().unwrap().to_string()
        }
    };
    for (label, extra, store) in &stores {
        let id = look(extra.clone()).await;
        wait_loaded(&mut ev, &id, "/").await;
        let got = t.wv(&tok, "eval", json!({ "id": id, "script": read })).await.body["result"].as_str().unwrap_or_default().to_string();
        check(label, &got, true);
        // Asked while its page is open: with none, a browser stops after a second and a half here.
        let running = t.engine(PACK_A).await["running"].clone();
        assert!(running.as_array().is_some_and(|r| r.iter().any(|b| b["store"] == *store)), "{label} has a browser of its own: {running}");
        t.wv(&tok, "close", json!({ "id": id })).await;
    }
    for (_, _, store) in &stores {
        assert!(t.profile.join("engines").join(PACK_A).join("profiles").join(store).is_dir(), "{store} has its own profile folder");
    }

    // Reopening: the idle engine stops (as when Mini quits), and each profile comes back with its own state.
    let deadline = Instant::now() + Duration::from_secs(30);
    while t.engine(PACK_A).await["running"].as_array().is_some_and(|r| !r.is_empty()) {
        assert!(Instant::now() < deadline, "the engine never went idle");
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    for (label, extra, _) in &stores {
        let id = look(extra.clone()).await;
        wait_loaded(&mut ev, &id, "/").await;
        let got = t.wv(&tok, "eval", json!({ "id": id, "script": read })).await.body["result"].as_str().unwrap_or_default().to_string();
        check(label, &got, true);
        t.wv(&tok, "close", json!({ "id": id })).await;
    }

    // Only the Browser clears, and only a project profile.
    assert_eq!(t.wv(&t.app_token(OTHER).await, "clearStore", json!({ "store": "project-acme" })).await.status, 403);
    assert_eq!(t.wv(&tok, "clearStore", json!({ "store": "personal" })).await.status, 400);
    assert_eq!(t.wv(&tok, "clearStore", json!({ "store": "agent" })).await.status, 400);
    let r = t.wv(&tok, "clearStore", json!({ "store": "project-acme" })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["cleared"], json!([PACK_A]), "{}", r.body);
    assert!(!t.profile.join("engines").join(PACK_A).join("profiles").join("project-acme").exists());
    for (label, extra, _) in &stores {
        let id = look(extra.clone()).await;
        wait_loaded(&mut ev, &id, "/").await;
        let got = t.wv(&tok, "eval", json!({ "id": id, "script": read })).await.body["result"].as_str().unwrap_or_default().to_string();
        check(label, &got, *label != "acme");
        t.wv(&tok, "close", json!({ "id": id })).await;
    }
    // A bad key never reaches the file system.
    assert_eq!(t.wv(&tok, "create", open(&json!({ "project": "../personal" }), "/")).await.status, 400);
    assert_eq!(t.wv(&tok, "clearStore", json!({ "store": "project-../x" })).await.status, 400);
}

/// The host's log lines, for a test that must see what the engine code did (installed once per test binary).
static LOG: Mutex<Vec<u8>> = Mutex::new(Vec::new());
struct LogSink;
impl Write for LogSink {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        LOG.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
fn capture_log() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let _ = tracing_subscriber::fmt().with_max_level(tracing::Level::INFO).with_ansi(false).with_writer(|| LogSink).try_init();
    });
}

/// Open-items line 67: a browser stopped for being idle loses nothing when a new page needs its profile at once. The
/// page writes a cookie, a small and a large (2 MB) localStorage value and closes; the engine is stopped as idle (asked
/// to close, then SIGTERM to its group after `STOP_GRACE` = 3 s, SIGKILL after 6 s); a new page on the same profile is
/// opened the moment the stop begins, so the new start waits for the old browser (at most `STOP_GRACE` × 3 = 9 s) and
/// runs `launchcheck::reap_orphan`. Prints one `T4RUN` line: the exit time, which step ended the old browser, whether
/// the reap stopped a live process, and what survived.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_idle_stop_followed_at_once_by_a_new_start_keeps_the_profile() {
    if !have_chrome() {
        return;
    }
    capture_log();
    let t = start().await;
    t.install(pack_manifest(PACK_A, &"0".repeat(64), 1)).await;
    t.install(app_manifest(BROWSER)).await;
    assert_eq!(t.set_engine(PACK_A).await.status, 200);
    let tok = t.app_token(BROWSER).await;
    let mut ev = t.events(&tok).await;
    let open = || json!({ "url": t.page("/"), "bounds": {"x":0,"y":0,"w":300,"h":200}, "viewInstance": "v1", "visible": false });
    // 2,000,000 characters from a fixed generator (not a repeat, so nothing about it is trivially small to store); the
    // check is its length and a sum over every character.
    const BIG: &str = "(()=>{let s=[],x=7;for(let i=0;i<2000000;i++){x=(x*1103515245+12345)%2147483648;s.push(String.fromCharCode(97+x%26))}return s.join('')})()";
    const SUM: &str = "(v=>{if(!v)return 'missing';let h=0;for(let i=0;i<v.length;i++)h=(h*31+v.charCodeAt(i))>>>0;return v.length+':'+h})";

    let r = t.wv(&tok, "create", open()).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    wait_loaded(&mut ev, &id, "/").await;
    let write = format!(
        "document.cookie='t4=kept; Path=/; Max-Age=3600'; localStorage.setItem('t4','kept'); localStorage.setItem('t4big',{BIG}); {SUM}(localStorage.getItem('t4big'))"
    );
    let r = t.wv(&tok, "eval", json!({ "id": id, "script": write })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let want_big = r.body["result"].as_str().unwrap_or_default().to_string();
    assert!(want_big.starts_with("2000000:"), "the large value was not written: {}", r.body);
    let pid = t.engine(PACK_A).await["running"]
        .as_array()
        .and_then(|r| r.iter().find(|b| b["store"] == "personal"))
        .and_then(|b| b["pid"].as_u64())
        .expect("the personal browser runs and has a pid");
    t.wv(&tok, "close", json!({ "id": id })).await;

    // The idle stop begins when the browser leaves the running list (it is marked stopping first).
    let deadline = Instant::now() + Duration::from_secs(30);
    while t.engine(PACK_A).await["running"].as_array().is_some_and(|r| r.iter().any(|b| b["pid"].as_u64() == Some(pid))) {
        assert!(Instant::now() < deadline, "the engine never went idle");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let stop_began = Instant::now();
    let exit = std::thread::spawn(move || {
        while alive(pid) && stop_began.elapsed() < Duration::from_secs(30) {
            std::thread::sleep(Duration::from_millis(10));
        }
        stop_began.elapsed()
    });
    // At once, a new page on the same profile: the new start waits for the old browser, then reaps what is left.
    let r = t.wv(&tok, "create", open()).await;
    assert_eq!(r.status, 200, "the new start: {}", r.body);
    let id = r.body["id"].as_str().unwrap().to_string();
    let restarted = stop_began.elapsed();
    let exit = exit.join().unwrap();
    wait_loaded(&mut ev, &id, "/").await;
    let read = format!("document.cookie + '|' + localStorage.getItem('t4') + '|' + {SUM}(localStorage.getItem('t4big'))");
    let got = t.wv(&tok, "eval", json!({ "id": id, "script": read })).await.body["result"].as_str().unwrap_or_default().to_string();
    t.wv(&tok, "close", json!({ "id": id })).await;

    let ms = exit.as_millis();
    // The supervisor's steps (chromium.rs): `Browser.close`, SIGTERM to the group after STOP_GRACE (3 s), SIGKILL after 6 s.
    let by = match ms {
        0..3000 => "close",
        3000..6000 => "sigterm",
        _ => "sigkill",
    };
    let reaped = String::from_utf8_lossy(&LOG.lock().unwrap()).lines().any(|l| l.contains("stopped a browser from an earlier run") && l.contains(&format!("pid={pid}")));
    let mut parts = got.splitn(3, '|');
    let (cookie, small, big) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let ok = |b: bool| if b { "ok" } else { "LOST" };
    println!(
        "T4RUN exit_ms={ms} by={by} within_9s={} reap_fired={} new_start_ms={} cookie={} small={} big={}",
        ms < 9000,
        if reaped { "yes" } else { "no" },
        restarted.as_millis(),
        ok(cookie.contains("t4=kept")),
        ok(small == "kept"),
        ok(big == want_big),
    );
    assert!(!reaped, "reap_orphan stopped the idle browser (exit {ms} ms)");
    assert_eq!((cookie.contains("t4=kept"), small, big), (true, "kept", want_big.as_str()), "profile data was lost (exit {ms} ms, {by}): {got}");
}
