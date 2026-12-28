//! What one app made in Builder may do in another (made_access.rs), end to end with two made-up apps on a real host: what the person is
//! asked, that their choice holds for whatever the app sends, and what is said when the other app is gone, off, renamed or changed.

use futures_util::StreamExt;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::sync::Arc;
use std::time::Duration;

const CRM: &str = "local.crm";
const JOBS: &str = "local.jobs";
const LIST: &str = "local.crm.clients.list.v1";
const ADD: &str = "local.crm.clients.add.v1";
const REMOVE: &str = "local.crm.clients.remove.v1";
const TEAM: &str = "local.crm.clients.change-shared.v1";
const NOTES: &str = "local.crm.notes.list.v1";

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

async fn http(method: &str, url: String, token: String, body: Value) -> (u16, Value) {
    let method = method.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            "DELETE" => a.delete(&url).header("Authorization", &auth).call().unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(serde_json::to_vec(&body).unwrap()).unwrap(),
        };
        let st = r.status().as_u16();
        (st, serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or(Value::Null))
    })
    .await
    .unwrap()
}

fn why(r: &Value) -> &str {
    r["error"]["detail"]["reason"].as_str().or(r["error"]["code"].as_str()).unwrap_or("")
}
fn says(r: &Value) -> &str {
    r["error"]["message"].as_str().unwrap_or("")
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).capability(Arc::new(mini_caps::kv::KvCap)).worker(Arc::new(mini_runtime::QuickJsExecutor::default())).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        let t = T { dir, host, shell };
        t.crm("1.0.0", "Client book", &["list", "add", "remove", "change-shared"]).await;
        t.jobs(&[LIST, ADD, REMOVE, TEAM]).await;
        t
    }
    async fn go(&self, m: &str, p: &str, token: &str, body: Value) -> (u16, Value) {
        http(m, format!("{}{p}", self.host.url()), token.into(), body).await
    }
    async fn install(&self, mut m: Value, worker: String) {
        let (id, caps) = (m["id"].as_str().unwrap().to_string(), m["capabilities"].clone());
        let base = json!({ "schema": "mini.app/v1", "publisher": { "id": "test", "name": "Test" }, "entry": { "ui": "ui/index.html", "worker": "worker/index.js" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }] });
        for (k, v) in base.as_object().unwrap() {
            m[k] = v.clone();
        }
        let mut out = std::io::Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(&mut out);
        for (p, c) in [("manifest.json", m.to_string()), ("ui/index.html", "<p>x</p>".into()), ("worker/index.js", worker)] {
            zip.start_file(p, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(c.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        let path = self.dir.path().join(format!("{id}.minipkg"));
        std::fs::write(&path, out.get_ref()).unwrap();
        let (st, r) = self.go("POST", "/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } })).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let grants: Vec<Value> = caps.as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
            let (st, r) = self.go("POST", "/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    /// The app that keeps clients, as Builder writes one: its actions by table, and its clients offered to other apps.
    async fn crm(&self, version: &str, name: &str, verbs: &[&str]) {
        let table = |t: &str, one: &str, many: &str, verb: &str| {
            let effect = match verb { "list" => "none", "remove" => "destructive", "change-shared" => "external", _ => "local" };
            let title = match verb { "list" => format!("List {many}"), "remove" => format!("Remove a {one}"), "change-shared" => format!("Change a shared {one}"), _ => format!("Add a {one}") };
            json!({ "id": format!("local.crm.{t}.{verb}.v1"), "title": title, "handler": "worker", "sideEffect": effect, "input": { "type": "object" },
                "output": { "type": "object", "x-record": { "table": t, "one": one, "many": many } } })
        };
        let mut actions: Vec<Value> = verbs.iter().map(|v| table("clients", "client", "clients", v)).collect();
        actions.push(table("notes", "note", "notes", "list"));
        let mut m = json!({ "id": CRM, "name": name, "version": version, "actions": actions, "capabilities": [{ "id": "storage.kv", "reason": "test" }] });
        if !verbs.is_empty() {
            m["sharedData"] = json!([{ "id": "clients", "title": "Clients", "description": "Who we work for.", "fields": [{ "id": "name", "name": "Name", "kind": "text" }], "record": { "kind": "customer", "one": "client", "name": "name" } }]);
        }
        let mut body: String = m["actions"].as_array().unwrap().iter().map(|a| format!("{}(i, c) {{ if (i.no) throw new Error(\"You can look at these records but not change them.\"); return {{ did: true }}; }},\n async ", a["id"])).collect();
        body.push_str(r#""shared.data.host.v1"() { return { rows: [{ _id: "c1", name: "Ada" }] }; }"#);
        self.install(m, format!("export default {{ async {body} }};")).await;
    }
    async fn jobs(&self, actions: &[&str]) {
        let m = json!({ "id": JOBS, "name": "Job sheet", "version": "1.0.0", "capabilities": [{ "id": "actions.invoke", "reason": "test", "actions": actions }, { "id": "shared.data", "reason": "test", "kinds": ["customer"] }],
            "actions": [{ "id": "local.jobs.go.v1", "title": "Go", "handler": "worker", "sideEffect": "none", "input": { "type": "object", "additionalProperties": true }, "output": { "type": "object" }, "agents": { "expose": true } }] });
        let worker = r#"export default { async "local.jobs.go.v1"(input, ctx) { try { return { ok: await ctx.invoke(input.action, {}) }; } catch (e) { return { no: e.message, detail: e.detail ?? null }; } } };"#;
        self.install(m, worker.into()).await;
    }
    async fn token(&self) -> String {
        let (st, r) = self.go("POST", &format!("/api/v1/apps/{JOBS}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().into()
    }
    /// The page of Job sheet calls an action.
    async fn call(&self, action: &str) -> (u16, Value) {
        self.go("POST", "/api/v1/actions/invoke", &self.token().await, json!({ "action": action, "input": {}, "waitMs": 0 })).await
    }
    async fn read(&self) -> (u16, Value) {
        self.go("POST", "/api/v1/cap/shared.data/read", &self.token().await, json!({ "app": CRM, "set": "clients" })).await
    }
    /// The records of customers it can find, with the ones it read before.
    async fn find(&self) -> Value {
        self.go("POST", "/api/v1/cap/shared.data/find", &self.token().await, json!({ "known": [{ "app": CRM, "set": "clients" }, { "app": "local.never", "set": "x" }] })).await.1
    }
    /// Make a call, answer the question that comes, and give the question and what came of the call.
    async fn answered(&self, path: &str, body: Value, decision: &str) -> (Value, (u16, Value)) {
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={}", self.host.addr, self.shell)).await.unwrap();
        assert!(ws.next().await.unwrap().unwrap().to_string().contains("hello"));
        let call = tokio::spawn(http("POST", format!("{}{path}", self.host.url()), self.token().await, body));
        let until = tokio::time::Instant::now() + Duration::from_secs(20);
        let ev = loop {
            let m = tokio::time::timeout_at(until, ws.next()).await.expect("nobody was asked").unwrap().unwrap();
            let v: Value = serde_json::from_str(&m.to_string()).unwrap_or(Value::Null);
            if v["type"] == "request.created" {
                break v;
            }
        };
        let (st, r) = self.go("POST", &format!("/api/v1/requests/{}/decide", ev["request"]["id"].as_str().unwrap()), &self.shell, json!({ "decision": decision })).await;
        assert_eq!(st, 200, "{r}");
        (ev["request"].clone(), call.await.unwrap())
    }
    async fn ask(&self, action: &str, decision: &str) -> (Value, (u16, Value)) {
        self.answered("/api/v1/actions/invoke", json!({ "action": action, "input": {} }), decision).await
    }
    async fn asked(&self) -> usize {
        self.go("GET", "/api/v1/requests", &self.shell, Value::Null).await.1.as_array().map_or(0, |a| a.iter().filter(|r| r["status"] == "pending").count())
    }
    async fn choose(&self, kind: &str, can: &str) -> (u16, Value) {
        self.go("POST", "/api/v1/app-access", &self.shell, json!({ "app": JOBS, "other": CRM, "kind": kind, "can": can })).await
    }
    /// The only pair there is, as the person's page has it.
    async fn page(&self) -> Value {
        let (st, r) = self.go("GET", &format!("/api/v1/app-access?app={JOBS}"), &self.shell, Value::Null).await;
        assert_eq!((st, r["pairs"].as_array().map(Vec::len)), (200, Some(1)), "{r}");
        r["pairs"][0].clone()
    }
    fn agent_run(&self) -> String {
        use sha2::{Digest, Sha256};
        let hash = |token: &str| hex::encode(Sha256::digest(token.as_bytes()));
        let store = mini_store::Store::open(&self.dir.path().join("profile").join("mini.db")).unwrap();
        let token = mini_contract::new_id("fixture");
        let mut row = store.token_lookup(&hash(&self.shell)).unwrap().unwrap();
        (row.hash, row.kind, row.app_id, row.meta) = (hash(&token), mini_store::TokenKind::AgentRun, Some(JOBS.into()), json!({ "runId": "r1" }));
        row.expires_at = Some(mini_contract::now_ms() + 60_000);
        store.token_insert(&row).unwrap();
        token
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn looking_needs_no_more_than_the_install_and_each_kind_of_change_is_asked_once_by_itself() {
    let t = T::start().await;
    assert_eq!((t.call(LIST).await.0, t.asked().await), (200, 0));
    let (_, (st, r)) = t.answered("/api/v1/actions/invoke", json!({ "action": ADD, "input": { "no": true } }), "allow_once").await;
    assert_ne!(st, 200, "{r}");
    assert!(t.page().await["kinds"][0]["changedAt"].is_null(), "a change the other app turned down is none");
    let (q, (st, r)) = t.ask(ADD, "allow_always").await;
    assert_eq!((st, q["summary"].as_str()), (200, Some("Job sheet wants to change “Clients” in Client book")), "{r}");
    assert_eq!(q["detail"]["card"]["what"]["sub"], "Add a client", "{q}");
    assert_eq!((t.call(ADD).await.0, t.asked().await), (200, 0), "one yes is enough");
    // What the whole team sees, and taking away, are not in that yes.
    let (q, (st, _)) = t.ask(TEAM, "allow_once").await;
    assert_eq!((st, q["detail"]["card"]["where"]["sub"].as_str()), (200, Some("Everyone who shares it sees the change")), "{q}");
    let (q, (st, r)) = t.ask(REMOVE, "deny").await;
    assert_eq!((st, q["summary"].as_str()), (403, Some("Job sheet wants to remove “Clients” from Client book")), "{r}");
    let (st, r) = t.call(REMOVE).await;
    assert_eq!((st, why(&r), t.asked().await), (403, "said_no", 0), "a no is not asked again at once: {r}");
    // An action it was never installed with stays closed, whatever was chosen.
    assert_eq!(t.call(NOTES).await.0, 403);
    let kinds = t.page().await["kinds"].clone();
    assert_eq!((kinds[0]["title"].as_str(), kinds[0]["can"].as_str(), kinds.as_array().unwrap().len()), (Some("Clients"), Some("change"), 1), "{kinds}");
    assert!(kinds[0]["lookedAt"].is_i64() && kinds[0]["changedAt"].is_i64(), "{kinds}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_choice_holds_for_pages_agents_and_shared_data_and_only_the_person_makes_it() {
    let t = T::start().await;
    t.ask(ADD, "allow_always").await;
    t.answered("/api/v1/cap/shared.data/read", json!({ "app": CRM, "set": "clients" }), "allow_always").await;
    assert_eq!(t.read().await.1["rows"], json!([{ "_id": "c1", "name": "Ada" }]));

    // Neither app can see or make the choice.
    let mine = t.token().await;
    let want = json!({ "app": JOBS, "other": CRM, "kind": "clients", "can": "change" });
    assert_eq!((t.go("GET", "/api/v1/app-access", &mine, Value::Null).await.0, t.go("POST", "/api/v1/app-access", &mine, want).await.0), (403, 403));

    assert_eq!(t.choose("clients", "look").await.0, 200);
    let (st, r) = t.call(ADD).await;
    assert_eq!((st, why(&r), t.asked().await), (403, "not_let", 0), "{r}");
    assert_eq!((t.call(LIST).await.0, t.read().await.0), (200, 200), "looking stays");

    assert_eq!(t.choose("clients", "off").await.0, 200);
    let ((a, r), (b, s)) = (t.call(LIST).await, t.read().await);
    assert_eq!((a, why(&r), b, why(&s), t.asked().await), (403, "not_let", 403, "not_let", 0), "{r} {s}");
    let f = t.find().await;
    assert_eq!((&f["sets"][0]["allowed"], &f["sets"][0]["says"], &f["away"]), (&json!(false), &json!(says(&s)), &Value::Null), "an app that looks for customers is told why: {f} {s}");
    let run = t.agent_run();
    let (_, r) = t.go("POST", "/api/v1/actions/invoke", &run, json!({ "action": "local.jobs.go.v1", "input": { "action": LIST }, "waitMs": 0 })).await;
    assert_eq!(r["output"]["detail"]["reason"], "not_let", "an agent working through it gets no further: {r}");
    let (_, r) = t.go("POST", "/api/v1/actions/invoke", &run, json!({ "action": LIST, "input": {}, "waitMs": 0 })).await;
    assert_ne!(r["status"], "completed", "{r}");
    // The person themselves is not held back.
    assert_eq!(t.go("POST", "/api/v1/actions/invoke", &t.shell, json!({ "action": LIST, "input": {} })).await.0, 200);

    let (st, r) = t.choose("clients", "change").await;
    assert_eq!((st, r["pairs"][0]["kinds"][0]["can"].as_str()), (200, Some("change")), "{r}");
    assert_eq!((t.call(ADD).await.0, t.read().await.0, t.asked().await), (200, 200, 0), "turned on on the page is a yes");
    // Something it does not use cannot be opened to it there.
    assert_eq!(t.choose("notes", "look").await.0, 409);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_yes_struck_and_put_back_in_the_ledger_and_the_choice_agree() {
    let t = T::start().await;
    t.ask(ADD, "allow_always").await;
    let (_, all) = t.go("GET", "/api/v1/trust", &t.shell, Value::Null).await;
    let line = all["lines"].as_array().unwrap().iter().find(|l| l.to_string().contains("apps.records.change")).unwrap_or_else(|| panic!("{all}"))["id"].as_str().unwrap().to_string();
    t.choose("clients", "look").await;
    assert_eq!(why(&t.call(ADD).await.1), "not_let");
    let (st, r) = t.go("POST", &format!("/api/v1/trust/{line}/restore"), &t.shell, json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((t.call(ADD).await.0, t.page().await["kinds"][0]["can"].as_str().map(String::from)), (200, Some("change".into())));
}

/// The page of the app that keeps clients says that a team's are in use, as Mini's own script in it does.
async fn uses_a_teams(t: &T, on: bool) {
    let (st, r) = t.go("POST", &format!("/api/v1/apps/{CRM}/token"), &t.shell, json!({ "instance": "i2" })).await;
    assert_eq!(st, 200, "{r}");
    let (op, args) = if on { ("set", json!({ "key": "team/v1/in-use", "value": { "at": "collab/v1/t/x/" } })) } else { ("delete", json!({ "key": "team/v1/in-use" })) };
    let (st, r) = t.go("POST", &format!("/api/v1/cap/storage.kv/{op}"), r["token"].as_str().unwrap(), args).await;
    assert_eq!(st, 200, "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_change_to_what_a_team_shares_is_one_question_that_says_so() {
    let t = T::start().await;
    t.ask(ADD, "allow_always").await;
    uses_a_teams(&t, true).await;
    // The yes for their own records does not reach the team's.
    let (q, (st, r)) = t.ask(ADD, "allow_always").await;
    assert_eq!(st, 200, "{r}");
    assert!(q.to_string().contains("Everyone who shares it sees the change"), "{q}");
    assert_eq!((t.call(ADD).await.0, t.call(TEAM).await.0), (200, 200), "and is not asked again on the way there");

    let t = T::start().await;
    uses_a_teams(&t, true).await;
    t.ask(ADD, "allow_always").await;
    uses_a_teams(&t, false).await;
    assert_eq!(t.call(ADD).await.0, 200, "fewer people see their own than what they said yes to");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_that_is_renamed_changed_off_or_gone_is_told_apart_in_plain_words() {
    let t = T::start().await;
    t.call(LIST).await;
    t.answered("/api/v1/cap/shared.data/read", json!({ "app": CRM, "set": "clients" }), "allow_always").await;
    t.ask(ADD, "allow_always").await;

    t.crm("1.1.0", "Customers", &["list", "add"]).await;
    assert_eq!((t.call(LIST).await.0, t.call(ADD).await.0, t.page().await["otherName"].as_str().map(String::from)), (200, 200, Some("Customers".into())), "a new name is the same app");
    let (st, r) = t.call(REMOVE).await;
    assert_eq!((st, why(&r)), (404, "changed"), "{r}");

    t.crm("1.2.0", "Customers", &[]).await;
    let ((_, r), (_, s)) = (t.call(LIST).await, t.read().await);
    assert_eq!((why(&r), says(&r)), ("kind_gone", "Customers does not have “Clients” any more. Ask Builder to bring Job sheet up to date."));
    assert_eq!(why(&s), "kind_gone", "{s}");
    assert_eq!(t.page().await["kinds"][0]["here"], false);

    let (st, r) = t.go("POST", &format!("/api/v1/apps/{CRM}/disable"), &t.shell, json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((why(&t.call(LIST).await.1), why(&t.read().await.1), t.page().await["state"].as_str().map(String::from)), ("app_off", "app_off", Some("off".into())));
    let f = t.find().await;
    assert_eq!((&f["sets"], &f["away"]), (&json!([]), &json!([{ "app": CRM, "set": "clients", "says": "Customers is turned off. Turn it on in the Library to see what Job sheet shows from it." }])), "and nothing of an app it never read");

    let (st, r) = t.go("DELETE", &format!("/api/v1/apps/{CRM}?purge=true"), &t.shell, Value::Null).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.call(LIST).await;
    assert_eq!((st, why(&r)), (404, "app_missing"), "{r}");
    assert!(says(&r).starts_with("Job sheet uses Customers, which is not in your Mini."), "{r}");
    let page = t.page().await;
    assert_eq!((page["state"].as_str(), page["otherName"].as_str(), page["kinds"][0]["title"].as_str()), (Some("missing"), Some("Customers"), Some("Clients")), "{page}");
    // An app that is not named in what it may use is told nothing about what is here.
    assert_eq!(why(&t.call("local.other.things.list.v1").await.1), "not_found");

    // Another app by that name later has not been said yes to.
    t.crm("1.0.0", "Client book", &["list", "add"]).await;
    let (_, (st, _)) = t.ask(ADD, "deny").await;
    assert_eq!(st, 403);
}
