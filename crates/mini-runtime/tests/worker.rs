use mini_contract::{
    ActivityEvent, Actor, ApprovalRequest, BoxFuture, CapOutput, Context, ErrorCode, Event, HostEnv, InstalledApp,
    InvokeRequest, InvokeResponse, Manifest, MiniError, MiniResult, Scope, ScopeKind, WorkerExecutor,
};
use mini_runtime::{Limits, QuickJsExecutor};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Default)]
struct FakeEnv {
    kv: Mutex<HashMap<(String, String), Value>>,
    activity: Mutex<Vec<ActivityEvent>>,
    invoked: Mutex<Vec<(Actor, InvokeRequest)>>,
    cap_calls: Mutex<Vec<(Actor, String, String, String)>>,
    /// What `HostEnv::app_settings` returns (the person's saved settings); `None` = trait default.
    saved_settings: Mutex<Option<Value>>,
    /// `(app, widget, data)` of every `ctx.widgets.update` (AK19).
    pushed: Mutex<Vec<(String, String, Value)>>,
}

impl HostEnv for FakeEnv {
    fn profile_dir(&self) -> PathBuf {
        std::env::temp_dir()
    }
    fn workspace_folder(&self, _: &Context) -> Option<PathBuf> {
        None
    }
    fn emit(&self, _: Event) {}
    fn log_activity(&self, event: ActivityEvent) {
        self.activity.lock().unwrap().push(event);
    }
    fn kv_get(&self, ns: &str, key: &str) -> MiniResult<Option<Value>> {
        Ok(self.kv.lock().unwrap().get(&(ns.into(), key.into())).cloned())
    }
    fn kv_set(&self, ns: &str, key: &str, value: &Value) -> MiniResult<()> {
        self.kv.lock().unwrap().insert((ns.into(), key.into()), value.clone());
        Ok(())
    }
    fn kv_delete(&self, ns: &str, key: &str) -> MiniResult<()> {
        self.kv.lock().unwrap().remove(&(ns.into(), key.into()));
        Ok(())
    }
    fn kv_list(&self, ns: &str, prefix: &str) -> MiniResult<Vec<String>> {
        Ok(self.kv.lock().unwrap().keys().filter(|(n, k)| n == ns && k.starts_with(prefix)).map(|(_, k)| k.clone()).collect())
    }
    fn vault_secret(&self, _: &str, _: &str) -> MiniResult<String> {
        Err(MiniError::forbidden("no vault in tests"))
    }
    fn app_settings(&self, _: &str, _: &Context) -> MiniResult<Value> {
        Ok(self.saved_settings.lock().unwrap().clone().unwrap_or(Value::Null))
    }
    fn widget_push(&self, app_id: &str, _c: &Context, widget: &str, _input: &Value, data: Value) -> MiniResult<Value> {
        self.pushed.lock().unwrap().push((app_id.into(), widget.into(), data));
        Ok(json!({ "accepted": true }))
    }
    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        self.invoked.lock().unwrap().push((actor, request.clone()));
        Box::pin(async move {
            match request.action.as_str() {
                "other.echo.v1" => Ok(InvokeResponse::Ok { output: json!({ "echo": request.input }), invocation: "inv_1".into() }),
                "other.secret.v1" => Ok(InvokeResponse::Denied {
                    error: MiniError::new(ErrorCode::DeniedByRule, "blocked by a rule"),
                    invocation: "inv_2".into(),
                }),
                _ => Err(MiniError::not_found("no such action")),
            }
        })
    }
    fn cap(&self, actor: Actor, app_id: String, _context: Context, capability: String, op: String, args: Value) -> BoxFuture<'static, MiniResult<CapOutput>> {
        self.cap_calls.lock().unwrap().push((actor, app_id.clone(), capability.clone(), op.clone()));
        let ns = format!("app:{app_id}:user");
        let res = match (capability.as_str(), op.as_str()) {
            ("storage.kv", "get") => {
                let key = args["key"].as_str().unwrap_or_default().to_string();
                self.kv_get(&ns, &key).map(|v| CapOutput::Json(json!({ "value": v.unwrap_or(Value::Null) })))
            }
            ("storage.kv", "set") => {
                let key = args["key"].as_str().unwrap_or_default().to_string();
                self.kv_set(&ns, &key, &args["value"]).map(|_| CapOutput::Json(json!({})))
            }
            ("model", "complete") => {
                let chunks = vec![json!({"type": "text", "text": "hel"}), json!({"type": "text", "text": "lo"}), json!({"type": "done"})];
                Ok(CapOutput::Stream(Box::pin(futures_util::stream::iter(chunks))))
            }
            _ => Err(MiniError::new(ErrorCode::CapabilityNotDeclared, format!("{capability} is not declared"))),
        };
        Box::pin(async move {
            // Make the host side genuinely async.
            tokio::time::sleep(Duration::from_millis(1)).await;
            res
        })
    }
    fn ask(&self, request: ApprovalRequest, _: u64) -> BoxFuture<'static, MiniResult<ApprovalRequest>> {
        Box::pin(async move { Ok(request) })
    }
}

