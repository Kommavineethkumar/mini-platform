//! Real-window check of the engine's see-and-steer layer on a native page (Visible hands and X-ray, both Labs):
//! opens Mini's real window on a temporary profile, creates a child webview through `host.webview` as an app
//! does, draws the agent's cursor, trail, press target and hint, presses the target with a real pointer, and
//! checks that `overlayGrab` reaches the app while the page sees no click. Then it reads `origins`, turns on the
//! X-ray outlines, clears the layer, and holds Option (Alt) with X-ray's hold armed. Pictures of each step go to `MINI_HANDS_OUT` (default a temp dir, gone at
//! exit) for a person to look at.
//!
//! Linux: `xvfb-run -a dbus-run-session -- cargo run -p mini-desktop --example hands_window` (needs `xdotool`
//! for the real press). Elsewhere it runs without the press.

use futures_util::{SinkExt, StreamExt};
use mini_contract::{Actor, CapOutput, Context};
use mini_desktop::{DesktopOptions, Ready};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const APP: &str = "dev.test.hands";
const TITLE: &str = "Mini hands check";
/// Where the page sits in the window (CSS pixels of the window's content).
const PAGE: (f64, f64, f64, f64) = (40.0, 40.0, 900.0, 600.0);
/// A row through the page's heading, and through the words inside the same-origin frame, where marks are checked.
const MARK_ROW_PAGE: u32 = 34;
const MARK_ROW_FRAME: u32 = 430;
/// Where the agent's cursor points on the page.
const CURSOR: (f64, f64) = (300.0, 200.0);

fn page_html(other: &str) -> String {
    format!(
        r#"<!doctype html><meta charset="utf-8"><title>Hands page</title>
<body style="margin:0;font:15px sans-serif;background:#ffffff;color:#222">
<div style="padding:16px"><h2 style="margin:0 0 8px">A native page</h2>
<button id="b" style="position:absolute;left:260px;top:180px;width:120px;height:40px">Checkout</button>
<img id="pic" src="{other}/pic.svg" style="position:absolute;left:520px;top:120px;width:160px;height:120px">
<iframe src="{other}/frame.html" style="position:absolute;left:520px;top:300px;width:300px;height:160px;border:1px solid #ccc"></iframe>
<iframe id="same" srcdoc="<body style='margin:0;background:#fff'><p style='margin:0;padding:120px 0 0 8px;font:15px sans-serif'>Words inside the frame</p><img src='{other}/pic.svg' style='position:absolute;left:20px;top:20px;width:120px;height:80px'><img src='{other}/pic.svg' style='position:absolute;left:180px;top:40px;width:120px;height:80px'></body>" style="position:absolute;left:40px;top:300px;width:240px;height:160px;border:1px solid #ccc"></iframe>
</div>
<script>
  window.__clicks = 0;
  document.addEventListener('click', function () {{ window.__clicks++; }});
  document.addEventListener('pointerdown', function () {{ window.__downs = (window.__downs || 0) + 1; }});
</script>"#
    )
}

const PIC_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#9ad"/></svg>"##;
const FRAME_HTML: &str = r#"<!doctype html><body style="margin:0;background:#eee;font:13px sans-serif">An embedded frame from another origin</body>"#;

fn main() -> anyhow::Result<()> {
    let keep = tempfile::tempdir()?;
    let profile = keep.path().to_path_buf();
    let out = std::env::var_os("MINI_HANDS_OUT")
        .map(PathBuf::from)
        .unwrap_or_else(|| profile.join("pictures"));
    std::fs::create_dir_all(&out)?;
    let ui = profile.join("hands-ui");
    std::fs::create_dir_all(&ui)?;
    std::fs::write(
        ui.join("index.html"),
        "<!doctype html><title>shell</title><body style=\"background:#1f2a44\"></body>",
    )?;
    std::fs::write(ui.join("pic.svg"), PIC_SVG)?;
    std::fs::write(ui.join("frame.html"), FRAME_HTML)?;

    let builder = HostBuilder::new(&profile)
        .port(0)
        .dev(true)
        .write_runtime_file(false)
        .ui_dir(Some(ui.clone()))
        .capabilities(mini_host::default_capabilities());
    mini_desktop::run_with(
        builder,
        DesktopOptions {
            title: TITLE.into(),
            dev_tools: false,
        },
        move |ready| {
            // The page's other origin: the same host by another name (127.0.0.1 versus localhost).
            let other = ready.host_url.replace("127.0.0.1", "localhost");
            let _ = std::fs::write(ui.join("hands.html"), page_html(&other));
            let rt = ready.runtime.clone();
            rt.spawn(drive(ready, out));
        },
    )
}

