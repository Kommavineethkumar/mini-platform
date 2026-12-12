//! Idempotent invokes (CONTRACT "Invoke body"): a caller that repeats an `idempotencyKey` never runs an action that
//! changes something twice. The repeat is denied with `conflict`, the reason in `error.detail` and the original
//! invocation id. Over HTTP against a real host, with a worker that counts its runs.

use mini_contract::{Actor, BoxFuture, Context, ErrorCode, HostEnv, InstalledApp, MiniError, MiniResult, WorkerExecutor};
use mini_host::{receipts, HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{Notify, Semaphore};

const INVOKE: &str = "/api/v1/actions/invoke";

/// Counts every run per action. `input.fail` makes the run fail; `input.hold` makes it wait until the test lets it go.
struct Counting {
    runs: Mutex<HashMap<String, usize>>,
    entered: Notify,
    release: Semaphore,
}

impl Counting {
    fn new() -> Self {
        Counting { runs: Mutex::default(), entered: Notify::new(), release: Semaphore::new(0) }
    }
}

struct Worker(Arc<Counting>);

impl WorkerExecutor for Worker {
    fn run(&self, _app: InstalledApp, action: String, input: Value, _actor: Actor, context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let c = self.0.clone();
        Box::pin(async move {
            *c.runs.lock().unwrap().entry(action.clone()).or_default() += 1;
            if input["hold"] == true {
                c.entered.notify_one();
                c.release.acquire().await.unwrap().forget();
            }
            if input["fail"] == true {
                return Err(MiniError::new(ErrorCode::UpstreamError, "The service refused it."));
            }
            Ok(json!({ "action": action, "workspace": context.workspace }))
        })
    }
}

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    worker: Arc<Counting>,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    let worker = Arc::new(Counting::new());
    let host = HostBuilder::new(&profile)
        .memory_keystore()
        .port(0)
        .worker(Arc::new(Worker(worker.clone())))
        .ui_dir(None)
        .write_runtime_file(false)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let shell = host.shell_token.clone();
    let t = T { _dir: dir, host, shell, worker };
    t.install(dir_pkg(t._dir.path())).await;
    t
}

/// One app: two actions that change something, one that only reads, and `actions.invoke` so it can call its own.
fn dir_pkg(dir: &Path) -> PathBuf {
    // Callers other than the person may send only declared input.
    let input = json!({ "type": "object", "properties": { "to": { "type": "string" }, "what": { "type": "string" } } });
    let action = |id: &str, side: &str| json!({ "id": id, "title": id, "sideEffect": side, "handler": "worker", "input": input });
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.tools", "name": "Tools", "version": "1.0.0",
        "publisher": { "id": "test", "name": "test" },
        "entry": { "ui": "ui/index.html", "worker": "worker.js" },
        "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
        "actions": [action("tools.send.v1", "external"), action("tools.purge.v1", "destructive"), action("tools.list.v1", "none")],
        "capabilities": [{ "id": "actions.invoke", "reason": "Run its own actions" }],
    });
    let out = dir.join("tools.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (path, bytes) in [("manifest.json", manifest.to_string().into_bytes()), ("ui/index.html", b"<p>hi</p>".to_vec()), ("worker.js", b"export default {}".to_vec())] {
        zip.start_file(path, opts).unwrap();
        zip.write_all(&bytes).unwrap();
    }
    zip.finish().unwrap();
    out
}

