//! Drive an installed app in the real desktop window from a script: the real shell (`ui/shell/dist`), a package
//! from `packages/.local/`, a temporary profile, and one JSON command per line on stdin. It exists for what headless Chrome
//! cannot tell: what the native webview does with the clipboard, downloads, fullscreen and the keys it takes first.
//!
//!   cargo run -p mini-desktop --example drive -- dev.mini.canvas          # then type commands, one per line
//!
//! Commands (each answers one line, `{"id":…,"ok":…}` or `{"id":…,"error":…}`):
//!   {"op":"eval","expr":"document.title"}                      the shell page; `"win"` picks a pop-out
//!   {"op":"http","method":"GET","path":"/api/v1/apps"}         the host API, as the shell
//!   {"op":"input","events":[{"t":"down","x":10,"y":10},{"t":"up","x":10,"y":10}]}
//!                                                              native input (macOS), CSS pixels of the window;
//!                                                              `move`, `down`, `up`, `wheel` (`dx`,`dy`), `key`
//!                                                              (`"key":"Escape"` or one character; down and up) and
//!                                                              `text`; `"mods":["meta","shift"]`
//!   {"op":"oskey","key":"a","mods":["meta"]}                   one key through the OS (macOS), posted to this
//!                                                              process: answers `{"sent":true}`, or `{"sent":false,
//!                                                              "reason":"permission"|"unsupported","message":…}`
//!   {"op":"capture","file":"/tmp/x.jpg"}                       a picture of the shell view as drawn
//!   {"op":"frames"}  {"op":"windows"}  {"op":"wait","ms":300}  {"op":"quit"}
//!
//! Native keys (`input`) go to the web view itself, as the automation of a native page sends them: the menu bar's key
//! equivalents and the keys macOS keeps for itself are not on that path. `oskey` is: the key arrives in the app's
//! event queue as one from the keyboard does, and AppKit decides who gets it.
//!
//! Environment: `MINI_DRIVE_PROFILE` (default: a fresh temp dir, removed first), `MINI_SHELL_DIST`,
//! `MINI_DRIVE_PACKAGES` (default `<repo>/packages/.local`).

use base64::Engine;
use mini_desktop::automation::{key_for_char, key_named, Button, Key, Mods, RawEvent};
use mini_desktop::{DesktopOptions, Ready};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn main() -> anyhow::Result<()> {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let app = std::env::args().nth(1).ok_or_else(|| anyhow::anyhow!("usage: drive <app id>"))?;
    let dist = std::env::var_os("MINI_SHELL_DIST").map(PathBuf::from).unwrap_or_else(|| repo.join("ui/shell/dist"));
    anyhow::ensure!(dist.join("index.html").exists(), "build the shell first: pnpm --filter @mini/shell build");
    let packages = std::env::var_os("MINI_DRIVE_PACKAGES").map(PathBuf::from).unwrap_or_else(|| repo.join("packages/.local"));
    let package = packages.join(format!("{app}.minipkg"));
    anyhow::ensure!(package.exists(), "no package {}: pnpm build", package.display());
    let profile = std::env::var_os("MINI_DRIVE_PROFILE").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("mini-drive"));
    let _ = std::fs::remove_dir_all(&profile);
    let ui = profile.join("ui");
    copy_dir(&dist, &ui)?;
    let workspace = profile.join("workspace");
    std::fs::create_dir_all(&workspace)?;

    let builder = HostBuilder::new(profile.join("home")).port(0).write_runtime_file(false).ui_dir(Some(ui)).capabilities(mini_host::default_capabilities());
    mini_desktop::run_with(builder, DesktopOptions { title: "Mini drive".into(), dev_tools: false }, move |ready| {
        let rt = ready.runtime.clone();
        rt.spawn(drive(ready, app, package, workspace));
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
    if (200..300).contains(&status) {
        Ok(serde_json::from_str(&body).unwrap_or(Value::Null))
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

/// A workspace to work in, the app installed with everything it asks for, and its first view open.
async fn prepare(ready: &Ready, app: &str, package: &Path, workspace: &Path) -> Result<(), String> {
    let ws = http(ready, "POST", "/api/v1/local/workspaces", Some(json!({"name": "drive", "folder": workspace}))).await?;
    http(ready, "PUT", "/api/v1/contexts/active", Some(json!({"workspace": ws["id"]}))).await?;
    let r = http(ready, "POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "file", "path": package}}))).await?;
    if r["status"] == "review" {
        let grants: Vec<Value> =
            r["review"]["capabilities"].as_array().into_iter().flatten().filter(|c| c["autoGranted"] != json!(true)).map(|c| c["id"].clone()).collect();
        http(ready, "POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": r["review"]["id"], "grants": grants}))).await?;
    }
    for _ in 0..100 {
        if eval(ready, "main", "!!document.querySelector('.shell .main')").await == json!(true) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let apps = http(ready, "GET", "/api/v1/apps", None).await?;
    let view = apps.as_array().into_iter().flatten().find(|a| a["id"] == app).and_then(|a| a["manifest"]["views"][0]["id"].as_str().map(str::to_string));
    http(ready, "POST", "/api/v1/views/open", Some(json!({"appId": app, "viewId": view.as_deref().unwrap_or("main")}))).await?;
    Ok(())
}

/// Evaluate an expression in a window's shell page; it must give a JSON-serializable value (a promise is awaited).
async fn eval(ready: &Ready, win: &str, expr: &str) -> Value {
    let script = format!("JSON.stringify((function(){{ try {{ return ({expr}); }} catch (e) {{ return {{ error: String(e) }}; }} }})())");
    let raw = ready.shell_eval_in(win, &script).await.unwrap_or_default();
    let inner: String = serde_json::from_str(&raw).unwrap_or_default();
    serde_json::from_str(&inner).unwrap_or(Value::Null)
}

fn mods(v: &Value) -> Mods {
    let has = |name: &str| v["mods"].as_array().is_some_and(|a| a.iter().any(|m| m == name));
    Mods { shift: has("shift"), ctrl: has("ctrl"), alt: has("alt"), meta: has("meta") }
}

/// The key a command names in `"key"`: one character, or a name such as `Escape`.
fn key_of(v: &Value, m: Mods) -> Result<Key, String> {
    let name = v["key"].as_str().ok_or("key: no key")?;
    let mut chars = name.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) => Ok(key_for_char(c, m)),
        _ => key_named(name, m).ok_or_else(|| format!("key: unknown key {name}")),
    }
}