fn context() -> Context {
    Context {
        workspace: "local:ws_hands".into(),
        ..Default::default()
    }
}

async fn call(ready: &Ready, op: &str, args: Value) -> Result<Value, String> {
    match ready
        .env
        .cap(
            Actor::App { app_id: APP.into() },
            APP.into(),
            context(),
            "host.webview".into(),
            op.into(),
            args,
        )
        .await
    {
        Ok(CapOutput::Json(v)) => Ok(v),
        Ok(CapOutput::Stream(_)) => Err("unexpected stream".into()),
        Err(e) => Err(format!("{:?}: {}", e.code, e.message)),
    }
}

async fn http(
    ready: &Ready,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    let authority = ready.host_url.trim_start_matches("http://").to_string();
    let mut stream = tokio::net::TcpStream::connect(&authority)
        .await
        .map_err(|e| e.to_string())?;
    let body = body.map(|b| b.to_string()).unwrap_or_default();
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {authority}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        ready.shell_token,
        body.len()
    );
    stream
        .write_all(req.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .await
        .map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&raw).to_string();
    let (head, rest) = text.split_once("\r\n\r\n").ok_or("bad response")?;
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let body = if head
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked")
    {
        dechunk(rest)
    } else {
        rest.to_string()
    };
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
        "schema": "mini.app/v1", "id": APP, "name": "Hands check", "version": "0.0.1",
        "publisher": {"id": "test", "name": "Test"},
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Hands check", "slots": ["pane"]}],
        "capabilities": [{"id": "host.webview", "reason": "Real-window check"}]
    });
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", opts).unwrap();
    zip.write_all(manifest.to_string().as_bytes()).unwrap();
    zip.start_file("ui/index.html", opts).unwrap();
    zip.write_all(b"<!doctype html><title>hands</title>")
        .unwrap();
    zip.finish().unwrap().into_inner()
}

async fn install(ready: &Ready) -> Result<Value, String> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(package());
    let r = http(
        ready,
        "POST",
        "/api/v1/apps/install",
        Some(json!({"source": {"kind": "bytes", "base64": b64}, "scope": {"kind": "user"}})),
    )
    .await?;
    if r["status"] == "review" {
        let id = r["review"]["id"]
            .as_str()
            .ok_or("no review id")?
            .to_string();
        return http(
            ready,
            "POST",
            "/api/v1/apps/install/confirm",
            Some(json!({"reviewId": id, "grants": ["host.webview"]})),
        )
        .await;
    }
    Ok(r)
}

/// Collect `webview.event` kinds for `page` from the host's event socket, as the shell sees them.
/// Whether a `marksPressed` event arrives within `ms`.
async fn heard(events: &mut Option<tokio::sync::mpsc::UnboundedReceiver<Value>>, ms: u64) -> bool {
    let Some(rx) = events.as_mut() else { return false };
    let until = tokio::time::Instant::now() + Duration::from_millis(ms);
    while let Ok(Some(e)) = tokio::time::timeout_at(until, rx.recv()).await {
        if e["event"] == "marksPressed" {
            return true;
        }
    }
    false
}

async fn listen(ready: &Ready) -> Option<tokio::sync::mpsc::UnboundedReceiver<Value>> {
    let url = format!(
        "{}/api/v1/events?token={}",
        ready.host_url.replacen("http", "ws", 1),
        ready.shell_token
    );
    let (ws, _) = tokio_tungstenite::connect_async(url)
        .await
        .map_err(|e| println!("HANDS events socket: {e}"))
        .ok()?;
    let (mut tx, mut rx) = ws.split();
    let (out, events) = tokio::sync::mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Some(Ok(m)) = rx.next().await {
            match m {
                tokio_tungstenite::tungstenite::Message::Text(t) => {
                    if let Ok(v) = serde_json::from_str::<Value>(&t) {
                        if v["type"] == "webview.event" {
                            let _ = out.send(v);
                        }
                    }
                }
                tokio_tungstenite::tungstenite::Message::Ping(p) => {
                    let _ = tx
                        .send(tokio_tungstenite::tungstenite::Message::Pong(p))
                        .await;
                }
                _ => {}
            }
        }
    });
    Some(events)
}

