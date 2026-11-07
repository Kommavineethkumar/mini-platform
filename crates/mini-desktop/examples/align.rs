//! Linux check of the bounds pipeline and of pop-ups over native pages (see scripts/align-linux.sh).
//!
//! Opens the real desktop window with the real shell (`ui/shell/dist`), installs a tiny app that covers its
//! whole iframe with a native page exactly the way the SDK does (shell `rect` pushes → `host.webview`
//! create / setBounds), then drags the sidebar, collapses it, splits and resizes panes, and after every step
//! asserts that the native page's real frame (GTK allocation) matches the iframe rect within 1 px.
//! Then it opens the palette and a pane menu and checks that the page was swapped for a snapshot (native
//! view hidden, picture in the shell), taking screenshots with ImageMagick's `import`.
//!
//! Last, the pop-out windows (CONTRACT § 5): the view is moved into its own native window through the pane's
//! "Pop out" button, its native page must follow it (placed in that window, aligned with that window's
//! iframe, hidden by that window's occlusion only), "Move back to main window" and closing the window must
//! close its page, and the main window's page must be untouched throughout.
//!
//! Environment: `MINI_ALIGN_OUT` (screenshots and profile, default a temp dir), `MINI_SHELL_DIST`
//! (default `<repo>/ui/shell/dist`).

use mini_contract::{Actor, CapOutput, Context};
use mini_desktop::geometry::close_to;
use mini_desktop::ops::Bounds;
use mini_desktop::{DesktopOptions, Ready};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const APP: &str = "dev.mini.aligncheck";

/// The page shown natively: stripes and a grid, so a misplaced page is obvious in a screenshot.
const PAGE_HTML: &str = r#"<!doctype html><meta charset="utf-8"><title>Native page</title>
<body style="margin:0;font:600 22px -apple-system,sans-serif;color:#123;background:
repeating-linear-gradient(45deg,#ffe9b8 0 24px,#ffd27a 24px 48px)">
<div style="position:fixed;inset:0;box-shadow:inset 0 0 0 4px #e0306b"></div>
<div style="padding:28px">Native page (host.webview)<br><span style="font-weight:400;font-size:15px">
The pink border is the page's edge. Pop-ups must appear above it.</span></div>"#;

/// The app's UI: the bridge handshake, `requestRect`, and a native page glued to every `rect` push.
const APP_HTML: &str = r#"<!doctype html><meta charset="utf-8"><title>Align</title>
<body style="margin:0;background:#2f6fe4;color:#fff;font:14px sans-serif"><div style="padding:12px">Iframe (under the native page)</div>
<script>
let host, token, instance = "align", page = null, busy = false, want = null;
const call = (op, args) => fetch(host + "/api/v1/cap/host.webview/" + op, { method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(args) }).then(r => r.json());
async function sync() {
  if (busy || !want) return; busy = true;
  const b = want; want = null;
  try {
    if (!page) { const r = await call("create", { url: host + "/page.html", bounds: b, viewInstance: instance }); page = r.id || (r.output && r.output.id); }
    else await call("setBounds", { id: page, bounds: b });
  } catch (e) { console.error(e); }
  busy = false; if (want) sync();
}
addEventListener("message", (ev) => {
  const m = ev.data; if (!m || m.mini !== 1) return;
  if (m.type === "init") { host = m.hostUrl; token = m.token; instance = m.view.instance; parent.postMessage({ mini: 1, type: "requestRect", id: "r1" }, "*"); }
  if (m.type === "rect") { want = { x: m.x, y: m.y, w: m.w, h: m.h }; sync(); }
});
// Like real apps: close this view's pages when the frame goes away (a pane closed, or moved to a window).
addEventListener("pagehide", () => { if (host) fetch(host + "/api/v1/cap/host.webview/closeAll", { method: "POST", keepalive: true,
  headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify({ viewInstance: instance }) }); });
parent.postMessage({ mini: 1, type: "hello", id: "h1" }, "*");
</script>"#;

fn main() -> anyhow::Result<()> {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let out = std::env::var_os("MINI_ALIGN_OUT").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("mini-align"));
    let dist = std::env::var_os("MINI_SHELL_DIST").map(PathBuf::from).unwrap_or_else(|| repo.join("ui/shell/dist"));
    anyhow::ensure!(dist.join("index.html").exists(), "build the shell first: pnpm --filter @mini/shell build");
    let profile = out.join("profile");
    let _ = std::fs::remove_dir_all(&profile);
    let ui = profile.join("ui");
    copy_dir(&dist, &ui)?;
    std::fs::write(ui.join("page.html"), PAGE_HTML)?;

    let builder = HostBuilder::new(&profile).port(0).write_runtime_file(false).ui_dir(Some(ui)).capabilities(mini_host::default_capabilities());
    mini_desktop::run_with(builder, DesktopOptions { title: "Mini align".into(), dev_tools: false }, move |ready| {
        let rt = ready.runtime.clone();
        rt.spawn(drive(ready, out));
    })
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let p = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &p)?;
        } else {
            std::fs::copy(e.path(), p)?;
        }
    }
    Ok(())
}

