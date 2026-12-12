//! The earned leash on a real host (port 0), TRUST-HOST.md Part 4: proposals off by default, accept and decline only from
//! the main window or Settings, a widened line that ends on its own, rewinds that shorten, and flagged runs that never earn.

use mini_contract::{now_ms, Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const DAY: i64 = 86_400_000;

struct Ok200;
impl WorkerExecutor for Ok200 {
    fn run(
        &self,
        _a: InstalledApp,
        action: String,
        input: Value,
        _actor: Actor,
        _c: Context,
        _t: Option<String>,
        _e: Arc<dyn HostEnv>,
    ) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "ran": action, "input": input })) })
    }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call(),
            "DELETE" => a.delete(&url).header("Authorization", &token).call(),
            "PATCH" => a.patch(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes),
            "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes),
        }
        .unwrap_or_else(|e| panic!("call {method} {url}: {e}"));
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
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("worker.js", "export default {};".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn action(id: &str, title: &str, side: &str, props: Value) -> Value {
    json!({ "id": id, "title": title, "sideEffect": side, "handler": "worker", "input": { "type": "object", "properties": props } })
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    agent: String,
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host =
            HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Ok200)).build().unwrap().serve().await.unwrap();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        let mut t = T { shell: host.shell_token.clone(), host, dir, agent: String::new() };
        let s = json!({ "type": "string" });
        let list = json!({ "type": ["string", "array"] });
        // a pay action that declares where its amount is (TRUST-HOST.md spec 5.8); work.buy.v1 declares nothing
        let mut pay = action("work.pay.v1", "Pay", "external", json!({ "amount": { "type": ["number", "string"] }, "currency": s, "url": s }));
        pay["card"] = json!({ "cost": { "money": { "amountFrom": "amount", "currencyFrom": "currency" } } });
        t.install(json!({
            "schema": "mini.app/v1", "id": "dev.test.work", "name": "Work", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "actions": [
                action("work.edit.v1", "Edit", "local", json!({ "path": s, "text": s })),
                action("work.save.v1", "Save", "external", json!({ "path": s })),
                action("work.open.v1", "Open", "external", json!({ "url": s })),
                action("work.send.v1", "Send", "external", json!({ "to": list, "text": s })),
                action("work.mail.v1", "Mail", "external", json!({ "text": s })),
                action("work.purge.v1", "Purge", "destructive", json!({ "path": s })),
                pay,
                action("work.buy.v1", "Buy", "external", json!({ "amount": s })),
                action("work.run.v1", "Run", "local", json!({ "command": s })),
                action("work.poke.v1", "Poke", "external", json!({})),
            ],
            "capabilities": []
        }), &[])
        .await;
        t.agent = t
            .install(
                json!({
                    "schema": "mini.app/v1", "id": "dev.test.agent", "name": "Agent", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
                    "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
                    "capabilities": [{"id": "actions.invoke", "as": "agent", "reason": "Run tasks"}]
                }),
                &["actions.invoke"],
            )
            .await;
        t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "ask"}))).await;
        t
    }
    async fn sh(&self, m: &str, p: &str, body: Option<Value>) -> (u16, Value) {
        call(m, format!("{}{p}", self.host.url()), &self.shell, body).await
    }
    async fn install(&self, manifest: Value, grants: &[&str]) -> String {
        let id = manifest["id"].as_str().unwrap().to_string();
        let path = pkg(&self.dir.path().join("pkgs"), &id, &manifest);
        let (st, r) = self.sh("POST", "/api/v1/apps/install", Some(json!({ "source": { "kind": "file", "path": path } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] != "installed" {
            let (st, r) = self.sh("POST", "/api/v1/apps/install/confirm", Some(json!({ "reviewId": r["review"]["id"], "grants": grants }))).await;
            assert_eq!(st, 200, "{r}");
        }
        let (_, tok) = self.sh("POST", &format!("/api/v1/apps/{id}/token"), Some(json!({ "instance": "i1" }))).await;
        tok["token"].as_str().unwrap().to_string()
    }
    /// The agent calls `action` in `task`; returns the response.
    async fn invoke(&self, action: &str, input: Value, task: &str) -> Value {
        let (st, r) = call(
            "POST",
            format!("{}/api/v1/cap/actions.invoke/invoke", self.host.url()),
            &self.agent,
            Some(json!({ "action": action, "input": input, "task": task })),
        )
        .await;
        assert_eq!(st, 200, "{r}");
        r
    }
    /// The agent calls `action` and is asked: returns the request id.
    async fn asked(&self, action: &str, input: Value, task: &str) -> String {
        let r = self.invoke(action, input.clone(), task).await;
        assert_eq!(r["status"], "pending", "{action} {input} in {task} should ask: {r}");
        r["request"].as_str().unwrap().to_string()
    }
    /// The agent calls `action` in `task` with a stain (text from elsewhere): returns the status and the response.
    async fn invoke_stained(&self, action: &str, input: Value, task: &str, stain: Value) -> (u16, Value) {
        call(
            "POST",
            format!("{}/api/v1/cap/actions.invoke/invoke", self.host.url()),
            &self.agent,
            Some(json!({ "action": action, "input": input, "task": task, "stain": stain })),
        )
        .await
    }
    /// The card the host built for request `id`.
    async fn card(&self, id: &str) -> Value {
        let (st, r) = self.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(r["detail"]["card"]["v"], 1, "a card on the request: {r}");
        r["detail"]["card"].clone()
    }
    async fn runs(&self, action: &str, input: Value, task: &str) -> Value {
        let r = self.invoke(action, input.clone(), task).await;
        assert_eq!(r["status"], "ok", "{action} {input} in {task} should run: {r}");
        r
    }
    async fn decide(&self, id: &str, body: Value) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/requests/{id}/decide"), Some(body)).await
    }
    async fn lines(&self) -> Vec<Value> {
        let (st, r) = self.sh("GET", "/api/v1/trust?include=blocks", None).await;
        assert_eq!(st, 200, "{r}");
        r["lines"].as_array().unwrap().clone()
    }
    async fn line(&self, id: &str) -> Option<Value> {
        self.lines().await.into_iter().find(|l| l["id"] == id)
    }
}

fn about(at: i64, want: i64) -> bool {
    (at - want).abs() < 60_000
}

fn offer_ids(card: &Value) -> Vec<&str> {
    card["offers"].as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap()).collect()
}


