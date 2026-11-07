//! Manual smoke test (see scripts/smoke-linux.sh): opens the real window on a temporary profile with a
//! tiny stand-in shell, creates a child webview through the `host.webview` capability, drives it, and quits.
//!
//! Environment: `MINI_SMOKE_PROFILE` (profile dir, default a temp dir), `MINI_SMOKE_READY` (a file that is
//! created once the child page is on screen, so a script knows when to take a screenshot),
//! `MINI_SMOKE_HOLD_MS` (how long to keep the window after that, default 1500).

use mini_contract::{Actor, CapCall, CapOutput, Context};
use std::io::Write;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use mini_desktop::{DesktopOptions, Ready};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::time::Duration;

const SHELL_HTML: &str = r#"<!doctype html><meta charset="utf-8"><title>Smoke shell</title>
<body style="margin:0;font:15px sans-serif;background:#1f2a44;color:#eef">
<div style="padding:16px"><h2 style="margin:0 0 8px">Smoke shell (main webview)</h2><pre id="o"></pre></div>
<script>
  var m = window.__MINI__;
  document.getElementById('o').textContent = m
    ? 'window.__MINI__ injected: token=' + (m.token ? 'present(' + m.token.length + ' chars)' : 'MISSING') +
      '\nhostUrl=' + m.hostUrl + '\ndesktop=' + m.desktop + '\nplatform=' + m.platform
    : 'window.__MINI__ is NOT defined';
  document.title = m && m.token ? 'shell ok' : 'shell missing token';
  // native requests from the shell: the first must reach xdg-open, the other two must be refused
  if (window.ipc) {
    window.ipc.postMessage(JSON.stringify({ type: 'openExternal', url: 'https://example.com/?from=shell' }));
    window.ipc.postMessage(JSON.stringify({ type: 'openExternal', url: 'file:///etc/passwd' }));
    window.ipc.postMessage(JSON.stringify({ type: 'nonsense' }));
  } else {
    document.getElementById('o').textContent += '\nwindow.ipc is NOT defined';
  }
</script>
<!-- an app iframe (sandboxed, like the shell's) must not reach the desktop's IPC -->
<iframe sandbox="allow-scripts" style="width:10px;height:10px;border:0" srcdoc="<script>
  var m = JSON.stringify({ type: 'openExternal', url: 'https://evil.example/?from=iframe' });
  try { window.webkit.messageHandlers.ipc.postMessage(m); } catch (e) {}
  try { window.ipc.postMessage(m); } catch (e) {}
  try { window.webkit.messageHandlers.ipc.postMessage(JSON.stringify({ n: 'guess', m: m })); } catch (e) {}
</script>"></iframe>"#;

const CHILD_HTML: &str = r#"<!doctype html><meta charset="utf-8"><title>Child page</title>
<body style="margin:0;font:15px sans-serif;background:#f4f1e8;color:#222">
<div style="padding:16px"><h2 style="margin:0 0 8px">Child webview (host.webview)</h2><pre id="o"></pre>
<form><input id="u" type="text" name="username" autocomplete="username"><input id="p" type="password" name="password"></form></div>
<script>
  document.getElementById('o').textContent = 'window.__MINI__ is ' + (typeof window.__MINI__);
</script>"#;

fn main() -> anyhow::Result<()> {
    let keep;
    let profile = match std::env::var_os("MINI_SMOKE_PROFILE") {
        Some(p) => std::path::PathBuf::from(p),
        None => {
            keep = tempfile::tempdir()?;
            keep.path().to_path_buf()
        }
    };
    let ui = profile.join("smoke-ui");
    std::fs::create_dir_all(&ui)?;
    std::fs::write(ui.join("index.html"), SHELL_HTML)?;
    std::fs::write(ui.join("child.html"), CHILD_HTML)?;

    let builder = HostBuilder::new(&profile)
        .port(0)
        .write_runtime_file(false)
        .ui_dir(Some(ui))
        .capabilities(mini_host::default_capabilities());
    let ready_file = std::env::var_os("MINI_SMOKE_READY").map(std::path::PathBuf::from);
    let hold: u64 = std::env::var("MINI_SMOKE_HOLD_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(1500);

    mini_desktop::run_with(builder, DesktopOptions { title: "Mini smoke".into(), dev_tools: false }, move |ready| {
        let rt = ready.runtime.clone();
        rt.spawn(drive(ready, ready_file, hold));
    })
}

const APP: &str = "dev.mini.smoke";

fn context() -> Context {
    Context { workspace: "local:ws_smoke".into(), ..Default::default() }
}

/// Call `host.webview` the way an app does: through the host's checked path (declared + granted).
async fn call(ready: &Ready, app: &str, op: &str, args: Value) -> Result<Value, String> {
    match ready.env.cap(Actor::App { app_id: app.into() }, app.into(), context(), "host.webview".into(), op.into(), args).await {
        Ok(CapOutput::Json(v)) => Ok(v),
        Ok(CapOutput::Stream(_)) => Err("unexpected stream".into()),
        Err(e) => Err(format!("{:?}: {}", e.code, e.message)),
    }
}

/// Call the capability object directly (no host checks): used to look at its books.
async fn call_direct(ready: &Ready, actor: Actor, app: &str, op: &str, args: Value) -> Result<Value, String> {
    let call = CapCall { actor, app_id: Some(app.into()), context: context(), op: op.into(), args, constraints: json!({}), env: ready.env.clone() };
    match ready.capability.call(call).await {
        Ok(CapOutput::Json(v)) => Ok(v),
        Ok(CapOutput::Stream(_)) => Err("unexpected stream".into()),
        Err(e) => Err(format!("{:?}: {}", e.code, e.message)),
    }
}

/// Minimal HTTP/1.1 client for the host API (no extra dependencies).
async fn http(ready: &Ready, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
    let authority = ready.host_url.trim_start_matches("http://").to_string();
    let mut stream = tokio::net::TcpStream::connect(&authority).await.map_err(|e| e.to_string())?;
    let body = body.map(|b| b.to_string()).unwrap_or_default();
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {authority}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        ready.shell_token,
        body.len()
    );
    stream.write_all(req.as_bytes()).await.map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await.map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&raw).to_string();
    let (head, rest) = text.split_once("\r\n\r\n").ok_or("bad response")?;
    let status: u16 = head.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let body = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") { dechunk(rest) } else { rest.to_string() };
    let v: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    if (200..300).contains(&status) {
        Ok(v)
    } else {
        Err(format!("HTTP {status}: {body}"))
    }
}

