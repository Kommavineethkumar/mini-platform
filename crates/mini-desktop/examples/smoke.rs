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
  // Settings › Appearance › Dark cross-fades the window with a view transition: it must never close Mini.
  setTimeout(function () { if (document.startViewTransition) document.startViewTransition(function () { document.body.style.background = '#16203a'; }); }, 1000);
</script>
<!-- a first-party app's frame may open links when it is pressed (scripts/smoke-linux.sh presses it once for each): web, mail,
     phone and message links reach xdg-open, the others do not -->
<iframe id="links" sandbox="allow-scripts allow-popups" style="position:fixed;left:16px;bottom:16px;width:240px;height:40px;border:0;background:#fff" srcdoc="<body style='margin:0'><button style='width:240px;height:40px'>Open the next link</button><script>
  var urls = ['https://example.com/?from=app', 'mailto:asha@example.com', 'mailto:a@example.com?attach=/etc/passwd', 'tel:+15555550132', 'tel:*21*5551234', 'sms:+15555550132', 'smb://example.com/x'];
  document.querySelector('button').onclick = function () { var u = urls.shift(); if (u) window.open(u, '_blank', 'noopener,noreferrer'); };
</script>"></iframe>
<!-- an app iframe (sandboxed, like the shell's) must not reach the desktop's IPC -->
<iframe sandbox="allow-scripts" style="width:10px;height:10px;border:0" srcdoc="<script>
  var m = JSON.stringify({ type: 'openExternal', url: 'https://evil.example/?from=iframe' });
  try { window.webkit.messageHandlers.ipc.postMessage(m); } catch (e) {}
  try { window.ipc.postMessage(m); } catch (e) {}
  try { window.webkit.messageHandlers.ipc.postMessage(JSON.stringify({ n: 'guess', m: m })); } catch (e) {}
</script>"></iframe>"#;

const CHILD_HTML: &str = r#"<!doctype html><meta charset="utf-8"><title>Child page</title>
<style>@view-transition { navigation: auto }</style>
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
        .dev(true)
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

const APP: &str = "dev.test.smoke";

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

/// The web processes that run now: the shell's and one for each page.
#[cfg(target_os = "linux")]
fn page_processes() -> Vec<u32> {
    let Ok(dir) = std::fs::read_dir("/proc") else { return Vec::new() };
    dir.flatten()
        .filter(|e| std::fs::read_to_string(e.path().join("comm")).is_ok_and(|c| c.starts_with("WebKitWebProc")))
        .filter_map(|e| e.file_name().to_str()?.parse().ok())
        .collect()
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
        "publisher": {"id": "test", "name": "Test"},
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

/// Cookie export and import (CONTRACT § 3.6) against the real engine: set a cookie in the page, export it,
/// clear the page's cookies, import, and check that the page sees it again. Prints names and counts, never values.
/// The ops are called on the capability itself (Mini's own cookie shape), then once through the host's engine
/// layer, which wraps the capability and carries cookies in its own shape. Returns false when a check failed.
async fn cookie_round_trip(ready: &Ready, app: &str, id: &str) -> bool {
    let mut ok = true;
    let mut check = |label: &str, good: bool, detail: String| {
        println!("SMOKE cookies: {label} -> {}", if good { "ok".to_string() } else { format!("FAILED ({detail})") });
        ok &= good;
    };
    // the capability, as the host's engine layer calls it: Actor::System, no app
    let direct = |op: &'static str, args: Value| async move { call_direct_as(ready, Actor::System, None, op, args).await };
    // the same through the host (router and all)
    let hosted = |op: &'static str, args: Value| {
        let env = ready.env.clone();
        let app = app.to_string();
        async move {
            match env.cap(Actor::System, app, context(), "host.webview".into(), op.into(), args).await {
                Ok(CapOutput::Json(v)) => Ok(v),
                Ok(_) => Err("stream".to_string()),
                Err(e) => Err(format!("{:?}: {}", e.code, e.message)),
            }
        }
    };
    let page_cookies = || async { call(ready, app, "eval", json!({"id": id, "script": "document.cookie"})).await.map(|v| v["result"].as_str().unwrap_or("").to_string()) };
    let has = |header: &str, name: &str| header.split("; ").any(|kv| kv.split('=').next() == Some(name));
    let names = |v: &Result<Value, String>| -> Vec<String> {
        v.as_ref().ok().and_then(|v| v["cookies"].as_array().cloned()).unwrap_or_default().iter().filter_map(|c| c["name"].as_str().map(String::from)).collect()
    };
    let far_future_ms: i64 = 4_102_444_800_000;

    // 1. a cookie set by the page
    let set = call(ready, app, "eval", json!({"id": id, "script": "(document.cookie = 'mini_ck=exp1; path=/; max-age=3600; SameSite=Lax', document.cookie)"})).await;
    check("page sets a cookie", set.as_ref().is_ok_and(|v| v["result"].as_str().is_some_and(|c| has(c, "mini_ck"))), String::new());

    // 2. export: the cookie is there with its attributes
    let exported = direct("cookies.export", json!({"store": "personal"})).await;
    let list: Vec<Value> = exported.as_ref().ok().and_then(|v| v["cookies"].as_array().cloned()).unwrap_or_default();
    let mine = list.iter().find(|c| c["name"] == "mini_ck").cloned();
    check(
        "export finds the page's cookie",
        mine.as_ref().is_some_and(|c| {
            let ms = c["expires"].as_i64().unwrap_or(0);
            c["value"] == "exp1" && c["path"] == "/" && c["sameSite"] == "lax" && c["httpOnly"] == false && c["secure"] == false
                && (ms - mini_now_ms() - 3_600_000).abs() < 120_000
        }),
        format!("{} cookies, error {:?}", list.len(), exported.as_ref().err()),
    );

    // 3. clear the page's cookies
    let _ = call(ready, app, "eval", json!({"id": id, "script": "(document.cookie = 'mini_ck=; path=/; max-age=0', document.cookie)"})).await;
    let after_clear = page_cookies().await;
    check("page cookies cleared", after_clear.as_ref().is_ok_and(|c| !has(c, "mini_ck")), "still there".into());
    let cleared = direct("cookies.export", json!({"store": "personal"})).await;
    check("export no longer lists it", !names(&cleared).contains(&"mini_ck".to_string()), "still listed".into());

    // 4. import it (and an HttpOnly, Strict one the page cannot set itself, plus junk that must be skipped)
    let Some(mine) = mine else {
        check("import", false, "nothing to import".into());
        return false;
    };
    let http_only = json!({"name": "mini_http", "value": "h1", "domain": mine["domain"], "path": "/", "expires": far_future_ms, "httpOnly": true, "secure": false, "sameSite": "strict"});
    let expired = json!({"name": "mini_old", "value": "x", "domain": mine["domain"], "path": "/", "expires": 1000, "httpOnly": false, "secure": false, "sameSite": null});
    let bad = json!({"name": "mini bad;", "value": "x", "domain": mine["domain"], "path": "/", "expires": null, "httpOnly": false, "secure": false, "sameSite": null});
    let report = direct("cookies.import", json!({"store": "personal", "cookies": [mine, http_only, expired, bad]})).await;
    check("import reports counts", report.as_ref().is_ok_and(|r| r["imported"] == 2 && r["skipped"] == 2), format!("{report:?}"));

    // 5. the page sees the imported cookie again; the HttpOnly one is not visible to scripts
    tokio::time::sleep(Duration::from_millis(300)).await;
    let seen = page_cookies().await;
    check("page sees the imported cookie again", seen.as_ref().is_ok_and(|c| has(c, "mini_ck")), "not visible".into());
    check("an HttpOnly cookie stays hidden from scripts", seen.as_ref().is_ok_and(|c| !has(c, "mini_http")), "visible to scripts".into());

    // 6. attributes survive the trip
    let again = direct("cookies.export", json!({"store": "personal"})).await;
    let list: Vec<Value> = again.ok().and_then(|v| v["cookies"].as_array().cloned()).unwrap_or_default();
    let h = list.iter().find(|c| c["name"] == "mini_http");
    check(
        "HttpOnly, SameSite and expiry survive",
        h.is_some_and(|c| c["httpOnly"] == true && c["sameSite"] == "strict" && c["secure"] == false && c["expires"].as_i64().is_some_and(|ms| (ms - far_future_ms).abs() <= 1000)),
        format!("{} cookies", list.len()),
    );
    check("expired and malformed cookies were not stored", list.iter().all(|c| c["name"] != "mini_old" && c["name"] != "mini bad;"), "stored".into());

    // 7. the host's engine layer: its export is what it carries to another engine, and its import must put it back
    let _ = call(ready, app, "eval", json!({"id": id, "script": "(document.cookie = 'mini_ck=; path=/; max-age=0', document.cookie)"})).await;
    let via_host = hosted("cookies.export", json!({"store": "personal"})).await;
    check("through the host: export lists both", names(&via_host).contains(&"mini_http".to_string()), format!("{} cookies, {:?}", names(&via_host).len(), via_host.as_ref().err()));
    // a cookie in the engine layer's own shape (unix seconds as a float, "Lax"), as it would arrive from the Chromium pack
    let carried = json!({"name": "mini_ck", "value": "exp1", "domain": mine_domain(&list), "path": "/", "expires": 4_102_444_800.5, "httpOnly": false, "secure": false, "sameSite": "Lax"});
    let report = hosted("cookies.import", json!({"store": "personal", "cookies": [carried]})).await;
    check("through the host: import reports counts", report.as_ref().is_ok_and(|r| r["imported"] == 1), format!("{report:?}"));
    tokio::time::sleep(Duration::from_millis(300)).await;
    let seen = page_cookies().await;
    check("through the host: the page sees it", seen.as_ref().is_ok_and(|c| has(c, "mini_ck")), "not visible".into());
    let back = direct("cookies.export", json!({"store": "personal"})).await;
    let c = back.as_ref().ok().and_then(|v| v["cookies"].as_array().cloned()).unwrap_or_default().into_iter().find(|c| c["name"] == "mini_ck");
    check("seconds became milliseconds", c.is_some_and(|c| c["expires"].as_i64().is_some_and(|ms| (ms - 4_102_444_801_000).abs() <= 1000)), String::new());

    // 8. the agent store is separate from the personal one
    let agent = direct("cookies.export", json!({"store": "agent"})).await;
    check("the agent store has none of them", agent.is_ok() && !names(&agent).iter().any(|n| n == "mini_ck" || n == "mini_http"), format!("{:?}", agent.as_ref().err()));

    // 9. only the host may use the ops; private has nothing to carry
    for op in ["cookies.export", "cookies.import"] {
        let r = call(ready, app, op, json!({"store": "personal", "cookies": []})).await;
        check(&format!("an app cannot call {op}"), r.as_ref().is_err(), String::new());
    }
    let private = direct("cookies.export", json!({"store": "private"})).await;
    check("private is refused", private.as_ref().is_err_and(|e| e.starts_with("InvalidInput")), format!("{private:?}"));

    // leave the store as it was
    let _ = call(ready, app, "eval", json!({"id": id, "script": "(document.cookie = 'mini_ck=; path=/; max-age=0', document.cookie)"})).await;
    ok
}

fn mini_now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// The domain the engine gave the cookies of this page (the host's own address).
fn mine_domain(list: &[Value]) -> String {
    list.iter().find(|c| c["name"] == "mini_http").and_then(|c| c["domain"].as_str()).unwrap_or("127.0.0.1").to_string()
}

/// Call the capability object directly, as `actor` (no host checks).
async fn call_direct_as(ready: &Ready, actor: Actor, app: Option<&str>, op: &str, args: Value) -> Result<Value, String> {
    let call = CapCall { actor, app_id: app.map(String::from), context: context(), op: op.into(), args, constraints: json!({}), env: ready.env.clone() };
    match ready.capability.call(call).await {
        Ok(CapOutput::Json(v)) => Ok(v),
        Ok(CapOutput::Stream(_)) => Err("unexpected stream".into()),
        Err(e) => Err(format!("{:?}: {}", e.code, e.message)),
    }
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

    step!("desktop capabilities", http(&ready, "GET", "/api/v1/desktop/capabilities", None).await.and_then(|value| {
        let report: mini_desktop::capabilities::Snapshot = serde_json::from_value(value).map_err(|e| e.to_string())?;
        let local = ready.capabilities.snapshot();
        // Portal and tray probes can complete between the two reads.
        if (report.display, report.browser) != (local.display, local.browser) {
            return Err("Host and window disagree about the display or browser".into());
        }
        Ok(json!(report))
    }));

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

    // Without accelerated compositing (WEBKIT_DISABLE_COMPOSITING_MODE=1, as this test runs under Xvfb) a view transition
    // ended the whole app: in a page's script, and in a page that asks for one between two documents.
    step!("a page's view transition", call(&ready, app, "eval", json!({"id": id, "script": "document.startViewTransition ? (document.startViewTransition(() => {}), 'ran') : 'not offered'"})).await);
    tokio::time::sleep(Duration::from_millis(800)).await;
    step!("a page's view transition between documents", call(&ready, app, "eval", json!({"id": id, "script": "(location.href = '/child.html?third', 'going')"})).await);
    tokio::time::sleep(Duration::from_millis(1200)).await;
    step!("the page answers after them", call(&ready, app, "eval", json!({"id": id, "script": "location.search"})).await.and_then(|v| {
        if v["result"] == "?third" { Ok(v) } else { Err(format!("expected ?third, got {v}")) }
    }));

    if !cookie_round_trip(&ready, app, &id).await {
        failed = true;
    }

    if let Some(f) = &ready_file {
        let _ = std::fs::write(f, b"ready");
    }
    tokio::time::sleep(Duration::from_millis(hold)).await;

    #[cfg(target_os = "linux")]
    {
        step!("print: the page as a landscape A4 PDF", call(&ready, app, "print", json!({"id": id, "toPdf": {"pageSize": "a4", "margins": 0.5, "landscape": true}})).await.and_then(|v| {
            use base64::Engine as _;
            let bytes = base64::engine::general_purpose::STANDARD.decode(v["data"].as_str().unwrap_or("")).map_err(|e| e.to_string())?;
            if v["mime"] != "application/pdf" || !bytes.starts_with(b"%PDF-") {
                return Err(format!("not a PDF: {} bytes of {}", bytes.len(), v["mime"]));
            }
            let kept = ready.env.profile_dir().join("smoke-print.pdf");
            std::fs::write(&kept, &bytes).map_err(|e| e.to_string())?;
            Ok(json!({"bytes": bytes.len(), "kept": kept}))
        }));
        step!("print: the dialog opens", call(&ready, app, "print", json!({"id": id})).await);
        // Mini keeps answering while the dialog waits for the person, and the uninstall below closes it with its page.
        step!("print: the page still answers under the dialog", call(&ready, app, "eval", json!({"id": id, "script": "1 + 1"})).await);
        if let Some(f) = &ready_file {
            let _ = std::fs::write(f.with_extension("print"), b"open");
        }
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }

    // A page caught in its own script never hears that it closes; its process must not go on at full speed for good.
    #[cfg(target_os = "linux")]
    step!("a page caught in a loop takes its process with it", async {
        let before = page_processes();
        let url = format!("{}/child.html", ready.host_url);
        let v = call(&ready, app, "create", json!({"url": url, "bounds": {"x": 0, "y": 0, "w": 200, "h": 100}, "viewInstance": "smoke-loop"})).await?;
        tokio::time::sleep(Duration::from_millis(1500)).await;
        call(&ready, app, "eval", json!({"id": v["id"], "script": "setTimeout(() => { for (;;); }, 200)"})).await?;
        tokio::time::sleep(Duration::from_millis(500)).await;
        let its: Vec<u32> = page_processes().into_iter().filter(|p| !before.contains(p)).collect();
        if its.is_empty() {
            return Err("the page has no process of its own".to_string());
        }
        call(&ready, app, "close", json!({"id": v["id"]})).await?;
        tokio::time::sleep(Duration::from_millis(6500)).await;
        let left: Vec<u32> = page_processes().into_iter().filter(|p| its.contains(p)).collect();
        if left.is_empty() { Ok(json!({"ended": its})) } else { Err(format!("still running: {left:?}")) }
    }
    .await);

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