fn package() -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": APP, "name": "Align check", "version": "0.0.1",
        "publisher": {"id": "mini", "name": "Mini"},
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Align check", "slots": ["pane"]}],
        "capabilities": [{"id": "host.webview", "reason": "Alignment check"}]
    });
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", opts).unwrap();
    zip.write_all(manifest.to_string().as_bytes()).unwrap();
    zip.start_file("ui/index.html", opts).unwrap();
    zip.write_all(APP_HTML.as_bytes()).unwrap();
    zip.finish().unwrap().into_inner()
}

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

/// Evaluate an expression in the shell; it must return a JSON-serializable value.
async fn js(ready: &Ready, expr: &str) -> Value {
    let script = format!("JSON.stringify((function(){{ try {{ return ({expr}); }} catch (e) {{ return {{ error: String(e) }}; }} }})())");
    let raw = ready.shell_eval(&script).await.unwrap_or_default();
    let inner: String = serde_json::from_str(&raw).unwrap_or_default();
    serde_json::from_str(&inner).unwrap_or(Value::Null)
}

/// Evaluate an expression in the shell of window `win` (`main` or a pop-out's id).
async fn js_in(ready: &Ready, win: &str, expr: &str) -> Value {
    let script = format!("JSON.stringify((function(){{ try {{ return ({expr}); }} catch (e) {{ return {{ error: String(e) }}; }} }})())");
    let raw = ready.shell_eval_in(win, &script).await.unwrap_or_default();
    let inner: String = serde_json::from_str(&raw).unwrap_or_default();
    serde_json::from_str(&inner).unwrap_or(Value::Null)
}

const IFRAME_RECT: &str = r#"(() => { const f = document.querySelector('iframe[src*="aligncheck"]'); if (!f) return null;
  const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()"#;

fn bounds(v: &Value) -> Option<Bounds> {
    Some(Bounds { x: v["x"].as_f64()?, y: v["y"].as_f64()?, w: v["w"].as_f64()?, h: v["h"].as_f64()? })
}

/// Wait until the native frame matches the iframe rect within 1 px (or time out), and report.
async fn aligned(ready: &Ready, label: &str, failures: &mut Vec<String>) {
    let start = Instant::now();
    let mut last = String::new();
    while start.elapsed() < Duration::from_secs(4) {
        let want = bounds(&js(ready, IFRAME_RECT).await);
        let frames = ready.frames().await.unwrap_or(Value::Null);
        let got = frames["frames"].get(0).and_then(bounds);
        if let (Some(w), Some(g)) = (want, got) {
            last = format!("iframe {:.1},{:.1} {:.1}x{:.1}  native {:.0},{:.0} {:.0}x{:.0}", w.x, w.y, w.w, w.h, g.x, g.y, g.w, g.h);
            if close_to(w, g, 1.0) {
                println!("ALIGN ok    {label}: {last} ({} ms)", start.elapsed().as_millis());
                return;
            }
        } else {
            last = format!("want {want:?} got {got:?}");
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let f = ready.frames().await.unwrap_or(Value::Null);
    println!("ALIGN FAIL  {label}: {last} (asked for {})", f["frames"][0]["want"]);
    failures.push(label.to_string());
}

async fn drag(ready: &Ready, selector: &str, dx: f64) -> Value {
    js(
        ready,
        &format!(
            r#"(() => {{ const el = document.querySelector('{selector}'); if (!el) return 'missing';
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const ev = (t, cx) => el.dispatchEvent(new PointerEvent(t, {{ bubbles: true, cancelable: true, clientX: cx, clientY: y, pointerId: 7, button: 0, buttons: 1, isPrimary: true }}));
  ev('pointerdown', x); for (let i = 1; i <= 6; i++) ev('pointermove', x + {dx} * i / 6); ev('pointerup', x + {dx}); return 'ok'; }})()"#
        ),
    )
    .await
}