fn dechunk(mut rest: &str) -> String {
    let mut out = String::new();
    while let Some((size, tail)) = rest.split_once("\r\n") {
        let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
        if n == 0 || tail.len() < n {
            break;
        }
        out.push_str(&tail[..n]);
        rest = tail[n..].trim_start_matches("\r\n");
    }
    out
}

fn package() -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": APP, "name": "Smoke", "version": "0.0.1",
        "publisher": {"id": "mini", "name": "Mini"},
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Smoke", "slots": ["pane"]}],
        "capabilities": [{"id": "host.webview", "reason": "Smoke test"}]
    });
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", opts).unwrap();
    zip.write_all(manifest.to_string().as_bytes()).unwrap();
    zip.start_file("ui/index.html", opts).unwrap();
    zip.write_all(b"<!doctype html><title>smoke</title>").unwrap();
    zip.finish().unwrap().into_inner()
}

async fn install(ready: &Ready) -> Result<Value, String> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(package());
    let r = http(ready, "POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "bytes", "base64": b64}, "scope": {"kind": "user"}}))).await?;
    if r["status"] == "review" {
        let id = r["review"]["id"].as_str().ok_or("no review id")?.to_string();
        return http(ready, "POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": id, "grants": ["host.webview"]}))).await;
    }
    Ok(r)
}