struct App {
    _dir: tempfile::TempDir,
    app: InstalledApp,
}

fn app(worker: &str, actions: Value) -> App {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("worker.js"), worker).unwrap();
    let manifest: Manifest = serde_json::from_value(json!({
        "schema": "mini.app/v1", "id": "dev.test.calc", "name": "Calc", "version": "1.0.0",
        "publisher": {"id": "t", "name": "T"},
        "entry": {"worker": "worker.js"},
        "actions": actions,
        "settings": [{"key": "unit", "type": "string", "title": "Unit", "default": "cm"}],
    }))
    .unwrap();
    manifest.validate().unwrap();
    let app = InstalledApp {
        id: manifest.id.clone(),
        version: manifest.version.clone(),
        manifest,
        scope: Scope { kind: ScopeKind::User, id: None },
        enabled: true,
        required: false,
        source: "file".into(),
        sha256: "abc".into(),
        installed_at: 0,
        dir: dir.path().to_path_buf(),
    };
    App { _dir: dir, app }
}

fn action(id: &str) -> Value {
    json!({ "id": id, "title": id, "sideEffect": "none", "handler": "worker" })
}

fn ctx() -> Context {
    Context { workspace: "local:ws_1".into(), ..Default::default() }
}

/// Tests that burn CPU or measure it must not run beside each other: on a two-core machine a spinning test takes a core from the
/// "calls overlap in time" and "a trivial call uses almost no CPU" assertions. They hold this lock for their whole run.
fn serial() -> std::sync::MutexGuard<'static, ()> {
    static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