async fn key(ready: &Ready, k: &str, ctrl: bool) -> Value {
    js(ready, &format!("(window.dispatchEvent(new KeyboardEvent('keydown', {{ key: {k:?}, ctrlKey: {ctrl}, metaKey: {ctrl}, bubbles: true }})), document.activeElement && document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {{ key: {k:?}, ctrlKey: {ctrl}, bubbles: true }})), 'ok')")).await
}

fn screenshot(out: &Path, name: &str) {
    let path = out.join(name);
    match std::process::Command::new("import").args(["-window", "root"]).arg(&path).status() {
        Ok(s) if s.success() => println!("ALIGN screenshot {}", path.display()),
        _ => println!("ALIGN no screenshot (ImageMagick import missing?)"),
    }
}

/// Occlusion: wait until the page is hidden behind a painted snapshot (or shown again).
async fn occluded(ready: &Ready, want: bool) -> (bool, Value) {
    let start = Instant::now();
    loop {
        let f = ready.frames().await.unwrap_or(Value::Null);
        let visible = f["frames"].get(0).and_then(|x| x["visible"].as_bool()).unwrap_or(false);
        let pics = js(ready, "document.querySelectorAll('.occlusion-layer img').length").await.as_u64().unwrap_or(0);
        let hidden = f["occluded"].as_bool().unwrap_or(false) && !visible && pics > 0;
        let shown = !f["occluded"].as_bool().unwrap_or(true) && visible && pics == 0;
        if (want && hidden) || (!want && shown) {
            return (true, json!({ "visible": visible, "pictures": pics, "ms": start.elapsed().as_millis() as u64 }));
        }
        if start.elapsed() > Duration::from_secs(4) {
            return (false, json!({ "visible": visible, "pictures": pics, "frames": f }));
        }
        tokio::time::sleep(Duration::from_millis(60)).await;
    }
}


/// The open pop-out windows (`ready.windows()` without the main window).
async fn pops(ready: &Ready) -> Vec<Value> {
    ready.windows().await.and_then(|w| w.as_array().cloned()).unwrap_or_default().into_iter().filter(|w| w["kind"] == "pop").collect()
}

/// Native pages per window: `(main, pop)` counts and the pop's first frame, from `ready.frames()`.
async fn pages_by_window(ready: &Ready, pop: &str) -> (usize, usize, Option<Value>) {
    let f = ready.frames().await.unwrap_or(Value::Null);
    let all = f["frames"].as_array().cloned().unwrap_or_default();
    let in_main = all.iter().filter(|x| x["window"] == "main").count();
    let in_pop: Vec<&Value> = all.iter().filter(|x| x["window"] == pop).collect();
    (in_main, in_pop.len(), in_pop.first().map(|v| (*v).clone()))
}