async fn drive(ready: Ready, ready_file: Option<std::path::PathBuf>, hold: u64) {
    let app = APP;
    let mut failed = false;
    macro_rules! step {
        ($label:expr, $res:expr) => {{
            match $res {
                Ok(v) => {
                    println!("SMOKE {} -> {}", $label, v);
                    Some(v)
                }
                Err(e) => {
                    println!("SMOKE {} FAILED: {}", $label, e);
                    failed = true;
                    None
                }
            }
        }};
    }

    if step!("install app", install(&ready).await.map(|v| v["status"].clone())).is_none() {
        println!("SMOKE RESULT FAIL");
        ready.quit();
        return;
    }
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let url = format!("{}/child.html", ready.host_url);
    let created = step!(
        "create",
        call(&ready, app, "create", json!({"url": url, "bounds": {"x": 300, "y": 120, "w": 640, "h": 360}, "viewInstance": "smoke-1"})).await
    );
    let Some(id) = created.and_then(|v| v["id"].as_str().map(String::from)) else {
        println!("SMOKE RESULT FAIL");
        ready.quit();
        return;
    };
    tokio::time::sleep(Duration::from_millis(2500)).await;

    step!("eval title", call(&ready, app, "eval", json!({"id": id, "script": "document.title"})).await);
    step!("eval token isolation", call(&ready, app, "eval", json!({"id": id, "script": "typeof window.__MINI__"})).await);
    step!("eval syntax error is an error", match call(&ready, app, "eval", json!({"id": id, "script": "this is not js ("})).await {
        Ok(v) => Err(format!("expected an error, got {v}")),
        Err(e) => Ok(json!(e)),
    });
    step!("find", call(&ready, app, "find", json!({"id": id, "text": "Child webview"})).await);
    // vault/fill reaches fillCredentials as Actor::System; first the way capabilities/vault_cap.rs does it today.
    let fill_args = json!({"id": id, "username": "alice", "password": "s3cret", "appId": app, "site": ready.host_url.clone()});
    let via_mini = ready.env.cap(Actor::System, "mini".into(), context(), "host.webview".into(), "fillCredentials".into(), fill_args.clone()).await;
    println!("SMOKE fill as system via app id \"mini\" (what vault_cap passes today) -> {}", match &via_mini {
        Ok(_) => "ok".to_string(),
        Err(e) => format!("{:?}: {}", e.code, e.message),
    });
    step!("fill as system via the owning app id", match ready.env.cap(Actor::System, app.into(), context(), "host.webview".into(), "fillCredentials".into(), fill_args).await {
        Ok(CapOutput::Json(v)) => Ok(v),
        Ok(_) => Err("stream".to_string()),
        Err(e) => Err(format!("{:?}: {}", e.code, e.message)),
    });
    step!("filled values", call(&ready, app, "eval", json!({"id": id, "script": "document.getElementById('u').value + '/' + document.getElementById('p').value.length"})).await);
    step!("an app cannot call fillCredentials", match call(&ready, app, "fillCredentials", json!({"id": id, "username": "x", "password": "y", "appId": app, "site": ready.host_url.clone()})).await {
        Ok(v) => Err(format!("expected forbidden, got {v}")),
        Err(e) => Ok(json!(e)),
    });
    step!("another app is refused", match call_direct(&ready, Actor::App { app_id: "dev.mini.other".into() }, "dev.mini.other", "navigate", json!({"id": id, "url": "https://example.com/"})).await {
        Ok(v) => Err(format!("expected forbidden, got {v}")),
        Err(e) => Ok(json!(e)),
    });
    step!("setBounds", call(&ready, app, "setBounds", json!({"id": id, "bounds": {"x": 280, "y": 140, "w": 700, "h": 380}})).await);
    step!("zoom", call(&ready, app, "zoom", json!({"id": id, "factor": 1.1})).await);
    step!("navigate", call(&ready, app, "navigate", json!({"id": id, "url": format!("{}/child.html?second", ready.host_url)})).await);
    tokio::time::sleep(Duration::from_millis(1200)).await;
    step!("list (url/title/loading from the page events)", call(&ready, app, "list", json!({})).await);

    if let Some(f) = &ready_file {
        let _ = std::fs::write(f, b"ready");
    }
    tokio::time::sleep(Duration::from_millis(hold)).await;

    step!("hide", call(&ready, app, "hide", json!({"id": id})).await);
    step!("show", call(&ready, app, "show", json!({"id": id})).await);
    // The app goes away: its pages must close within a few seconds (the janitor asks the host every 5 s).
    step!("uninstall app", http(&ready, "DELETE", &format!("/api/v1/apps/{app}"), None).await);
    tokio::time::sleep(Duration::from_millis(7000)).await;
    step!("pages left after uninstall (expect none)", match call_direct(&ready, Actor::App { app_id: app.into() }, app, "list", json!({})).await {
        Ok(v) if v["webviews"].as_array().is_some_and(|a| a.is_empty()) => Ok(v),
        Ok(v) => Err(format!("still open: {v}")),
        Err(e) => Err(e),
    });
    println!("SMOKE RESULT {}", if failed { "FAIL" } else { "OK" });
    ready.quit();
}
