//! `storage.person` (personscope.rs): the person-wide store the Agent's memory uses (F5, MEM6) on a real host.
//! It follows the person across workspaces, belongs to one app, needs a declaration, dies with the app's data, and its
//! `contexts` op lists workspaces and projects without folder paths. At the end: what of it Mini's Agent may read through
//! `people.lookup.v1` (personscope.rs `lend`), with the bundled Agent and People and People's real worker. Made-up people.

use mini_contract::{Actor, BoxFuture, CapOutput, Context, HostEnv, InstalledApp, InvokeRequest, InvokeResponse, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct NoWorker;
impl WorkerExecutor for NoWorker {
    fn run(&self, _a: InstalledApp, _x: String, _i: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({})) })
    }
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
            "DELETE" => a.delete(&url).header("Authorization", &token).call().unwrap(),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

impl T {
    async fn start() -> T {
        T::with(Arc::new(NoWorker)).await
    }
    async fn with(worker: Arc<dyn WorkerExecutor>) -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).capabilities(mini_host::default_capabilities()).ui_dir(None).worker(worker).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        T { dir, host, shell }
    }
    async fn go(&self, m: &str, p: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), tok, body).await
    }
    async fn install(&self, id: &str, caps: &[&str]) {
        let capabilities: Vec<Value> = caps.iter().map(|c| json!({ "id": c, "reason": "test" })).collect();
        let manifest = json!({
            "schema": "mini.app/v1", "id": id, "name": id, "version": "1.0.0",
            "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"},
            "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "actions": [], "capabilities": capabilities
        });
        let pkg = pkg(&self.dir.path().join("pkgs"), id, &manifest);
        let (st, r) = self.go("POST", "/api/v1/apps/install", &self.shell, Some(json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.go("POST", "/api/v1/apps/install/confirm", &self.shell, Some(json!({ "reviewId": r["review"]["id"], "grants": caps }))).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    async fn token(&self, id: &str) -> String {
        let (st, r) = self.go("POST", &format!("/api/v1/apps/{id}/token"), &self.shell, Some(json!({ "instance": "i1" }))).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
    async fn person(&self, tok: &str, op: &str, body: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/storage.person/{op}"), tok, Some(body)).await
    }
    async fn kv(&self, tok: &str, op: &str, body: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/storage.kv/{op}"), tok, Some(body)).await
    }
    async fn new_workspace(&self, name: &str) -> String {
        let (st, r) = self.go("POST", "/api/v1/local/workspaces", &self.shell, Some(json!({ "name": name }))).await;
        assert_eq!(st, 200, "{r}");
        r["id"].as_str().unwrap().to_string()
    }
    async fn switch(&self, ws: &str) {
        let (st, r) = self.go("PUT", "/api/v1/contexts/active", &self.shell, Some(json!({ "workspace": ws }))).await;
        assert_eq!(st, 200, "{r}");
    }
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

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_store_follows_the_person_across_workspaces_but_storage_kv_does_not() {
    let t = T::start().await;
    t.install("dev.test.mem", &["storage.kv", "storage.person"]).await;
    let tok = t.token("dev.test.mem").await;
    let w2 = t.new_workspace("Second").await;

    let (st, r) = t.person(&tok, "set", json!({ "key": "mem/a", "value": { "text": "prefers short answers" } })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.kv(&tok, "set", json!({ "key": "mem/a", "value": "workspace one only" })).await;
    assert_eq!(st, 200, "{r}");

    t.switch(&w2).await;
    let (_, old_view) = t.kv(&tok, "get", json!({ "key": "mem/a" })).await;
    assert_eq!(old_view["value"], "workspace one only");
    let tok = t.token("dev.test.mem").await;
    let (st, r) = t.person(&tok, "get", json!({ "key": "mem/a" })).await;
    assert_eq!((st, &r["value"]["text"]), (200, &json!("prefers short answers")), "{r}");
    let (_, r) = t.kv(&tok, "get", json!({ "key": "mem/a" })).await;
    assert!(r["value"].is_null(), "storage.kv stays per workspace: {r}");

    // list and delete work from the other workspace too
    t.person(&tok, "set", json!({ "key": "mem/b", "value": 1 })).await;
    let (_, r) = t.person(&tok, "list", json!({ "prefix": "mem/" })).await;
    assert_eq!(r["keys"], json!(["mem/a", "mem/b"]));
    assert_eq!(t.person(&tok, "delete", json!({ "key": "mem/a" })).await.0, 200);
    let (_, r) = t.person(&tok, "list", json!({})).await;
    assert_eq!(r["keys"], json!(["mem/b"]));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn it_needs_a_declaration_and_belongs_to_one_app() {
    let t = T::start().await;
    t.install("dev.test.mem", &["storage.kv", "storage.person"]).await;
    t.install("dev.test.other", &["storage.kv", "storage.person"]).await;
    t.install("dev.test.plain", &["storage.kv"]).await;

    // an app that did not declare it is refused
    let plain = t.token("dev.test.plain").await;
    let (st, r) = t.person(&plain, "get", json!({ "key": "k" })).await;
    assert_eq!(st, 403, "{r}");

    // two apps with the capability do not see each other's data
    let (a, b) = (t.token("dev.test.mem").await, t.token("dev.test.other").await);
    t.person(&a, "set", json!({ "key": "k", "value": "mine" })).await;
    let (_, r) = t.person(&b, "get", json!({ "key": "k" })).await;
    assert!(r["value"].is_null(), "{r}");
    t.person(&b, "set", json!({ "key": "k", "value": "theirs" })).await;
    let (_, r) = t.person(&a, "get", json!({ "key": "k" })).await;
    assert_eq!(r["value"], "mine");
    let (st, r) = t.person(&a, "getMany", json!({ "keys": ["k", "gone"] })).await;
    assert_eq!((st, &r), (200, &json!({ "values": { "k": "mine" } })));
    let (_, r) = t.person(&b, "getMany", json!({ "keys": ["k"] })).await;
    assert_eq!(r["values"]["k"], "theirs");
    assert_eq!(t.person(&plain, "getMany", json!({ "keys": ["k"] })).await.0, 403);
    let (st, _) = t.person(&t.shell, "getMany", json!({ "keys": ["k"] })).await;
    assert!(st == 400 || st == 403, "{st}");

    // the shell token (the person's own UI) has no app to name, so it cannot read an app's store through the cap route
    let (st, _) = t.person(&t.shell, "get", json!({ "key": "k" })).await;
    assert!(st == 400 || st == 403, "{st}");
    // bad input
    assert_eq!(t.person(&a, "get", json!({})).await.0, 400);
    assert_eq!(t.person(&a, "set", json!({ "key": "x".repeat(600), "value": 1 })).await.0, 400);
    assert_eq!(t.person(&a, "set", json!({ "key": "big", "value": "x".repeat(1_100_000) })).await.0, 400);
    assert_eq!(t.person(&a, "nope", json!({})).await.0, 404);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn uninstalling_with_data_removes_the_person_store() {
    let t = T::start().await;
    t.install("dev.test.mem", &["storage.kv", "storage.person"]).await;
    let tok = t.token("dev.test.mem").await;
    t.person(&tok, "set", json!({ "key": "k", "value": "x" })).await;
    let (st, r) = t.go("GET", "/api/v1/apps/dev.test.mem", &t.shell, None).await;
    assert_eq!(st, 200, "{r}");
    assert!(r["storage"]["keys"].as_u64().unwrap_or(0) >= 1, "the per-app storage figure counts it: {r}");
    let (st, r) = t.go("DELETE", "/api/v1/apps/dev.test.mem?purge=1", &t.shell, None).await;
    assert_eq!(st, 200, "{r}");
    t.install("dev.test.mem", &["storage.kv", "storage.person"]).await;
    let tok = t.token("dev.test.mem").await;
    let (_, r) = t.person(&tok, "get", json!({ "key": "k" })).await;
    assert!(r["value"].is_null(), "purged with the app: {r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn contexts_lists_workspaces_by_id_and_name_without_folders() {
    let t = T::start().await;
    t.install("dev.test.mem", &["storage.person"]).await;
    let tok = t.token("dev.test.mem").await;
    let folder = t.dir.path().join("secret-folder");
    std::fs::create_dir_all(&folder).unwrap();
    let (st, r) = t.go("POST", "/api/v1/local/workspaces", &t.shell, Some(json!({ "name": "Work", "folder": folder }))).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.person(&tok, "contexts", json!({})).await;
    assert_eq!(st, 200, "{r}");
    let names: Vec<&str> = r["workspaces"].as_array().unwrap().iter().map(|w| w["name"].as_str().unwrap()).collect();
    assert!(names.contains(&"Work"), "{r}");
    assert!(r["workspaces"].as_array().unwrap().iter().all(|w| w["kind"] == "local" && w["projects"].as_array().unwrap().is_empty()));
    assert!(r["active"]["workspace"].as_str().is_some());
    assert!(!r.to_string().contains("secret-folder"), "no folder paths leave the host: {r}");
}

// ---------------------------------------------------------------- the Agent looks someone up in People

const AGENT: &str = "dev.mini.agent";
const PEOPLE: &str = "dev.mini.people";
const LOOKUP: &str = "people.lookup.v1";
const KEEP_IN_TOUCH: &str = "dev.mini.keepintouch";
/// Passes a call on, as a recipe or any other app would.
const RELAY: &str = "dev.test.relay";
const PHONE: &str = "+46 70 123 45 67";

type Kept = Arc<Mutex<Option<(Arc<dyn HostEnv>, Actor, Context)>>>;
/// Each run of People's worker for an agent: the action, and what of the store the host lent it.
type Lent = Vec<(String, Vec<String>)>;

/// The runtime `mini` runs workers in. Before People's own code runs, it asks the host for each part of People's store as that
/// code could, and writes down what it was given: so a refusal seen here is the host's, whatever People's worker checks itself.
/// The Agent's worker and the relay's pass the lookup on, both ways a worker can.
#[derive(Default)]
struct Watched {
    real: mini_runtime::QuickJsExecutor,
    lent: Arc<Mutex<Lent>>,
    kept: Kept,
}

async fn may(env: &Arc<dyn HostEnv>, actor: &Actor, ctx: &Context, cap: &str, op: &str) -> bool {
    let args = json!({ "key": "probe", "keys": ["probe"], "prefix": "p/", "value": 1, "aboutMe": true });
    match env.cap(actor.clone(), PEOPLE.into(), ctx.clone(), cap.into(), op.into(), args).await {
        Ok(CapOutput::Json(_)) => true,
        Ok(CapOutput::Stream(_)) => panic!("a stream"),
        Err(e) => {
            assert_eq!(e.code, mini_contract::ErrorCode::Forbidden, "{op}: {e:?}");
            false
        }
    }
}

impl WorkerExecutor for Watched {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, ctx: Context, task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        if app.id == KEEP_IN_TOUCH {
            return self.real.run(app, action, input, actor, ctx, task, env);
        }
        if app.id != PEOPLE {
            return Box::pin(async move {
                let input = json!({ "name": "Asha Rao", "fields": ["phone"], "unattended": false });
                let req = InvokeRequest { action: LOOKUP.into(), input: input.clone(), context: Some(ctx.clone()), task, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
                let one = env.invoke(actor.clone(), req).await;
                let two = env.cap(actor, app.id, ctx, "actions.invoke".into(), "invoke".into(), json!({ "action": LOOKUP, "input": input })).await;
                Ok(json!({
                    "invoke": match one { Ok(InvokeResponse::Ok { output, .. }) => output, other => json!(format!("{:?}", other.map(|_| "not ok"))) },
                    "cap": match two { Ok(CapOutput::Json(v)) => v, other => json!(format!("{:?}", other.map(|_| "a stream"))) },
                }))
            });
        }
        let real = self.real.run(app, action.clone(), input, actor.clone(), ctx.clone(), task, env.clone());
        let (lent, kept) = (self.lent.clone(), self.kept.clone());
        Box::pin(async move {
            if matches!(actor, Actor::Agent { .. } | Actor::External { .. }) {
                let mut got = Vec::new();
                for op in ["get", "getMany", "list", "set", "delete", "contexts"] {
                    if may(&env, &actor, &ctx, "storage.person", op).await {
                        got.push(op.to_string());
                    }
                }
                lent.lock().unwrap().push((action, got));
                *kept.lock().unwrap() = Some((env, actor, ctx));
            }
            real.await
        })
    }
}

struct Lookups {
    t: T,
    lent: Arc<Mutex<Lent>>,
    kept: Kept,
    agent: String,
    people: String,
}

impl Lookups {
    async fn start() -> Lookups {
        let watched = Watched::default();
        let (lent, kept) = (watched.lent.clone(), watched.kept.clone());
        let t = T::with(Arc::new(watched)).await;
        for id in [PEOPLE, AGENT] {
            t.install_bundled(id).await;
        }
        let (agent, people) = (t.token(AGENT).await, t.token(PEOPLE).await);
        let l = Lookups { t, lent, kept, agent, people };
        let card = json!({ "name": "Asha Rao", "emails": [], "phones": [{ "value": PHONE, "label": "work" }], "links": [], "addresses": [], "tags": [], "dates": [] });
        let (st, r) = l.invoke(&l.people, "people.save.v1", json!({ "contact": card }), None).await;
        assert_eq!(st, 200, "{r}");
        l
    }
    async fn invoke(&self, token: &str, action: &str, input: Value, task: Option<&str>) -> (u16, Value) {
        self.t.go("POST", "/api/v1/actions/invoke", token, Some(json!({ "action": action, "input": input, "task": task }))).await
    }
    /// What the host lent to each run of People's worker for an agent since the last time this was asked.
    fn lent(&self) -> Lent {
        std::mem::take(&mut *self.lent.lock().unwrap())
    }
    /// People's worker ran for `action`, and the host lent it nothing.
    fn kept_shut(&self, times: usize, action: &str, why: &str) {
        assert_eq!(self.lent(), vec![(action.to_string(), vec![]); times], "{why}");
    }
}

impl T {
    /// The package that comes with Mini: from a file its identical bytes count as Mini's own.
    async fn install_bundled(&self, id: &str) {
        let bytes = mini_host::apps::local_package_bytes(id).unwrap();
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let manifest: Value = serde_json::from_reader(zip.by_name("manifest.json").unwrap()).unwrap();
        let caps: Vec<&str> = manifest["capabilities"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
        let path = self.dir.path().join(format!("{id}.minipkg"));
        std::fs::write(&path, &bytes).unwrap();
        let (st, r) = self.go("POST", "/api/v1/apps/install", &self.shell, Some(json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.go("POST", "/api/v1/apps/install/confirm", &self.shell, Some(json!({ "reviewId": r["review"]["id"], "grants": caps }))).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    /// An app that may call other apps' actions as an agent, with one action of its own (`<last part of its id>.go.v1`).
    async fn install_agent_app(&self, id: &str) {
        let action = format!("{}.go.v1", id.rsplit('.').next().unwrap());
        let manifest = json!({
            "schema": "mini.app/v1", "id": id, "name": id, "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "actions": [{ "id": action, "title": "Go", "description": "Goes", "input": {"type": "object", "properties": {}}, "output": {"type": "object"}, "sideEffect": "none", "handler": "worker" }],
            "capabilities": [{ "id": "actions.invoke", "as": "agent", "reason": "test" }]
        });
        let path = pkg(&self.dir.path().join("pkgs"), id, &manifest);
        let (st, r) = self.go("POST", "/api/v1/apps/install", &self.shell, Some(json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.go("POST", "/api/v1/apps/install/confirm", &self.shell, Some(json!({ "reviewId": r["review"]["id"], "grants": ["actions.invoke"] }))).await;
            assert_eq!(st, 200, "{r}");
        }
    }
}

fn asked() -> Value {
    json!({ "name": "Asha Rao", "fields": ["phone"], "unattended": false })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_agent_looks_someone_up_when_the_person_asks_and_no_record_keeps_what_it_found() {
    let l = Lookups::start().await;
    let (st, r) = l.invoke(&l.agent, LOOKUP, asked(), Some("run_1")).await;
    assert_eq!((st, &r["output"]["found"], &r["output"]["phone"][0]["value"]), (200, &json!("one"), &json!(PHONE)), "{r}");
    // Reading is all that was lent: no write, and not the list of workspaces.
    assert_eq!(l.lent(), vec![(LOOKUP.to_string(), vec!["get".to_string(), "getMany".into(), "list".into()])]);

    // It was lent to that call alone: a worker that kept its way to the host has nothing now.
    let (env, actor, ctx) = l.kept.lock().unwrap().take().unwrap();
    assert_eq!(actor, Actor::Agent { app_id: AGENT.into(), run_id: "run_1".into() });
    for op in ["get", "getMany", "list"] {
        assert!(!may(&env, &actor, &ctx, "storage.person", op).await, "{op} after the lookup");
    }

    // Once the person turned it off in People, People says so.
    assert_eq!(l.invoke(&l.people, "people.agent.set.v1", json!({ "on": false }), None).await.0, 200);
    let (st, r) = l.invoke(&l.agent, LOOKUP, asked(), Some("run_1")).await;
    assert!(st == 403 && r.to_string().contains("turned off"), "{st} {r}");

    // Activity says that the Agent looked, and who asked for it, never whom it was about or what the card says.
    let (st, rows) = l.t.go("GET", "/api/v1/activity?limit=200", &l.t.shell, None).await;
    assert_eq!(st, 200, "{rows}");
    let said = rows.to_string();
    assert!(said.contains(LOOKUP) && said.contains("storage.person.getMany") && said.contains("run_1"), "{said}");
    assert!(!said.contains("Asha") && !said.contains("123 45"), "{said}");
    let (_, requests) = l.t.go("GET", "/api/v1/requests", &l.t.shell, None).await;
    assert!(!requests.to_string().contains("Asha"), "{requests}");
}

/// A lookup can ask Keep in touch about the same person. People's worker passes that on as the Agent's own run, with what the host
/// lent it still lent to it alone, and only for reading; without that app the card is answered all the same.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_lookup_brings_what_keep_in_touch_has_on_the_same_person_and_never_two_as_one() {
    let l = Lookups::start().await;
    let ask = json!({ "name": "Asha Rao", "fields": ["phone", "keepintouch"], "unattended": false });
    let (st, r) = l.invoke(&l.agent, LOOKUP, ask.clone(), Some("run_1")).await;
    assert_eq!((st, &r["output"]["phone"][0]["value"], &r["output"]["unread"]), (200, &json!(PHONE), &json!(["Keep in touch is not installed."])), "{r}");

    l.t.install_bundled(KEEP_IN_TOUCH).await;
    let own = l.t.token(KEEP_IN_TOUCH).await;
    let (st, r) = l.invoke(&own, "keepintouch.person.add.v1", json!({ "name": "asha rao" }), None).await;
    assert_eq!(st, 200, "{r}");
    let there = r["output"]["person"]["id"].clone();
    for (action, input) in [("keepintouch.gift.add.v1", json!({ "id": there, "idea": "A kite" })), ("keepintouch.promise.add.v1", json!({ "id": there, "text": "Send the photos", "by": "tomorrow" }))] {
        let (st, r) = l.invoke(&own, action, input, None).await;
        assert_eq!(st, 200, "{r}");
    }
    l.lent();
    let (st, r) = l.invoke(&l.agent, LOOKUP, ask.clone(), Some("run_1")).await;
    let (out, touch) = (&r["output"], &r["output"]["keepintouch"]);
    assert_eq!((st, &out["phone"][0]["value"], &touch["gifts"], &touch["promises"][0]["text"]), (200, &json!(PHONE), &json!(["A kite"]), &json!("Send the photos")), "{r}");
    assert_eq!(l.lent(), vec![(LOOKUP.to_string(), vec!["get".to_string(), "getMany".into(), "list".into()])], "one run of People's worker, lent what a lookup is lent");

    // A second Asha Rao in Keep in touch: whose gift idea it is can no longer be told, so it is not given.
    let (st, r) = l.invoke(&own, "keepintouch.person.add.v1", json!({ "name": "Asha Rao", "sameName": true }), None).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = l.invoke(&l.agent, LOOKUP, ask, Some("run_1")).await;
    assert_eq!((st, &r["output"]["keepintouch"], &r["output"]["maybe"]), (200, &Value::Null, &json!(["Asha Rao"])), "{r}");
    assert!(!r.to_string().contains("kite"), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn every_other_way_to_peoples_store_stays_shut() {
    let l = Lookups::start().await;
    let refused = |(st, r): (u16, Value), why: &str| {
        assert_eq!(st, 403, "{why}: {r}");
        assert!(!r.to_string().contains("123 45"), "{why}: {r}");
    };

    // Nobody there, or nobody who says so.
    for unattended in [Some(true), None] {
        let mut input = asked();
        input.as_object_mut().unwrap().remove("unattended");
        if let Some(u) = unattended {
            input["unattended"] = json!(u);
        }
        refused(l.invoke(&l.agent, LOOKUP, input, Some("run_1")).await, "unattended");
        l.kept_shut(1, LOOKUP, "unattended");
    }

    // Another action of People, by the same run in the same window.
    for action in ["people.list.v1", "people.agent.v1"] {
        refused(l.invoke(&l.agent, action, json!({}), Some("run_1")).await, action);
        l.kept_shut(1, action, action);
    }
    // One that writes.
    let write = l.invoke(&l.agent, "people.agent.set.v1", json!({ "on": true }), Some("run_1")).await;
    assert_ne!(write.0, 200, "{write:?}");
    assert!(l.lent().iter().all(|(_, got)| got.is_empty()));

    // Another agent app, asking just as the Agent does.
    l.t.install_agent_app("dev.test.helper").await;
    let helper = l.t.token("dev.test.helper").await;
    refused(l.invoke(&helper, LOOKUP, asked(), Some("run_1")).await, "another agent app");
    l.kept_shut(1, LOOKUP, "another agent app");

    // Something in between, with the Agent's run behind it and `unattended: false` written by whoever passes the call on:
    // another app's worker, and the Agent's own. People cannot tell these from the Agent's window; the host can.
    l.t.install_agent_app(RELAY).await;
    for through in ["relay.go.v1", "agent.bots.list.v1"] {
        let (st, r) = l.invoke(&l.agent, through, json!({}), Some("run_1")).await;
        assert_eq!(st, 200, "{through}: {r}");
        assert!(!r.to_string().contains("123 45"), "{through}: {r}");
        l.kept_shut(2, LOOKUP, through);
    }

    // The same call through the capability route is not the window's own call either.
    let body = json!({ "action": LOOKUP, "input": asked(), "task": "run_1" });
    let (_, r) = l.t.go("POST", "/api/v1/cap/actions.invoke/invoke", &l.agent, Some(body)).await;
    assert!(!r.to_string().contains("123 45"), "{r}");
    l.kept_shut(1, LOOKUP, "the capability route");

    // An outside agent.
    let (st, r) = l.t.go("POST", "/api/v1/agents", &l.t.shell, Some(json!({ "name": "Guest", "kind": "mcp" }))).await;
    assert_eq!(st, 200, "{r}");
    let guest = r["token"].as_str().unwrap().to_string();
    let (st, r) = l.invoke(&guest, LOOKUP, asked(), Some("run_1")).await;
    assert!(st != 200 && !r.to_string().contains("123 45"), "{st} {r}");
    assert!(l.lent().iter().all(|(_, got)| got.is_empty()), "an outside agent");

    // The Agent has no way to the store but the lookup: its own person-wide storage is its own.
    let (_, r) = l.t.person(&l.agent, "list", json!({})).await;
    assert!(!r.to_string().contains("p/"), "{r}");
}
