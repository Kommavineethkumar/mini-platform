//! Prompt 33 check of the built-in engine (macOS WebKit, WebKitGTK): a personal profile and two project profiles against a local
//! test site, in a real window. Run it twice, like closing and reopening Mini:
//!
//! ```text
//! cargo run -p mini-desktop --example profiles            # phase "write": sign in to the site in each profile
//! MINI_PROFILES_PHASE=read cargo run -p mini-desktop --example profiles   # reopened: each profile kept its own state,
//!                                                          # then one project profile is cleared alone, then cleanup
//! ```
//!
//! WebKit keeps identified data stores per program, so this example's stores are its own (under the example's name),
//! never those of an installed Mini. WebKitGTK keeps them in the Mini profile folder, so on Linux both runs need the same
//! `MINI_PROFILES_HOME`. `MINI_PROFILES_HOME` is the Mini profile folder (default: a temporary one).
//! Prints `PROFILES <check> -> ok|FAILED` lines and `PROFILES RESULT OK|FAIL`.

use mini_contract::{Actor, CapCall, CapOutput, Context};
use mini_desktop::{DesktopOptions, Ready};
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const SHELL_HTML: &str = r#"<!doctype html><meta charset="utf-8"><title>Profiles check</title><body style="background:#1f2a44;color:#eef;font:15px sans-serif;padding:16px">Profiles check</body>"#;
const SITE: &str = r#"<!doctype html><meta charset="utf-8"><title>site</title><body>local test site</body>"#;
/// Pages are opened by an installed test app (the host closes pages of apps that are not installed); `clearStore` is
/// asked as the Browser, the only app the engine lets clear a profile.
const APP: &str = "dev.test.profiles";
const BROWSER: &str = "dev.mini.browser";
const PORT: u16 = 47_833;

fn main() -> anyhow::Result<()> {
    let keep;
    let profile = match std::env::var_os("MINI_PROFILES_HOME") {
        Some(p) => std::path::PathBuf::from(p),
        None => {
            keep = tempfile::tempdir()?;
            keep.path().to_path_buf()
        }
    };
    let ui = profile.join("profiles-ui");
    std::fs::create_dir_all(&ui)?;
    std::fs::write(ui.join("index.html"), SHELL_HTML)?;
    let builder = HostBuilder::new(&profile).port(0).dev(true).write_runtime_file(false).ui_dir(Some(ui)).capabilities(mini_host::default_capabilities());
    let phase = std::env::var("MINI_PROFILES_PHASE").unwrap_or_else(|_| "write".into());
    mini_desktop::run_with(builder, DesktopOptions { title: "Mini profiles check".into(), dev_tools: false }, move |ready| {
        let rt = ready.runtime.clone();
        rt.spawn(drive(ready, phase));
    })
}

/// The same origin every run (a fixed port), so the second run looks up what the first one stored.
async fn site() {
    let l = tokio::net::TcpListener::bind(("127.0.0.1", PORT)).await.expect("the test port is free");
    tokio::spawn(async move {
        while let Ok((mut s, _)) = l.accept().await {
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf).await;
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{SITE}", SITE.len());
                let _ = s.write_all(resp.as_bytes()).await;
            });
        }
    });
}

async fn call(ready: &Ready, op: &str, args: Value) -> Result<Value, String> {
    let app = if op == "clearStore" { BROWSER } else { APP };
    let call = CapCall {
        actor: Actor::App { app_id: app.into() },
        app_id: Some(app.into()),
        context: Context { workspace: "local:ws_profiles".into(), ..Default::default() },
        op: op.into(),
        args,
        constraints: json!({}),
        env: ready.env.clone(),
    };
    match ready.capability.call(call).await {
        Ok(CapOutput::Json(v)) => Ok(v),
        Ok(CapOutput::Stream(_)) => Err("unexpected stream".into()),
        Err(e) => Err(format!("{:?}: {}", e.code, e.message)),
    }
}

/// Open the site in `store` (None = personal), run `script`, close the page; the script's result.
async fn in_store(ready: &Ready, project: Option<&str>, script: &str) -> Result<String, String> {
    let mut args = json!({"url": format!("http://127.0.0.1:{PORT}/"), "bounds": {"x": 40, "y": 60, "w": 400, "h": 240}, "viewInstance": "profiles-1"});
    if let Some(p) = project {
        args["project"] = json!(p);
    }
    let id = call(ready, "create", args).await?["id"].as_str().ok_or("no id")?.to_string();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let r = call(ready, "eval", json!({"id": id, "script": script})).await;
    let _ = call(ready, "close", json!({"id": id})).await;
    Ok(r?["result"].as_str().unwrap_or_default().to_string())
}

const READ: &str = "document.cookie + '|' + (localStorage.getItem('who') || '')";

