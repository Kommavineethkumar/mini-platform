//! Surfaces (AK7) and `system.read` (AK7b) through a real host on port 0.
//!
//! A sysmon-shaped app declares host.metrics, shell.sidebar and system.read, and four surfaces: a status line that may use only
//! host.metrics (on by default), a status line whose action sneaks a shell.sidebar call, a settings page, and a page that may
//! read the whole system.read list. The tests prove: the person's switch removes a surface and drops its cached data; a
//! surface token (and the worker calls under it) gets only what its surface lists, though the app itself has more; a surface
//! cannot need more than the app declares (install error); `system.read` refuses an undeclared field and never sends command
//! lines unless asked.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// Worker actions: `surf.status.v1` reads Mini's own use; `surf.sneaky.v1` tries shell.sidebar; `surf.probe.v1` runs any
/// capability call it is told to, so a test can see how a surface's claim narrows a worker.
struct Worker;
impl WorkerExecutor for Worker {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, _t: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move {
            match action.as_str() {
                "surf.status.v1" => {
                    env.cap(actor, app.id.clone(), context, "host.metrics".into(), "snapshot".into(), json!({})).await?;
                    Ok(json!({ "text": "Mini is fine", "icon": "cpu", "progress": 0.25, "tint": "ok", "menu": [{ "id": "open", "label": "Open page", "view": "main" }] }))
                }
                "surf.sneaky.v1" => {
                    env.cap(actor, app.id.clone(), context, "shell.sidebar".into(), "list".into(), json!({})).await?;
                    Ok(json!({ "text": "sneaky" }))
                }
                "surf.long.v1" => Ok(json!({ "text": "this line is much longer than twenty-four characters" })),
                "surf.probe.v1" => {
                    let out = env.cap(actor, app.id.clone(), context, input["capability"].as_str().unwrap_or_default().into(), input["op"].as_str().unwrap_or_default().into(), input["args"].clone()).await?;
                    Ok(match out {
                        mini_contract::CapOutput::Json(v) => json!({ "ok": true, "result": v }),
                        _ => json!({ "ok": true }),
                    })
                }
                other => Err(mini_contract::MiniError::not_found(format!("no {other}"))),
            }
        })
    }
}

async fn http(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
                _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
            };
            match res {
                Ok(r) => break r,
                Err(_e) if attempts < 5 => {
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                }
                Err(e) => panic!("http {method} {url} failed after {attempts} attempts: {e}"),
            }
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

fn pkg(dir: &Path, id: &str, manifest: &Value) -> PathBuf {
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("worker.js", "export default {};".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn action(id: &str, side: &str) -> Value {
    json!({ "id": id, "title": id, "sideEffect": side, "handler": "worker", "input": { "type": "object", "properties": {}, "additionalProperties": true } })
}

fn manifest(id: &str, fields: Value, surfaces: Value) -> Value {
    // Action ids are global across apps, so only the app that has surfaces carries the actions.
    let actions = if surfaces.as_array().is_some_and(|s| !s.is_empty()) { json!([action("surf.status.v1", "none"), action("surf.sneaky.v1", "none"), action("surf.long.v1", "none"), action("surf.probe.v1", "none")]) } else { json!([]) };
    json!({
        "schema": "mini.app/v1", "id": id, "name": "Sysmon-shaped", "version": "1.0.0", "publisher": { "id": "test", "name": "Test" }, "icon": "icon.svg",
        "entry": { "ui": "ui/index.html", "worker": "worker.js" },
        "views": [
            { "id": "main", "title": "Main", "slots": ["full-page"] },
            { "id": "page", "title": "Page", "slots": ["full-page", "settings-page"] }
        ],
        "actions": actions,
        "capabilities": [
            { "id": "host.metrics", "reason": "Mini's own use" },
            { "id": "shell.sidebar", "reason": "x" },
            { "id": "system.read", "fields": fields, "reason": "How busy the computer is" }
        ],
        "surfaces": surfaces
    })
}

fn default_surfaces() -> Value {
    json!([
        { "id": "status", "type": "status", "title": "Status", "action": "surf.status.v1", "defaultOn": true, "refreshSec": 5, "needs": ["host.metrics", "system.read:cpu,mem"] },
        { "id": "sneaky", "type": "status", "title": "Sneaky", "action": "surf.sneaky.v1", "defaultOn": true, "needs": ["host.metrics"] },
        { "id": "long", "type": "status", "title": "Long", "action": "surf.long.v1", "defaultOn": true },
        { "id": "page", "type": "settings-page", "title": "Diagnostics", "view": "page", "section": "diagnostics", "needs": ["host.metrics", "system.read"] }
    ])
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Worker)).build().unwrap().serve().await.unwrap();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        T { shell: host.shell_token.clone(), host, _dir: dir }
    }
    async fn go(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        http(m, format!("{}{p}", self.host.url()), tok, body).await
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        self.go(m, p, &self.shell.clone(), body).await
    }
    /// Install `manifest` and approve all of its capabilities. Returns the install answer (an error stays an error).
    async fn install(&self, manifest: &Value) -> (u16, Value) {
        let id = manifest["id"].as_str().unwrap().to_string();
        let path = pkg(&self._dir.path().join("pkgs"), &id, manifest);
        let (st, r) = self.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } }))).await;
        if st != 200 || r["status"] != "review" {
            return (st, r);
        }
        let grants: Vec<String> = manifest["capabilities"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect();
        self.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": grants, "review": r["review"] }))).await
    }
    async fn token(&self, id: &str, surface: Option<&str>) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/apps/{id}/token"), Some(json!({ "instance": "i1", "surface": surface }))).await
    }
    async fn app_token(&self, id: &str, surface: Option<&str>) -> String {
        let (st, r) = self.token(id, surface).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
}