impl T {
    /// An ask line the person made in Settings for `action`; returns its line id (`rule:<id>`).
    async fn ask_line(&self, action: &str) -> String {
        let (st, r) = self.sh("POST", "/api/v1/rules", Some(json!({"actorKind": "agent", "actionPattern": action, "decision": "ask"}))).await;
        assert_eq!(st, 200, "{r}");
        format!("rule:{}", r["id"].as_str().unwrap())
    }
    /// The agent calls `action` in `task`, is asked, the person answers `decision`, and the call runs.
    async fn yes(&self, action: &str, input: Value, task: &str, decision: &str) -> String {
        let id = self.asked(action, input.clone(), task).await;
        let (st, r) = self.decide(&id, json!({ "decision": decision })).await;
        assert_eq!(st, 200, "{r}");
        self.runs(action, input, task).await;
        id
    }
    async fn leash(&self, line: &str) -> Value {
        let l = self.line(line).await.unwrap_or_else(|| panic!("{line} on /trust"));
        l["leash"].clone()
    }
    async fn answer(&self, line: &str, what: &str, body: Value) -> (u16, Value) {
        self.sh("POST", &format!("/api/v1/trust/{line}/leash/{what}"), Some(body)).await
    }
    async fn activity(&self, kind: &str) -> Vec<Value> {
        let (_, acts) = self.sh("GET", "/api/v1/activity?limit=500", None).await;
        acts.as_array().unwrap().iter().filter(|a| a["kind"] == kind).cloned().collect()
    }
}

fn edit(n: usize) -> Value {
    json!({ "path": format!("/w/{n}.txt"), "text": "x" })
}