fn write_script(label: &str) -> String {
    format!("(() => {{ document.cookie='who={label}; path=/; max-age=86400'; localStorage.setItem('who','{label}'); return {READ}; }})()")
}

/// Minimal HTTP/1.1 client for the host API, with the shell token.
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
    let json = rest.find('{').map(|i| &rest[i..]).unwrap_or(rest);
    let json = json.rfind('}').map(|i| &json[..=i]).unwrap_or(json);
    let v: Value = serde_json::from_str(json).unwrap_or(Value::Null);
    if (200..300).contains(&status) { Ok(v) } else { Err(format!("HTTP {status}: {rest}")) }
}

async fn install(ready: &Ready) -> Result<(), String> {
    use base64::Engine;
    use std::io::Write;
    let manifest = json!({
        "schema": "mini.app/v1", "id": APP, "name": "Profiles check", "version": "0.0.1",
        "publisher": {"id": "test", "name": "Test"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Profiles", "slots": ["pane"]}],
        "capabilities": [{"id": "host.webview", "reason": "Profiles check"}]
    });
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", opts).map_err(|e| e.to_string())?;
    zip.write_all(manifest.to_string().as_bytes()).map_err(|e| e.to_string())?;
    zip.start_file("ui/index.html", opts).map_err(|e| e.to_string())?;
    zip.write_all(b"<!doctype html><title>profiles</title>").map_err(|e| e.to_string())?;
    let bytes = zip.finish().map_err(|e| e.to_string())?.into_inner();
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    let r = http(ready, "POST", "/api/v1/apps/install", Some(json!({"source": {"kind": "bytes", "base64": b64}, "scope": {"kind": "user"}}))).await?;
    if r["status"] == "review" {
        let id = r["review"]["id"].as_str().ok_or("no review id")?.to_string();
        http(ready, "POST", "/api/v1/apps/install/confirm", Some(json!({"reviewId": id, "grants": ["host.webview"]}))).await?;
    }
    Ok(())
}

async fn drive(ready: Ready, phase: String) {
    site().await;
    if let Err(e) = install(&ready).await {
        println!("PROFILES install FAILED ({e})\nPROFILES RESULT FAIL");
        return ready.quit();
    }
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let mut failed = false;
    let mut check = |label: &str, good: bool, detail: String| {
        println!("PROFILES {label} -> {}", if good { "ok".to_string() } else { format!("FAILED ({detail})") });
        failed |= !good;
    };
    let profiles: [(&str, Option<&str>); 3] = [("personal", None), ("acme", Some("acme")), ("beta", Some("beta"))];
    let want = |label: &str| format!("who={label}|{label}");

    if phase == "write" {
        for (label, project) in profiles {
            let r = in_store(&ready, project, &write_script(label)).await;
            check(&format!("sign in to the site as {label}"), r.as_deref() == Ok(want(label).as_str()), format!("{r:?}"));
        }
        for (label, project) in profiles {
            let r = in_store(&ready, project, READ).await;
            check(&format!("{label} sees only its own cookie and storage"), r.as_deref() == Ok(want(label).as_str()), format!("{r:?}"));
        }
        let r = call(&ready, "create", json!({"url": "about:blank", "bounds": {"x":0,"y":0,"w":10,"h":10}, "viewInstance": "profiles-1", "project": "acme", "agent": true})).await;
        check("a project page is never an agent page", r.is_err(), format!("{r:?}"));
    } else {
        for (label, project) in profiles {
            let r = in_store(&ready, project, READ).await;
            check(&format!("reopened: {label} kept its own state"), r.as_deref() == Ok(want(label).as_str()), format!("{r:?}"));
        }
        let r = call(&ready, "clearStore", json!({"store": "personal"})).await;
        check("personal cannot be cleared on its own", r.is_err(), format!("{r:?}"));
        let r = call(&ready, "clearStore", json!({"store": "project-acme"})).await;
        check("clear the acme profile", r.is_ok(), format!("{r:?}"));
        tokio::time::sleep(Duration::from_millis(500)).await;
        for (label, project) in profiles {
            let r = in_store(&ready, project, READ).await;
            let expect = if label == "acme" { "|".to_string() } else { want(label) };
            check(&format!("after clearing acme: {label}"), r.as_deref() == Ok(expect.as_str()), format!("{r:?}"));
        }
        // leave nothing behind
        let _ = call(&ready, "clearStore", json!({"store": "project-beta"})).await;
        let _ = in_store(&ready, None, "(() => { document.cookie='who=; path=/; max-age=0'; localStorage.removeItem('who'); return ''; })()").await;
    }
    println!("PROFILES RESULT {}", if failed { "FAIL" } else { "OK" });
    ready.quit();
}