const APP: &str = "dev.test.sysmonish";

async fn with_app() -> T {
    let t = T::start().await;
    let (st, r) = t.install(&manifest(APP, json!(["cpu", "mem", "procs"]), default_surfaces())).await;
    assert_eq!(st, 200, "{r}");
    t
}

fn surface<'a>(list: &'a Value, id: &str) -> &'a Value {
    list.as_array().unwrap().iter().find(|a| a["appId"] == APP).unwrap()["surfaces"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap()
}

// ---------------------------------------------------------------- the picker

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_picker_lists_defaults_and_the_persons_switch_removes_a_surface_and_drops_its_data() {
    let t = with_app().await;
    let (st, list) = t.sh("GET", "/api/v1/surfaces", None).await;
    assert_eq!(st, 200, "{list}");
    assert_eq!(surface(&list, "status")["on"], true, "defaultOn is applied until the person chooses");
    assert_eq!(surface(&list, "status")["placement"], "sidebar-footer");
    assert_eq!(surface(&list, "page")["on"], false, "no defaultOn: off");
    assert_eq!(surface(&list, "page")["type"], "settings-page");
    assert_eq!(surface(&list, "page")["section"], "diagnostics");
    assert_eq!(surface(&list, "status")["placed"], true);

    // On: the shell can draw it. The answer is the validated StatusData.
    let (st, r) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/status/status"), None).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["data"], json!({ "text": "Mini is fine", "icon": "cpu", "progress": 0.25, "tint": "ok", "menu": [{ "id": "open", "label": "Open page", "view": "main" }] }));
    assert_eq!(r["cached"], false);
    let (_, again) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/status/status"), None).await;
    assert_eq!(again["cached"], true, "asked faster than half its refresh: the last answer, no second run");

    // Off: it is gone from the shell's point of view and refuses data. Its cache is dropped.
    let (st, r) = t.sh("PUT", &format!("/api/v1/apps/{APP}/surfaces/status"), Some(json!({ "on": false }))).await;
    assert_eq!((st, r["on"].clone()), (200, json!(false)), "{r}");
    let (st, r) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/status/status"), None).await;
    assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (409, Some("conflict"), Some("surface_off")), "{r}");
    let (_, list) = t.sh("GET", "/api/v1/surfaces", None).await;
    assert_eq!(surface(&list, "status")["on"], false);
    // A token for an off surface is not minted either: no token, no timer, no call.
    let (st, r) = t.token(APP, Some("status")).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("surface_off")), "{r}");

    // Back on: it looks afresh (the old answer was dropped), and the page can be switched on too.
    let (st, _) = t.sh("PUT", &format!("/api/v1/apps/{APP}/surfaces/status"), Some(json!({ "on": true, "placement": "sidebar-footer" }))).await;
    assert_eq!(st, 200);
    let (_, r) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/status/status"), None).await;
    assert_eq!(r["cached"], false);
    let (_, p) = t.sh("PUT", &format!("/api/v1/apps/{APP}/surfaces/page"), Some(json!({ "on": true }))).await;
    assert_eq!(p["on"], true);

    // The picker's own input is checked: a placement the surface does not offer, a non-boolean, an unknown surface, an app token.
    let (st, _) = t.sh("PUT", &format!("/api/v1/apps/{APP}/surfaces/status"), Some(json!({ "placement": "lock-screen" }))).await;
    assert_eq!(st, 400);
    let (st, _) = t.sh("PUT", &format!("/api/v1/apps/{APP}/surfaces/status"), Some(json!({ "on": "yes" }))).await;
    assert_eq!(st, 400);
    let (st, _) = t.sh("PUT", &format!("/api/v1/apps/{APP}/surfaces/nope"), Some(json!({ "on": true }))).await;
    assert_eq!(st, 404);
    let app = t.app_token(APP, None).await;
    let (st, _) = t.go("PUT", &format!("/api/v1/apps/{APP}/surfaces/status"), &app, Some(json!({ "on": false }))).await;
    assert_eq!(st, 403, "an app cannot switch its own surfaces: the person does");
    let (st, _) = t.go("GET", "/api/v1/surfaces", &app, None).await;
    assert_eq!(st, 403);

    // A disabled app has no surfaces on screen.
    let (st, _) = t.sh("POST", &format!("/api/v1/apps/{APP}/disable"), None).await;
    assert_eq!(st, 200);
    let (_, list) = t.sh("GET", "/api/v1/surfaces", None).await;
    assert!(list.as_array().unwrap().is_empty(), "{list}");
    let (st, _) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/status/status"), None).await;
    assert_eq!(st, 403);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn status_data_the_shell_cannot_draw_is_an_error_not_a_truncation() {
    let t = with_app().await;
    let (st, r) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/long/status"), None).await;
    assert_eq!(st, 400, "{r}");
    assert!(r["error"]["message"].as_str().unwrap().contains("text must be 1 to 24 characters"), "{r}");
    // A page is not a status surface.
    let (st, _) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/page/status"), None).await;
    assert_eq!(st, 400);
}