async fn save_capture(
    ready: &Ready,
    id: &str,
    out: &std::path::Path,
    name: &str,
) -> Result<Value, String> {
    use base64::Engine;
    let v = call(
        ready,
        "capture",
        json!({"id": id, "area": "viewport", "format": "png"}),
    )
    .await?;
    let data = v["data"].as_str().ok_or("no picture")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| e.to_string())?;
    let path = out.join(name);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(
        json!({"file": path.display().to_string(), "width": v["width"], "height": v["height"], "scale": v["scale"]}),
    )
}

/// One pixel of a saved picture, read with ImageMagick: (r, g, b).
fn pixel(file: &str, x: u32, y: u32) -> Option<(u8, u8, u8)> {
    let out = std::process::Command::new("convert")
        .args([
            file,
            "-crop",
            &format!("1x1+{x}+{y}"),
            "-depth",
            "8",
            "txt:-",
        ])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let hex = text.lines().last()?.split('#').nth(1)?.get(0..6)?;
    let c = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
    Some((c(0)?, c(2)?, c(4)?))
}

/// X-ray's outline colour (#e8590c), give or take.
fn orange((r, g, b): (u8, u8, u8)) -> bool {
    r > 200 && (60..140).contains(&g) && b < 70
}

/// A real pointer press at a point of the page, through the X server (xdotool), as a person's hand would.
fn press_at(x: f64, y: f64) -> Result<Value, String> {
    let find = std::process::Command::new("xdotool")
        .args(["search", "--name", TITLE])
        .output()
        .map_err(|e| format!("xdotool: {e}"))?;
    let win = String::from_utf8_lossy(&find.stdout)
        .lines()
        .next()
        .ok_or("the window was not found")?
        .trim()
        .to_string();
    let geo = std::process::Command::new("xdotool")
        .args(["getwindowgeometry", "--shell", &win])
        .output()
        .map_err(|e| e.to_string())?;
    let geo = String::from_utf8_lossy(&geo.stdout).to_string();
    let get = |k: &str| {
        geo.lines()
            .find_map(|l| l.strip_prefix(&format!("{k}=")))
            .and_then(|v| v.trim().parse::<f64>().ok())
            .unwrap_or(0.0)
    };
    let (wx, wy) = (get("X"), get("Y"));
    let (sx, sy) = (
        (wx + PAGE.0 + x).round() as i64,
        (wy + PAGE.1 + y).round() as i64,
    );
    let run = |args: &[&str]| {
        std::process::Command::new("xdotool")
            .args(args)
            .status()
            .map_err(|e| e.to_string())
    };
    run(&["mousemove", &sx.to_string(), &sy.to_string()])?;
    std::thread::sleep(Duration::from_millis(300));
    run(&["click", "1"])?;
    Ok(json!({"window": [wx, wy], "screen": [sx, sy]}))
}