// ---------------------------------------------------------------- off by default

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn proposals_are_off_by_default_and_the_line_still_shows_its_leash() {
    let t = T::start().await;
    let line = t.ask_line("work.edit.v1").await;
    for n in 0..4 {
        t.yes("work.edit.v1", edit(n), &format!("run_{n}"), "allow_once").await;
    }
    let l = t.leash(&line).await;
    assert_eq!((l["level"].as_u64(), l["uses"].as_u64(), l["cleanStreak"].as_u64(), l["max"].as_u64()), (Some(1), Some(4), Some(4), Some(3)), "{l}");
    assert!(l.get("proposal").is_none() || l["proposal"].is_null(), "no proposal while labs.leash is off: {l}");
    let (st, r) = t.answer(&line, "accept", json!({})).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("no_proposal")), "{r}");
    assert!(t.activity("leash.proposed").await.is_empty());
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- earning, answering, widening, ending

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_line_earns_a_proposal_widens_only_from_the_main_window_and_a_rewind_shortens_it() {
    let t = T::start().await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"labs.leash": true}))).await;
    let line = t.ask_line("work.edit.v1").await;

    // three clean yeses: a proposal to level 2, recorded once
    for n in 0..2 {
        t.yes("work.edit.v1", edit(n), &format!("run_{n}"), "allow_once").await;
    }
    assert!(t.leash(&line).await["proposal"].is_null(), "not yet");
    t.yes("work.edit.v1", edit(2), "run_2", "allow_once").await;
    let l = t.leash(&line).await;
    assert_eq!((l["proposal"]["from"].as_u64(), l["proposal"]["to"].as_u64()), (Some(1), Some(2)), "{l}");
    assert!(l["proposal"]["because"].as_str().unwrap().starts_with("Because the last 3 runs went clean"), "{l}");
    assert_eq!(t.activity("leash.proposed").await.len(), 1);

    // only the person, in the main window or Settings
    for via in ["island", "menubar", "phone", "portal", "dashboard"] {
        let (st, r) = t.answer(&line, "accept", json!({"via": via})).await;
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("surface_not_allowed")), "{via}: {r}");
        let (st, _) = t.answer(&line, "decline", json!({"via": via})).await;
        assert_eq!(st, 403, "{via}");
    }
    let (st, r) = call("POST", format!("{}/api/v1/trust/{line}/leash/accept", t.host.url()), &t.agent, Some(json!({}))).await;
    assert_eq!(st, 403, "an app never accepts: {r}");
    let (st, r) = t.answer(&line, "accept", json!({"to": 3, "via": "main"})).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("proposal_changed")), "{r}");
    let (st, r) = t.answer(&line, "accept", json!({"to": 2, "via": "settings"})).await;
    assert_eq!(st, 200, "{r}");
    let l = &r["line"];
    assert_eq!((l["decision"].as_str(), l["leash"]["level"].as_u64()), (Some("ask"), Some(2)), "{l}");
    assert!(about(l["expiresAt"].as_i64().unwrap(), now_ms() + 30 * DAY), "an earned widening lasts 30 days: {l}");
    assert!(l["leash"]["because"].as_str().unwrap().starts_with("You widened this to"), "{l}");
    assert_eq!(t.activity("leash.widened").await.len(), 1);

    // level 2: the card asks once per task, offering the task yes and No
    let id = t.asked("work.edit.v1", edit(3), "run_3").await;
    let c = t.card(&id).await;
    assert_eq!(offer_ids(&c), ["deny", "task"], "{c}");
    assert_eq!(c["offers"][1]["primary"], true, "{c}");
    let (_, req) = t.sh("GET", &format!("/api/v1/requests/{id}"), None).await;
    assert_eq!(req["detail"]["leash"], json!({"line": line, "level": 2}), "{req}");
    t.decide(&id, json!({"decision": "allow_task"})).await;
    t.runs("work.edit.v1", edit(3), "run_3").await;
    t.runs("work.edit.v1", edit(30), "run_3").await;
    for n in 4..8 {
        t.yes("work.edit.v1", edit(n), &format!("run_{n}"), "allow_task").await;
    }

    // eight clean uses: a proposal to level 3; "Not now" caps the line at 7 days and cools down
    let l = t.leash(&line).await;
    assert_eq!((l["cleanStreak"].as_u64(), l["proposal"]["to"].as_u64()), (Some(8), Some(3)), "{l}");
    let (st, r) = t.answer(&line, "decline", json!({"via": "main"})).await;
    assert_eq!(st, 200, "{r}");
    let l = &r["line"];
    assert!(about(l["expiresAt"].as_i64().unwrap(), now_ms() + 7 * DAY), "not now caps at 7 days: {l}");
    assert_eq!((l["leash"]["level"].as_u64(), l["leash"]["coolUntilClean"].as_u64()), (Some(2), Some(3)), "{l}");
    assert!(l["leash"]["because"].as_str().unwrap().starts_with("Because you said not now"), "{l}");
    assert!(l["leash"]["proposal"].is_null(), "{l}");
    assert_eq!(t.activity("leash.declined").await.len(), 1);

    // three more clean uses: proposed again; accepting makes it an allow line for at most 30 days
    for n in 8..11 {
        t.yes("work.edit.v1", edit(n), &format!("run_{n}"), "allow_task").await;
    }
    assert_eq!(t.leash(&line).await["proposal"]["to"], 3);
    let (st, r) = t.answer(&line, "accept", json!({"to": 3})).await;
    assert_eq!(st, 200, "{r}");
    let l = &r["line"];
    assert_eq!((l["decision"].as_str(), l["leash"]["level"].as_u64()), (Some("allow"), Some(3)), "{l}");
    assert!(l["expiresAt"].as_i64().unwrap() <= now_ms() + 30 * DAY, "{l}");
    t.runs("work.edit.v1", edit(11), "run_11").await;
    let (_, acts) = t.sh("GET", "/api/v1/activity?limit=500", None).await;
    let last = acts.as_array().unwrap().iter().find(|a| a["kind"] == "action.invoke" && a["task"] == "run_11").cloned().unwrap();
    assert_eq!(last["detail"]["approvedBy"], line.as_str(), "{last}");

    // the agent's Replay rewinds that run: the line asks every time again, and says why
    let (st, r) = call("POST", format!("{}/api/v1/cap/actions.invoke/rewound", t.host.url()), &t.agent, Some(json!({"task": "run_11"}))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["shortened"], json!([line]), "{r}");
    let l = t.line(&line).await.unwrap();
    assert_eq!((l["decision"].as_str(), l["leash"]["level"].as_u64(), &l["expiresAt"]), (Some("ask"), Some(1), &Value::Null), "{l}");
    assert!(l["leash"]["because"].as_str().unwrap().starts_with("Because you rewound"), "{l}");
    assert_eq!((l["leash"]["rewinds"].as_u64(), l["leash"]["cleanStreak"].as_u64()), (Some(1), Some(0)), "{l}");
    let shortened = t.activity("leash.shortened").await;
    assert_eq!((shortened.len(), shortened[0]["detail"]["line"].as_str()), (1, Some(line.as_str())), "{shortened:?}");
    t.asked("work.edit.v1", edit(12), "run_12").await;
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rewinding_a_once_yes_touches_nothing_and_a_task_yes_is_struck() {
    let t = T::start().await;
    // no line at all: a once-yes
    t.yes("work.open.v1", json!({"url": "https://a.example/"}), "run_o", "allow_once").await;
    let (st, r) = t.sh("POST", "/api/v1/trust/leash/rewound", Some(json!({"task": "run_o"}))).await;
    assert_eq!((st, &r["shortened"]), (200, &json!([])), "{r}");
    assert!(t.activity("leash.shortened").await.is_empty());

    // a once-yes under a level-1 ask line: the line is not changed
    let line = t.ask_line("work.edit.v1").await;
    t.yes("work.edit.v1", edit(0), "run_a", "allow_once").await;
    let (st, r) = t.sh("POST", "/api/v1/trust/leash/rewound", Some(json!({"task": "run_a"}))).await;
    assert_eq!((st, &r["shortened"], &r["touched"]), (200, &json!([]), &json!([line])), "{r}");
    let l = t.line(&line).await.unwrap();
    assert_eq!((l["decision"].as_str(), l["leash"]["rewinds"].as_u64()), (Some("ask"), Some(1)), "{l}");

    // a task yes: struck at once, so the run asks again
    let id = t.yes("work.save.v1", json!({"path": "/w/a"}), "run_t", "allow_task").await;
    let (st, r) = t.sh("POST", "/api/v1/trust/leash/rewound", Some(json!({"task": "run_t", "actions": ["work.save.v1"]}))).await;
    assert_eq!((st, &r["shortened"]), (200, &json!([format!("req:{id}")])), "{r}");
    t.asked("work.save.v1", json!({"path": "/w/b"}), "run_t").await;

    // a bad task is refused; only the shell reports through this endpoint
    let (st, r) = t.sh("POST", "/api/v1/trust/leash/rewound", Some(json!({"task": " "}))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (400, Some("bad_task")), "{r}");
    let (st, _) = call("POST", format!("{}/api/v1/trust/leash/rewound", t.host.url()), &t.agent, Some(json!({"task": "run_t"}))).await;
    assert_eq!(st, 403);
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- ceilings and flagged runs

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sending_never_runs_unasked_paying_earns_nothing_and_a_flagged_run_blocks() {
    let t = T::start().await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"labs.leash": true}))).await;

    // pay is high risk: no proposal however many clean uses
    let pay = t.ask_line("work.pay.v1").await;
    for n in 0..4 {
        t.yes("work.pay.v1", json!({"amount": 5, "currency": "EUR", "url": "https://shop.example/"}), &format!("run_p{n}"), "allow_once").await;
    }
    let l = t.leash(&pay).await;
    assert_eq!((l["max"].as_u64(), l["uses"].as_u64()), (Some(1), Some(4)), "{l}");
    assert!(l["proposal"].is_null(), "{l}");

    // send reaches level 2 at most
    let send = t.ask_line("work.send.v1").await;
    let to = |n: usize| json!({"to": format!("p{n}@example.com"), "text": "hi"});
    for n in 0..3 {
        t.yes("work.send.v1", to(n), &format!("run_s{n}"), "allow_once").await;
    }
    assert_eq!(t.leash(&send).await["max"], 2);
    let (st, r) = t.answer(&send, "accept", json!({"to": 2})).await;
    assert_eq!(st, 200, "{r}");
    for n in 3..10 {
        t.yes("work.send.v1", to(n), &format!("run_s{n}"), "allow_once").await;
    }
    let l = t.leash(&send).await;
    assert_eq!((l["level"].as_u64(), l["cleanStreak"].as_u64()), (Some(2), Some(10)), "{l}");
    assert!(l["proposal"].is_null(), "send never goes past asking once per task: {l}");
    let (st, r) = t.answer(&send, "accept", json!({"to": 3})).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("no_proposal")), "{r}");

    // a run the guard flagged: its uses are not clean, and nothing is proposed after one
    let line = t.ask_line("work.edit.v1").await;
    for n in 0..2 {
        t.yes("work.edit.v1", edit(n), &format!("run_{n}"), "allow_once").await;
    }
    let stain = json!({"from": ["mail.example"], "to": "evil.example"});
    let (_, r) = t.invoke_stained("work.edit.v1", edit(9), "run_f", stain).await;
    let id = r["request"].as_str().unwrap().to_string();
    t.decide(&id, json!({"decision": "deny"})).await;
    t.yes("work.edit.v1", edit(2), "run_f", "allow_once").await;
    let l = t.leash(&line).await;
    assert_eq!((l["uses"].as_u64(), l["cleanStreak"].as_u64(), l["lastUseFlagged"].as_bool()), (Some(3), Some(2), Some(true)), "{l}");
    assert!(l["proposal"].is_null(), "{l}");
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- a harness line ends with its process

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn striking_a_line_records_it_and_leaves_no_declined() {
    let t = T::start().await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"labs.leash": true}))).await;
    let line = t.ask_line("work.edit.v1").await;
    for n in 0..3 {
        t.yes("work.edit.v1", edit(n), &format!("run_{n}"), "allow_once").await;
    }
    assert_eq!(t.leash(&line).await["proposal"]["to"], 2);
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line}/revoke"), None).await;
    assert_eq!(st, 200, "{r}");
    assert!(t.activity("leash.declined").await.is_empty());
    t.host.stop().await.unwrap();
}

