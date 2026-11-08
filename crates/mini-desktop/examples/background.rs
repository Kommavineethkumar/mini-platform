//! Background Mini under Xvfb (see scripts/background-linux.sh): closes the last window with "Keep Mini running" on or off.
//!
//! On: the process must stay, and a routine (every minute, a stand-in worker that prints `FIRED n`) must fire with no window.
//! Off: Mini must quit by itself. Environment: `MINI_BG_PROFILE`, `MINI_BG_MODE` = `on` | `off`, `MINI_BG_OUT` (a file the
//! example appends `STEP ...` lines to). The script reads those lines and the exit status.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_desktop::{DesktopOptions, Ready};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const APP: &str = "dev.test.bg";
const TICK: &str = "devtestbg.tick.v1";
static FIRED: AtomicUsize = AtomicUsize::new(0);

struct Counter;
impl WorkerExecutor for Counter {
    fn run(&self, _a: InstalledApp, _action: String, _i: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move {
            let n = FIRED.fetch_add(1, Ordering::SeqCst) + 1;
            step(&format!("FIRED {n}"));
            Ok(json!({ "n": n }))
        })
    }
}

fn step(s: &str) {
    println!("STEP {s}");
    if let Some(p) = std::env::var_os("MINI_BG_OUT") {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
            let _ = writeln!(f, "STEP {s}");
        }
    }
}

fn main() -> anyhow::Result<()> {
    let profile = std::path::PathBuf::from(std::env::var_os("MINI_BG_PROFILE").expect("MINI_BG_PROFILE"));
    let on = std::env::var("MINI_BG_MODE").as_deref() == Ok("on");
    let ui = profile.join("bg-ui");
    std::fs::create_dir_all(&ui)?;
    std::fs::write(ui.join("index.html"), "<!doctype html><meta charset=utf-8><title>bg shell</title><body>background test shell")?;
    let builder = HostBuilder::new(&profile).port(0).write_runtime_file(false).ui_dir(Some(ui)).worker(Arc::new(Counter)).capabilities(mini_host::default_capabilities());
    mini_desktop::run_with(builder, DesktopOptions { title: "Mini background test".into(), dev_tools: false }, move |ready| {
        let rt = ready.runtime.clone();
        rt.spawn(drive(ready, on));
    })?;
    step("EXITED");
    Ok(())
}

async fn http(ready: &Ready, token: &str, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
    let authority = ready.host_url.trim_start_matches("http://").to_string();
    let mut s = tokio::net::TcpStream::connect(&authority).await.map_err(|e| e.to_string())?;
    let body = body.map(|b| b.to_string()).unwrap_or_default();
    let req = format!("{method} {path} HTTP/1.1\r\nHost: {authority}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    s.write_all(req.as_bytes()).await.map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).await.map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&raw).to_string();
    let (head, rest) = text.split_once("\r\n\r\n").ok_or("bad response")?;
    let status: u16 = head.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    // The bodies here are small JSON; take from the first '{' to the last '}' (handles chunked framing).
    let json = rest.find('{').zip(rest.rfind('}')).map(|(a, b)| &rest[a..=b]).unwrap_or("null");
    let v: Value = serde_json::from_str(json).unwrap_or(Value::Null);
    if (200..300).contains(&status) { Ok(v) } else { Err(format!("HTTP {status}: {rest}")) }
}

fn package() -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": APP, "name": "Background test", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [{"id": TICK, "title": "Tick", "sideEffect": "local", "handler": "worker"}],
        "capabilities": [{"id": "schedule", "reason": "Run on time"}]
    });
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let o = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("worker.js", "export default {}".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, o).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

async fn setup(ready: &Ready, on: bool) -> Result<(), String> {
    use base64::Engine;
    let t = ready.shell_token.clone();
    let b64 = base64::engine::general_purpose::STANDARD.encode(package());
    let r = http(ready, &t, "POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "bytes", "base64": b64}, "scope": {"kind": "user"}}))).await?;
    if r["status"] == "review" {
        http(ready, &t, "POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": ["schedule"]}))).await?;
    }
    let tok = http(ready, &t, "POST", &format!("/api/v1/apps/{APP}/token"), Some(json!({"instance": "i1"}))).await?;
    let app_token = tok["token"].as_str().ok_or("no app token")?.to_string();
    http(ready, &app_token, "POST", "/api/v1/cap/schedule/set", Some(json!({"id": "r1", "every": 1, "action": TICK}))).await?;
    if on {
        http(ready, &t, "PUT", "/api/v1/settings", Some(json!({"background.keepRunning": true}))).await?;
    }
    Ok(())
}

async fn drive(ready: Ready, on: bool) {
    if let Err(e) = setup(&ready, on).await {
        step(&format!("SETUP FAILED {e}"));
        ready.quit();
        return;
    }
    step(if on { "SETUP on" } else { "SETUP off" });
    // Let the main thread see the new setting and put the icon up.
    tokio::time::sleep(Duration::from_secs(3)).await;
    let snap = ready.background().prefs();
    step(&format!("PREFS keep={}", snap.keep_running));
    ready.close_main_window();
    step("CLOSED the last window");
    if !on {
        // Mini must end by itself; if it is still here after 20 s the script fails the run.
        tokio::time::sleep(Duration::from_secs(20)).await;
        step("STILL RUNNING after close with the setting off");
        ready.quit();
        return;
    }
    // On: wait for a routine to fire with no window (the scheduler wakes each minute).
    for _ in 0..90 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if FIRED.load(Ordering::SeqCst) > 0 {
            step("ALIVE and a routine fired with no window");
            let w = ready.windows().await;
            step(&format!("WINDOWS {}", w.map(|w| w.to_string()).unwrap_or_default()));
            ready.quit();
            return;
        }
    }
    step("NO ROUTINE FIRED");
    ready.quit();
}