async fn drive(ready: Ready, out: PathBuf) {
    let mut failed = false;
    macro_rules! step {
        ($label:expr, $res:expr) => {{
            match $res {
                Ok(v) => {
                    println!("HANDS {} -> {}", $label, v);
                    Some(v)
                }
                Err(e) => {
                    println!("HANDS {} FAILED: {}", $label, e);
                    failed = true;
                    None
                }
            }
        }};
    }
    macro_rules! check {
        ($label:expr, $ok:expr, $detail:expr) => {{
            if $ok {
                println!("HANDS {} -> ok", $label);
            } else {
                println!("HANDS {} FAILED: {}", $label, $detail);
                failed = true;
            }
        }};
    }

    if step!(
        "install app",
        install(&ready).await.map(|v| v["status"].clone())
    )
    .is_none()
    {
        println!("HANDS RESULT FAIL");
        ready.quit();
        return;
    }
    let mut events = listen(&ready).await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    let url = format!("{}/hands.html", ready.host_url);
    let created = step!("create", call(&ready, "create", json!({"url": url, "bounds": {"x": PAGE.0, "y": PAGE.1, "w": PAGE.2, "h": PAGE.3}, "viewInstance": "hands-1"})).await);
    let Some(id) = created.and_then(|v| v["id"].as_str().map(String::from)) else {
        println!("HANDS RESULT FAIL");
        ready.quit();
        return;
    };
    tokio::time::sleep(Duration::from_millis(2500)).await;
    step!(
        "page before",
        save_capture(&ready, &id, &out, "0-page.png").await
    );

    // Visible hands: the agent's frame, cursor, trail, press target and hint.
    let trail = json!([{"x": 120, "y": 110, "box": {"x": 60, "y": 90, "w": 140, "h": 40}}, {"x": 200, "y": 300}]);
    step!("overlay hands", call(&ready, "overlay", json!({"id": id, "frame": "agent", "cursor": {"x": CURSOR.0, "y": CURSOR.1}, "highlight": null, "trail": trail, "grab": true, "hint": "Grab the cursor to pause"})).await);
    tokio::time::sleep(Duration::from_millis(400)).await;
    step!(
        "hands drawn",
        save_capture(&ready, &id, &out, "1-hands.png").await
    );

    // A real press on the target (down and right of the tip: tip + 4,5, then half the 22 px circle).
    if let Some(rx) = events.as_mut() {
        while rx.try_recv().is_ok() {}
    }
    let pressed = if cfg!(target_os = "linux") {
        step!(
            "press the cursor",
            press_at(CURSOR.0 + 15.0, CURSOR.1 + 16.0)
        )
    } else {
        None
    };
    if pressed.is_some() {
        let mut grabbed = false;
        if let Some(rx) = events.as_mut() {
            let until = tokio::time::Instant::now() + Duration::from_secs(4);
            while let Ok(Some(e)) = tokio::time::timeout_at(until, rx.recv()).await {
                println!("HANDS event {}", e["event"]);
                if e["event"] == "overlayGrab" && e["id"] == json!(id) {
                    grabbed = true;
                    break;
                }
            }
        }
        check!(
            "the press reached the app as overlayGrab",
            grabbed,
            "no overlayGrab within 4 s"
        );
        let seen = call(&ready, "eval", json!({"id": id, "script": "JSON.stringify({clicks: window.__clicks, downs: window.__downs || 0})"})).await;
        println!("HANDS what the page saw -> {seen:?}");
        check!(
            "the page saw no click from the press",
            seen.as_ref()
                .is_ok_and(|v| v.to_string().contains("\\\"clicks\\\":0")
                    || v.to_string().contains("\"clicks\":0")),
            format!("{seen:?}")
        );
        step!(
            "after the press",
            save_capture(&ready, &id, &out, "2-after-press.png").await
        );
        // A second press: the target took one press and is gone until the overlay asks again.
        let _ = press_at(CURSOR.0 + 15.0, CURSOR.1 + 16.0);
        let mut again = false;
        if let Some(rx) = events.as_mut() {
            let until = tokio::time::Instant::now() + Duration::from_millis(1500);
            while let Ok(Some(e)) = tokio::time::timeout_at(until, rx.recv()).await {
                if e["event"] == "overlayGrab" {
                    again = true;
                }
            }
        }
        check!(
            "one press is one grab",
            !again,
            "a second overlayGrab after the target was used"
        );
        let seen = call(
            &ready,
            "eval",
            json!({"id": id, "script": "String(window.__clicks)"}),
        )
        .await;
        println!("HANDS clicks after the second press (it lands on the page) -> {seen:?}");
    }

    // X-ray: the other origins, then outlines on the page.
    let origins = step!("origins", call(&ready, "origins", json!({"id": id})).await);
    check!(
        "origins counts the page's other origin",
        origins
            .as_ref()
            .is_some_and(|v| v["origins"].as_array().is_some_and(|a| a
                .iter()
                .any(|o| o["origin"]
                    .as_str()
                    .is_some_and(|s| s.starts_with("http://localhost:"))))),
        format!("{origins:?}")
    );
    // X-ray, kept on this device: a cookie and a storage entry the page set, counted without names or values.
    step!(
        "set a cookie and storage",
        call(
            &ready,
            "eval",
            json!({"id": id, "script": "(document.cookie='xr_secret=v4lue; max-age=86400; path=/', localStorage.setItem('xr_key', 'abcd'), indexedDB.open('xr_db_secret', 1).onupgradeneeded = (e) => e.target.result.createObjectStore('xr_store'), 1)"})
        )
        .await
    );
    tokio::time::sleep(std::time::Duration::from_millis(800)).await;
    let stored = step!("stored", call(&ready, "stored", json!({"id": id})).await);
    check!(
        "stored counts the page's own cookie and storage, without names or values",
        stored.as_ref().is_some_and(|v| v["cookies"]["count"].as_u64().unwrap_or(0) >= 1
            && v["cookies"]["domains"][0]["own"] == json!(true)
            && v["cookies"]["longestDays"] == json!(1)
            && v["local"]["keys"].as_u64().unwrap_or(0) >= 1
            && !v.to_string().contains("xr_secret")
            && !v.to_string().contains("v4lue")
            && !v.to_string().contains("xr_key")),
        format!("{stored:?}")
    );
    check!(
        "stored lists the database the page made as the page's own other data, without its name",
        stored.as_ref().is_some_and(|v| v["data"]["sites"].as_array().is_some_and(|a| a
            .iter()
            .any(|s| s["own"] == json!(true) && s["kinds"].as_array().is_some_and(|k| k.contains(&json!("databases")))))
            && !v.to_string().contains("xr_db_secret")
            && !v.to_string().contains("xr_store")),
        format!("{stored:?}")
    );
    // X-ray blocking (BRW-20): cut the other origin's host; a request to it fails, and goes through again once the cut is lifted.
    let other_pic = format!("{}/pic.svg", ready.host_url.replace("127.0.0.1", "localhost").trim_end_matches('/'));
    let probe = |tag: &str| {
        format!(
            "(window.__xb='wait', fetch({other_pic:?} + '?{tag}', {{ mode: 'no-cors', cache: 'no-store' }}).then(() => {{ window.__xb = 'load'; }}, () => {{ window.__xb = 'error'; }}), 1)"
        )
    };
    step!("probe before blocking", call(&ready, "eval", json!({"id": id, "script": probe("b0")})).await);
    tokio::time::sleep(Duration::from_millis(800)).await;
    let open = step!("probe result before blocking", call(&ready, "eval", json!({"id": id, "script": "String(window.__xb)"})).await);
    check!("a request to the other host goes through before the cut", open.as_ref().is_some_and(|v| v.to_string().contains("load")), format!("{open:?}"));
    let blocked = step!("setBlocked", call(&ready, "setBlocked", json!({"id": id, "hosts": ["localhost"]})).await);
    check!("setBlocked answers with the hosts it blocks", blocked.as_ref().is_some_and(|v| v["blocked"] == json!(1)), format!("{blocked:?}"));
    step!("probe while blocked", call(&ready, "eval", json!({"id": id, "script": probe("b1")})).await);
    tokio::time::sleep(Duration::from_millis(800)).await;
    let cut = step!("probe result while blocked", call(&ready, "eval", json!({"id": id, "script": "String(window.__xb)"})).await);
    check!("a request to a blocked host fails", cut.as_ref().is_some_and(|v| v.to_string().contains("error")), format!("{cut:?}"));
    let after = step!("origins while blocked", call(&ready, "origins", json!({"id": id})).await);
    println!("HANDS origins while blocked -> {after:?}");
    step!("setBlocked lifted", call(&ready, "setBlocked", json!({"id": id, "hosts": []})).await);
    step!("probe after lifting", call(&ready, "eval", json!({"id": id, "script": probe("b2")})).await);
    tokio::time::sleep(Duration::from_millis(800)).await;
    let back = step!("probe result after lifting", call(&ready, "eval", json!({"id": id, "script": "String(window.__xb)"})).await);
    check!("the request goes through again once the cut is lifted", back.as_ref().is_some_and(|v| v.to_string().contains("load")), format!("{back:?}"));
    step!(
        "overlay xray",
        call(&ready, "overlay", json!({"id": id, "xray": true})).await
    );
    tokio::time::sleep(Duration::from_millis(400)).await;
    let shot = step!(
        "xray drawn",
        save_capture(&ready, &id, &out, "3-xray.png").await
    );
    // Inside the same-origin frame (page 40,300, 1px border): the first picture's outline starts at 61,321, and the second
    // runs past the frame's right edge (inner 41..281), so its outline is clipped there and nothing is drawn beyond.
    if let Some(file) = shot.as_ref().and_then(|v| v["file"].as_str()) {
        let left = pixel(file, 61, 360);
        let clipped = pixel(file, 280, 400);
        let beyond = pixel(file, 290, 400);
        check!(
            "xray outlines a picture inside a same-origin frame",
            left.is_some_and(orange),
            format!("{left:?}")
        );
        check!(
            "xray clips it to the frame",
            clipped.is_some_and(orange) && beyond.is_some_and(|p| !orange(p)),
            format!("{clipped:?} {beyond:?}")
        );
    }
    step!(
        "overlay clear",
        call(&ready, "overlay", json!({"id": id, "clear": true})).await
    );
    tokio::time::sleep(Duration::from_millis(300)).await;
    step!(
        "cleared",
        save_capture(&ready, &id, &out, "4-cleared.png").await
    );

    // Gathered highlights on the live page: the person's marks found as text (the page's own and a same-origin frame's) and
    // drawn by the page layer; a passage that isn't there is said so.
    let found = step!(
        "marks",
        call(
            &ready,
            "marks",
            json!({"id": id, "presses": true, "set": [
                {"key": "h", "text": "a  NATIVE page", "color": "yellow"},
                {"key": "f", "text": "words inside the frame", "color": "green"},
                {"key": "x", "text": "not on this page", "color": "pink"}
            ]})
        )
        .await
    );
    check!(
        "marks finds the page's text and the frame's, not what isn't there",
        found
            .as_ref()
            .is_some_and(|v| v["found"] == json!([true, true, false])),
        format!("{found:?}")
    );
    tokio::time::sleep(Duration::from_millis(300)).await;
    let shot = step!(
        "marks drawn",
        save_capture(&ready, &id, &out, "3b-marks.png").await
    );
    if let Some(file) = shot.as_ref().and_then(|v| v["file"].as_str()) {
        let row = |y: u32, xs: std::ops::Range<u32>| {
            xs.step_by(2)
                .filter_map(|x| pixel(file, x, y))
                .collect::<Vec<_>>()
        };
        let tinted =
            |px: &[(u8, u8, u8)], hue: fn((u8, u8, u8)) -> bool| px.iter().any(|p| hue(*p));
        let page_row = row(MARK_ROW_PAGE, 18..150);
        let frame_row = row(MARK_ROW_FRAME, 50..200);
        check!(
            "the mark on the page's heading is yellow",
            tinted(&page_row, |(r, g, b)| r > 200 && g > 190 && b < 190),
            format!("{:?}", &page_row[..page_row.len().min(6)])
        );
        check!(
            "the mark inside the frame is green",
            tinted(&frame_row, |(r, g, b)| g > 200
                && r < 215
                && b < 215
                && g as i32 - r as i32 > 20),
            format!("{:?}", &frame_row[..frame_row.len().min(6)])
        );
    }
    // A real click on a mark: the app hears `marksPressed` (nothing more), and `take` says which mark, once. A click off
    // the marks says nothing.
    if cfg!(target_os = "linux") {
        if let Some(rx) = events.as_mut() {
            while rx.try_recv().is_ok() {}
        }
        let _ = press_at(90.0, MARK_ROW_FRAME as f64);
        let got = heard(&mut events, 3000).await;
        check!("a click on the frame's mark reached the app as marksPressed", got, "no marksPressed within 3 s");
        let took = call(&ready, "marks", json!({"id": id, "take": true})).await;
        check!("take names the frame's mark", took.as_ref().is_ok_and(|v| v["key"] == "f"), format!("{took:?}"));
        let again = call(&ready, "marks", json!({"id": id, "take": true})).await;
        check!("a press is taken once", again.as_ref().is_ok_and(|v| v["key"].is_null()), format!("{again:?}"));
        tokio::time::sleep(Duration::from_millis(400)).await;
        let _ = press_at(70.0, MARK_ROW_PAGE as f64);
        let got = heard(&mut events, 3000).await;
        let took = call(&ready, "marks", json!({"id": id, "take": true})).await;
        check!("a click on the heading's mark names it", got && took.as_ref().is_ok_and(|v| v["key"] == "h"), format!("{got} {took:?}"));
        tokio::time::sleep(Duration::from_millis(400)).await;
        let _ = press_at(700.0, 560.0);
        let got = heard(&mut events, 1200).await;
        check!("a click off the marks says nothing", !got, "marksPressed for a click off the marks");
    }
    step!(
        "marks cleared",
        call(&ready, "marks", json!({"id": id, "clear": true})).await
    );

    // X-ray, hold to see: armed, a real Option (Alt) hold shows the outlines and the release takes them away.
    step!(
        "overlay xrayHold",
        call(&ready, "overlay", json!({"id": id, "xrayHold": true})).await
    );
    if cfg!(target_os = "linux") {
        let _ = press_at(100.0, 520.0); // focus the page on an empty spot
        tokio::time::sleep(Duration::from_millis(300)).await;
        let key = |a: &str| {
            std::process::Command::new("xdotool")
                .args([a, "Alt_L"])
                .status()
                .map(|_| ())
                .map_err(|e| e.to_string())
        };
        step!("hold Option", key("keydown").map(|_| json!("down")));
        tokio::time::sleep(Duration::from_millis(700)).await;
        step!(
            "while held",
            save_capture(&ready, &id, &out, "5-held.png").await
        );
        step!("let go", key("keyup").map(|_| json!("up")));
        tokio::time::sleep(Duration::from_millis(300)).await;
        step!(
            "after letting go",
            save_capture(&ready, &id, &out, "6-let-go.png").await
        );

        // Ask from where it asked, the engine anchor: armed, a real press on the Checkout button is what the engine names
        // for a request from the page's own origin, outlined in its own layer; the other origin's request is its frame.
        step!(
            "anchor arm",
            call(&ready, "anchor", json!({"id": id, "arm": true})).await
        );
        let _ = press_at(320.0, 200.0);
        tokio::time::sleep(Duration::from_millis(300)).await;
        let own = ready.host_url.trim_end_matches('/').to_string();
        let other = own.replace("127.0.0.1", "localhost");
        step!(
            "anchor: the pressed control",
            call(
                &ready,
                "anchor",
                json!({"id": id, "origin": own, "pressedWithin": 1500, "draw": true, "key": "r1"})
            )
            .await
            .and_then(|v| {
                if v["kind"] == "element" && v["name"] == "Checkout" {
                    Ok(v)
                } else {
                    Err(format!("named {v}"))
                }
            })
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
        step!(
            "anchor outline",
            save_capture(&ready, &id, &out, "7-anchor.png").await
        );
        step!(
            "anchor: an old request names no control",
            call(
                &ready,
                "anchor",
                json!({"id": id, "origin": own, "pressedWithin": 0})
            )
            .await
            .and_then(|v| {
                if v["kind"] == "none" && v["armed"] == true {
                    Ok(v)
                } else {
                    Err(format!("named {v}"))
                }
            })
        );
        step!(
            "anchor: the other origin's frame",
            call(&ready, "anchor", json!({"id": id, "origin": other}))
                .await
                .and_then(|v| {
                    if v["kind"] == "frame" {
                        Ok(v)
                    } else {
                        Err(format!("found {v}"))
                    }
                })
        );
        step!(
            "anchor clear",
            call(
                &ready,
                "anchor",
                json!({"id": id, "clear": true, "key": "r1"})
            )
            .await
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
        step!(
            "anchor cleared",
            save_capture(&ready, &id, &out, "8-anchor-cleared.png").await
        );
    }

    // Look again (`docCache`): the page's own response allowed a copy; the host's "not found" page says no-store.
    let doc = step!("docCache", call(&ready, "docCache", json!({"id": id})).await);
    check!(
        "docCache reads the page's own response: a copy may be kept",
        doc.as_ref().is_some_and(|v| v["noStore"] == json!(false) && v["private"] == json!(false)),
        format!("{doc:?}")
    );
    step!("open a missing page", call(&ready, "navigate", json!({"id": id, "url": format!("{}/no-such-page.txt", ready.host_url)})).await);
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let gone = step!("docCache after", call(&ready, "docCache", json!({"id": id})).await);
    check!(
        "docCache says no-store for a page whose response asked for no copy",
        gone.as_ref().is_some_and(|v| v["noStore"] == json!(true)),
        format!("{gone:?}")
    );

    println!("HANDS pictures in {}", out.display());
    println!("HANDS RESULT {}", if failed { "FAIL" } else { "OK" });
    ready.quit();
}
