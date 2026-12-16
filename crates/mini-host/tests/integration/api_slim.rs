//! Slim app rows (W4): `GET /api/v1/apps?view=slim` and `GET /api/v1/bootstrap?apps=slim` send each manifest through an explicit
//! allowlist; the default responses are unchanged. `golden_dump` (ignored) writes the default bodies for a before/after diff:
//! `MINI_SLIM_DUMP=/some/dir cargo test -p mini-host --test api_slim golden_dump -- --ignored`.

use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    base: String,
    shell: String,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let (base, shell) = (host.url(), host.shell_token.clone());
    T { dir, host, base, shell }
}

/// One request; the raw body text (byte counts and byte-for-byte comparisons need the text, not a re-serialised value).
async fn raw(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, String) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body.unwrap_or(json!({})).to_string()).unwrap(),
        };
        (r.status().as_u16(), r.body_mut().read_to_string().unwrap_or_default())
    })
    .await
    .unwrap()
}

impl T {
    async fn text(&self, p: &str, tok: &str) -> String {
        let (st, body) = raw("GET", format!("{}{p}", self.base), tok.into(), None).await;
        assert_eq!(st, 200, "GET {p}: {body}");
        body
    }
    async fn get(&self, p: &str, tok: &str) -> Value {
        serde_json::from_str(&self.text(p, tok).await).unwrap()
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> Value {
        let (st, text) = raw("POST", format!("{}{p}", self.base), tok.into(), Some(body)).await;
        assert_eq!(st, 200, "POST {p}: {text}");
        serde_json::from_str(&text).unwrap()
    }
    /// Install and confirm with every capability the review asks for.
    async fn confirm(&self, r: Value) {
        if r["status"] == "review" {
            let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
            self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
        }
    }
    async fn install(&self, manifest: &Value) {
        let file = pkg(self.dir.path(), manifest);
        let r = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": file }, "scope": { "kind": "user" } })).await;
        self.confirm(r).await;
    }
    async fn app_token(&self, id: &str) -> String {
        let r = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        r["token"].as_str().unwrap().to_string()
    }
}

fn pkg(dir: &Path, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{}.minipkg", manifest["id"].as_str().unwrap()));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    let icon = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"/>";
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("worker.js", "export default {};".into()), ("icon.svg", icon.into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

/// An app that exercises what the shell keeps: widget privacy, a topbar, a First look intro, capability constraints and privacy, `input.required`,
/// an action preview (and an invalid one, `{id}` not being a key of that action's input, which is dropped).
fn rich() -> Value {
    json!({
        "schema": "mini.app/v1", "id": "dev.test.rich", "name": "Rich", "version": "1.2.0", "publisher": {"id": "test", "name": "Test"},
        "description": "Every field the shell reads.", "icon": "icon.svg", "category": "productivity", "audience": "any",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "minHost": "0.1.0",
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [
            {"id": "rich.note.add.v1", "title": "Add a note", "description": "Adds a note.", "sideEffect": "local", "handler": "worker", "timeoutMs": 5000,
             "input": {"type": "object", "required": ["text"], "properties": {"text": {"type": "string", "description": "The note"}}},
             "output": {"type": "object", "properties": {"id": {"type": "string"}}},
             "preview": {"kind": "text", "template": "Adds a note: “{text}”"}},
            {"id": "rich.open.v1", "title": "Open", "sideEffect": "none", "handler": "ui", "view": "main", "reads": "notes",
             "preview": {"kind": "text", "template": "Opens {id}"}},
            {"id": "rich.widget.v1", "title": "Widget", "sideEffect": "none", "handler": "worker"}
        ],
        "capabilities": [
            {"id": "storage.kv", "reason": "Keep its notes"},
            {"id": "shell.sidebar", "reason": "Show rows", "privacy": "private"},
            {"id": "actions.invoke", "reason": "Run tasks", "as": "agent"}
        ],
        "settings": [{"key": "color", "type": "string", "title": "Colour", "description": "The note colour.", "default": "blue"}],
        "widgets": [{"id": "list", "title": "Notes", "description": "Recent notes.", "action": "rich.widget.v1", "sizes": ["s", "m"], "defaultSize": "m",
                     "placements": ["sidebar", "dashboard"], "privacy": "private", "preview": {"kind": "list", "title": "Notes", "items": []}}],
        "topbar": {"actions": [{"id": "add", "title": "Add a note", "icon": "plus", "action": "rich.note.add.v1"}]},
        "intro": {"badge": "New", "notes": [{"title": "Rich is here", "body": "Notes now live in their own pane.", "view": "main"}]},
        "needsComputer": true
    })
}

/// A Dashboard-like app: `actions.invoke` makes it an overview reader of `GET /apps`.
fn dash() -> Value {
    json!({
        "schema": "mini.app/v1", "id": "dev.test.dash", "name": "Dash", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"},
        "icon": "icon.svg", "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "actions.invoke", "reason": "Read widgets"}]
    })
}

async fn with_apps() -> T {
    let t = start().await;
    t.install(&rich()).await;
    t.install(&dash()).await;
    t
}

/// `installedAt` changes per run; everything else in a fixture install is stable.
fn normalised(mut v: Value) -> Value {
    for a in v.as_array_mut().into_iter().flatten() {
        a["installedAt"] = json!(0);
    }
    v
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn golden_dump() {
    let Ok(out) = std::env::var("MINI_SLIM_DUMP") else { return };
    let t = with_apps().await;
    let apps = normalised(t.get("/api/v1/apps", &t.shell).await);
    let boot = normalised(t.get("/api/v1/bootstrap", &t.shell).await["apps"].take());
    let tok = t.app_token("dev.test.dash").await;
    let overview = t.text("/api/v1/apps?context=current", &tok).await;
    std::fs::write(Path::new(&out).join("golden-apps.json"), serde_json::to_string(&apps).unwrap()).unwrap();
    std::fs::write(Path::new(&out).join("golden-boot-apps.json"), serde_json::to_string(&boot).unwrap()).unwrap();
    std::fs::write(Path::new(&out).join("golden-overview.json"), overview).unwrap();
    // The slim rows too (not golden: they cross-check offline size measurements of the projection).
    let slim = normalised(t.get("/api/v1/apps?view=slim", &t.shell).await);
    std::fs::write(Path::new(&out).join("slim-apps.json"), serde_json::to_string(&slim).unwrap()).unwrap();
    t.host.stop().await.unwrap();
}

/// Top-level manifest fields a slim row leaves out. Anything not listed here must come through unchanged, so a new
/// manifest field reaches the shell until someone decides to drop it.
const DOCUMENTED_DROP_SET: &[&str] = &[
    "schema", "settings", "orgSettings", "roles", "minHost", "maxHost", "dataVersion", "engine", "skills", "retention", "extends",
    "contributes", "webExtension", "background",
];

fn by_id(rows: &Value) -> std::collections::BTreeMap<String, Value> {
    rows.as_array().unwrap().iter().map(|r| (r["id"].as_str().unwrap().to_string(), r.clone())).collect()
}

/// Checks one slim row against the full row for the same app.
fn assert_slim_of(full: &Value, slim: &Value) {
    let id = &full["id"];
    assert_eq!(slim["manifestView"], "slim", "{id}");
    // The row apart from the manifest is the full row.
    let (mut f, mut s) = (full.clone(), slim.clone());
    for r in [&mut f, &mut s] {
        let o = r.as_object_mut().unwrap();
        o.remove("manifest");
        o.remove("manifestView");
    }
    assert_eq!(f, s, "{id}: row outside the manifest");
    let (fm, sm) = (full["manifest"].as_object().unwrap(), slim["manifest"].as_object().unwrap());
    for (k, v) in fm {
        match k.as_str() {
            k if DOCUMENTED_DROP_SET.contains(&k) => assert!(!sm.contains_key(k), "{id}: `{k}` is dropped"),
            "actions" => {
                let want: Vec<Value> = v
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|a| {
                        let mut a = a.clone();
                        let o = a.as_object_mut().unwrap();
                        o.remove("description");
                        o.remove("output");
                        if let Some(r) = o.remove("input").and_then(|i| i.get("required").cloned()) {
                            o.insert("input".into(), json!({ "required": r }));
                        }
                        a
                    })
                    .collect();
                assert_eq!(sm["actions"], json!(want), "{id}: actions");
            }
            "capabilities" => {
                let want: Vec<Value> = v
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|c| {
                        let mut c = c.clone();
                        c.as_object_mut().unwrap().remove("reason");
                        c
                    })
                    .collect();
                assert_eq!(sm["capabilities"], json!(want), "{id}: capabilities");
            }
            k => assert_eq!(sm.get(k), Some(v), "{id}: `{k}` is kept as is"),
        }
    }
    for k in sm.keys() {
        assert!(fm.contains_key(k), "{id}: slim has `{k}` that the full manifest has not");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn slim_rows_keep_everything_but_the_drop_set() {
    let t = with_apps().await;
    let full = t.get("/api/v1/apps?context=current", &t.shell).await;
    let slim = t.get("/api/v1/apps?context=current&view=slim", &t.shell).await;
    let (full, slim) = (by_id(&full), by_id(&slim));
    assert_eq!(full.keys().collect::<Vec<_>>(), slim.keys().collect::<Vec<_>>());
    assert!(full.contains_key("dev.test.rich"));
    // The fixture really exercises the drop set and the trimmed parts.
    let rich = &full["dev.test.rich"]["manifest"];
    for k in ["schema", "settings", "minHost"] {
        assert!(rich.get(k).is_some(), "fixture has `{k}`");
    }
    let rich_slim = &slim["dev.test.rich"]["manifest"];
    assert_eq!(rich_slim["intro"]["notes"][0]["title"], "Rich is here", "the shell shows the First look note from the slim row");
    assert_eq!(rich_slim["needsComputer"], json!(true), "the phone shell reads needsComputer from the slim row");
    assert_eq!(rich_slim["actions"][0]["input"], json!({ "required": ["text"] }));
    assert!(rich_slim["actions"][1].get("input").is_none(), "an action without required inputs sends no input");
    assert_eq!(rich_slim["capabilities"][0], json!({ "id": "storage.kv" }));
    assert_eq!(rich_slim["capabilities"][1]["privacy"], "private", "constraints stay");
    for (id, f) in &full {
        assert!(f.get("manifestView").is_none(), "full rows carry no marker");
        assert_slim_of(f, &slim[id]);
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn bootstrap_apps_slim_matches_the_slim_list_and_leaves_the_rest() {
    let t = with_apps().await;
    let list = t.get("/api/v1/apps?context=current&view=slim", &t.shell).await;
    let full = t.get("/api/v1/bootstrap", &t.shell).await;
    let slim = t.get("/api/v1/bootstrap?apps=slim", &t.shell).await;
    assert_eq!(normalised(slim["apps"].clone()), normalised(list));
    let (mut f, mut s) = (full.clone(), slim.clone());
    for v in [&mut f, &mut s] {
        let o = v.as_object_mut().unwrap();
        o.remove("apps");
        // Uptime-like fields move between two calls.
        o.remove("status");
    }
    assert_eq!(f, s, "the rest of bootstrap is the same");
    for (id, row) in by_id(&full["apps"]) {
        assert_slim_of(&row, &by_id(&slim["apps"])[&id]);
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn other_view_values_and_overview_readers_are_unchanged() {
    let t = with_apps().await;
    let full = t.text("/api/v1/apps?context=current", &t.shell).await;
    for q in ["view=full", "view=SLIM", "view=", "apps=slim"] {
        assert_eq!(t.text(&format!("/api/v1/apps?context=current&{q}"), &t.shell).await, full, "{q}");
    }
    let boot = normalised(t.get("/api/v1/bootstrap", &t.shell).await["apps"].take());
    let boot_other = normalised(t.get("/api/v1/bootstrap?apps=full&view=slim", &t.shell).await["apps"].take());
    assert_eq!(boot, boot_other);
    // A Dashboard-like caller keeps its overview rows, slim asked for or not.
    let tok = t.app_token("dev.test.dash").await;
    let overview = t.text("/api/v1/apps?context=current", &tok).await;
    assert_eq!(t.text("/api/v1/apps?context=current&view=slim", &tok).await, overview);
    assert!(!overview.contains("\"manifest\""));
    t.host.stop().await.unwrap();
}

/// CONTRACT § 3 "Action previews": a valid `preview` reaches `GET /actions` (the palette's source) and both kinds of app row,
/// camelCase as declared; an invalid one is dropped everywhere and the app still installs.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn action_previews_reach_the_action_list_and_app_rows() {
    let t = with_apps().await;
    let want = json!({"kind": "text", "template": "Adds a note: “{text}”"});
    let acts = t.get("/api/v1/actions?context=current", &t.shell).await;
    let act = |id: &str| acts.as_array().unwrap().iter().find(|a| a["id"] == id).unwrap_or_else(|| panic!("{id} is listed")).clone();
    assert_eq!(act("rich.note.add.v1")["preview"], want);
    assert_eq!(act("rich.note.add.v1")["appId"], "dev.test.rich");
    assert!(act("rich.open.v1").get("preview").is_none(), "an invalid preview is dropped");
    assert!(act("rich.widget.v1").get("preview").is_none(), "no preview, no field");
    for q in ["", "&view=slim"] {
        let rows = by_id(&t.get(&format!("/api/v1/apps?context=current{q}"), &t.shell).await);
        let actions = &rows["dev.test.rich"]["manifest"]["actions"];
        assert_eq!(actions[0]["preview"], want, "{q}");
        assert!(actions[1].get("preview").is_none(), "{q}");
    }
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- package bodies (hostapi-1)

/// `api::PACKAGE_BODY_LIMIT` (the `api` module is private): the largest package as base64, plus 64 KiB for the rest of the JSON.
const PACKAGE_BODY_LIMIT: usize = mini_host::apps::MAX_PACKAGE_BYTES * 4 / 3 + 64 * 1024;

/// Declares a `declared`-byte body and streams it until the host answers, so a refusal is seen without sending it all.
async fn oversized(t: &T, method: &str, path: &str, declared: usize) -> (u16, Value) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let addr = t.host.addr;
    let (mut rd, mut wr) = tokio::net::TcpStream::connect(addr).await.unwrap().into_split();
    let head = format!(
        "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {declared}\r\nConnection: close\r\n\r\n",
        t.shell
    );
    let answered = Arc::new(AtomicBool::new(false));
    let stop = answered.clone();
    let writer = tokio::spawn(async move {
        let chunk = vec![b'a'; 64 * 1024];
        let mut left = declared;
        if wr.write_all(head.as_bytes()).await.is_err() {
            return;
        }
        while left > 0 && !stop.load(Ordering::SeqCst) {
            let n = left.min(chunk.len());
            if wr.write_all(&chunk[..n]).await.is_err() {
                return;
            }
            left -= n;
        }
        // Keep the write half open: dropping it sends a FIN, and hyper takes the half-close as the client leaving and
        // closes without answering. The task is aborted once the answer is read.
        std::future::pending::<()>().await
    });
    let mut raw = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(60), async {
        let mut buf = [0u8; 8192];
        while let Ok(n @ 1..) = rd.read(&mut buf).await {
            raw.extend_from_slice(&buf[..n]);
            answered.store(true, Ordering::SeqCst);
        }
    })
    .await;
    writer.abort();
    let text = String::from_utf8_lossy(&raw).to_string();
    let status = text.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
    let body = text.split("\r\n\r\n").nth(1).unwrap_or_default();
    // hyper may chunk the body: take what is between the first `{` and the last `}`
    let json = body.find('{').zip(body.rfind('}')).and_then(|(a, b)| serde_json::from_str(&body[a..=b]).ok()).unwrap_or(Value::String(text));
    (status, json)
}

/// A dropped package reaches `/apps/install` as base64 JSON (`source.kind: "bytes"`), so packages past about 1.5 MB
/// must get past the 2 MB default body limit; past the 50 MB package ceiling the refusal is plain words.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn package_install_accepts_bodies_beyond_2_mb() {
    use base64::Engine;
    let t = start().await;
    let manifest = dash();
    let file = pkg(t.dir.path(), &manifest);
    // Pad the package with 2.4 MB stored as is, so its base64 is about 3.2 MB.
    let mut zip = zip::ZipWriter::new_append(std::fs::OpenOptions::new().read(true).write(true).open(&file).unwrap()).unwrap();
    zip.start_file("ui/pad.bin", zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)).unwrap();
    zip.write_all(&vec![7u8; 2_400_000]).unwrap();
    zip.finish().unwrap();
    let b64 = base64::engine::general_purpose::STANDARD.encode(std::fs::read(&file).unwrap());
    assert!(b64.len() > 3_000_000, "the body is past the old 2 MB limit");
    let r = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "bytes", "base64": b64 }, "scope": { "kind": "user" } })).await;
    assert!(r["status"] == "review" || r["status"] == "installed", "{r}");
    // Past the ceiling it is refused with the contract's error and plain words, not the server's own text.
    let (st, r) = oversized(&t, "POST", "/api/v1/apps/install", PACKAGE_BODY_LIMIT + 1024).await;
    assert_eq!((st, r["error"]["code"].as_str(), r["error"]["message"].as_str()), (400, Some("invalid_input"), Some("That request is too large.")), "{r}");
    // Other routes keep the small default.
    let (st, r) = oversized(&t, "PUT", "/api/v1/settings", 3_000_000).await;
    assert_eq!((st, r["error"]["code"].as_str(), r["error"]["message"].as_str()), (400, Some("invalid_input"), Some("That request is too large.")), "{r}");
    t.host.stop().await.unwrap();
}