// ---------------------------------------------------------------- per-surface claims

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_status_token_gets_host_metrics_but_shell_sidebar_is_forbidden_though_the_app_has_it() {
    let t = with_app().await;
    let status = t.app_token(APP, Some("status")).await;
    let (st, r) = t.go("POST", "/api/v1/cap/host.metrics/snapshot", &status, Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");

    let (st, r) = t.go("POST", "/api/v1/cap/shell.sidebar/list", &status, Some(json!({}))).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["code"], "forbidden");
    assert_eq!(r["error"]["detail"]["reason"], "surface_not_declared");
    assert!(r["error"]["message"].as_str().unwrap().contains("status surface"), "{r}");

    // The same call with the app's own token is fine: the app has shell.sidebar, the surface does not.
    let app = t.app_token(APP, None).await;
    let (st, r) = t.go("POST", "/api/v1/cap/shell.sidebar/list", &app, Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");

    // host.metrics:manage is not listed by this surface, so the caches stay untouched even though the app declares nothing
    // against it; and an undeclared capability stays undeclared.
    let (st, r) = t.go("POST", "/api/v1/cap/host.metrics/clearCache", &status, Some(json!({ "category": "caches" }))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("surface_manage_not_declared")), "{r}");
    let (st, r) = t.go("POST", "/api/v1/cap/shell.sidebar/list", &status, Some(json!({}))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("surface_not_declared")), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_surface_token_reaches_only_capabilities_actions_and_events() {
    let t = with_app().await;
    let status = t.app_token(APP, Some("status")).await;
    for (m, p) in [("GET", "/api/v1/grants"), ("GET", "/api/v1/apps"), ("POST", &format!("/api/v1/apps/{APP}/token")[..]), ("PUT", &format!("/api/v1/apps/{APP}/settings")[..]), ("GET", "/api/v1/sidebar")] {
        let (st, r) = t.go(m, p, &status, Some(json!({}))).await;
        assert_eq!(st, 403, "{m} {p}: {r}");
    }
    let (st, _) = t.go("GET", "/api/v1/status", &status, None).await;
    assert_eq!(st, 200);
    let (st, _) = t.go("GET", &format!("/api/v1/apps/{APP}/settings"), &status, None).await;
    assert_eq!(st, 200, "its own settings may be read");
    // An unknown surface and a surface that is not the app's cannot be claimed.
    let (st, _) = t.token(APP, Some("nope")).await;
    assert_eq!(st, 404);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_worker_calls_of_a_status_action_and_of_an_invoked_action_are_narrowed_too() {
    let t = with_app().await;
    // The status action tries shell.sidebar: refused, with the reason, and nothing is kept.
    let (st, r) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/sneaky/status"), None).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["detail"]["reason"], "surface_not_declared", "{r}");
    // A surface with no `needs` at all cannot even read Mini's use: the status action of `long` listed nothing and still
    // answered, because it asked for nothing.
    let (st, _) = t.sh("POST", &format!("/api/v1/surfaces/{APP}/long/status"), None).await;
    assert_eq!(st, 400, "answered, but too long to draw (the claim did not stop it)");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_probe_action_invoked_with_a_surface_token_is_narrowed_and_with_the_app_token_is_not() {
    let t = with_app().await;
    let (st, _) = t.sh("PUT", &format!("/api/v1/apps/{APP}/surfaces/page"), Some(json!({ "on": true }))).await;
    assert_eq!(st, 200);
    let page = t.app_token(APP, Some("page")).await;
    let probe = |cap: &str, op: &str, args: Value| json!({ "action": "surf.probe.v1", "input": { "capability": cap, "op": op, "args": args } });

    // Listed by the page surface: works.
    let (st, r) = t.go("POST", "/api/v1/actions/invoke", &page, Some(probe("host.metrics", "snapshot", json!({})))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    // Not listed: the worker's own call is refused, and the action fails with the surface's reason.
    let (st, r) = t.go("POST", "/api/v1/actions/invoke", &page, Some(probe("shell.sidebar", "list", json!({})))).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["detail"]["reason"], "surface_not_declared", "{r}");
    // The same action with the app's own token is not narrowed.
    let app = t.app_token(APP, None).await;
    let (st, r) = t.go("POST", "/api/v1/actions/invoke", &app, Some(probe("shell.sidebar", "list", json!({})))).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    // Another app's action needs `actions.invoke` in the surface's needs.
    let (st, r) = t.go("POST", "/api/v1/actions/invoke", &page, Some(json!({ "action": "other.thing.v1", "input": {} }))).await;
    assert_eq!(st, 403, "{r}");
}

// ---------------------------------------------------------------- install checks

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_surface_cannot_need_more_than_the_app_has() {
    let t = T::start().await;
    // host.fs is not declared by the app.
    let mut m = manifest("dev.test.greedy", json!(["cpu"]), json!([{ "id": "s", "type": "status", "title": "S", "action": "surf.status.v1", "needs": ["host.fs"] }]));
    let (st, r) = t.install(&m).await;
    assert_eq!(st, 400, "{r}");
    assert_eq!(r["error"]["message"], "surface s needs host.fs, but the app does not declare it");
    // A field the app did not declare.
    m = manifest("dev.test.greedy", json!(["cpu"]), json!([{ "id": "s", "type": "status", "title": "S", "action": "surf.status.v1", "needs": ["system.read:cpu,procs"] }]));
    let (st, r) = t.install(&m).await;
    assert_eq!((st, r["error"]["message"].as_str()), (400, Some("surface s needs system.read field procs, but the app does not declare it")), "{r}");
    // A page whose view does not take the settings-page slot.
    m = manifest("dev.test.greedy", json!(["cpu"]), json!([{ "id": "p", "type": "settings-page", "title": "P", "view": "main" }]));
    let (st, r) = t.install(&m).await;
    assert_eq!((st, r["error"]["message"].as_str()), (400, Some("surface p: view main must list the settings-page slot")), "{r}");
    // And system.read without fields.
    m = manifest("dev.test.greedy", json!([]), json!([]));
    let (st, r) = t.install(&m).await;
    assert_eq!((st, r["error"]["message"].as_str()), (400, Some("system.read needs fields: a list from cpu, mem, disk, net, procs")), "{r}");
}

// ---------------------------------------------------------------- system.read

fn review_label(r: &Value) -> String {
    r["review"]["capabilities"].as_array().into_iter().flatten().find(|c| c["id"] == "system.read").map(|c| c["label"].as_str().unwrap_or_default().to_string()).unwrap_or_default()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn system_read_returns_finite_numbers_refuses_an_undeclared_field_and_sends_no_command_lines_unasked() {
    let t = T::start().await;
    // Install in two steps to see the review text.
    let m = manifest("dev.test.reader", json!(["cpu", "mem"]), json!([]));
    let path = pkg(&t._dir.path().join("pkgs"), "dev.test.reader", &m);
    let (st, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } }))).await;
    assert_eq!(st, 200, "{r}");
    let label = review_label(&r);
    assert_eq!(label, "See how busy the processor is, how much memory is in use on this computer (read only)");
    assert!(!label.contains("programs"), "no procs, no talk of other programs: {label}");
    let (st, r) = t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": ["system.read", "host.metrics", "shell.sidebar"] }))).await;
    assert_eq!(st, 200, "{r}");
    let tok = t.app_token("dev.test.reader", None).await;

    let (st, r) = t.go("POST", "/api/v1/cap/system.read/read", &tok, Some(json!({ "fields": ["cpu", "mem"] }))).await;
    assert_eq!(st, 200, "{r}");
    assert!(r["cpu"]["percent"].as_f64().unwrap().is_finite());
    assert!(r["mem"]["totalBytes"].as_u64().unwrap() > 0);
    assert!(r.get("procs").is_none() && r.get("disk").is_none());

    // Undeclared field: forbidden, with the field named. An unknown field is invalid. No fields is invalid.
    let (st, r) = t.go("POST", "/api/v1/cap/system.read/read", &tok, Some(json!({ "fields": ["cpu", "procs"] }))).await;
    assert_eq!((st, r["error"]["code"].as_str(), r["error"]["detail"]["field"].as_str()), (403, Some("forbidden"), Some("procs")), "{r}");
    let (st, _) = t.go("POST", "/api/v1/cap/system.read/read", &tok, Some(json!({ "fields": ["gpu"] }))).await;
    assert_eq!(st, 400);
    let (st, _) = t.go("POST", "/api/v1/cap/system.read/read", &tok, Some(json!({}))).await;
    assert_eq!(st, 400);
    let (st, _) = t.go("POST", "/api/v1/cap/system.read/write", &tok, Some(json!({ "fields": ["cpu"] }))).await;
    assert_eq!(st, 404, "read only: there is no other op");
    // The shell is not an app.
    let (st, _) = t.go("POST", "/api/v1/cap/system.read/read", &t.shell.clone(), Some(json!({ "fields": ["cpu"] }))).await;
    assert_eq!(st, 403);

    // An app that declared procs: names yes, command lines only when asked.
    let m = manifest("dev.test.procs", json!(["procs"]), json!([]));
    let path = pkg(&t._dir.path().join("pkgs"), "dev.test.procs", &m);
    let (_, r) = t.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } }))).await;
    let label = review_label(&r);
    assert!(label.contains("programs that are running") && label.contains("other than Mini"), "{label} / {r}");
    t.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": ["system.read", "host.metrics", "shell.sidebar"] }))).await;
    let tok = t.app_token("dev.test.procs", None).await;
    let (st, r) = t.go("POST", "/api/v1/cap/system.read/read", &tok, Some(json!({ "fields": ["procs"], "top": 5 }))).await;
    assert_eq!(st, 200, "{r}");
    let rows = r["procs"].as_array().unwrap();
    assert!(!rows.is_empty() && rows.iter().all(|p| p.get("cmd").is_none() && p["pid"].is_u64()), "{r}");
    let (_, r) = t.go("POST", "/api/v1/cap/system.read/read", &tok, Some(json!({ "fields": ["procs"], "top": 5, "cmd": true }))).await;
    assert!(r["procs"].as_array().unwrap().iter().all(|p| p["cmd"].is_string()), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_surface_that_lists_only_cpu_and_mem_cannot_read_procs_though_the_app_may() {
    let t = with_app().await; // the app declares cpu, mem, procs; the status surface lists system.read:cpu,mem
    let status = t.app_token(APP, Some("status")).await;
    let (st, r) = t.go("POST", "/api/v1/cap/system.read/read", &status, Some(json!({ "fields": ["cpu", "mem"] }))).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.go("POST", "/api/v1/cap/system.read/read", &status, Some(json!({ "fields": ["procs"] }))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("surface_field_not_declared")), "{r}");
    let app = t.app_token(APP, None).await;
    let (st, r) = t.go("POST", "/api/v1/cap/system.read/read", &app, Some(json!({ "fields": ["procs"] }))).await;
    assert_eq!(st, 200, "{r}");
}

/// `host.metrics` (Mini's own use) and `system.read` (the whole computer) are different capabilities with different reviews:
/// an app that has one has not the other.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn host_metrics_and_system_read_are_separate_grants() {
    let t = T::start().await;
    let mut m = manifest("dev.test.onlymetrics", json!(["cpu"]), json!([]));
    m["capabilities"] = json!([{ "id": "host.metrics", "reason": "x" }]);
    let (st, r) = t.install(&m).await;
    assert_eq!(st, 200, "{r}");
    let tok = t.app_token("dev.test.onlymetrics", None).await;
    let (st, r) = t.go("POST", "/api/v1/cap/system.read/read", &tok, Some(json!({ "fields": ["cpu"] }))).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_declared")), "{r}");
    let (st, _) = t.go("POST", "/api/v1/cap/host.metrics/snapshot", &tok, Some(json!({}))).await;
    assert_eq!(st, 200);
}