async fn run(exec: &QuickJsExecutor, a: &App, action: &str, input: Value, env: Arc<FakeEnv>) -> MiniResult<Value> {
    exec.run(a.app.clone(), action.into(), input, Actor::User, ctx(), Some("run_1".into()), env).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn abort_controller_notifies_once_and_honors_removal() {
    let a = app(r#"export default { async "calc.abort.v1"() {
        const c = new AbortController(); let fired = 0;
        const removed = () => { fired += 100; };
        c.signal.addEventListener("abort", removed);
        c.signal.removeEventListener("abort", removed);
        c.signal.addEventListener("abort", () => { fired++; }, { once: true });
        c.abort(); c.abort(); return { aborted: c.signal.aborted, fired };
    }};"#, json!([action("calc.abort.v1")]));
    let out = run(&QuickJsExecutor::new(Limits::default()), &a, "calc.abort.v1", json!({}), Arc::new(FakeEnv::default())).await.unwrap();
    assert_eq!(out, json!({"aborted": true, "fired": 1}));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn arithmetic_and_ctx_fields() {
    let a = app(
        r#"export default {
            async "calc.add.v1"(input, ctx) {
                return { sum: input.a + input.b, actor: ctx.actor.kind, ws: ctx.context.workspace, task: ctx.task,
                         unit: ctx.settings.unit, app: ctx.app.id, uuid: crypto.randomUUID().length,
                         text: new TextDecoder().decode(new TextEncoder().encode("héllo ✓")) };
            },
        };"#,
        json!([action("calc.add.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits::default());
    let env = Arc::new(FakeEnv::default());
    let out = run(&exec, &a, "calc.add.v1", json!({"a": 2, "b": 40}), env.clone()).await.unwrap();
    assert_eq!(out["sum"], 42);
    assert_eq!(out["actor"], "user");
    assert_eq!(out["ws"], "local:ws_1");
    assert_eq!(out["task"], "run_1");
    assert_eq!(out["unit"], "cm");
    assert_eq!(out["app"], "dev.test.calc");
    assert_eq!(out["uuid"], 36);
    assert_eq!(out["text"], "héllo ✓");
    // Second call uses cached bytecode.
    assert_eq!(exec.cached_apps(), 1);
    let out = run(&exec, &a, "calc.add.v1", json!({"a": 1, "b": 1}), env).await.unwrap();
    assert_eq!(out["sum"], 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ctx_settings_merge_saved_values_over_defaults() {
    let a = app(
        r#"export default { async "calc.unit.v1"(input, ctx) { return { unit: ctx.settings.unit, extra: ctx.settings.extra ?? null }; } };"#,
        json!([action("calc.unit.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits::default());
    let env = Arc::new(FakeEnv::default());
    // The host knows nothing (Null): manifest defaults only.
    let out = run(&exec, &a, "calc.unit.v1", json!({}), env.clone()).await.unwrap();
    assert_eq!(out, json!({ "unit": "cm", "extra": null }));
    // Saved values win over defaults; a null value keeps the default.
    *env.saved_settings.lock().unwrap() = Some(json!({ "unit": "in", "extra": "x" }));
    let out = run(&exec, &a, "calc.unit.v1", json!({}), env.clone()).await.unwrap();
    assert_eq!(out, json!({ "unit": "in", "extra": "x" }));
    *env.saved_settings.lock().unwrap() = Some(json!({ "unit": null }));
    let out = run(&exec, &a, "calc.unit.v1", json!({}), env).await.unwrap();
    assert_eq!(out["unit"], "cm");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stop_cancels_running_calls_of_the_app() {
    let _serial = serial();
    let a = app(
        r#"export default {
            async "calc.hang.v1"() { await new Promise(() => {}); },
            async "calc.spin.v1"() { for (;;) {} },
            async "calc.add.v1"(i) { return { sum: i.a + i.b }; },
        };"#,
        json!([
            json!({ "id": "calc.hang.v1", "title": "h", "sideEffect": "none", "handler": "worker", "timeoutMs": 20000 }),
            json!({ "id": "calc.spin.v1", "title": "s", "sideEffect": "none", "handler": "worker", "timeoutMs": 20000 }),
            action("calc.add.v1"),
        ]),
    );
    let exec = Arc::new(QuickJsExecutor::new(Limits::default()));
    let env = Arc::new(FakeEnv::default());
    assert_eq!(exec.stop("dev.test.calc"), 0, "nothing running yet");
    let started = Instant::now();
    let mut jobs = Vec::new();
    for act in ["calc.hang.v1", "calc.spin.v1"] {
        let (exec, a, env) = (exec.clone(), a.app.clone(), env.clone());
        jobs.push(tokio::spawn(async move { exec.run(a, act.into(), json!({}), Actor::User, ctx(), None, env).await }));
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(exec.stop("dev.other"), 0, "other apps are untouched");
    assert_eq!(exec.stop("dev.test.calc"), 2);
    for j in jobs {
        let err = j.await.unwrap().unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict, "{err:?}");
        assert!(err.message.contains("stopped"));
    }
    assert!(started.elapsed() < Duration::from_secs(8), "stop must not wait for the 20 s timeout");
    // The app still works afterwards.
    let out = exec.run(a.app.clone(), "calc.add.v1".into(), json!({"a": 1, "b": 2}), Actor::User, ctx(), None, env).await.unwrap();
    assert_eq!(out["sum"], 3);
    assert_eq!(exec.stop("dev.test.calc"), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn kv_round_trip_through_host_env() {
    let a = app(
        r#"export default {
            async "notes.create.v1"(input, ctx) {
                const list = (await ctx.cap("storage.kv", "get", { key: "notes" })).value ?? [];
                const id = "n_" + (list.length + 1);
                list.push({ id, text: input.text });
                await ctx.cap("storage.kv", "set", { key: "notes", value: list });
                console.log("created", id, { n: list.length });
                return { id, count: list.length };
            },
            async "notes.stream.v1"(input, ctx) {
                const chunks = await ctx.cap("model", "complete", { messages: [] });
                return { text: chunks.filter(c => c.type === "text").map(c => c.text).join("") };
            },
        };"#,
        json!([action("notes.create.v1"), action("notes.stream.v1")]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    let out = run(&exec, &a, "notes.create.v1", json!({"text": "hi"}), env.clone()).await.unwrap();
    assert_eq!(out, json!({"id": "n_1", "count": 1}));
    let out = run(&exec, &a, "notes.create.v1", json!({"text": "again"}), env.clone()).await.unwrap();
    assert_eq!(out["count"], 2);
    let stored = env.kv_get("app:dev.test.calc:user", "notes").unwrap().unwrap();
    assert_eq!(stored[1]["text"], "again");
    // ctx.cap is called as the original actor for the worker's app.
    let calls = env.cap_calls.lock().unwrap().clone();
    assert_eq!(calls[0].0, Actor::User);
    assert_eq!(calls[0].1, "dev.test.calc");
    // console.log went to the activity log as one event per call.
    let act = env.activity.lock().unwrap().clone();
    assert_eq!(act.len(), 2);
    assert_eq!(act[0].kind, "worker.log");
    assert!(act[0].detail["logs"][0]["text"].as_str().unwrap().contains("created n_1"));
    // Streams are collected into arrays of chunks.
    let out = run(&exec, &a, "notes.stream.v1", json!({}), env).await.unwrap();
    assert_eq!(out["text"], "hello");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn invoke_another_action() {
    let a = app(
        r#"export default {
            async "calc.relay.v1"(input, ctx) {
                const r = await ctx.invoke("other.echo.v1", { x: input.x });
                let denied = null;
                try { await ctx.invoke("other.secret.v1", {}); } catch (e) { denied = e.code; }
                return { r, denied };
            },
        };"#,
        json!([action("calc.relay.v1")]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    let out = run(&exec, &a, "calc.relay.v1", json!({"x": 7}), env.clone()).await.unwrap();
    assert_eq!(out["r"]["echo"]["x"], 7);
    assert_eq!(out["denied"], "denied_by_rule");
    let inv = env.invoked.lock().unwrap().clone();
    // A user-triggered worker calls other actions as its app, in the same context and task.
    assert_eq!(inv[0].0, Actor::App { app_id: "dev.test.calc".into() });
    assert_eq!(inv[0].1.context.as_ref().unwrap().workspace, "local:ws_1");
    assert_eq!(inv[0].1.task.as_deref(), Some("run_1"));

    // An agent stays the agent.
    let agent = Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() };
    exec.run(a.app.clone(), "calc.relay.v1".into(), json!({"x": 1}), agent.clone(), ctx(), None, env.clone()).await.unwrap();
    assert_eq!(env.invoked.lock().unwrap()[2].0, agent);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn exceptions_map_to_worker_error() {
    let a = app(
        r#"function deep() { throw new TypeError("bad input: " + 1); }
        export default {
            async "calc.fail.v1"() { console.warn("about to fail"); deep(); },
            async "calc.cap.v1"(i, ctx) { return await ctx.cap("host.fs", "read", { path: "/etc/passwd" }); },
            async "calc.syntax.v1"() { return 1; },
        };"#,
        json!([action("calc.fail.v1"), action("calc.cap.v1"), action("calc.missing.v1")]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    let e = run(&exec, &a, "calc.fail.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError);
    assert_eq!(e.message, "bad input: 1");
    let d = e.detail.unwrap();
    assert!(d["stack"].as_str().unwrap().contains("deep"), "{d}");
    assert_eq!(d["name"], "TypeError");
    assert_eq!(d["logs"][0]["level"], "warn");
    // Host errors keep their code when the worker does not catch them.
    let e = run(&exec, &a, "calc.cap.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::CapabilityNotDeclared);
    // Declared in the manifest but not exported by the worker.
    let e = run(&exec, &a, "calc.missing.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    // Not declared in the manifest at all.
    let e = run(&exec, &a, "calc.syntax.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);

    // Syntax errors and imports surface as worker errors.
    let b = app("export default { async \"x.y.v1\"() { return ( } };", json!([action("x.y.v1")]));
    let e = run(&exec, &b, "x.y.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError, "{e:?}");
    let c = app("import fs from \"fs\"; export default { async \"x.y.v1\"() { return 1 } };", json!([action("x.y.v1")]));
    let e = run(&exec, &c, "x.y.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError, "{e:?}");
    // No eval.
    let d = app("export default { async \"x.y.v1\"() { return typeof eval } };", json!([action("x.y.v1")]));
    assert_eq!(run(&exec, &d, "x.y.v1", json!({}), env).await.unwrap(), json!("undefined"));
}

/// A designed refusal is an Error with a Mini `code` (`Object.assign(new Error(msg), { code: "conflict" })`): it keeps its
/// code and message, so the host answers 409 and the person reads the message. Anything else stays a `WorkerError` (500).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn typed_refusals_keep_their_code_and_crashes_stay_worker_errors() {
    let a = app(
        r#"export default {
            async "calc.busy.v1"() { throw Object.assign(new Error("A block is already active"), { code: "conflict", detail: { reason: "busy" } }); },
            async "calc.odd.v1"() { throw Object.assign(new Error("odd code"), { code: "no_such_code" }); },
            async "calc.crash.v1"() { null.x; },
        };"#,
        json!([action("calc.busy.v1"), action("calc.odd.v1"), action("calc.crash.v1")]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    let e = run(&exec, &a, "calc.busy.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::Conflict, "A block is already active"), "{e:?}");
    assert_eq!(e.code.http_status(), 409);
    assert_eq!(e.detail.unwrap()["detail"]["reason"], "busy");
    // An unknown code is not trusted: it stays a crash.
    let e = run(&exec, &a, "calc.odd.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError, "{e:?}");
    let e = run(&exec, &a, "calc.crash.v1", json!({}), env).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError, "{e:?}");
    assert_eq!(e.code.http_status(), 500);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn timeout_on_infinite_loop() {
    let _serial = serial();
    let a = app(
        r#"export default {
            async "calc.spin.v1"() { for (;;) {} },
            async "calc.wait.v1"() { await new Promise(r => setTimeout(r, 60000)); return 1; },
        };"#,
        json!([
            { "id": "calc.spin.v1", "title": "spin", "sideEffect": "none", "handler": "worker", "timeoutMs": 300 },
            { "id": "calc.wait.v1", "title": "wait", "sideEffect": "none", "handler": "worker", "timeoutMs": 300 }
        ]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    let t = Instant::now();
    let e = run(&exec, &a, "calc.spin.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Timeout);
    assert!(t.elapsed() < Duration::from_secs(3), "{:?}", t.elapsed());
    // Timers are bounded by the deadline too.
    let t = Instant::now();
    let e = run(&exec, &a, "calc.wait.v1", json!({}), env).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Timeout);
    assert!(t.elapsed() < Duration::from_secs(3));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn memory_limit_on_huge_allocation() {
    let _serial = serial();
    let a = app(
        r#"export default {
            async "calc.hog.v1"() { const a = []; for (;;) a.push(new Array(1 << 20).fill(1.5)); },
            async "calc.ok.v1"() { return "fine"; },
        };"#,
        json!([action("calc.hog.v1"), action("calc.ok.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits { heap_bytes: 16 * 1024 * 1024, ..Limits::default() });
    let env = Arc::new(FakeEnv::default());
    let e = run(&exec, &a, "calc.hog.v1", json!({}), env.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError);
    assert!(e.message.contains("memory"), "{}", e.message);
    // The executor keeps working afterwards.
    assert_eq!(run(&exec, &a, "calc.ok.v1", json!({}), env).await.unwrap(), json!("fine"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn concurrent_calls_run_in_parallel() {
    let _serial = serial();
    let a = app(
        r#"export default {
            async "calc.slow.v1"(input) { await new Promise(r => setTimeout(r, 400)); return input.n * 2; },
            async "calc.busy.v1"(input) { const start = Date.now(); const end = start + 400; while (Date.now() < end) {} return [start, Date.now()]; },
        };"#,
        json!([action("calc.slow.v1"), action("calc.busy.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits { threads: 2, ..Limits::default() });
    let env = Arc::new(FakeEnv::default());
    // Warm the cache so both calls do the same work.
    run(&exec, &a, "calc.slow.v1", json!({"n": 0}), env.clone()).await.unwrap();

    let t = Instant::now();
    let (x, y) = tokio::join!(
        run(&exec, &a, "calc.slow.v1", json!({"n": 1}), env.clone()),
        run(&exec, &a, "calc.slow.v1", json!({"n": 2}), env.clone())
    );
    assert_eq!((x.unwrap(), y.unwrap()), (json!(2), json!(4)));
    assert!(t.elapsed() < Duration::from_millis(750), "awaiting calls overlap: {:?}", t.elapsed());

    // CPU-bound calls land on different pool threads.
    let t = Instant::now();
    let (x, y) = tokio::join!(
        run(&exec, &a, "calc.busy.v1", json!({"n": 1}), env.clone()),
        run(&exec, &a, "calc.busy.v1", json!({"n": 2}), env.clone())
    );
    let (x, y) = (x.unwrap(), y.unwrap());
    let (s1, e1, s2, e2) = (x[0].as_i64().unwrap(), x[1].as_i64().unwrap(), y[0].as_i64().unwrap(), y[1].as_i64().unwrap());
    assert!(s2 < e1 && s1 < e2, "busy calls should overlap in time: {x} {y}");
    let _ = t;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cache_invalidates_on_change_and_paths_are_confined() {
    let mut a = app(r#"export default { async "calc.v.v1"() { return 1; } };"#, json!([action("calc.v.v1")]));
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    assert_eq!(run(&exec, &a, "calc.v.v1", json!({}), env.clone()).await.unwrap(), json!(1));
    // New version on disk (dev reload or update) is picked up.
    std::fs::write(a.app.dir.join("worker.js"), r#"export default { async "calc.v.v1"() { return 22; } };"#).unwrap();
    a.app.version = "1.0.1".into();
    assert_eq!(run(&exec, &a, "calc.v.v1", json!({}), env.clone()).await.unwrap(), json!(22));

    a.app.manifest.entry.worker = Some("../escape.js".into());
    let e = run(&exec, &a, "calc.v.v1", json!({}), env).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
}

/// AK19: the executor reports the CPU a call used (JavaScript running, not waiting for the host) and the heap it ended with, and
/// `ctx.widgets.update` reaches the host.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn run_measured_reports_cpu_not_waiting_and_widget_push_reaches_the_host() {
    let _serial = serial();
    let a = app(
        r#"export default {
            async "calc.fast.v1"() { return { kind: "metric", value: 1 }; },
            async "calc.spin.v1"() { const t = Date.now(); while (Date.now() - t < 120) {} return { kind: "metric", value: 2 }; },
            async "calc.wait.v1"(i, ctx) { await ctx.cap("storage.kv", "get", { key: "a" }); await new Promise((r) => setTimeout(r, 150)); return { kind: "metric", value: 3 }; },
            async "calc.push.v1"(i, ctx) { return await ctx.widgets.update("live", { kind: "metric", value: 9 }); },
        };"#,
        json!([action("calc.fast.v1"), action("calc.spin.v1"), action("calc.wait.v1"), action("calc.push.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits::default());
    let env = Arc::new(FakeEnv::default());
    let measured = |name: &'static str| {
        let (exec, a, env) = (exec.clone(), &a.app, env.clone());
        async move { exec.run_measured(a.clone(), name.into(), json!({}), Actor::User, ctx(), None, env).await.unwrap() }
    };
    let (_, fast) = measured("calc.fast.v1").await;
    let (out, spin) = measured("calc.spin.v1").await;
    let (_, wait) = measured("calc.wait.v1").await;
    assert_eq!(out["value"], 2);
    assert!(fast.cpu_micros < 30_000, "a trivial call uses almost nothing: {fast:?}");
    assert!(spin.cpu_micros >= 100_000, "a 120 ms spin is counted: {spin:?}");
    assert!(wait.cpu_micros < 40_000, "150 ms of waiting for the host and a timer is not CPU: {wait:?}");
    assert!(spin.heap_bytes > 0, "the heap is reported: {spin:?}");
    let r = run(&exec, &a, "calc.push.v1", json!({}), env.clone()).await.unwrap();
    assert_eq!(r["accepted"], true);
    assert_eq!(env.pushed.lock().unwrap()[0], ("dev.test.calc".to_string(), "live".to_string(), json!({ "kind": "metric", "value": 9 })));
}

#[tokio::test]
async fn worker_receives_host_deadline_and_fresh_context_each_call() {
    let a = app(
        r#"let calls = 0; export default { async "calc.deadline.v1"(_, ctx) {
          return { calls: ++calls, remaining: ctx.deadlineAt - Date.now() };
        } }"#,
        json!([action("calc.deadline.v1")]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    for _ in 0..2 {
        let out = run(&exec, &a, "calc.deadline.v1", json!({}), env.clone()).await.unwrap();
        assert_eq!(out["calls"], 1);
        let remaining = out["remaining"].as_i64().unwrap();
        assert!(remaining > 0 && remaining <= 30_000);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn intl_answers_from_the_bundled_zone_database_not_the_host_zone() {
    let a = app(
        r#"export default { async "calc.intl.v1"() {
            const at = Date.UTC(2026, 0, 5, 9, 5, 3);
            const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(at);
            return {
                kind: typeof Intl,
                kolkata: new Date(at).toLocaleTimeString("en-US", { timeZone: "Asia/Kolkata" }),
                parts: parts.filter((p) => p.type !== "literal").map((p) => p.value),
                bad: (() => { try { new Intl.DateTimeFormat("en-US", { timeZone: "Nope/Zone" }); return "accepted"; } catch (e) { return e.name; } })(),
                grouped: (1234567.891).toLocaleString("en-US"),
                numeric: ["file10", "file2"].sort((x, y) => x.localeCompare(y, undefined, { numeric: true })),
            };
        }};"#,
        json!([action("calc.intl.v1")]),
    );
    let out = run(&QuickJsExecutor::new(Limits::default()), &a, "calc.intl.v1", json!({}), Arc::new(FakeEnv::default())).await.unwrap();
    assert_eq!(
        out,
        json!({"kind": "object", "kolkata": "2:35:03 PM", "parts": ["14", "35"], "bad": "RangeError", "grouped": "1,234,567.891", "numeric": ["file2", "file10"]})
    );
}