fn events(list: &[Value]) -> Result<Vec<RawEvent>, String> {
    let mut out = Vec::new();
    for e in list {
        let (x, y, m) = (e["x"].as_f64().unwrap_or(0.0), e["y"].as_f64().unwrap_or(0.0), mods(e));
        let button = match e["button"].as_str() {
            Some("right") => Button::Right,
            Some("middle") => Button::Middle,
            _ => Button::Left,
        };
        let count = e["count"].as_u64().unwrap_or(1) as u32;
        match e["t"].as_str().unwrap_or("") {
            "move" => out.push(RawEvent::MouseMove { x, y, mods: m }),
            "down" => out.push(RawEvent::MouseDown { x, y, button, count, mods: m }),
            "up" => out.push(RawEvent::MouseUp { x, y, button, count, mods: m }),
            "wheel" => out.push(RawEvent::Wheel { x, y, dx: e["dx"].as_f64().unwrap_or(0.0), dy: e["dy"].as_f64().unwrap_or(0.0), mods: m }),
            "key" => {
                let key = key_of(e, m)?;
                out.push(RawEvent::KeyDown { key: key.clone(), mods: m });
                out.push(RawEvent::KeyUp { key, mods: m });
            }
            "text" => {
                for c in e["text"].as_str().unwrap_or("").chars() {
                    let key = key_for_char(c, m);
                    out.push(RawEvent::KeyDown { key: key.clone(), mods: m });
                    out.push(RawEvent::KeyUp { key, mods: m });
                }
            }
            other => return Err(format!("unknown event {other:?}")),
        }
    }
    Ok(out)
}

async fn run(ready: &Ready, cmd: &Value) -> Result<Value, String> {
    let win = cmd["win"].as_str().unwrap_or("main");
    match cmd["op"].as_str().unwrap_or("") {
        "eval" => Ok(eval(ready, win, cmd["expr"].as_str().ok_or("eval: no expr")?).await),
        "http" => {
            let body = (!cmd["body"].is_null()).then(|| cmd["body"].clone());
            http(ready, cmd["method"].as_str().unwrap_or("GET"), cmd["path"].as_str().ok_or("http: no path")?, body).await
        }
        "input" => {
            let list = events(cmd["events"].as_array().ok_or("input: no events")?)?;
            // One call per event: a press and its release in one batch reach the page in the same turn.
            for e in list {
                ready.shell_input(win, vec![e]).await?;
                tokio::time::sleep(Duration::from_millis(cmd["gap"].as_u64().unwrap_or(25))).await;
            }
            Ok(Value::Null)
        }
        "oskey" => {
            let m = mods(cmd);
            // A refusal is an answer, not a failure: a check that needs the OS route reads `sent` and skips.
            Ok(match ready.os_key(&key_of(cmd, m)?, m) {
                Ok(()) => json!({"sent": true}),
                Err(why) => json!({"sent": false, "reason": why["reason"], "message": why["message"]}),
            })
        }
        "capture" => {
            let file = cmd["file"].as_str().ok_or("capture: no file")?;
            let b64 = ready.shell_capture(win).await?;
            let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
            std::fs::write(file, &bytes).map_err(|e| e.to_string())?;
            Ok(json!({"bytes": bytes.len()}))
        }
        "frames" => Ok(ready.frames().await.unwrap_or(Value::Null)),
        "windows" => Ok(ready.windows().await.unwrap_or(Value::Null)),
        "wait" => {
            tokio::time::sleep(Duration::from_millis(cmd["ms"].as_u64().unwrap_or(100))).await;
            Ok(Value::Null)
        }
        other => Err(format!("unknown op {other:?}")),
    }
}

async fn drive(ready: Ready, app: String, package: PathBuf, workspace: PathBuf) {
    match prepare(&ready, &app, &package, &workspace).await {
        Ok(()) => println!("{}", json!({"id": "ready", "ok": {"hostUrl": ready.host_url}})),
        Err(e) => {
            println!("{}", json!({"id": "ready", "error": e}));
            ready.quit();
            return;
        }
    }
    // Stdin on its own thread: the workspace builds tokio without its stdin.
    let (tx, mut lines) = tokio::sync::mpsc::unbounded_channel::<String>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    while let Some(line) = lines.recv().await {
        let Ok(cmd) = serde_json::from_str::<Value>(&line) else {
            println!("{}", json!({"error": "not JSON"}));
            continue;
        };
        if cmd["op"] == "quit" {
            break;
        }
        match run(&ready, &cmd).await {
            Ok(v) => println!("{}", json!({"id": cmd["id"], "ok": v})),
            Err(e) => println!("{}", json!({"id": cmd["id"], "error": e})),
        }
    }
    ready.quit();
}