// ---------------------------------------------------------------- Part 6: a strike only ever tightens; forgive

impl T {
    /// Make `line` (an ask line for work.edit.v1) earn a proposal and accept it to `to` (2 or 3).
    async fn widen(&self, line: &str, to: u64, from_run: usize) -> usize {
        let mut n = from_run;
        let need = if to == 2 { 3 } else { 8 };
        while self.leash(line).await["proposal"]["to"].as_u64() != Some(to) {
            let decision = if self.leash(line).await["level"] == 2 { "allow_task" } else { "allow_once" };
            self.yes("work.edit.v1", edit(n), &format!("run_{n}"), decision).await;
            n += 1;
            assert!(n - from_run <= need, "{line} should earn level {to}");
        }
        let (st, r) = self.answer(line, "accept", json!({"to": to, "via": "ledger"})).await;
        assert_eq!(st, 200, "{r}");
        n
    }
    async fn rule(&self, line: &str) -> Option<Value> {
        let (_, rules) = self.sh("GET", "/api/v1/rules", None).await;
        rules.as_array().unwrap().iter().find(|r| format!("rule:{}", r["id"].as_str().unwrap()) == line).cloned()
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn striking_a_widened_line_ends_the_widening_keeps_it_asking_in_full_mode_and_restore_widens_it_again() {
    let t = T::start().await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"labs.leash": true}))).await;
    let line = t.ask_line("work.edit.v1").await;
    let n = t.widen(&line, 2, 0).await;
    let end = t.line(&line).await.unwrap()["expiresAt"].as_i64().unwrap();
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "full"}))).await;

    // Strike on a level-2 line: the rule stays, asks every time, and the struck line stands in its row with Restore
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line}/revoke"), None).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!((r["line"]["status"].as_str(), r["line"]["leash"]["level"].as_u64()), (Some("revoked"), Some(2)), "{r}");
    let rule = t.rule(&line).await.expect("the ask rule is kept");
    assert_eq!((rule["decision"].as_str(), &rule["expiresAt"]), (Some("ask"), &Value::Null), "{rule}");
    for k in 0..3 {
        let id = t.asked("work.edit.v1", edit(100 + k), &format!("run_s{k}")).await;
        let c = t.card(&id).await;
        assert!(offer_ids(&c).contains(&"once"), "level 1 again: every call asks with the full card: {c}");
    }
    let listed: Vec<Value> = t.lines().await.into_iter().filter(|l| l["id"] == line.as_str()).collect();
    assert_eq!(listed.len(), 1, "one row: {listed:?}");
    assert_eq!(listed[0]["status"], "revoked", "{listed:?}");
    assert_eq!(listed[0]["expiresAt"].as_i64(), Some(end), "with the end it had, for Restore");
    assert!(t.activity("trust.revoked").await.iter().any(|a| a["detail"]["line"] == line.as_str()));
    assert!(t.activity("leash.declined").await.is_empty(), "a strike answers no proposal");

    // Restore: the widening comes back with its original end, so the line asks once per task again
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line}/restore"), None).await;
    assert_eq!(st, 200, "{r}");
    let l = &r["line"];
    assert_eq!((l["decision"].as_str(), l["leash"]["level"].as_u64(), l["expiresAt"].as_i64()), (Some("ask"), Some(2), Some(end)), "{l}");
    let id = t.asked("work.edit.v1", edit(200), "run_r").await;
    assert_eq!(offer_ids(&t.card(&id).await), ["deny", "task"]);
    assert_eq!(t.line(&line).await.unwrap()["status"], "active");

    // Level 3 (an allow line the leash widened): a strike takes it back to asking, never to nothing
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "ask"}))).await;
    t.decide(&id, json!({"decision": "allow_task"})).await;
    t.runs("work.edit.v1", edit(200), "run_r").await;
    t.widen(&line, 3, n + 1).await;
    t.runs("work.edit.v1", edit(300), "run_l3").await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"agent.mode": "full"}))).await;
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line}/revoke"), None).await;
    assert_eq!((st, r["line"]["decision"].as_str()), (200, Some("allow")), "{r}");
    assert_eq!(t.rule(&line).await.unwrap()["decision"], "ask");
    t.asked("work.edit.v1", edit(301), "run_l3b").await;
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line}/restore"), None).await;
    assert_eq!((st, r["line"]["decision"].as_str(), r["line"]["leash"]["level"].as_u64()), (200, Some("allow"), Some(3)), "{r}");
    t.runs("work.edit.v1", edit(302), "run_l3c").await;

    // Strike on an ask line that already asks every time: kept, so in Full mode it still asks
    let plain = t.ask_line("work.purge.v1").await;
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{plain}/revoke"), None).await;
    assert_eq!((st, r["line"]["decision"].as_str()), (200, Some("ask")), "{r}");
    assert!(t.rule(&plain).await.is_some(), "an ask rule is never deleted by a strike");
    t.asked("work.purge.v1", json!({"path": "/w/x"}), "run_p").await;
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{plain}/restore"), None).await;
    assert_eq!(st, 404, "nothing was taken away, so nothing to restore: {r}");

    // a widened line renews only by a new proposal
    let (st, r) = t.sh("POST", &format!("/api/v1/trust/{line}/renew"), Some(json!({}))).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("renew_by_proposal")), "{r}");

    // why it matters: with the rule deleted (as a strike used to), Full mode runs the edit unasked
    let (st, _) = t.sh("DELETE", &format!("/api/v1/rules/{}", line.trim_start_matches("rule:")), None).await;
    assert_eq!(st, 200);
    t.runs("work.edit.v1", edit(999), "run_free").await;
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn forgiving_a_rewind_counts_it_clean_and_never_widens_anything() {
    let t = T::start().await;
    t.sh("PUT", "/api/v1/settings", Some(json!({"labs.leash": true}))).await;
    let line = t.ask_line("work.edit.v1").await;
    for n in 0..2 {
        t.yes("work.edit.v1", edit(n), &format!("run_{n}"), "allow_once").await;
    }
    let (st, r) = t.sh("POST", "/api/v1/trust/leash/rewound", Some(json!({"task": "run_1"}))).await;
    assert_eq!((st, &r["touched"]), (200, &json!([line])), "{r}");
    let l = t.leash(&line).await;
    assert_eq!((l["rewinds"].as_u64(), l["cleanStreak"].as_u64(), l["coolUntilClean"].as_u64()), (Some(1), Some(0), Some(3)), "{l}");
    let ticks = l["ticks"].as_array().unwrap().clone();
    assert_eq!((ticks.len(), ticks[0]["forgiven"].as_bool(), ticks[0]["run"].as_str()), (1, Some(false), Some("run_1")), "{l}");
    let at = ticks[0]["at"].as_i64().unwrap();

    // only the person, in the main window or Settings, and only a rewind the line has
    for via in ["island", "menubar", "phone", "dashboard"] {
        let (st, r) = t.answer(&line, "forgive", json!({"via": via})).await;
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("surface_not_allowed")), "{via}: {r}");
    }
    let (st, _) = call("POST", format!("{}/api/v1/trust/{line}/leash/forgive", t.host.url()), &t.agent, Some(json!({}))).await;
    assert_eq!(st, 403, "an app never forgives");
    let (st, r) = t.answer(&line, "forgive", json!({"at": at + 1, "via": "ledger"})).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("no_rewind")), "{r}");

    let (st, r) = t.answer(&line, "forgive", json!({"at": at, "via": "ledger"})).await;
    assert_eq!(st, 200, "{r}");
    let l = &r["line"];
    assert_eq!((l["decision"].as_str(), &l["expiresAt"], l["leash"]["level"].as_u64()), (Some("ask"), &Value::Null, Some(1)), "nothing widened: {l}");
    let m = &l["leash"];
    assert_eq!((m["rewinds"].as_u64(), m["forgiven"].as_u64(), m["cleanStreak"].as_u64()), (Some(0), Some(1), Some(2)), "{m}");
    assert_eq!(m["ticks"][0]["forgiven"], true, "the red tick is a ring now: {m}");
    assert!(m["proposal"].is_null(), "not earned yet: {m}");
    let (st, r) = t.answer(&line, "forgive", json!({"via": "ledger"})).await;
    assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (409, Some("no_rewind")), "already forgiven: {r}");
    let acts = t.activity("leash.forgiven").await;
    assert_eq!((acts.len(), acts[0]["detail"]["of"].as_i64()), (1, Some(at)), "{acts:?}");

    // one more clean use earns a proposal, which still waits for the person: the line asks as before
    t.yes("work.edit.v1", edit(2), "run_2", "allow_once").await;
    let l = t.line(&line).await.unwrap();
    assert_eq!((l["leash"]["proposal"]["to"].as_u64(), l["decision"].as_str(), l["leash"]["level"].as_u64()), (Some(2), Some("ask"), Some(1)), "{l}");
    t.asked("work.edit.v1", edit(3), "run_3").await;
    t.host.stop().await.unwrap();
}