/// Poll `cond` for up to `secs` seconds.
async fn until<F: std::future::Future<Output = bool>>(secs: u64, mut cond: impl FnMut() -> F) -> bool {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(secs) {
        if cond().await {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    false
}

fn report(ok: bool, label: &str, failures: &mut Vec<String>) {
    println!("ALIGN {}  {label}", if ok { "ok  " } else { "FAIL" });
    if !ok {
        failures.push(label.to_string());
    }
}

/// Pop the view out, check where its page is, move it back, pop it out again and close the window.
async fn popout_phase(ready: &Ready, out: &Path, failures: &mut Vec<String>) {
    // Start from the one pane in the main window with its native page.
    let ok = until(6, || async { pages_by_window(ready, "-").await.0 == 1 }).await;
    report(ok, "pop-out: the main window has the app's native page", failures);

    // The pane's "Pop out" button: a move. The pane (and its page) leave the main window; the window opens.
    js(ready, "(document.querySelector('.pane [aria-label=\"Pop out\"]').click(), 'ok')").await;
    let ok = until(8, || async { pops(ready).await.len() == 1 }).await;
    report(ok, "pop-out: a second native window opened", failures);
    let Some(win) = pops(ready).await.first().and_then(|w| w["id"].as_str().map(String::from)) else { return };
    let info = pops(ready).await.first().cloned().unwrap_or(Value::Null);
    report(info["title"] == "Align check" && info["appId"] == APP, &format!("pop-out: titled with the app's name ({})", info["title"]), failures);
    println!("ALIGN pop-out window: {info}");

    // Its page is in that window (not the main one), aligned with that window's iframe.
    let ok = until(8, || async { let (m, p, _) = pages_by_window(ready, &win).await; m == 0 && p == 1 }).await;
    let (m, p, _) = pages_by_window(ready, &win).await;
    report(ok, &format!("pop-out: the native page lives in {win} (main {m}, pop {p}); the pane's page left the main window"), failures);
    let pop_rect = r#"(() => { const f = document.querySelector('iframe[src*="aligncheck"]'); if (!f) return null; const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()"#;
    let start = Instant::now();
    let mut aligned_ok = false;
    let mut last = String::new();
    while start.elapsed() < Duration::from_secs(5) {
        let want = bounds(&js_in(ready, &win, pop_rect).await);
        let got = pages_by_window(ready, &win).await.2.as_ref().and_then(bounds);
        if let (Some(w), Some(g)) = (want, got) {
            last = format!("iframe {:.1},{:.1} {:.1}x{:.1}  native {:.0},{:.0} {:.0}x{:.0}", w.x, w.y, w.w, w.h, g.x, g.y, g.w, g.h);
            if close_to(w, g, 1.0) {
                aligned_ok = true;
                break;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    report(aligned_ok, &format!("pop-out: the page is aligned with the pop-out's iframe: {last}"), failures);
    println!("ALIGN pop shell: {}", js_in(ready, &win, "({ id: window.__MINI__ && window.__MINI__.windowId, html: document.documentElement.className, bar: !!document.querySelector('.pop-bar'), token: !!(window.__MINI__ && window.__MINI__.token), urlHasToken: location.href.includes('token') })").await);
    let shell = js_in(ready, &win, "({ token: !!(window.__MINI__ && window.__MINI__.token), urlHasToken: location.href.includes('token'), bar: !!document.querySelector('.pop-bar') })").await;
    report(shell["token"] == true && shell["urlHasToken"] == false && shell["bar"] == true, "pop-out: the shell has the token (injected, not in the URL) and its slim title bar", failures);
    tokio::time::sleep(Duration::from_millis(500)).await;
    screenshot(out, "5-popout.png");

    // Occlusion is per window: the app opens again in the main window (a second page there); a menu in the
    // pop-out hides only the pop-out's page.
    let _ = http(ready, "POST", "/api/v1/views/open", Some(json!({"appId": APP, "viewId": "main"}))).await;
    let ok = until(8, || async { let (m, p, _) = pages_by_window(ready, &win).await; m == 1 && p == 1 }).await;
    report(ok, "pop-out: the main window has its own page again beside the pop-out's", failures);
    tokio::time::sleep(Duration::from_millis(500)).await;
    js_in(ready, &win, "(document.querySelector('.pop-bar [aria-label=\"Window options\"]').click(), 'ok')").await;
    let ok = until(5, || async {
        let f = ready.frames().await.unwrap_or(Value::Null);
        let all = f["frames"].as_array().cloned().unwrap_or_default();
        let pop_hidden = all.iter().any(|x| x["window"] == win.as_str() && x["visible"] == false);
        let main_shown = all.iter().any(|x| x["window"] == "main" && x["visible"] == true);
        let pics = js_in(ready, &win, "document.querySelectorAll('.occlusion-layer img').length").await.as_u64().unwrap_or(0);
        pop_hidden && main_shown && pics > 0
    })
    .await;
    report(ok, "pop-out: its menu swaps its own page for a snapshot; the main window's page stays native", failures);
    tokio::time::sleep(Duration::from_millis(300)).await;
    screenshot(out, "6-popout-menu.png");

    // "Move back to main window": the window closes with its page; the view is in the main window.
    js_in(ready, &win, "(Array.from(document.querySelectorAll('[role=\"menuitem\"]')).find(b => /Move back to main window/.test(b.textContent)).click(), 'ok')").await;
    let ok = until(6, || async { pops(ready).await.is_empty() }).await;
    report(ok, "pop-out: Move back closes the window", failures);
    let (m, p, _) = pages_by_window(ready, &win).await;
    report(p == 0 && m >= 1, &format!("pop-out: the pop-out's page closed with it (main {m}, pop {p})"), failures);
    let ok = until(4, || async { js(ready, "document.querySelectorAll('iframe[src*=\"aligncheck\"]').length").await.as_u64().unwrap_or(0) >= 1 }).await;
    report(ok, "pop-out: the view is shown in the main window again", failures);

    // Out again, then close the window: its page closes, nothing else changes.
    js(ready, "(document.querySelector('.pane [aria-label=\"Pop out\"]').click(), 'ok')").await;
    let ok = until(8, || async { pops(ready).await.len() == 1 }).await;
    report(ok, "pop-out: opened again", failures);
    let win2 = pops(ready).await.first().and_then(|w| w["id"].as_str().map(String::from)).unwrap_or_default();
    let ok = until(8, || async { pages_by_window(ready, &win2).await.1 == 1 }).await;
    report(ok, &format!("pop-out: the page is in {win2}"), failures);
    js_in(ready, &win2, "(window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true })), 'ok')").await;
    let ok = until(6, || async { pops(ready).await.is_empty() }).await;
    report(ok, "pop-out: Ctrl+W closes the window", failures);
    let (m, p, _) = pages_by_window(ready, &win2).await;
    report(p == 0 && m == 0, &format!("pop-out: its page closed with the window (main {m}, pop {p})"), failures);
    screenshot(out, "7-after-close.png");
}

async fn drive(ready: Ready, out: PathBuf) {
    let mut failures: Vec<String> = Vec::new();
    match install(&ready).await {
        Ok(v) => println!("ALIGN installed: {}", v["status"]),
        Err(e) => {
            println!("ALIGN install FAILED: {e}\nALIGN RESULT FAIL");
            ready.quit();
            return;
        }
    }
    // The shell boots, sees an installed app (no onboarding gate) and opens the view.
    for _ in 0..100 {
        if js(&ready, "!!document.querySelector('.shell .main')").await == json!(true) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    if let Err(e) = http(&ready, "POST", "/api/v1/views/open", Some(json!({"appId": APP, "viewId": "main"}))).await {
        println!("ALIGN open view FAILED: {e}");
    }
    for _ in 0..100 {
        if ready.frames().await.is_some_and(|f| f["frames"].as_array().is_some_and(|a| !a.is_empty())) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    tokio::time::sleep(Duration::from_millis(800)).await;
    println!(
        "ALIGN shell: {}",
        js(&ready, "({ desktop: !!(window.__MINI__ && window.__MINI__.desktop), ipc: typeof window.ipc, hooks: Object.keys(window.__MINI_SHELL__ || {}), html: document.documentElement.className })").await
    );
    aligned(&ready, "initial layout", &mut failures).await;

    println!("ALIGN drag sidebar +60: {}", drag(&ready, ".sb-grip", 60.0).await);
    aligned(&ready, "sidebar dragged wider", &mut failures).await;
    println!("ALIGN drag sidebar -100: {}", drag(&ready, ".sb-grip", -100.0).await);
    aligned(&ready, "sidebar dragged narrower", &mut failures).await;

    println!("ALIGN split into two panes: {}", key(&ready, "2", true).await);
    aligned(&ready, "two panes", &mut failures).await;
    println!("ALIGN drag the pane grip -140: {}", drag(&ready, ".grip.v", -140.0).await);
    aligned(&ready, "pane grip dragged", &mut failures).await;
    println!("ALIGN three panes: {}", key(&ready, "3", true).await);
    aligned(&ready, "three panes", &mut failures).await;
    println!("ALIGN back to one pane: {}", key(&ready, "1", true).await);
    aligned(&ready, "one pane again", &mut failures).await;

    for i in 1..=3 {
        js(&ready, "window.__MINI_SHELL__.command('toggleSidebar')").await;
        let mode = js(&ready, "document.querySelector('.shell').className").await;
        tokio::time::sleep(Duration::from_millis(350)).await;
        aligned(&ready, &format!("sidebar toggled ({i}): {mode}"), &mut failures).await;
    }
    // Make sure the sidebar ends up shown for the screenshots.
    for _ in 0..3 {
        if js(&ready, "!!document.querySelector('.shell:not(.rail):not(.nosb)')").await == json!(true) {
            break;
        }
        js(&ready, "window.__MINI_SHELL__.command('toggleSidebar')").await;
        tokio::time::sleep(Duration::from_millis(350)).await;
    }
    aligned(&ready, "sidebar shown", &mut failures).await;
    screenshot(&out, "1-page.png");

    // `capture` (CR B3a): a real PNG of the page.
    let cap = ready.frames().await.and_then(|f| f["frames"][0]["id"].as_str().map(String::from));
    if let Some(id) = cap {
        let ctx = Context { workspace: "local:ws_1".into(), ..Default::default() };
        let r = ready.env.cap(Actor::App { app_id: APP.into() }, APP.into(), ctx, "host.webview".into(), "capture".into(), json!({"id": id})).await;
        match r {
            Ok(CapOutput::Json(v)) if v["png"].as_str().is_some_and(|p| p.starts_with("iVBORw0KGgo")) => {
                println!("ALIGN ok    capture: {} base64 chars of PNG", v["png"].as_str().unwrap().len())
            }
            other => {
                println!("ALIGN FAIL  capture: {:?}", other.map(|_| "unexpected output").map_err(|e| e.message));
                failures.push("capture".into());
            }
        }
    }

    // Pop-ups over the native page: the palette.
    js(&ready, "(window.ipc.postMessage(JSON.stringify({ type: 'occlude', on: true })), 'ok')").await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    println!("ALIGN diag after raw on: {}", ready.frames().await.unwrap_or_default()["occlusion"]);
    tokio::time::sleep(Duration::from_millis(2500)).await;
    println!("ALIGN diag 2.5 s later: {} / {}", ready.frames().await.unwrap_or_default()["occlusion"], js(&ready, "document.querySelectorAll('.occlusion-layer img').length").await);
    js(&ready, "(window.ipc.postMessage(JSON.stringify({ type: 'occlude', on: false })), 'ok')").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    js(&ready, "window.__MINI_SHELL__.command('openPalette')").await;
    let (ok, info) = occluded(&ready, true).await;
    println!("ALIGN {}  palette swaps the page for a snapshot: {info}", if ok { "ok  " } else { "FAIL" });
    if !ok {
        failures.push("palette occlusion".into());
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    screenshot(&out, "2-palette.png");
    key(&ready, "Escape", false).await;
    let (ok, info) = occluded(&ready, false).await;
    println!("ALIGN {}  palette closed, page is native again: {info}", if ok { "ok  " } else { "FAIL" });
    if !ok {
        failures.push("palette release".into());
    }

    // A menu: the pane's "View options" popover (a kit Popover).
    js(&ready, "(document.querySelector('.pane [aria-label=\"View options\"]').click(), 'ok')").await;
    let (ok, info) = occluded(&ready, true).await;
    println!("ALIGN {}  pane menu swaps the page for a snapshot: {info}", if ok { "ok  " } else { "FAIL" });
    if !ok {
        failures.push("menu occlusion".into());
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    screenshot(&out, "3-menu.png");
    key(&ready, "Escape", false).await;
    let (ok, info) = occluded(&ready, false).await;
    println!("ALIGN {}  menu closed, page is native again: {info}", if ok { "ok  " } else { "FAIL" });
    if !ok {
        failures.push("menu release".into());
    }
    screenshot(&out, "4-after.png");

    // A lost release cannot hide pages for good: hold occlusion from the shell, then stop the heartbeat
    // by faking a dead shell link (post `on` once directly, never `off`).
    js(&ready, "(window.ipc.postMessage(JSON.stringify({ type: 'occlude', on: true })), 'ok')").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let hid = ready.frames().await.and_then(|f| f["occluded"].as_bool()).unwrap_or(false);
    let start = Instant::now();
    let mut back = false;
    while start.elapsed() < Duration::from_secs(6) {
        let f = ready.frames().await.unwrap_or(Value::Null);
        if !f["occluded"].as_bool().unwrap_or(true) && f["frames"][0]["visible"].as_bool() == Some(true) {
            back = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    println!("ALIGN {}  lease: hidden {hid}, shown again after {} ms without a release", if back { "ok  " } else { "FAIL" }, start.elapsed().as_millis());
    if !back {
        failures.push("lease".into());
    }

    popout_phase(&ready, &out, &mut failures).await;

    if failures.is_empty() {
        println!("ALIGN RESULT OK");
    } else {
        println!("ALIGN RESULT FAIL: {}", failures.join(", "));
    }
    ready.quit();
}
