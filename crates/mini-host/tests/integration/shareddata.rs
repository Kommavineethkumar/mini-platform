//! `shared.data` (shareddata.rs) from end to end, with two made-up apps on a real host: who may read what, what the person is asked,
//! and that only the fields they were told of go across.

use futures_util::StreamExt;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::sync::Arc;
use std::time::Duration;

const GIVES: &str = "dev.test.gives";
const READS: &str = "dev.test.reads";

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

fn set() -> Value {
    json!({ "app": GIVES, "set": "things" })
}
fn why(r: &Value) -> &str {
    r["error"]["detail"]["reason"].as_str().or(r["error"]["code"].as_str()).unwrap_or("")
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).capability(Arc::new(mini_caps::kv::KvCap)).worker(Arc::new(mini_runtime::QuickJsExecutor::default())).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        let t = T { dir, host, shell };
        t.gives("1.0.0", &["name"]).await;
        t.reads(READS, &["shared.data"]).await;
        t
    }
    async fn go(&self, m: &str, p: &str, token: &str, body: Value) -> (u16, Value) {
        http(m, format!("{}{p}", self.host.url()), token.into(), body).await
    }
    async fn install(&self, mut m: Value, worker: String) {
        let (id, caps) = (m["id"].as_str().unwrap().to_string(), m["capabilities"].clone());
        let base = json!({ "schema": "mini.app/v1", "name": id.rsplit('.').next(), "publisher": { "id": "test", "name": "Test" }, "entry": { "ui": "ui/index.html", "worker": "worker/index.js" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }] });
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
    /// The app that offers "things" with these fields. Its rows say more than that.
    async fn gives(&self, version: &str, fields: &[&str]) {
        let fields: Vec<Value> = fields.iter().map(|f| json!({ "id": f, "name": f, "kind": "text" })).collect();
        let m = json!({ "id": GIVES, "version": version, "actions": [], "capabilities": [{ "id": "storage.kv", "reason": "test" }],
            "sharedData": [{ "id": "things", "title": "Things", "description": "What there is.", "fields": fields }] });
        let worker = r#"export default { async "shared.data.host.v1"(input, ctx) { return { rows: [{ name: "one", place: 7, secret: "s3cret" }] }; } };"#;
        self.install(m, worker.into()).await;
    }
    /// The same app, saying that each of its things is a `kind` and where it keeps them.
    async fn keeps(&self, kind: &str) {
        let m = json!({ "id": GIVES, "version": "2.0.0", "actions": [], "capabilities": [{ "id": "storage.kv", "reason": "test" }],
            "sharedData": [{ "id": "things", "title": "Things", "description": "What there is.", "fields": [{ "id": "name", "name": "Name", "kind": "text" }], "record": { "kind": kind, "one": "thing", "name": "name", "table": "things" } },
                { "id": "totals", "title": "Totals", "description": "Sums.", "fields": [{ "id": "name", "name": "Name", "kind": "text" }] }] });
        let worker = r#"export default { async "shared.data.host.v1"(input, ctx) { return { rows: [{ _id: "r1", name: "one", secret: "s3cret" }] }; } };"#;
        self.install(m, worker.into()).await;
    }
    async fn reads(&self, id: &str, caps: &[&str]) {
        self.looks(id, "1.0.0", caps.iter().map(|c| json!({ "id": c, "reason": "test" })).collect()).await;
    }
    async fn looks(&self, id: &str, version: &str, caps: Vec<Value>) {
        let m = json!({ "id": id, "version": version, "capabilities": caps,
            "actions": [{ "id": "reads.go.v1", "title": "Go", "handler": "worker", "sideEffect": "none", "input": { "type": "object", "additionalProperties": true }, "output": { "type": "object" }, "agents": { "expose": true } }] });
        let worker = r#"export default { async "reads.go.v1"(input, ctx) { try { return { ok: await ctx.cap("shared.data", input.op ?? "read", input) }; } catch (e) { return { no: e.message, detail: e.detail ?? null }; } } };"#;
        self.install(m, worker.into()).await;
    }
    async fn token(&self, id: &str) -> String {
        let (st, r) = self.go("POST", &format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().into()
    }
    async fn cap(&self, op: &str, args: Value) -> (u16, Value) {
        let token = self.token(READS).await;
        self.go("POST", &format!("/api/v1/cap/shared.data/{op}"), &token, args).await
    }
    /// Read, answer the question that comes, and give the question and what came of the read.
    async fn answered(&self, decision: &str) -> (Value, (u16, Value)) {
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={}", self.host.addr, self.shell)).await.unwrap();
        assert!(ws.next().await.unwrap().unwrap().to_string().contains("hello"));
        let call = tokio::spawn(http("POST", format!("{}/api/v1/cap/shared.data/read", self.host.url()), self.token(READS).await, set()));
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
    async fn asked(&self) -> usize {
        self.go("GET", "/api/v1/requests", &self.shell, Value::Null).await.1.as_array().map_or(0, |a| a.iter().filter(|r| r["status"] == "pending").count())
    }
    /// The token of an agent that works through the reading app.
    fn agent_run(&self) -> String {
        use sha2::{Digest, Sha256};
        let hash = |token: &str| hex::encode(Sha256::digest(token.as_bytes()));
        let store = mini_store::Store::open(&self.dir.path().join("profile").join("mini.db")).unwrap();
        let token = mini_contract::new_id("fixture");
        let mut row = store.token_lookup(&hash(&self.shell)).unwrap().unwrap();
        (row.hash, row.kind, row.app_id, row.meta) = (hash(&token), mini_store::TokenKind::AgentRun, Some(READS.into()), json!({ "runId": "r1" }));
        row.expires_at = Some(mini_contract::now_ms() + 60_000);
        store.token_insert(&row).unwrap();
        token
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_set_is_read_after_a_yes_with_its_declared_fields_only_and_a_new_field_asks_again() {
    let t = T::start().await;
    assert_eq!(t.cap("list", json!({})).await, (200, json!({ "sets": [] })), "an app does not hear what it may not read");
    let (q, (st, r)) = t.answered("allow_always").await;
    assert_eq!(q["summary"], "reads wants to read “Things” from gives");
    assert_eq!((st, &r["rows"]), (200, &json!([{ "name": "one" }])), "{r}");
    assert_eq!(t.cap("list", json!({})).await.1["sets"].as_array().unwrap().len(), 1);
    assert_eq!((t.cap("read", set()).await.0, t.asked().await), (200, 0), "one yes is enough");

    // More is offered than the person said yes to: asked again, and a value of another kind than declared is not sent.
    t.gives("1.1.0", &["name", "place"]).await;
    let (_, (st, r)) = t.answered("allow_always").await;
    assert_eq!((st, &r["rows"]), (200, &json!([{ "name": "one", "place": null }])), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_provider_room_read_refusal_is_neutral_and_does_not_revoke_the_readers_grant() {
    let t = T::start().await;
    let m = json!({ "id": GIVES, "version": "2.0.0", "actions": [], "capabilities": [{ "id": "storage.kv", "reason": "test" }],
        "sharedData": [{ "id": "things", "title": "Things", "description": "What there is.", "fields": [{ "id": "name", "name": "name", "kind": "text" }] }] });
    let worker = r#"export default { async "shared.data.host.v1"(input, ctx) {
        const mode = (await ctx.cap("storage.kv", "get", {key:"mode"})).value;
        if (mode === "denied") throw Object.assign(new Error("fictional provider detail"), {code:"forbidden",detail:{code:"collab_forbidden"}});
        if (mode === "failed") throw new Error("fictional transient failure");
        return {rows:mode === "empty" ? [] : [{name:"one"}]};
    } };"#;
    t.install(m, worker.into()).await;
    let (_, (st, r)) = t.answered("allow_always").await;
    assert_eq!((st, &r["rows"]), (200, &json!([{"name":"one"}])), "{r}");
    let watched = t.cap("watch", set()).await;
    assert_eq!(watched.0, 200, "{watched:?}");
    assert_eq!(watched.1["data"]["rows"], json!([{"name":"one"}]));
    let provider = t.token(GIVES).await;
    let write = |mode: &str| {
        let (t, provider, mode) = (&t, provider.clone(), mode.to_owned());
        async move { t.go("POST", "/api/v1/cap/storage.kv/set", &provider, json!({"key":"mode","value":mode})).await }
    };
    assert_eq!(write("denied").await.0, 200);
    let (st, refused) = t.cap("read", set()).await;
    assert_ne!(st, 200, "{refused}");
    assert_eq!(why(&refused), "source_unavailable", "{refused}");
    assert!(!refused.to_string().contains("fictional provider detail"));
    assert_eq!(t.cap("list", json!({})).await.1["sets"][0]["allowed"], true);
    assert_eq!(t.asked().await, 0);
    assert_eq!(write("failed").await.0, 200);
    let (_, failed) = t.cap("read", set()).await;
    assert_eq!(why(&failed), "failed", "{failed}");
    assert_eq!(write("empty").await.0, 200);
    let (st, recovered) = t.cap("read", set()).await;
    assert_eq!((st, &recovered["rows"]), (200, &json!([])), "{recovered}");
    assert_eq!(t.asked().await, 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_never_asks_and_learns_nothing_and_a_no_or_a_stop_holds() {
    let t = T::start().await;
    let run = t.agent_run();
    let agent = |input: Value| {
        let (t, run) = (&t, &run);
        async move { t.go("POST", "/api/v1/actions/invoke", run, json!({ "action": "reads.go.v1", "input": input, "waitMs": 0 })).await.1["output"].clone() }
    };
    let r = agent(set()).await;
    assert_eq!(r["detail"]["reason"], "not_allowed_yet", "{r}");
    assert_eq!(agent(json!({ "app": GIVES, "set": "nothing" })).await, r, "the same for what is not there");
    assert_eq!(agent(json!({ "op": "watch", "app": "dev.test.none", "set": "x" })).await, r);
    assert_eq!(t.asked().await, 0, "an agent never raises the question");

    let (_, (st, r)) = t.answered("deny").await;
    assert_eq!(st, 403, "{r}");
    let (st, r) = t.cap("read", set()).await;
    assert_eq!((st, why(&r), t.asked().await), (403, "said_no", 0), "{r}");

    // Nobody but Mini's own window sees or stops who reads what.
    let reader = t.token(READS).await;
    assert_eq!(t.go("GET", "/api/v1/shared-data", &reader, Value::Null).await.0, 403);
    assert_eq!(t.go("POST", "/api/v1/shared-data/stop", &reader, set()).await.0, 403);
    // The host's own call to the worker is nobody else's to make.
    assert_ne!(t.go("POST", "/api/v1/actions/invoke", &t.shell, json!({ "action": "shared.data.host.v1", "input": { "set": "things" } })).await.0, 200);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_yes_lasts_while_the_app_that_offers_is_installed() {
    let t = T::start().await;
    let (q, _) = t.answered("allow_always").await;
    assert_eq!(q["detail"]["card"]["where"]["sub"], "On this computer, in every workspace you use it in", "{q}");
    // A new version of the same app goes on with it.
    t.gives("1.1.0", &["name"]).await;
    assert_eq!((t.cap("read", set()).await.0, t.asked().await), (200, 0));

    let (st, r) = t.go("DELETE", &format!("/api/v1/apps/{GIVES}"), &t.shell, Value::Null).await;
    assert_eq!(st, 200, "{r}");
    let (_, grants) = t.go("GET", "/api/v1/grants", &t.shell, Value::Null).await;
    assert!(!grants.to_string().contains("shared.data.set"), "{grants}");
    t.gives("1.0.0", &["name"]).await;
    assert_eq!(t.cap("list", json!({})).await.1, json!({ "sets": [] }));
    let (q, (st, r)) = t.answered("allow_once").await;
    assert_eq!((st, &q["summary"]), (200, &json!("reads wants to read “Things” from gives")), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_reads_what_the_app_was_allowed_until_it_is_stopped() {
    let t = T::start().await;
    t.answered("allow_always").await;
    let run = t.agent_run();
    let read = || t.go("POST", "/api/v1/actions/invoke", &run, json!({ "action": "reads.go.v1", "input": set(), "waitMs": 0 }));
    assert_eq!(read().await.1["output"]["ok"]["rows"], json!([{ "name": "one" }]));
    let (st, r) = t.go("POST", "/api/v1/shared-data/stop", &t.shell, json!({ "app": GIVES, "set": "things", "reader": READS })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(read().await.1["output"]["detail"]["reason"], "not_allowed_yet");
    assert_eq!(why(&t.cap("read", set()).await.1), "said_no");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_finds_others_by_the_kinds_of_record_it_named_and_reads_the_records_ids_after_a_yes() {
    let t = T::start().await;
    t.keeps("thing").await;
    let found = |r: (u16, Value)| -> Vec<String> { r.1["sets"].as_array().unwrap_or_else(|| panic!("{r:?}")).iter().map(|s| format!("{}/{} {}", s["appName"].as_str().unwrap(), s["set"].as_str().unwrap(), s["allowed"])).collect() };
    assert!(found(t.cap("find", json!({})).await).is_empty(), "it named no kind");

    t.looks(READS, "1.1.0", vec![json!({ "id": "shared.data", "reason": "test", "kinds": ["thing", "bill"] })]).await;
    let r = t.cap("find", json!({})).await;
    assert_eq!(r.1["sets"][0]["record"], json!({ "kind": "thing", "one": "thing", "name": "name", "table": "things" }), "{r:?}");
    assert_eq!(found(r), ["gives/things false"], "and not the totals, which are no records");
    assert_eq!(t.cap("list", json!({})).await.1, json!({ "sets": [] }), "nothing is read yet");

    let run = t.agent_run();
    let agent = || t.go("POST", "/api/v1/actions/invoke", &run, json!({ "action": "reads.go.v1", "input": { "op": "find" }, "waitMs": 0 }));
    assert_eq!(agent().await.1["output"]["ok"], json!({ "sets": [] }), "an agent hears of what was allowed and no more");

    let (_, (st, r)) = t.answered("allow_always").await;
    assert_eq!((st, &r["rows"]), (200, &json!([{ "_id": "r1", "name": "one" }])), "{r}");
    assert_eq!(found(t.cap("find", json!({})).await), ["gives/things true"]);
    assert_eq!(agent().await.1["output"]["ok"]["sets"].as_array().map(Vec::len), Some(1));

    // Another kind of record: not found by this one any more.
    t.keeps("bill-line").await;
    assert!(found(t.cap("find", json!({})).await).is_empty());
}