async fn http(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let mut resp = match method {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            "PUT" => a.put(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(serde_json::to_vec(&body).unwrap()).unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

impl T {
    fn url(&self, p: &str) -> String {
        format!("{}{p}", self.host.url())
    }
    async fn get(&self, p: &str) -> Value {
        let (st, r) = http("GET", self.url(p), self.shell.clone(), None).await;
        assert_eq!(st, 200, "{r}");
        r
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        http("POST", self.url(p), tok.to_string(), Some(body)).await
    }
    async fn install(&self, pkg: PathBuf) {
        let (st, r) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": ["actions.invoke"] })).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    async fn external_token(&self, name: &str) -> String {
        let (st, r) = self.post("/api/v1/agents", &self.shell, json!({ "name": name, "kind": "mcp" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
    async fn decide(&self, id: &str, decision: &str) {
        let (st, r) = self.post(&format!("/api/v1/requests/{id}/decide"), &self.shell, json!({ "decision": decision })).await;
        assert_eq!(st, 200, "{r}");
    }
    async fn pending_requests(&self) -> usize {
        let r = self.get("/api/v1/requests?status=pending").await;
        r.as_array().or_else(|| r["requests"].as_array()).expect("a list of requests").len()
    }
    fn runs(&self, action: &str) -> usize {
        self.worker.runs.lock().unwrap().get(action).copied().unwrap_or(0)
    }
    /// Invoke as the person (the shell), who is not asked.
    async fn invoke(&self, body: Value) -> (u16, Value) {
        self.post(INVOKE, &self.shell, body).await
    }
}

/// The repeat was refused for `reason`, and names the call that holds the key.
#[track_caller]
fn assert_replay(res: &(u16, Value), reason: &str, original: &Value) {
    let (st, r) = res;
    assert_eq!(*st, 403, "{r}");
    assert_eq!(r["status"], "denied", "{r}");
    assert_eq!(r["error"]["code"], "conflict", "{r}");
    assert_eq!(r["error"]["detail"]["reason"], reason, "{r}");
    assert_eq!(&r["invocation"], original, "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_repeated_key_runs_the_action_once() {
    let t = start().await;
    let call = json!({ "action": "tools.send.v1", "input": { "to": "a@example.com" }, "idempotencyKey": "send-1" });
    let (st, first) = t.invoke(call.clone()).await;
    assert_eq!((st, first["status"].as_str()), (200, Some("ok")), "{first}");
    assert_eq!(t.runs("tools.send.v1"), 1);

    for _ in 0..2 {
        let again = t.invoke(call.clone()).await;
        assert_replay(&again, "already_ran", &first["invocation"]);
        assert_eq!(again.1["error"]["detail"], json!({ "reason": "already_ran", "outcome": "ok" }));
        assert!(again.1.get("output").is_none(), "a retry learns that the call ran, never its output: {}", again.1);
    }
    assert_eq!(t.runs("tools.send.v1"), 1);

    // The refusal is in the log as a denial that points at the original call.
    let log = t.get("/api/v1/activity?limit=50").await;
    let rows = log.as_array().or_else(|| log["events"].as_array()).expect("activity rows");
    let replayed: Vec<&Value> = rows.iter().filter(|e| e["detail"]["replayed"] == true).collect();
    assert_eq!(replayed.len(), 2, "{log}");
    for row in replayed {
        assert_eq!((row["kind"].as_str(), row["result"].as_str()), (Some("action.denied"), Some("denied")), "{row}");
        assert_eq!(row["detail"], json!({ "invocation": first["invocation"], "replayed": true, "reason": "already_ran" }));
    }

    // Another key, or none, is another call.
    let (st, _) = t.invoke(json!({ "action": "tools.send.v1", "input": { "to": "a@example.com" }, "idempotencyKey": "send-2" })).await;
    assert_eq!(st, 200);
    for _ in 0..2 {
        let (st, _) = t.invoke(json!({ "action": "tools.send.v1", "input": { "to": "a@example.com" } })).await;
        assert_eq!(st, 200);
    }
    assert_eq!(t.runs("tools.send.v1"), 4);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_read_ignores_the_key() {
    let t = start().await;
    for _ in 0..2 {
        let (st, r) = t.invoke(json!({ "action": "tools.list.v1", "idempotencyKey": "list-1" })).await;
        assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    }
    assert_eq!(t.runs("tools.list.v1"), 2);
    // No receipt was written: the same key is free for a call that changes something.
    let (st, r) = t.invoke(json!({ "action": "tools.send.v1", "idempotencyKey": "list-1" })).await;
    assert_eq!(st, 200, "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_key_reused_for_another_call_runs_nothing() {
    let t = start().await;
    let (st, ws2) = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Side project" })).await;
    assert_eq!(st, 200, "{ws2}");
    let here = t.get("/api/v1/contexts").await["active"]["workspace"].clone();
    assert_ne!(here, ws2["id"]);

    let (st, first) = t.invoke(json!({ "action": "tools.send.v1", "input": { "to": "a" }, "idempotencyKey": "k" })).await;
    assert_eq!(st, 200, "{first}");
    let other_input = t.invoke(json!({ "action": "tools.send.v1", "input": { "to": "b" }, "idempotencyKey": "k" })).await;
    let other_action = t.invoke(json!({ "action": "tools.purge.v1", "input": { "to": "a" }, "idempotencyKey": "k" })).await;
    let other_place = t.invoke(json!({ "action": "tools.send.v1", "input": { "to": "a" }, "idempotencyKey": "k", "context": { "workspace": ws2["id"] } })).await;
    for res in [&other_input, &other_action, &other_place] {
        assert_replay(res, "idempotency_key_reused", &first["invocation"]);
        assert_eq!(res.1["error"]["detail"], json!({ "reason": "idempotency_key_reused" }));
    }
    assert_eq!((t.runs("tools.send.v1"), t.runs("tools.purge.v1")), (1, 0));

    // Naming the place the call ran in is still the same call, and so is the same input with its keys in another order.
    let (st, r) = t.invoke(json!({ "action": "tools.send.v1", "input": { "a": 1, "b": 2 }, "idempotencyKey": "k2" })).await;
    assert_eq!(st, 200, "{r}");
    let same = t.invoke(json!({ "action": "tools.send.v1", "input": { "b": 2, "a": 1 }, "idempotencyKey": "k2", "context": { "workspace": here } })).await;
    assert_replay(&same, "already_ran", &r["invocation"]);

    // Keys belong to their caller: an agent's "k" is not the person's "k", so its call is asked about and runs.
    let ext = t.external_token("Agent").await;
    let call = json!({ "action": "tools.send.v1", "input": { "to": "b" }, "idempotencyKey": "k" });
    let (st, r) = t.post(INVOKE, &ext, call.clone()).await;
    assert_eq!((st, r["status"].as_str()), (202, Some("pending")), "{r}");
    t.decide(r["request"].as_str().unwrap(), "allow_once").await;
    let (st, r) = t.post(INVOKE, &ext, call).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");
    assert_eq!(t.runs("tools.send.v1"), 3);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_the_call_that_runs_takes_the_key() {
    let t = start().await;
    let ext = t.external_token("Agent").await;
    let call = json!({ "action": "tools.purge.v1", "input": { "what": "cache" }, "idempotencyKey": "purge-1" });

    // Asked, then refused: nothing ran, so the key is still free.
    let (st, r) = t.post(INVOKE, &ext, call.clone()).await;
    assert_eq!(st, 202, "{r}");
    t.decide(r["request"].as_str().unwrap(), "deny").await;
    // Asked again, allowed, and the same key runs it.
    let (st, r) = t.post(INVOKE, &ext, call.clone()).await;
    assert_eq!(st, 202, "a pending or denied call leaves no receipt: {r}");
    t.decide(r["request"].as_str().unwrap(), "allow_once").await;
    let (st, ran) = t.post(INVOKE, &ext, call.clone()).await;
    assert_eq!((st, ran["status"].as_str()), (200, Some("ok")), "{ran}");
    assert_eq!(t.runs("tools.purge.v1"), 1);

    // A retry is answered from the receipt: the person is not asked again.
    let before = t.pending_requests().await;
    assert_replay(&t.post(INVOKE, &ext, call.clone()).await, "already_ran", &ran["invocation"]);
    assert_eq!(t.pending_requests().await, before);

    // Nor does it use up a yes the person gave for the same input.
    let unkeyed = json!({ "action": "tools.purge.v1", "input": { "what": "cache" } });
    let (st, r) = t.post(INVOKE, &ext, unkeyed.clone()).await;
    assert_eq!(st, 202, "{r}");
    t.decide(r["request"].as_str().unwrap(), "allow_once").await;
    assert_replay(&t.post(INVOKE, &ext, call.clone()).await, "already_ran", &ran["invocation"]);
    let (st, r) = t.post(INVOKE, &ext, unkeyed).await;
    assert_eq!(st, 200, "the allow_once was still there: {r}");
    assert_eq!(t.runs("tools.purge.v1"), 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_held_call_takes_the_key_when_it_runs() {
    let t = start().await;
    let ext = t.external_token("Agent").await;
    let call = json!({ "action": "tools.purge.v1", "input": { "what": "logs" }, "idempotencyKey": "purge-wait", "waitMs": 8000 });
    let waiting = tokio::spawn(http("POST", t.url(INVOKE), ext.clone(), Some(call.clone())));
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    let request = loop {
        assert!(tokio::time::Instant::now() < deadline, "the held call never asked");
        let list = t.get("/api/v1/requests?status=pending").await;
        let list = list.as_array().or_else(|| list["requests"].as_array()).cloned().unwrap_or_default();
        if let Some(r) = list.first() {
            break r["id"].as_str().unwrap().to_string();
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    t.decide(&request, "allow_once").await;
    let (st, ran) = waiting.await.unwrap();
    assert_eq!((st, ran["status"].as_str()), (200, Some("ok")), "{ran}");
    assert_replay(&t.post(INVOKE, &ext, call).await, "already_ran", &ran["invocation"]);
    assert_eq!(t.runs("tools.purge.v1"), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_rule_that_now_denies_answers_before_the_receipt() {
    let t = start().await;
    let ext = t.external_token("Agent").await;
    let call = json!({ "action": "tools.send.v1", "input": {}, "idempotencyKey": "send-1" });
    let (st, r) = t.post(INVOKE, &ext, call.clone()).await;
    assert_eq!(st, 202, "{r}");
    t.decide(r["request"].as_str().unwrap(), "allow_once").await;
    let (st, r) = t.post(INVOKE, &ext, call.clone()).await;
    assert_eq!((st, r["status"].as_str()), (200, Some("ok")), "{r}");

    let (st, r) = t.post("/api/v1/rules", &t.shell, json!({ "actorKind": "external", "actionPattern": "tools.send.v1", "decision": "deny" })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.post(INVOKE, &ext, call).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!(r["error"]["code"], "denied_by_rule", "a caller no longer allowed to run it does not learn that it ran: {r}");
    assert!(r["error"]["detail"]["reason"].is_null(), "{r}");
    assert_eq!(t.runs("tools.send.v1"), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_failed_run_is_recorded_and_not_run_again() {
    let t = start().await;
    let call = json!({ "action": "tools.send.v1", "input": { "fail": true }, "idempotencyKey": "send-1" });
    let (st, failed) = t.invoke(call.clone()).await;
    assert_eq!(failed["error"]["code"], "upstream_error", "{st} {failed}");
    assert_eq!(t.runs("tools.send.v1"), 1);

    let (st, again) = t.invoke(call).await;
    assert_eq!(st, 403, "{again}");
    assert_eq!(again["error"]["code"], "conflict", "{again}");
    assert_eq!(again["error"]["detail"], json!({ "reason": "already_ran", "outcome": "error", "errorCode": "upstream_error" }));
    assert!(again["invocation"].as_str().is_some_and(|i| i.starts_with("inv")), "{again}");
    assert_eq!(t.runs("tools.send.v1"), 1, "it may have partly applied, so the same key does not run it again");

    // A new key is a real second attempt.
    let (_, r) = t.invoke(json!({ "action": "tools.send.v1", "input": { "fail": true }, "idempotencyKey": "send-2" })).await;
    assert_eq!(r["error"]["code"], "upstream_error", "{r}");
    assert_eq!(t.runs("tools.send.v1"), 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_receipt_left_pending_answers_outcome_unknown() {
    let t = start().await;
    let (st, ran) = t.invoke(json!({ "action": "tools.send.v1", "input": { "n": 1 }, "idempotencyKey": "seed" })).await;
    assert_eq!(st, 200, "{ran}");
    // What a host that stopped mid-run leaves behind: the receipt of "seed", still pending, under another key.
    let env = t.host.env();
    let mut left = env.kv_get(receipts::NS, &receipts::row("user", "seed")).unwrap().expect("the receipt of the call that ran");
    assert_eq!((left["state"].as_str(), left["outcome"].as_str()), (Some("done"), Some("ok")), "{left}");
    left["state"] = json!("pending");
    left["invocation"] = json!("inv_lost");
    left["startedAt"] = json!(1234);
    left.as_object_mut().unwrap().remove("outcome");
    env.kv_set(receipts::NS, &receipts::row("user", "lost"), &left).unwrap();

    for _ in 0..2 {
        let res = t.invoke(json!({ "action": "tools.send.v1", "input": { "n": 1 }, "idempotencyKey": "lost" })).await;
        assert_replay(&res, "outcome_unknown", &json!("inv_lost"));
        assert_eq!(res.1["error"]["detail"], json!({ "reason": "outcome_unknown", "startedAt": 1234 }));
    }
    let res = t.invoke(json!({ "action": "tools.send.v1", "input": { "n": 2 }, "idempotencyKey": "lost" })).await;
    assert_replay(&res, "idempotency_key_reused", &json!("inv_lost"));
    assert_eq!(t.runs("tools.send.v1"), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_retry_while_the_call_runs_is_in_progress() {
    let t = start().await;
    let call = json!({ "action": "tools.send.v1", "input": { "hold": true }, "idempotencyKey": "slow" });
    let running = tokio::spawn(http("POST", t.url(INVOKE), t.shell.clone(), Some(call.clone())));
    t.worker.entered.notified().await;

    let (st, r) = t.invoke(call.clone()).await;
    assert_eq!(st, 403, "{r}");
    assert_eq!((r["error"]["code"].as_str(), r["error"]["detail"]["reason"].as_str()), (Some("conflict"), Some("in_progress")), "{r}");
    assert!(r["error"]["detail"]["startedAt"].as_i64().is_some_and(|at| at > 0), "{r}");
    let original = r["invocation"].clone();

    t.worker.release.add_permits(1);
    let (st, ran) = running.await.unwrap();
    assert_eq!((st, &ran["invocation"]), (200, &original), "{ran}");
    assert_replay(&t.invoke(call).await, "already_ran", &original);
    assert_eq!(t.runs("tools.send.v1"), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_calls_with_one_key_run_once() {
    let t = start().await;
    let call = json!({ "action": "tools.send.v1", "input": { "to": "race" }, "idempotencyKey": "race" });
    let calls: Vec<_> = (0..8).map(|_| tokio::spawn(http("POST", t.url(INVOKE), t.shell.clone(), Some(call.clone())))).collect();
    let mut ran = Vec::new();
    let mut refused = Vec::new();
    for c in calls {
        let (st, r) = c.await.unwrap();
        match st {
            200 => ran.push(r),
            _ => refused.push((st, r)),
        }
    }
    assert_eq!(ran.len(), 1, "{ran:?} {refused:?}");
    assert_eq!(refused.len(), 7);
    for (st, r) in &refused {
        assert_eq!((*st, r["error"]["code"].as_str()), (403, Some("conflict")), "{r}");
        let reason = r["error"]["detail"]["reason"].as_str().unwrap();
        assert!(matches!(reason, "in_progress" | "already_ran"), "{r}");
        assert_eq!(r["invocation"], ran[0]["invocation"], "{r}");
    }
    assert_eq!(t.runs("tools.send.v1"), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_key_must_be_1_to_200_printable_characters() {
    let t = start().await;
    for bad in [String::new(), "k".repeat(201), "a\nb".to_string(), "a\u{0}b".to_string()] {
        // Refused for a read too: the key is checked before anything is known about the action.
        for action in ["tools.send.v1", "tools.list.v1"] {
            let (st, r) = t.invoke(json!({ "action": action, "idempotencyKey": bad })).await;
            assert_eq!((st, r["error"]["code"].as_str()), (400, Some("invalid_input")), "{bad:?}: {r}");
            assert_eq!(r["error"]["message"], "idempotencyKey must be 1 to 200 printable characters");
        }
    }
    assert_eq!(t.runs("tools.send.v1") + t.runs("tools.list.v1"), 0);
    let (st, r) = t.invoke(json!({ "action": "tools.send.v1", "idempotencyKey": "k".repeat(200) })).await;
    assert_eq!(st, 200, "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_sweep_forgets_receipts_after_seven_days() {
    let t = start().await;
    let call = json!({ "action": "tools.send.v1", "input": {}, "idempotencyKey": "old" });
    let (st, first) = t.invoke(call.clone()).await;
    assert_eq!(st, 200, "{first}");
    let now = mini_contract::now_ms();
    let day = 24 * 60 * 60 * 1000;

    let (st, r) = t.post("/api/v1/data-protection/retention/sweep", &t.shell, json!({ "now": now + 6 * day })).await;
    assert_eq!((st, r["report"]["receipts"].as_i64()), (200, Some(0)), "{r}");
    assert_replay(&t.invoke(call.clone()).await, "already_ran", &first["invocation"]);

    let (st, r) = t.post("/api/v1/data-protection/retention/sweep", &t.shell, json!({ "now": now + receipts::RECEIPT_MAX_AGE_MS + day })).await;
    assert_eq!((st, r["report"]["receipts"].as_i64()), (200, Some(1)), "{r}");
    assert_eq!(t.host.env().kv_get(receipts::NS, &receipts::row("user", "old")).unwrap(), None);
    // Past the window the key is new again.
    let (st, r) = t.invoke(call).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(t.runs("tools.send.v1"), 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_sends_the_key_through_actions_invoke() {
    let t = start().await;
    let (st, r) = t.post("/api/v1/apps/dev.test.tools/token", &t.shell, json!({ "instance": "i1" })).await;
    assert_eq!(st, 200, "{r}");
    let app = r["token"].as_str().unwrap().to_string();
    let call = json!({ "action": "tools.send.v1", "input": { "to": "a" }, "idempotencyKey": "app-1" });
    let (st, first) = t.post("/api/v1/cap/actions.invoke/invoke", &app, call.clone()).await;
    assert_eq!((st, first["status"].as_str()), (200, Some("ok")), "{first}");
    let (_, again) = t.post("/api/v1/cap/actions.invoke/invoke", &app, call).await;
    assert_eq!(again["status"], "denied", "{again}");
    assert_eq!(again["error"]["code"], "conflict", "{again}");
    assert_eq!(again["error"]["detail"]["reason"], "already_ran", "{again}");
    assert_eq!(again["invocation"], first["invocation"], "{again}");
    assert_eq!(t.runs("tools.send.v1"), 1);
    // The app's key is its own: the person's same key is a different call.
    let (st, r) = t.invoke(json!({ "action": "tools.send.v1", "input": { "to": "a" }, "idempotencyKey": "app-1" })).await;
    assert_eq!(st, 200, "{r}");
}
