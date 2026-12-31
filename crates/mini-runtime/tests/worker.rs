use mini_contract::{
    ActivityEvent, Actor, ApprovalRequest, BoxFuture, CapOutput, Context, ErrorCode, Event,
    HostEnv, InstalledApp, InvokeRequest, InvokeResponse, Manifest, MiniError, MiniResult, Scope,
    ScopeKind, WorkerExecutor,
};
use mini_runtime::{Limits, QuickJsExecutor};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type CleanupBarrier = (
    tokio::sync::oneshot::Sender<()>,
    std::sync::mpsc::Receiver<()>,
);
type NestedWorker = (QuickJsExecutor, InstalledApp, std::sync::Weak<FakeEnv>);

/// Says whether the host's side of a paced stream is still there.
struct OpenFlag(Arc<AtomicBool>);
impl Drop for OpenFlag {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Default)]
struct FakeEnv {
    had: Arc<AtomicUsize>,
    open: Arc<AtomicBool>,
    kv: Mutex<HashMap<(String, String), Value>>,
    activity: Mutex<Vec<ActivityEvent>>,
    invoked: Mutex<Vec<(Actor, InvokeRequest)>>,
    cap_calls: Mutex<Vec<(Actor, String, String, String)>>,
    /// What `HostEnv::app_settings` returns (the person's saved settings); `None` = trait default.
    saved_settings: Mutex<Option<Value>>,
    /// What `HostEnv::person_country` returns.
    country: Mutex<Option<String>>,
    /// `(app, widget, data)` of every `ctx.widgets.update` (AK19).
    pushed: Mutex<Vec<(String, String, Value)>>,
    nested: Mutex<Option<NestedWorker>>,
    cleanup_barrier: Mutex<Option<CleanupBarrier>>,
    /// Busy time each `log_activity` takes, standing in for the host's SQLite insert (perf bench only).
    log_cost: Mutex<Duration>,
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
        if event.action.as_deref() == Some("calc.hold.v1") {
            let barrier = self.cleanup_barrier.lock().unwrap().take();
            if let Some((entered, release)) = barrier {
                let _ = entered.send(());
                let _ = release.recv_timeout(Duration::from_secs(5));
            }
        }
        let cost = *self.log_cost.lock().unwrap();
        let start = Instant::now();
        while start.elapsed() < cost {
            std::hint::spin_loop();
        }
        self.activity.lock().unwrap().push(event);
    }
    fn kv_get(&self, ns: &str, key: &str) -> MiniResult<Option<Value>> {
        Ok(self
            .kv
            .lock()
            .unwrap()
            .get(&(ns.into(), key.into()))
            .cloned())
    }
    fn kv_set(&self, ns: &str, key: &str, value: &Value) -> MiniResult<()> {
        self.kv
            .lock()
            .unwrap()
            .insert((ns.into(), key.into()), value.clone());
        Ok(())
    }
    fn kv_delete(&self, ns: &str, key: &str) -> MiniResult<()> {
        self.kv.lock().unwrap().remove(&(ns.into(), key.into()));
        Ok(())
    }
    fn kv_list(&self, ns: &str, prefix: &str) -> MiniResult<Vec<String>> {
        Ok(self
            .kv
            .lock()
            .unwrap()
            .keys()
            .filter(|(n, k)| n == ns && k.starts_with(prefix))
            .map(|(_, k)| k.clone())
            .collect())
    }
    fn vault_secret(&self, _: &str, _: &str) -> MiniResult<String> {
        Err(MiniError::forbidden("no vault in tests"))
    }
    fn person_country(&self) -> Option<String> {
        self.country.lock().unwrap().clone()
    }
    fn app_settings(&self, _: &str, _: &Context) -> MiniResult<Value> {
        Ok(self
            .saved_settings
            .lock()
            .unwrap()
            .clone()
            .unwrap_or(Value::Null))
    }
    fn widget_push(
        &self,
        app_id: &str,
        _c: &Context,
        widget: &str,
        _input: &Value,
        data: Value,
    ) -> MiniResult<Value> {
        self.pushed
            .lock()
            .unwrap()
            .push((app_id.into(), widget.into(), data));
        Ok(json!({ "accepted": true }))
    }
    fn invoke(
        &self,
        actor: Actor,
        request: InvokeRequest,
    ) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        self.invoked.lock().unwrap().push((actor, request.clone()));
        let nested = self.nested.lock().unwrap().clone();
        Box::pin(async move {
            match request.action.as_str() {
                "other.nested.v1" => {
                    let (exec, app, env) = nested.expect("nested fixture");
                    let output = exec
                        .run(
                            app,
                            "calc.child.v1".into(),
                            json!({}),
                            Actor::User,
                            ctx(),
                            None,
                            env.upgrade().unwrap(),
                        )
                        .await?;
                    Ok(InvokeResponse::Ok {
                        output,
                        invocation: "inv_nested".into(),
                    })
                }
                "other.echo.v1" => Ok(InvokeResponse::Ok {
                    output: json!({ "echo": request.input }),
                    invocation: "inv_1".into(),
                }),
                "other.secret.v1" => Ok(InvokeResponse::Denied {
                    error: MiniError::new(ErrorCode::DeniedByRule, "blocked by a rule"),
                    invocation: "inv_2".into(),
                }),
                _ => Err(MiniError::not_found("no such action")),
            }
        })
    }
    fn cap(
        &self,
        actor: Actor,
        app_id: String,
        _context: Context,
        capability: String,
        op: String,
        args: Value,
    ) -> BoxFuture<'static, MiniResult<CapOutput>> {
        self.cap_calls.lock().unwrap().push((
            actor,
            app_id.clone(),
            capability.clone(),
            op.clone(),
        ));
        let ns = format!("app:{app_id}:user");
        let res = match (capability.as_str(), op.as_str()) {
            ("storage.kv", "get") => {
                let key = args["key"].as_str().unwrap_or_default().to_string();
                self.kv_get(&ns, &key)
                    .map(|v| CapOutput::Json(json!({ "value": v.unwrap_or(Value::Null) })))
            }
            ("storage.kv", "set") => {
                let key = args["key"].as_str().unwrap_or_default().to_string();
                self.kv_set(&ns, &key, &args["value"])
                    .map(|_| CapOutput::Json(json!({})))
            }
            ("model", "complete") => {
                let chunks = vec![
                    json!({"type": "text", "text": "hel"}),
                    json!({"type": "text", "text": "lo"}),
                    json!({"type": "done"}),
                ];
                Ok(CapOutput::Stream(Box::pin(futures_util::stream::iter(
                    chunks,
                ))))
            }
            // A stream that sends its next part only once the worker has said it had the one before, then fails or stays quiet.
            ("model", "had") => {
                self.had.fetch_add(1, Ordering::SeqCst);
                Ok(CapOutput::Json(json!({})))
            }
            ("model", "paced") => {
                let had = self.had.clone();
                let quiet = args["quiet"] == true;
                let open = OpenFlag(self.open.clone());
                self.open.store(true, Ordering::SeqCst);
                Ok(CapOutput::Stream(Box::pin(futures_util::stream::unfold(
                    (0usize, open),
                    move |(n, open)| {
                        let had = had.clone();
                        async move {
                            while had.load(Ordering::SeqCst) < n || (quiet && n > 0) {
                                tokio::time::sleep(Duration::from_millis(2)).await;
                            }
                            (n < 3).then(|| (json!({"text": n.to_string()}), (n + 1, open)))
                        }
                    },
                ))))
            }
            _ => Err(MiniError::new(
                ErrorCode::CapabilityNotDeclared,
                format!("{capability} is not declared"),
            )),
        };
        Box::pin(async move {
            // Make the host side genuinely async.
            tokio::time::sleep(Duration::from_millis(1)).await;
            res
        })
    }
    fn ask(
        &self,
        request: ApprovalRequest,
        _: u64,
    ) -> BoxFuture<'static, MiniResult<ApprovalRequest>> {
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
        manifest: manifest.into(),
        scope: Scope {
            kind: ScopeKind::User,
            id: None,
        },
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
    Context {
        workspace: "local:ws_1".into(),
        ..Default::default()
    }
}

/// Tests that burn CPU or measure it must not run beside each other: on a two-core machine a spinning test takes a core from the
/// "calls overlap in time" and "a trivial call uses almost no CPU" assertions. They hold this lock for their whole run.
/// An async lock, because the guard is held across awaits; unlike std's it is never poisoned by a failed test.
async fn serial() -> tokio::sync::MutexGuard<'static, ()> {
    static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    SERIAL.lock().await
}

async fn run(
    exec: &QuickJsExecutor,
    a: &App,
    action: &str,
    input: Value,
    env: Arc<FakeEnv>,
) -> MiniResult<Value> {
    exec.run(
        a.app.clone(),
        action.into(),
        input,
        Actor::User,
        ctx(),
        Some("run_1".into()),
        env,
    )
    .await
}

/// A computer that travels: the hours a worker sees are those of the zone the machine is in now, not of the one Mini was started in.
/// The zone belongs to the whole process, so the test runs itself again in a process of its own.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dates_follow_a_time_zone_that_changes_while_running() {
    const ALONE: &str = "MINI_TEST_ZONE_ALONE";
    if std::env::var_os(ALONE).is_none() {
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "dates_follow_a_time_zone_that_changes_while_running", "--nocapture"])
            .env(ALONE, "1")
            .env("TZ", "UTC0")
            .output()
            .unwrap();
        assert!(out.status.success(), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        return;
    }
    let a = app(
        r#"export default { "calc.hour.v1": () => ({ hour: new Date(1798132800000).getHours(), offset: new Date(1798132800000).getTimezoneOffset() }) };"#,
        json!([action("calc.hour.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits::default());
    let env = Arc::new(FakeEnv::default());
    let was = run(&exec, &a, "calc.hour.v1", json!({}), env.clone()).await.unwrap();
    assert_eq!(was, json!({ "hour": 17, "offset": 0 }));
    std::env::set_var("TZ", "IST-5:30");
    let now = run(&exec, &a, "calc.hour.v1", json!({}), env).await.unwrap();
    assert_eq!(now, json!({ "hour": 22, "offset": -330 }));
}

/// An app's own tests run in Node, which has more than a worker here does. A worker that trips over the difference while it loads takes
/// every action, widget and search of its app with it, so each one that is built is loaded in the real runtime.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_app_worker_that_is_built_loads() {
    let apps = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps");
    let exec = QuickJsExecutor::new(Limits::default());
    let (mut loaded, mut broken) = (0, Vec::new());
    for entry in std::fs::read_dir(apps).unwrap().flatten() {
        let Ok(worker) = std::fs::read_to_string(entry.path().join("dist/worker.js")) else {
            continue;
        };
        let mut a = app(&worker, json!([action("nobody.has.this.v1")]));
        // The runtime keeps compiled code by app and hash: with the same ones for all, only the first would be loaded.
        a.app.id = format!("dev.test.{}", entry.file_name().to_string_lossy());
        a.app.sha256 = a.app.id.clone();
        // It gets as far as looking for the action only once the whole module has run.
        let said = run(
            &exec,
            &a,
            "nobody.has.this.v1",
            json!({}),
            Arc::new(FakeEnv::default()),
        )
        .await
        .expect_err("no app has it")
        .message;
        if said.contains("nobody.has.this.v1") {
            loaded += 1;
        } else {
            broken.push(format!("{}: {said}", entry.file_name().to_string_lossy()));
        }
    }
    assert!(broken.is_empty(), "these workers do not load: {broken:#?}");
    println!("{loaded} workers loaded");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn abort_controller_notifies_once_and_honors_removal() {
    let a = app(
        r#"export default { async "calc.abort.v1"() {
        const c = new AbortController(); let fired = 0;
        const removed = () => { fired += 100; };
        c.signal.addEventListener("abort", removed);
        c.signal.removeEventListener("abort", removed);
        c.signal.addEventListener("abort", () => { fired++; }, { once: true });
        c.abort(); c.abort(); return { aborted: c.signal.aborted, fired };
    }};"#,
        json!([action("calc.abort.v1")]),
    );
    let out = run(
        &QuickJsExecutor::new(Limits::default()),
        &a,
        "calc.abort.v1",
        json!({}),
        Arc::new(FakeEnv::default()),
    )
    .await
    .unwrap();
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
    let out = run(
        &exec,
        &a,
        "calc.add.v1",
        json!({"a": 2, "b": 40}),
        env.clone(),
    )
    .await
    .unwrap();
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
    let out = run(&exec, &a, "calc.add.v1", json!({"a": 1, "b": 1}), env)
        .await
        .unwrap();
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
    let out = run(&exec, &a, "calc.unit.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(out, json!({ "unit": "cm", "extra": null }));
    // Saved values win over defaults; a null value keeps the default.
    *env.saved_settings.lock().unwrap() = Some(json!({ "unit": "in", "extra": "x" }));
    let out = run(&exec, &a, "calc.unit.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(out, json!({ "unit": "in", "extra": "x" }));
    *env.saved_settings.lock().unwrap() = Some(json!({ "unit": null }));
    let out = run(&exec, &a, "calc.unit.v1", json!({}), env)
        .await
        .unwrap();
    assert_eq!(out["unit"], "cm");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_worker_is_told_the_country_at_each_call() {
    let a = app(
        r#"export default { async "calc.where.v1"() { const said = globalThis.miniCountry ?? null; try { globalThis.miniCountry = "XX"; } catch {} return { said, after: globalThis.miniCountry ?? null }; } };"#,
        json!([action("calc.where.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits::default());
    let env = Arc::new(FakeEnv::default());
    // Nothing chosen: there is no such name.
    let out = run(&exec, &a, "calc.where.v1", json!({}), env.clone()).await.unwrap();
    assert_eq!(out["said"], Value::Null);
    // Chosen while Mini runs: the next call has it, and a worker cannot change it.
    for country in ["US", "IN"] {
        *env.country.lock().unwrap() = Some(country.to_owned());
        let out = run(&exec, &a, "calc.where.v1", json!({}), env.clone()).await.unwrap();
        assert_eq!(out, json!({ "said": country, "after": country }));
    }
}

/// A date a worker writes without naming a locale goes in the order of the person's country, as a page's does.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_date_with_no_locale_named_goes_in_the_countrys_order() {
    let a = app(
        r#"const at = new Date(Date.UTC(2026, 11, 5, 16, 5)), zone = { timeZone: "UTC" };
        // Made before the call begins, so before the country is told.
        const early = new Intl.DateTimeFormat(undefined, { ...zone, day: "numeric", month: "short" });
        export default { async "calc.when.v1"() { return {
            early: early.format(at),
            long: at.toLocaleDateString([], { ...zone, weekday: "long", day: "numeric", month: "long", year: "numeric" }),
            digits: at.toLocaleDateString(undefined, zone),
            clock: at.toLocaleString(undefined, { ...zone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
            order: early.formatToParts(at).map((p) => p.type).filter((t) => t !== "literal"),
            named: at.toLocaleDateString("en-US", { ...zone, day: "numeric", month: "short" }),
            number: (1234.5).toLocaleString(),
        }; } };"#,
        json!([action("calc.when.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits::default());
    let env = Arc::new(FakeEnv::default());
    let us = json!({
        "early": "Dec 5", "long": "Saturday, December 5, 2026", "digits": "12/5/2026", "clock": "Dec 5, 4:05 PM",
        "order": ["month", "day"], "named": "Dec 5", "number": "1,234.5"
    });
    for country in [None, Some("US"), Some("PH")] {
        *env.country.lock().unwrap() = country.map(str::to_owned);
        assert_eq!(run(&exec, &a, "calc.when.v1", json!({}), env.clone()).await.unwrap(), us, "{country:?}");
    }
    for country in ["IN", "DE"] {
        *env.country.lock().unwrap() = Some(country.to_owned());
        let out = run(&exec, &a, "calc.when.v1", json!({}), env.clone()).await.unwrap();
        assert_eq!(
            out,
            json!({
                "early": "5 Dec", "long": "Saturday 5 December 2026", "digits": "05/12/2026", "clock": "5 Dec, 4:05 PM",
                "order": ["day", "month"], "named": "Dec 5", "number": "1,234.5"
            }),
            "{country}"
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stop_cancels_running_calls_of_the_app() {
    let _serial = serial().await;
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
        jobs.push(tokio::spawn(async move {
            exec.run(a, act.into(), json!({}), Actor::User, ctx(), None, env)
                .await
        }));
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(exec.stop("dev.other"), 0, "other apps are untouched");
    assert_eq!(exec.stop("dev.test.calc"), 2);
    for j in jobs {
        let err = j.await.unwrap().unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict, "{err:?}");
        assert!(err.message.contains("stopped"));
    }
    assert!(
        started.elapsed() < Duration::from_secs(8),
        "stop must not wait for the 20 s timeout"
    );
    // The app still works afterwards.
    let out = exec
        .run(
            a.app.clone(),
            "calc.add.v1".into(),
            json!({"a": 1, "b": 2}),
            Actor::User,
            ctx(),
            None,
            env,
        )
        .await
        .unwrap();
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
    let out = run(
        &exec,
        &a,
        "notes.create.v1",
        json!({"text": "hi"}),
        env.clone(),
    )
    .await
    .unwrap();
    assert_eq!(out, json!({"id": "n_1", "count": 1}));
    let out = run(
        &exec,
        &a,
        "notes.create.v1",
        json!({"text": "again"}),
        env.clone(),
    )
    .await
    .unwrap();
    assert_eq!(out["count"], 2);
    let stored = env
        .kv_get("app:dev.test.calc:user", "notes")
        .unwrap()
        .unwrap();
    assert_eq!(stored[1]["text"], "again");
    // ctx.cap is called as the original actor for the worker's app.
    let calls = env.cap_calls.lock().unwrap().clone();
    assert_eq!(calls[0].0, Actor::User);
    assert_eq!(calls[0].1, "dev.test.calc");
    // console.log went to the activity log as one event per call.
    let act = env.activity.lock().unwrap().clone();
    assert_eq!(act.len(), 2);
    assert_eq!(act[0].kind, "worker.log");
    assert!(act[0].detail["logs"][0]["text"]
        .as_str()
        .unwrap()
        .contains("created n_1"));
    // Streams are collected into arrays of chunks.
    let out = run(&exec, &a, "notes.stream.v1", json!({}), env)
        .await
        .unwrap();
    assert_eq!(out["text"], "hello");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_stream_is_read_as_it_comes_and_stops_when_left() {
    let a = app(
        r#"export default {
            async "s.read.v1"(input, ctx) {
                const seen = [];
                for await (const c of ctx.capStream("model", "paced", {})) { seen.push(c.text); await ctx.cap("model", "had", {}); }
                return { seen };
            },
            async "s.leave.v1"(input, ctx) {
                for await (const c of ctx.capStream("model", "paced", { quiet: true })) return { first: c.text };
            },
            async "s.stopwaiting.v1"(input, ctx) {
                const s = ctx.capStream("model", "paced", { quiet: true });
                await s.next();
                const waiting = s.next();
                await s.return();
                return { done: (await waiting).done, after: (await s.next()).done };
            },
            async "s.one.v1"(input, ctx) {
                const got = [];
                for await (const c of ctx.capStream("storage.kv", "get", { key: "none" })) got.push(c);
                let code = null;
                try { for await (const c of ctx.capStream("nope", "x", {})) got.push(c); } catch (e) { code = e.code; }
                return { got, code };
            },
            async "s.many.v1"(input, ctx) {
                const open = [];
                try { for (let i = 0; i < 20; i++) open.push(ctx.capStream("model", "paced", { quiet: true })); } catch (e) { return { n: open.length, code: e.code }; }
            },
        };"#,
        json!([
            action("s.read.v1"),
            action("s.leave.v1"),
            action("s.stopwaiting.v1"),
            action("s.one.v1"),
            action("s.many.v1")
        ]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    // The next part is only sent after this one was handled, so a collected stream would never end.
    let out = run(&exec, &a, "s.read.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(out, json!({ "seen": ["0", "1", "2"] }));
    let gone = |env: Arc<FakeEnv>| async move {
        for _ in 0..200 {
            if !env.open.load(Ordering::SeqCst) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        false
    };
    let out = run(&exec, &a, "s.leave.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(out, json!({ "first": "0" }));
    assert!(
        gone(env.clone()).await,
        "leaving the loop stops the host's side"
    );
    let out = run(&exec, &a, "s.stopwaiting.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(out, json!({ "done": true, "after": true }));
    assert!(
        gone(env.clone()).await,
        "return() stops it while a read waits"
    );
    let out = run(&exec, &a, "s.one.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(
        out,
        json!({ "got": [{ "value": null }], "code": "capability_not_declared" })
    );
    let out = run(&exec, &a, "s.many.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(out, json!({ "n": 8, "code": "invalid_input" }));
    assert!(
        gone(env).await,
        "the end of the call stops what it left open"
    );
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
    let out = run(&exec, &a, "calc.relay.v1", json!({"x": 7}), env.clone())
        .await
        .unwrap();
    assert_eq!(out["r"]["echo"]["x"], 7);
    assert_eq!(out["denied"], "denied_by_rule");
    let inv = env.invoked.lock().unwrap().clone();
    // A user-triggered worker calls other actions as its app, in the same context and task.
    assert_eq!(
        inv[0].0,
        Actor::App {
            app_id: "dev.test.calc".into()
        }
    );
    assert_eq!(inv[0].1.context.as_ref().unwrap().workspace, "local:ws_1");
    assert_eq!(inv[0].1.task.as_deref(), Some("run_1"));

    // An agent stays the agent.
    let agent = Actor::External {
        agent_id: "ag_1".into(),
        name: "Claude Code".into(),
    };
    exec.run(
        a.app.clone(),
        "calc.relay.v1".into(),
        json!({"x": 1}),
        agent.clone(),
        ctx(),
        None,
        env.clone(),
    )
    .await
    .unwrap();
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
        json!([
            action("calc.fail.v1"),
            action("calc.cap.v1"),
            action("calc.missing.v1")
        ]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    let e = run(&exec, &a, "calc.fail.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError);
    assert_eq!(e.message, "bad input: 1");
    let d = e.detail.unwrap();
    assert!(d["stack"].as_str().unwrap().contains("deep"), "{d}");
    assert_eq!(d["name"], "TypeError");
    assert_eq!(d["logs"][0]["level"], "warn");
    // Host errors keep their code when the worker does not catch them.
    let e = run(&exec, &a, "calc.cap.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::CapabilityNotDeclared);
    // Declared in the manifest but not exported by the worker.
    let e = run(&exec, &a, "calc.missing.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    // Not declared in the manifest at all.
    let e = run(&exec, &a, "calc.syntax.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);

    // Syntax errors and imports surface as worker errors.
    // Other packages under the same app id: a digest of their own (the same digest is the same bytecode).
    let mut b = app(
        "export default { async \"x.y.v1\"() { return ( } };",
        json!([action("x.y.v1")]),
    );
    b.app.sha256 = "syntax".into();
    let e = run(&exec, &b, "x.y.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError, "{e:?}");
    let mut c = app(
        "import fs from \"fs\"; export default { async \"x.y.v1\"() { return 1 } };",
        json!([action("x.y.v1")]),
    );
    c.app.sha256 = "import".into();
    let e = run(&exec, &c, "x.y.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError, "{e:?}");
    // No eval.
    let mut d = app(
        "export default { async \"x.y.v1\"() { return typeof eval } };",
        json!([action("x.y.v1")]),
    );
    d.app.sha256 = "eval".into();
    assert_eq!(
        run(&exec, &d, "x.y.v1", json!({}), env).await.unwrap(),
        json!("undefined")
    );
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
        json!([
            action("calc.busy.v1"),
            action("calc.odd.v1"),
            action("calc.crash.v1")
        ]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    let e = run(&exec, &a, "calc.busy.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(
        (e.code, e.message.as_str()),
        (ErrorCode::Conflict, "A block is already active"),
        "{e:?}"
    );
    assert_eq!(e.code.http_status(), 409);
    assert_eq!(e.detail.unwrap()["detail"]["reason"], "busy");
    // An unknown code is not trusted: it stays a crash.
    let e = run(&exec, &a, "calc.odd.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError, "{e:?}");
    let e = run(&exec, &a, "calc.crash.v1", json!({}), env)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError, "{e:?}");
    assert_eq!(e.code.http_status(), 500);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn timeout_on_infinite_loop() {
    let _serial = serial().await;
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
    let e = run(&exec, &a, "calc.spin.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Timeout);
    assert!(t.elapsed() < Duration::from_secs(3), "{:?}", t.elapsed());
    // Timers are bounded by the deadline too.
    let t = Instant::now();
    let e = run(&exec, &a, "calc.wait.v1", json!({}), env)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Timeout);
    assert!(t.elapsed() < Duration::from_secs(3));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn memory_limit_on_huge_allocation() {
    let _serial = serial().await;
    let a = app(
        r#"export default {
            async "calc.hog.v1"() { const a = []; for (;;) a.push(new Array(1 << 20).fill(1.5)); },
            async "calc.ok.v1"() { return "fine"; },
        };"#,
        json!([action("calc.hog.v1"), action("calc.ok.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits {
        heap_bytes: 16 * 1024 * 1024,
        ..Limits::default()
    });
    let env = Arc::new(FakeEnv::default());
    let e = run(&exec, &a, "calc.hog.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError);
    assert!(e.message.contains("memory"), "{}", e.message);
    // The executor keeps working afterwards.
    assert_eq!(
        run(&exec, &a, "calc.ok.v1", json!({}), env).await.unwrap(),
        json!("fine")
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn concurrent_calls_run_in_parallel() {
    let _serial = serial().await;
    let a = app(
        r#"export default {
            async "calc.slow.v1"(input) { await new Promise(r => setTimeout(r, 400)); return input.n * 2; },
            async "calc.busy.v1"(input) { const start = Date.now(); const end = start + 400; while (Date.now() < end) {} return [start, Date.now()]; },
        };"#,
        json!([action("calc.slow.v1"), action("calc.busy.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits {
        threads: 2,
        ..Limits::default()
    });
    let env = Arc::new(FakeEnv::default());
    // Warm the cache so both calls do the same work.
    run(&exec, &a, "calc.slow.v1", json!({"n": 0}), env.clone())
        .await
        .unwrap();

    let t = Instant::now();
    let (x, y) = tokio::join!(
        run(&exec, &a, "calc.slow.v1", json!({"n": 1}), env.clone()),
        run(&exec, &a, "calc.slow.v1", json!({"n": 2}), env.clone())
    );
    assert_eq!((x.unwrap(), y.unwrap()), (json!(2), json!(4)));
    assert!(
        t.elapsed() < Duration::from_millis(750),
        "awaiting calls overlap: {:?}",
        t.elapsed()
    );

    // CPU-bound calls land on different pool threads.
    let t = Instant::now();
    let (x, y) = tokio::join!(
        run(&exec, &a, "calc.busy.v1", json!({"n": 1}), env.clone()),
        run(&exec, &a, "calc.busy.v1", json!({"n": 2}), env.clone())
    );
    let (x, y) = (x.unwrap(), y.unwrap());
    let (s1, e1, s2, e2) = (
        x[0].as_i64().unwrap(),
        x[1].as_i64().unwrap(),
        y[0].as_i64().unwrap(),
        y[1].as_i64().unwrap(),
    );
    assert!(
        s2 < e1 && s1 < e2,
        "busy calls should overlap in time: {x} {y}"
    );
    let _ = t;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cache_invalidates_on_change_and_paths_are_confined() {
    let mut a = app(
        r#"export default { async "calc.v.v1"() { return 1; } };"#,
        json!([action("calc.v.v1")]),
    );
    let exec = QuickJsExecutor::default();
    let env = Arc::new(FakeEnv::default());
    assert_eq!(
        run(&exec, &a, "calc.v.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!(1)
    );
    // New version on disk (dev reload or update) is picked up.
    std::fs::write(
        a.app.dir.join("worker.js"),
        r#"export default { async "calc.v.v1"() { return 22; } };"#,
    )
    .unwrap();
    a.app.version = "1.0.1".into();
    assert_eq!(
        run(&exec, &a, "calc.v.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!(22)
    );

    Arc::make_mut(&mut a.app.manifest).entry.worker = Some("../escape.js".into());
    let e = run(&exec, &a, "calc.v.v1", json!({}), env)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
}

/// `entry.widgetWorker`: what a widget reads runs from the small file and never loads the large one; every other action stays there.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_widgets_action_runs_from_the_small_worker() {
    let mut a = app(
        r#"export default { "calc.list.v1"() { return "large"; }, "calc.widget.v1"() { return "large"; } };"#,
        json!([action("calc.list.v1"), action("calc.widget.v1")]),
    );
    std::fs::write(
        a.app.dir.join("widget-worker.js"),
        r#"export default { "calc.widget.v1"() { return "small"; } };"#,
    )
    .unwrap();
    let mut raw = serde_json::to_value(&a.app.manifest).unwrap();
    raw["widgets"] =
        json!([{ "id": "w", "title": "W", "action": "calc.widget.v1", "sizes": ["s"] }]);
    a.app.manifest = serde_json::from_value(raw.clone()).unwrap();
    let (exec, env) = (QuickJsExecutor::default(), Arc::new(FakeEnv::default()));
    let says = |a: &App, name: &'static str| {
        let (exec, app, env) = (exec.clone(), a.app.clone(), env.clone());
        async move {
            exec.run(app, name.into(), json!({}), Actor::User, ctx(), None, env)
                .await
                .unwrap()
        }
    };
    // Without the field nothing changes: one file has every action.
    assert_eq!(says(&a, "calc.widget.v1").await, json!("large"));

    raw["entry"]["widgetWorker"] = json!("widget-worker.js");
    a.app.manifest = serde_json::from_value(raw).unwrap();
    for _ in 0..2 {
        assert_eq!(says(&a, "calc.widget.v1").await, json!("small"));
        assert_eq!(says(&a, "calc.list.v1").await, json!("large"));
    }
    assert_eq!(exec.compiles(), 2, "each file is compiled once");

    Arc::make_mut(&mut a.app.manifest).entry.widget_worker = Some("../escape.js".into());
    let e = exec
        .run(
            a.app.clone(),
            "calc.widget.v1".into(),
            json!({}),
            Actor::User,
            ctx(),
            None,
            env,
        )
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
}

/// The kept bytecode has no source text, and an error thrown from it still says on which line of the worker it happened.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_call_from_the_cache_keeps_line_numbers_without_the_source() {
    let a = app(
        "export default {\n  \"calc.where.v1\"() {\n    return [new Error(\"x\").stack, String(function named() { return 1234; })];\n  },\n};",
        json!([action("calc.where.v1")]),
    );
    let (exec, env) = (QuickJsExecutor::default(), Arc::new(FakeEnv::default()));
    for _ in 0..2 {
        let out = run(&exec, &a, "calc.where.v1", json!({}), env.clone())
            .await
            .unwrap();
        let stack = out[0].as_str().unwrap();
        assert!(stack.contains("worker.js:3"), "{stack}");
        assert!(out[1].as_str().unwrap().starts_with("function named"));
    }
    assert_eq!(exec.compiles(), 1);
}

/// AK19: the executor reports the CPU a call used (JavaScript running, not waiting for the host) and the heap it ended with, and
/// `ctx.widgets.update` reaches the host.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn run_measured_reports_cpu_not_waiting_and_widget_push_reaches_the_host() {
    let _serial = serial().await;
    let a = app(
        r#"export default {
            async "calc.fast.v1"() { return { kind: "metric", value: 1 }; },
            async "calc.spin.v1"() { const t = Date.now(); while (Date.now() - t < 400) {} return { kind: "metric", value: 2 }; },
            async "calc.wait.v1"(i, ctx) { await ctx.cap("storage.kv", "get", { key: "a" }); await new Promise((r) => setTimeout(r, 150)); return { kind: "metric", value: 3 }; },
            async "calc.push.v1"(i, ctx) { return await ctx.widgets.update("live", { kind: "metric", value: 9 }); },
        };"#,
        json!([
            action("calc.fast.v1"),
            action("calc.spin.v1"),
            action("calc.wait.v1"),
            action("calc.push.v1")
        ]),
    );
    let exec = QuickJsExecutor::new(Limits::default());
    let env = Arc::new(FakeEnv::default());
    let measured = |name: &'static str| {
        let (exec, a, env) = (exec.clone(), &a.app, env.clone());
        async move {
            exec.run_measured(
                a.clone(),
                name.into(),
                json!({}),
                Actor::User,
                ctx(),
                None,
                env,
            )
            .await
            .unwrap()
        }
    };
    let (_, fast) = measured("calc.fast.v1").await;
    let (out, spin) = measured("calc.spin.v1").await;
    let (_, wait) = measured("calc.wait.v1").await;
    assert_eq!(out["value"], 2);
    assert!(
        fast.cpu_micros < 30_000,
        "a trivial call uses almost nothing: {fast:?}"
    );
    assert!(
        spin.cpu_micros >= 100_000,
        "a 400 ms spin is counted, also when the test shares the processor: {spin:?}"
    );
    assert!(
        wait.cpu_micros < 40_000,
        "150 ms of waiting for the host and a timer is not CPU: {wait:?}"
    );
    assert!(spin.heap_bytes > 0, "the heap is reported: {spin:?}");
    let r = run(&exec, &a, "calc.push.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(r["accepted"], true);
    assert_eq!(
        env.pushed.lock().unwrap()[0],
        (
            "dev.test.calc".to_string(),
            "live".to_string(),
            json!({ "kind": "metric", "value": 9 })
        )
    );
}

/// The first call after an install, an update or a start compiles the worker. That is not what the action used: a widget of a big
/// app would be called over its budget for being new.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn run_measured_leaves_the_first_calls_compile_out() {
    let _serial = serial().await;
    // Much to compile and next to nothing to run: one function of many statements that no call reaches.
    let mut never = String::new();
    for i in 0..20_000 {
        never.push_str(&format!("if (a === {i}) {{ b = [a + {i}, \"v{i}\"]; }}\n"));
    }
    let a = app(
        &format!(
            r#"function never(a) {{ let b; {never} return b; }}
            export default {{ async "calc.first.v1"(i) {{ return i.never ? never(i.never) : 1; }} }};"#
        ),
        json!([action("calc.first.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits::default());
    let env = Arc::new(FakeEnv::default());
    let call = || {
        exec.run_measured(
            a.app.clone(),
            "calc.first.v1".into(),
            json!({}),
            Actor::User,
            ctx(),
            None,
            env.clone(),
        )
    };
    let t = Instant::now();
    let (_, first) = call().await.unwrap();
    let wall = t.elapsed().as_micros() as u64;
    let (_, second) = call().await.unwrap();
    assert_eq!(exec.compiles(), 1);
    assert!(
        first.cpu_micros < wall / 2,
        "the compile is most of the {wall} us the first call took, and must not be in {first:?} (the second: {second:?})"
    );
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
        let out = run(&exec, &a, "calc.deadline.v1", json!({}), env.clone())
            .await
            .unwrap();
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
    let out = run(
        &QuickJsExecutor::new(Limits::default()),
        &a,
        "calc.intl.v1",
        json!({}),
        Arc::new(FakeEnv::default()),
    )
    .await
    .unwrap();
    assert_eq!(
        out,
        json!({"kind": "object", "kolkata": "2:35:03 PM", "parts": ["14", "35"], "bad": "RangeError", "grouped": "1,234,567.891", "numeric": ["file2", "file10"]})
    );
}

/// Money and dates for India read the same in a worker as in a page (the expected texts are what Node, with ICU, answers).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn intl_writes_indian_numbers_and_the_narrow_currency_sign() {
    let a = app(
        r#"export default { async "calc.india.v1"() {
            const money = (locale, currency, v, more) => new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol", ...more }).format(v);
            const at = Date.UTC(2026, 8, 3, 15, 4, 5), zone = { timeZone: "Asia/Kolkata" };
            const date = (o) => new Intl.DateTimeFormat("en-IN", { ...zone, ...o }).format(at);
            return {
                rupees: money("en-IN", "INR", 123456, { maximumFractionDigits: 0 }),
                parts: new Intl.NumberFormat("en-IN").formatToParts(-1234567.5).map((p) => p.value),
                numbers: [0, 999, 1000, 99999, 100000, 12345678901].map((n) => n.toLocaleString("en-IN")),
                percent: new Intl.NumberFormat("en-IN", { style: "percent" }).format(1234.5),
                plain: (1234567).toLocaleString("en-US"),
                narrow: [money("en-US", "CAD", 5), money("en-GB", "USD", 5), money("en-US", "SEK", 5), money("en-US", "KRW", 1234), money("en-US", "PLN", 5), money("en-US", "KES", 5)],
                symbol: [new Intl.NumberFormat("en-IN", { style: "currency", currency: "USD" }).format(5), new Intl.NumberFormat("en-GB", { style: "currency", currency: "USD" }).format(5)],
                options: (({ locale, currencyDisplay }) => [locale, currencyDisplay])(new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", currencyDisplay: "narrowSymbol" }).resolvedOptions()),
                full: new Date(at).toLocaleString("en-IN", zone),
                dates: [date({ day: "numeric", month: "short", year: "numeric" }), date({ weekday: "long", day: "numeric", month: "long" }), date({ day: "numeric", month: "numeric" }), date({ hour: "numeric", minute: "2-digit", timeZoneName: "short" })],
                supported: Intl.NumberFormat.supportedLocalesOf(["en-IN", "hi-IN"]),
                name: (() => { try { money("en-US", "USD", 1, { currencyDisplay: "name" }); return "accepted"; } catch (e) { return e.name; } })(),
            };
        }};"#,
        json!([action("calc.india.v1")]),
    );
    let out = run(
        &QuickJsExecutor::new(Limits::default()),
        &a,
        "calc.india.v1",
        json!({}),
        Arc::new(FakeEnv::default()),
    )
    .await
    .unwrap();
    assert_eq!(
        out,
        json!({
            "rupees": "₹1,23,456",
            "parts": ["-", "12", ",", "34", ",", "567", ".", "5"],
            "numbers": ["0", "999", "1,000", "99,999", "1,00,000", "12,34,56,78,901"],
            "percent": "1,23,450%",
            "plain": "1,234,567",
            "narrow": ["$5.00", "$5.00", "kr\u{a0}5.00", "₩1,234", "zł\u{a0}5.00", "KES\u{a0}5.00"],
            "symbol": ["$5.00", "US$5.00"],
            "options": ["en-IN", "narrowSymbol"],
            "full": "3/9/2026, 8:34:05 pm",
            "dates": ["3 Sept 2026", "Thursday, 3 September", "03/09", "8:34 pm IST"],
            "supported": ["en-IN"],
            "name": "RangeError",
        })
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn admission_bounds_dispatched_work_and_preserves_another_apps_slot() {
    let _serial = serial().await;
    let a = app(
        r#"export default {
        async "calc.hold.v1"(_, ctx) {
            console.log("hold fixture started");
            await ctx.cap("storage.kv", "set", { key: "started", value: true });
            await new Promise(r => setTimeout(r, 10000));
            return "finished";
        },
        async "calc.quick.v1"() { return "quick"; }
    };"#,
        json!([action("calc.hold.v1"), action("calc.quick.v1")]),
    );
    let mut b = a.app.clone();
    b.id = "dev.test.other".into();
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 2,
        max_outstanding: 2,
        max_outstanding_per_app: 1,
        ..Limits::default()
    });
    let held = tokio::spawn(exec.run(
        a.app.clone(),
        "calc.hold.v1".into(),
        json!({}),
        Actor::User,
        ctx(),
        None,
        env.clone(),
    ));
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if env
                .kv_get("app:dev.test.calc:user", "started")
                .unwrap()
                .is_some()
            {
                break;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("held call entered");
    let before = env.cap_calls.lock().unwrap().len();
    let err = run(&exec, &a, "calc.hold.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::RateLimited);
    assert_eq!(
        env.cap_calls.lock().unwrap().len(),
        before,
        "rejected call must not enter worker body"
    );
    let quick = tokio::time::timeout(
        Duration::from_secs(3),
        exec.run(
            b,
            "calc.quick.v1".into(),
            json!({}),
            Actor::User,
            ctx(),
            None,
            env.clone(),
        ),
    )
    .await
    .expect("second app responsive")
    .unwrap();
    assert_eq!(quick, json!("quick"));
    let (cleanup_started, in_cleanup) = tokio::sync::oneshot::channel();
    let (release_cleanup, wait_cleanup) = std::sync::mpsc::channel();
    *env.cleanup_barrier.lock().unwrap() = Some((cleanup_started, wait_cleanup));
    held.abort();
    assert!(held.await.unwrap_err().is_cancelled());
    tokio::time::timeout(Duration::from_secs(3), in_cleanup)
        .await
        .expect("cleanup started")
        .unwrap();
    let err = run(&exec, &a, "calc.quick.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(
        err.code,
        ErrorCode::RateLimited,
        "a cancelled caller cannot release a worker still cleaning up"
    );
    release_cleanup.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            match run(&exec, &a, "calc.quick.v1", json!({}), env.clone()).await {
                Ok(v) => {
                    assert_eq!(v, json!("quick"));
                    break;
                }
                Err(e) if e.code == ErrorCode::RateLimited => tokio::task::yield_now().await,
                Err(e) => panic!("unexpected failure: {e:?}"),
            }
        }
    })
    .await
    .expect("capacity returned after worker cleanup");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn nested_worker_at_capacity_returns_busy_without_deadlock() {
    let a = app(
        r#"export default {
        async "calc.parent.v1"(_, ctx) {
            try { await ctx.invoke("other.nested.v1", {}); return "unexpected"; }
            catch (e) { return e.code; }
        },
        async "calc.child.v1"() { return "child"; }
    };"#,
        json!([action("calc.parent.v1"), action("calc.child.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits {
        max_outstanding: 2,
        max_outstanding_per_app: 1,
        ..Limits::default()
    });
    let env = Arc::new(FakeEnv::default());
    *env.nested.lock().unwrap() = Some((exec.clone(), a.app.clone(), Arc::downgrade(&env)));
    let result = tokio::time::timeout(
        Duration::from_secs(3),
        run(&exec, &a, "calc.parent.v1", json!({}), env),
    )
    .await
    .expect("parent did not finish")
    .unwrap();
    assert_eq!(result, json!("rate_limited"));
}

fn percentile(sorted: &[Duration], p: f64) -> Duration {
    sorted[((sorted.len() as f64 - 1.0) * p).round() as usize]
}

/// Prints warm-call latency (run with `--nocapture`); the bound it asserts is deliberately loose, it is a report, not a benchmark gate.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn warm_action_latency_report() {
    let _serial = serial().await;
    let a = app(
        r#"export default { async "calc.add.v1"(input, ctx) { return { sum: input.a + input.b, unit: ctx.app.id.length }; } };"#,
        json!([action("calc.add.v1")]),
    );
    let env = Arc::new(FakeEnv::default());
    for (label, threads, gap) in [
        (
            "back-to-back, default threads",
            Limits::default().threads,
            Duration::ZERO,
        ),
        ("back-to-back, 1 thread", 1, Duration::ZERO),
        ("spaced 3 ms, 1 thread", 1, Duration::from_millis(3)),
    ] {
        let exec = QuickJsExecutor::new(Limits {
            threads,
            ..Limits::default()
        });
        for _ in 0..20 {
            run(
                &exec,
                &a,
                "calc.add.v1",
                json!({"a": 1, "b": 2}),
                env.clone(),
            )
            .await
            .unwrap();
            tokio::time::sleep(gap).await;
        }
        let mut samples = Vec::with_capacity(300);
        for i in 0..300 {
            let t = Instant::now();
            let out = run(
                &exec,
                &a,
                "calc.add.v1",
                json!({"a": i, "b": 2}),
                env.clone(),
            )
            .await
            .unwrap();
            samples.push(t.elapsed());
            assert_eq!(out["sum"], json!(i + 2));
            if !gap.is_zero() {
                tokio::time::sleep(gap).await;
            }
        }
        samples.sort();
        let (p50, p99) = (percentile(&samples, 0.50), percentile(&samples, 0.99));
        eprintln!(
            "warm latency [{label}]: p50 {p50:?}, p99 {p99:?}, min {:?}, max {:?}, {} of 320 calls built their own context",
            samples[0],
            samples[samples.len() - 1],
            exec.cold_starts()
        );
        assert!(
            p50 < Duration::from_millis(250),
            "warm calls are far too slow: p50 {p50:?}"
        );
    }
}

/// What a call leaves behind (a timer, a host call nobody awaited) dies with the call: it never runs inside a later call
/// that happens to get the same pool thread.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn leftover_timers_and_host_calls_die_with_their_call() {
    let a = app(
        r#"export default {
            async "calc.leak.v1"(_, ctx) {
                setTimeout(() => { ctx.cap("zombie.timer", "fire", {}).catch(() => {}); }, 20);
                return "left";
            },
            async "calc.wait.v1"() { await new Promise(r => setTimeout(r, 150)); return "waited"; }
        };"#,
        json!([action("calc.leak.v1"), action("calc.wait.v1")]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 1,
        ..Limits::default()
    });
    assert_eq!(
        run(&exec, &a, "calc.leak.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!("left")
    );
    for _ in 0..3 {
        assert_eq!(
            run(&exec, &a, "calc.wait.v1", json!({}), env.clone())
                .await
                .unwrap(),
            json!("waited")
        );
    }
    let zombies: Vec<_> = env
        .cap_calls
        .lock()
        .unwrap()
        .iter()
        .filter(|c| c.2.starts_with("zombie."))
        .cloned()
        .collect();
    assert!(
        zombies.is_empty(),
        "a finished call reached the host from inside a later call: {zombies:?}"
    );
}

/// A call never sees what an earlier call did to the JavaScript world (module state, globals, changed built-ins),
/// although contexts are prepared ahead of the calls and their runtimes are used again.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pooled_calls_never_see_an_earlier_calls_globals_or_module_state() {
    let dirty = app(
        r#"let calls = 0;
        export default {
            async "calc.dirty.v1"(input, ctx) {
                const seen = {
                    calls, leak: typeof globalThis.leak, arrayProto: typeof [].leak, objectProto: typeof ({}).leak,
                    stringify: JSON.stringify({ a: 1 }), parse: JSON.parse("[1]").length,
                    intl: Object.prototype.toString.call(Intl), encoder: typeof TextEncoder, max: Math.max(1, 2),
                    frozen: Object.isFrozen(Object.prototype), now: typeof Date.now(), ctxFrozen: Object.isFrozen(ctx),
                    locale: (1234.5).toLocaleString("en-US"), mark: input.mark,
                };
                calls++;
                globalThis.leak = "global";
                Array.prototype.leak = () => "array";
                Object.prototype.leak = "object";
                JSON.stringify = () => '"pwned"';
                JSON.parse = () => ({ length: 99 });
                globalThis.Intl = "gone";
                Number.prototype.toLocaleString = () => "pwned";
                globalThis.TextEncoder = undefined;
                Math.max = () => -1;
                Date.now = () => "never";
                Promise.resolve = () => { throw new Error("pwned"); };
                Object.freeze(Object.prototype);
                return seen;
            },
        };"#,
        json!([action("calc.dirty.v1")]),
    );
    // Another app (same id and digest would be the same package to the bytecode cache).
    let mut clean = app(
        r#"export default { async "calc.clean.v1"() {
            return { leak: typeof globalThis.leak, objectProto: typeof ({}).leak, stringify: JSON.stringify([1]), intl: typeof Intl.DateTimeFormat };
        } };"#,
        json!([action("calc.clean.v1")]),
    );
    clean.app.id = "dev.test.clean".into();
    clean.app.sha256 = "def".into();
    let env = Arc::new(FakeEnv::default());
    for threads in [1, Limits::default().threads] {
        let exec = QuickJsExecutor::new(Limits {
            threads,
            ..Limits::default()
        });
        for mark in 0..12 {
            let out = run(
                &exec,
                &dirty,
                "calc.dirty.v1",
                json!({ "mark": mark }),
                env.clone(),
            )
            .await
            .unwrap();
            assert_eq!(
                out,
                json!({
                    "calls": 0, "leak": "undefined", "arrayProto": "undefined", "objectProto": "undefined",
                    "stringify": "{\"a\":1}", "parse": 1, "intl": "[object Intl]", "encoder": "function", "max": 2,
                    "frozen": false, "now": "number", "ctxFrozen": true, "locale": "1,234.5", "mark": mark,
                }),
                "call {mark} on {threads} thread(s) saw an earlier call"
            );
            let out = run(&exec, &clean, "calc.clean.v1", json!({}), env.clone())
                .await
                .unwrap();
            assert_eq!(
                out,
                json!({ "leak": "undefined", "objectProto": "undefined", "stringify": "[1]", "intl": "function" })
            );
        }
    }
}

/// Calls that overlap on one pool thread each have a context of their own.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn overlapping_calls_on_one_thread_do_not_share_globals() {
    let a = app(
        r#"export default { async "calc.mine.v1"(input) {
            const before = typeof globalThis.mine;
            globalThis.mine = input.id;
            await new Promise(r => setTimeout(r, 40));
            return { before, mine: globalThis.mine };
        } };"#,
        json!([action("calc.mine.v1")]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 1,
        ..Limits::default()
    });
    for _round in 0..2 {
        let outs = futures_util::future::join_all(
            (0..6).map(|id| run(&exec, &a, "calc.mine.v1", json!({ "id": id }), env.clone())),
        )
        .await;
        for (id, out) in outs.into_iter().enumerate() {
            assert_eq!(out.unwrap(), json!({ "before": "undefined", "mine": id }));
        }
    }
}

/// The context of a call is built before the call arrives: after the first, a call on a quiet thread builds nothing.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn contexts_are_prepared_ahead_of_the_calls() {
    let a = app(
        r#"export default { async "calc.one.v1"() { return 1; } };"#,
        json!([action("calc.one.v1")]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 1,
        ..Limits::default()
    });
    for _ in 0..10 {
        assert_eq!(
            run(&exec, &a, "calc.one.v1", json!({}), env.clone())
                .await
                .unwrap(),
            json!(1)
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(
        exec.cold_starts(),
        1,
        "only the first call on the thread should have built its own context"
    );
}

/// `Intl` is loaded on first use; a worker cannot tell, except that the global is an accessor until it is read.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn intl_loads_on_first_use_and_behaves_the_same() {
    let a = app(
        r#"const d = new Date(Date.UTC(2026, 0, 5, 9, 30));
        export default {
            // The prototype methods first, before `Intl` itself was ever read.
            async "calc.methods.v1"() {
                const date = d.toLocaleDateString("en-US", { timeZone: "UTC" });
                const time = d.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata" });
                const both = d.toLocaleString("en-US", { timeZone: "UTC" });
                const number = (1234567.891).toLocaleString("en-US");
                const compare = ["b", "a", "C"].sort((x, y) => x.localeCompare(y));
                return {
                    date, time, both, number, compare,
                    sameDate: date === new Intl.DateTimeFormat("en-US", { timeZone: "UTC" }).format(d),
                    sameNumber: number === new Intl.NumberFormat("en-US").format(1234567.891),
                    names: [Date.prototype.toLocaleString.name, Date.prototype.toLocaleDateString.name, Date.prototype.toLocaleTimeString.name,
                            Number.prototype.toLocaleString.name, String.prototype.localeCompare.name],
                    enumerable: Object.keys(Date.prototype).length + Object.keys(Number.prototype).length + Object.keys(String.prototype).length,
                };
            },
            async "calc.global.v1"() {
                const before = Object.getOwnPropertyDescriptor(globalThis, "Intl");
                const listed = Object.keys(globalThis).includes("Intl");
                const first = Intl;
                const after = Object.getOwnPropertyDescriptor(globalThis, "Intl");
                return {
                    lazy: typeof before.get, listed, same: first === Intl && after.value === first,
                    after: [after.writable, after.enumerable, after.configurable],
                    tag: Object.prototype.toString.call(Intl),
                    zone: new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).format(d),
                    locales: Intl.getCanonicalLocales("EN-us"),
                    resolved: new Intl.DateTimeFormat().resolvedOptions().locale,
                    members: ["DateTimeFormat", "NumberFormat", "Collator"].map((k) => typeof Intl[k]),
                    refused: (() => { try { new Intl.DateTimeFormat("en-US", { timeZone: "Nope/Zone" }); return "accepted"; } catch (e) { return e.name; } })(),
                };
            },
            // A worker that replaces `Intl` before ever reading it gets its own value, and the methods still work.
            async "calc.replace.v1"() {
                globalThis.Intl = { mine: true };
                const d2 = Object.getOwnPropertyDescriptor(globalThis, "Intl");
                return { mine: Intl.mine, data: [d2.writable, d2.enumerable, d2.configurable], number: (1234.5).toLocaleString("en-US") };
            },
            async "calc.delete.v1"() { delete globalThis.Intl; return typeof Intl; },
            async "calc.never.v1"() { return d.toISOString(); }
        };"#,
        json!([
            action("calc.methods.v1"),
            action("calc.global.v1"),
            action("calc.replace.v1"),
            action("calc.delete.v1"),
            action("calc.never.v1")
        ]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 1,
        ..Limits::default()
    });
    let out = run(&exec, &a, "calc.methods.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(
        out,
        json!({
            "date": "1/5/2026", "time": "15:00:00", "both": "1/5/2026, 9:30:00 AM", "number": "1,234,567.891", "compare": ["a", "b", "C"],
            "sameDate": true, "sameNumber": true,
            "names": ["toLocaleString", "toLocaleDateString", "toLocaleTimeString", "toLocaleString", "localeCompare"],
            "enumerable": 0,
        })
    );
    let out = run(&exec, &a, "calc.global.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(
        out,
        json!({
            "lazy": "function", "listed": false, "same": true, "after": [true, false, true], "tag": "[object Intl]",
            "zone": "15:00", "locales": ["en-US"], "resolved": "en-US", "members": ["function", "function", "function"],
            "refused": "RangeError",
        })
    );
    let out = run(&exec, &a, "calc.replace.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(
        out,
        json!({ "mine": true, "data": [true, false, true], "number": "1,234.5" })
    );
    assert_eq!(
        run(&exec, &a, "calc.delete.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!("undefined")
    );
    assert_eq!(
        run(&exec, &a, "calc.never.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!("2026-01-05T09:30:00.000Z")
    );
    // The call after one that replaced or deleted `Intl` has it again.
    assert_eq!(
        run(&exec, &a, "calc.global.v1", json!({}), env)
            .await
            .unwrap()["tag"],
        json!("[object Intl]")
    );
}

/// Values cross between Rust and the worker without a JSON string in between, and read exactly as `JSON.stringify`
/// and `JSON.parse` would have made them.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn values_cross_the_bridge_with_json_semantics() {
    let a = app(
        r#"export default {
            async "calc.echo.v1"(input) { return input; },
            async "calc.shape.v1"(input) {
                return { proto: Object.getPrototypeOf(input) === Object.prototype, own: Object.keys(input), isArray: Array.isArray(input.list),
                         types: input.list.map((v) => v === null ? "null" : typeof v), big: input.big, frozen: Object.isFrozen(input) };
            },
            async "calc.odd.v1"() {
                return { skipped: undefined, fn() {}, sym: Symbol("s"), nan: NaN, inf: -Infinity, zero: -0, list: [undefined, () => 1, Symbol("x"), NaN, , 5],
                         date: new Date(0), custom: { toJSON(key) { return "custom:" + key; } }, gone: { toJSON() { return undefined; } },
                         boxed: [new String("s"), new Number(7), new Boolean(false)], map: new Map([[1, 2]]), bytes: new Uint8Array([1, 2]),
                         nested: { deep: [1, { x: [] , y: {} }] }, get computed() { return 7; }, text: "é ✓ 😀 \u0000" };
            },
            async "calc.nothing.v1"() {},
            async "calc.function.v1"() { return () => 1; },
            async "calc.thenable.v1"() { return { then: "not a promise", n: 1 }; },
            async "calc.cycle.v1"() { const o = { a: [] }; o.a.push(o); return o; },
            async "calc.bigint.v1"() { return { n: 1n }; },
            async "calc.getter.v1"() { return { get boom() { throw new RangeError("from the getter"); } }; },
            async "calc.deep.v1"() { let v = 1; for (let i = 0; i < 5000; i++) v = [v]; return v; },
            async "calc.host.v1"(_, ctx) {
                await ctx.cap("storage.kv", "set", { key: "k", value: { date: new Date(0), skipped: undefined, nan: NaN, list: [undefined], custom: { toJSON() { return [1]; } } } });
                const back = (await ctx.cap("storage.kv", "get", { key: "k" })).value;
                const none = await ctx.cap("storage.kv", "get");
                const cyc = {}; cyc.self = cyc;
                let refused;
                try { await ctx.cap("storage.kv", "set", { key: "c", value: cyc }); refused = "accepted"; } catch (e) { refused = e.name; }
                const echoed = (await ctx.invoke("other.echo.v1", { when: new Date(0), list: [undefined, 1], skip: undefined })).echo;
                const empty = (await ctx.invoke("other.echo.v1")).echo;
                return { back, none, refused, echoed, empty, plain: Object.getPrototypeOf(back) === Object.prototype };
            },
        };"#,
        json!([
            action("calc.echo.v1"),
            action("calc.shape.v1"),
            action("calc.odd.v1"),
            action("calc.nothing.v1"),
            action("calc.function.v1"),
            action("calc.thenable.v1"),
            action("calc.cycle.v1"),
            action("calc.bigint.v1"),
            action("calc.getter.v1"),
            action("calc.deep.v1"),
            action("calc.host.v1"),
        ]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits::default());

    // Rust -> worker -> Rust keeps every JSON value as it was.
    let input = json!({
        "null": null, "t": true, "f": false, "int": 42, "neg": -7, "float": 1.5, "small": 1e-7, "big": 9007199254740991u64,
        "min": -9007199254740991i64, "text": "é ✓ 😀 \u{0000} \" \\", "": "empty key", "__proto__": { "polluted": true },
        "list": [1, "two", null, [], {}, [[["deep"]]]], "object": { "a": { "b": { "c": [1, 2, 3] } } },
    });
    assert_eq!(
        run(&exec, &a, "calc.echo.v1", input.clone(), env.clone())
            .await
            .unwrap(),
        input
    );
    let out = run(&exec, &a, "calc.shape.v1", json!({ "list": [null, 1, "s", true, {}, []], "big": 1e21, "__proto__": { "polluted": true } }), env.clone()).await.unwrap();
    assert_eq!(
        out,
        json!({ "proto": true, "own": ["__proto__", "big", "list"], "isArray": true, "types": ["null", "number", "string", "boolean", "object", "object"], "big": 1e21, "frozen": false })
    );

    // Worker -> Rust reads the result as `JSON.stringify` would.
    let out = run(&exec, &a, "calc.odd.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(
        out,
        json!({
            "nan": null, "inf": null, "zero": 0, "list": [null, null, null, null, null, 5], "date": "1970-01-01T00:00:00.000Z",
            "custom": "custom:custom", "boxed": ["s", 7, false], "map": {}, "bytes": { "0": 1, "1": 2 },
            "nested": { "deep": [1, { "x": [], "y": {} }] }, "computed": 7, "text": "é ✓ 😀 \u{0000}",
        })
    );
    assert_eq!(
        run(&exec, &a, "calc.nothing.v1", json!({}), env.clone())
            .await
            .unwrap(),
        Value::Null
    );
    assert_eq!(
        run(&exec, &a, "calc.function.v1", json!({}), env.clone())
            .await
            .unwrap(),
        Value::Null
    );
    assert_eq!(
        run(&exec, &a, "calc.thenable.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!({ "then": "not a promise", "n": 1 })
    );

    // What JSON cannot say is the worker's error, typed, and the pool thread survives it.
    let e = run(&exec, &a, "calc.cycle.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError);
    assert!(
        e.message.to_lowercase().contains("circular"),
        "{}",
        e.message
    );
    let e = run(&exec, &a, "calc.bigint.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError);
    assert!(e.message.to_lowercase().contains("bigint"), "{}", e.message);
    let e = run(&exec, &a, "calc.getter.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError);
    assert!(e.message.contains("from the getter"), "{}", e.message);
    let e = run(&exec, &a, "calc.deep.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::WorkerError);

    // Arguments and results of host calls cross the same way.
    let out = run(&exec, &a, "calc.host.v1", json!({}), env.clone())
        .await
        .unwrap();
    assert_eq!(
        out,
        json!({
            "back": { "date": "1970-01-01T00:00:00.000Z", "nan": null, "list": [null], "custom": [1] },
            "none": { "value": null }, "refused": "TypeError",
            "echoed": { "when": "1970-01-01T00:00:00.000Z", "list": [null, 1] }, "empty": {}, "plain": true,
        })
    );
    assert_eq!(
        run(&exec, &a, "calc.echo.v1", json!([1, 2]), env)
            .await
            .unwrap(),
        json!([1, 2])
    );
}

/// A text cut in the middle of an emoji costs that half character, never the answer, the call or the log line it is in.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn half_an_emoji_never_costs_the_whole_answer() {
    let a = app(
        r#"const cut = "note 😀".slice(0, 6);
        export default {
            async "calc.list.v1"() { return { notes: [{ preview: "one" }, { preview: cut }, { preview: "three 😀" }], [cut]: 1 }; },
            async "calc.host.v1"(_, ctx) {
                console.log("said", cut, { cut });
                await ctx.cap("storage.kv", "set", { key: "k", value: { cut } });
                const back = (await ctx.cap("storage.kv", "get", { key: "k" })).value.cut;
                const echoed = (await ctx.invoke("other.echo.v1", { cut })).echo.cut;
                await ctx.widgets.update("pinned", { cut }, { cut });
                for await (const part of ctx.capStream("model", "complete", { cut })) if (part.type === "done") break;
                const refused = await ctx.invoke("other." + cut + ".v1").catch((e) => e.code);
                return { back, echoed, refused, same: cut.isWellFormed(), url: new URL("https://a.test/?q=" + cut).href };
            },
            async "calc.fail.v1"() { throw Object.assign(new Error("could not read " + cut), { code: "invalid_input", detail: { cut } }); },
            async "calc.throw.v1"() { throw { cut }; },
        };"#,
        json!([
            action("calc.list.v1"),
            action("calc.host.v1"),
            action("calc.fail.v1"),
            action("calc.throw.v1"),
        ]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits::default());
    let cut = "note \u{fffd}";

    let out = run(&exec, &a, "calc.list.v1", json!({}), env.clone()).await;
    assert_eq!(
        out.unwrap(),
        json!({ "notes": [{ "preview": "one" }, { "preview": cut }, { "preview": "three 😀" }], cut: 1 })
    );
    let out = run(&exec, &a, "calc.host.v1", json!({}), env.clone()).await;
    assert_eq!(
        out.unwrap(),
        json!({ "back": cut, "echoed": cut, "refused": "not_found", "same": false, "url": "https://a.test/?q=note%20%EF%BF%BD" })
    );
    assert_eq!(env.pushed.lock().unwrap()[0].2, json!({ "cut": cut }));
    let logged = env
        .activity
        .lock()
        .unwrap()
        .iter()
        .find_map(|e| e.detail["logs"][0]["text"].as_str().map(String::from));
    let logged = logged.expect("the log line is kept");
    assert!(logged.starts_with(&format!("said {cut} {{")), "{logged}");

    let e = run(&exec, &a, "calc.fail.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(e.message, format!("could not read {cut}"));
    assert_eq!(e.detail.unwrap()["detail"], json!({ "cut": cut }));
    let e = run(&exec, &a, "calc.throw.v1", json!({}), env)
        .await
        .unwrap_err();
    assert_eq!(e.message, format!("worker threw {{\"cut\":\"{cut}\"}}"));
}

/// How long a large ordinary answer takes to come back: 20 000 notes of plain and accented text, and one object of 20 000 names.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore]
async fn large_answer_perf() {
    let _serial = serial().await;
    let a = app(
        r#"const words = ["Rent and power", "Café à la carte", "Trip 😀 plan", "A plain preview of about sixty letters, as a list shows it."];
        const notes = Array.from({ length: 20000 }, (_, i) => ({ id: "note_" + i, title: words[i % 4] + " " + i, preview: words[(i + 1) % 4].repeat(3),
            updatedAt: 1766000000000 + i, pinned: i % 7 === 0, tags: ["home", words[i % 3]], size: i * 1.5 }));
        const byId = Object.fromEntries(notes.map((n) => [n.id, n.title]));
        export default { async "calc.list.v1"() { return { notes }; }, async "calc.names.v1"() { return byId; } };"#,
        json!([action("calc.list.v1"), action("calc.names.v1")]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits::default());
    for name in ["calc.list.v1", "calc.names.v1"] {
        let mut samples = Vec::new();
        let mut bytes = 0;
        for i in 0..60 {
            let t = Instant::now();
            let out = run(&exec, &a, name, json!({}), env.clone()).await.unwrap();
            if i >= 10 {
                samples.push(t.elapsed());
            }
            bytes = out.to_string().len();
        }
        samples.sort();
        eprintln!(
            "perf [{name}, {bytes} bytes]: min {:?}, p50 {:?}, p99 {:?}",
            samples[0],
            percentile(&samples, 0.50),
            percentile(&samples, 0.99)
        );
    }
}

/// The encoder and decoder are native; they answer what the standard ones do.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn text_encoder_and_decoder_follow_the_standard() {
    let a = app(
        r#"export default { async "calc.text.v1"() {
            const enc = new TextEncoder(), dec = new TextDecoder();
            const bytes = (s) => Array.from(enc.encode(s));
            const text = "héllo ✓ 😀 \u0000 end";
            const big = "ab✓😀".repeat(20000);
            const view = new Uint8Array([0, 0x68, 0x69, 0]).subarray(1, 3);
            return {
                ascii: bytes("hi"), two: bytes("é"), three: bytes("✓"), four: bytes("😀"), empty: bytes(""), none: Array.from(enc.encode()),
                lone: bytes("a\ud800b"), loneLow: bytes("\udc00"), kind: enc.encode("x") instanceof Uint8Array, coerced: bytes(12),
                round: dec.decode(enc.encode(text)) === text, big: dec.decode(enc.encode(big)) === big, bigLen: enc.encode(big).length,
                view: dec.decode(view), buffer: dec.decode(new Uint8Array([0xe2, 0x9c, 0x93]).buffer), other: dec.decode(new Uint16Array([0x6968])),
                invalid: dec.decode(new Uint8Array([0x61, 0xff, 0x62])), truncated: dec.decode(new Uint8Array([0xe2, 0x9c])),
                nothing: dec.decode(), encoding: [enc.encoding, dec.encoding, new TextDecoder("UTF8").encoding],
                label: (() => { try { new TextDecoder("latin1"); return "accepted"; } catch (e) { return e.name; } })(),
                wrong: (() => { try { dec.decode("text"); return "accepted"; } catch (e) { return e.name; } })(),
            };
        } };"#,
        json!([action("calc.text.v1")]),
    );
    let out = run(
        &QuickJsExecutor::new(Limits::default()),
        &a,
        "calc.text.v1",
        json!({}),
        Arc::new(FakeEnv::default()),
    )
    .await
    .unwrap();
    assert_eq!(
        out,
        json!({
            "ascii": [104, 105], "two": [195, 169], "three": [226, 156, 147], "four": [240, 159, 152, 128], "empty": [], "none": [],
            "lone": [97, 239, 191, 189, 98], "loneLow": [239, 191, 189], "kind": true, "coerced": [49, 50],
            "round": true, "big": true, "bigLen": 180000,
            "view": "hi", "buffer": "✓", "other": "hi", "invalid": "a\u{fffd}b", "truncated": "\u{fffd}",
            "nothing": "", "encoding": ["utf-8", "utf-8", "utf-8"], "label": "RangeError", "wrong": "TypeError",
        })
    );
}

/// Prepared contexts do not outlive the work: an idle executor drops them, and the next call simply builds one.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn idle_pool_threads_drop_their_prepared_contexts() {
    let a = app(
        r#"export default { async "calc.one.v1"() { return 1; } };"#,
        json!([action("calc.one.v1")]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 2,
        idle_ms: 40,
        ..Limits::default()
    });
    assert_eq!(
        exec.pooled_contexts(),
        0,
        "nothing is built before the first call"
    );
    let calls = futures_util::future::join_all(
        (0..4).map(|_| run(&exec, &a, "calc.one.v1", json!({}), env.clone())),
    )
    .await;
    assert!(calls.into_iter().all(|r| r.unwrap() == json!(1)));
    let deadline = Instant::now() + Duration::from_secs(2);
    while exec.pooled_contexts() == 0 && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    assert!(
        exec.pooled_contexts() > 0,
        "a finished call leaves a context for the next"
    );
    let deadline = Instant::now() + Duration::from_secs(5);
    while exec.pooled_contexts() > 0 && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(exec.pooled_contexts(), 0, "idle contexts were kept");
    assert_eq!(exec.cached_apps(), 0, "idle bytecode was kept");
    let before = exec.cold_starts();
    assert_eq!(
        run(&exec, &a, "calc.one.v1", json!({}), env).await.unwrap(),
        json!(1)
    );
    assert_eq!(exec.cold_starts(), before + 1);
}

/// Runtime perf report: `cargo test -p mini-runtime --locked --release -- --ignored --nocapture runtime_perf_report`.
/// Warm p50/p99 of a succeeding and of a throwing action (500 calls each), the compiles 8 concurrent cold calls cost, and
/// how long trivial calls wait beside a CPU-spinning one. A report, not a gate: it asserts only that the calls answered.
/// Per-call isolation holds when runtimes are used again: a global one call sets is invisible to the next call,
/// also when the call that set it threw (and so handed its runtime on after an ordinary JS error).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_global_set_in_one_call_is_invisible_to_the_next_even_after_a_throw() {
    let _serial = serial().await;
    let a = app(
        r#"export default {
            async "calc.set.v1"(input) { globalThis.leak = input.v; return "set"; },
            async "calc.setthrow.v1"(input) { globalThis.leak = input.v; throw Object.assign(new Error("nope"), { code: "invalid" }); },
            async "calc.peek.v1"() { return typeof globalThis.leak === "undefined" ? "clean" : String(globalThis.leak); },
        };"#,
        json!([
            action("calc.set.v1"),
            action("calc.setthrow.v1"),
            action("calc.peek.v1")
        ]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 1,
        ..Limits::default()
    });
    for round in 0..3 {
        assert_eq!(
            run(&exec, &a, "calc.set.v1", json!({"v": round}), env.clone())
                .await
                .unwrap(),
            json!("set")
        );
        assert_eq!(
            run(&exec, &a, "calc.peek.v1", json!({}), env.clone())
                .await
                .unwrap(),
            json!("clean")
        );
        let err = run(
            &exec,
            &a,
            "calc.setthrow.v1",
            json!({"v": round}),
            env.clone(),
        )
        .await
        .unwrap_err();
        assert_eq!(err.message, "nope");
        assert_eq!(
            run(&exec, &a, "calc.peek.v1", json!({}), env.clone())
                .await
                .unwrap(),
            json!("clean")
        );
    }
    // One thread, one runtime: the throwing calls handed theirs on too (contexts are fresh, runtimes are not).
    assert_eq!(
        exec.runtimes_started(),
        1,
        "an ordinary JS error must not cost the runtime"
    );
}

/// A worker that throws (while evaluating, or in its action) is compiled once, not on every call.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_throwing_worker_is_compiled_once() {
    let _serial = serial().await;
    let a = app(
        r#"export default { async "calc.bad.v1"() { throw Object.assign(new Error("a must be a number"), { code: "invalid" }); } };"#,
        json!([action("calc.bad.v1")]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 1,
        ..Limits::default()
    });
    for _ in 0..5 {
        assert!(run(&exec, &a, "calc.bad.v1", json!({}), env.clone())
            .await
            .is_err());
    }
    assert_eq!(exec.compiles(), 1);

    let b = app(
        r#"throw new Error("broken at load"); export default {};"#,
        json!([action("calc.x.v1")]),
    );
    let exec = QuickJsExecutor::new(Limits {
        threads: 1,
        ..Limits::default()
    });
    for _ in 0..5 {
        let err = run(&exec, &b, "calc.x.v1", json!({}), env.clone())
            .await
            .unwrap_err();
        assert!(err.message.contains("broken at load"), "{err:?}");
    }
    assert_eq!(
        exec.compiles(),
        1,
        "a module that throws while evaluating still compiled fine"
    );
}

/// Running out of stack, or the deadline, still costs the runtime: the next call gets a new one.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn exhausting_the_stack_or_the_deadline_replaces_the_runtime() {
    let _serial = serial().await;
    let a = app(
        r#"export default {
            async "calc.deep.v1"() { const f = (n) => f(n + 1) + 1; return f(0); },
            async "calc.forever.v1"() { for (;;) {} },
            async "calc.ok.v1"() { return "ok"; },
        };"#,
        json!([
            action("calc.deep.v1"),
            action("calc.forever.v1"),
            action("calc.ok.v1")
        ]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 1,
        default_timeout_ms: 300,
        ..Limits::default()
    });
    assert_eq!(
        run(&exec, &a, "calc.ok.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!("ok")
    );
    let started = exec.runtimes_started();
    let err = run(&exec, &a, "calc.deep.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert!(err.message.contains("overflowed its stack"), "{err:?}");
    assert_eq!(
        run(&exec, &a, "calc.ok.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!("ok")
    );
    assert!(
        exec.runtimes_started() > started,
        "a stack overflow must not hand its runtime on"
    );
    let started = exec.runtimes_started();
    let err = run(&exec, &a, "calc.forever.v1", json!({}), env.clone())
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Timeout);
    assert_eq!(
        run(&exec, &a, "calc.ok.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!("ok")
    );
    assert!(
        exec.runtimes_started() > started,
        "a timed-out call must not hand its runtime on"
    );
}

/// Concurrent first calls of one worker version compile it once; the others load that bytecode.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn concurrent_first_calls_compile_the_worker_once() {
    let _serial = serial().await;
    let a = app(
        r#"export default { async "calc.add.v1"(input) { return input.a + input.b; } };"#,
        json!([action("calc.add.v1")]),
    );
    let env = Arc::new(FakeEnv::default());
    let exec = QuickJsExecutor::new(Limits {
        threads: 4,
        ..Limits::default()
    });
    let outs = futures_util::future::join_all((0..8).map(|i| {
        run(
            &exec,
            &a,
            "calc.add.v1",
            json!({"a": i, "b": 1}),
            env.clone(),
        )
    }))
    .await;
    for (i, out) in outs.into_iter().enumerate() {
        assert_eq!(out.unwrap(), json!(i + 1));
    }
    assert_eq!(exec.compiles(), 1);
}

/// A call is not queued behind a long-running script while another pool thread can take it: with one thread
/// spinning and the other only waiting on a timer (equally loaded), a trivial call goes to the waiting one.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_trivial_call_is_not_queued_behind_a_spinning_script() {
    let _serial = serial().await;
    let a = Arc::new(app(
        r#"export default {
            async "calc.spin.v1"(input) { const end = Date.now() + input.ms; while (Date.now() < end) {} return "spun"; },
            async "calc.nap.v1"(input) { await new Promise((r) => setTimeout(r, input.ms)); return "napped"; },
            async "calc.quick.v1"() { return "quick"; },
        };"#,
        json!([
            action("calc.spin.v1"),
            action("calc.nap.v1"),
            action("calc.quick.v1")
        ]),
    ));
    let env = Arc::new(FakeEnv::default());
    let exec = Arc::new(QuickJsExecutor::new(Limits {
        threads: 2,
        ..Limits::default()
    }));
    // Compiled and warm on both threads first, so the timing below is only scheduling.
    let warm = futures_util::future::join_all(
        (0..2).map(|_| run(&exec, &a, "calc.quick.v1", json!({}), env.clone())),
    )
    .await;
    assert!(warm.iter().all(|r| r.is_ok()));
    let spin = {
        let (exec, a, env) = (exec.clone(), a.clone(), env.clone());
        tokio::spawn(async move { run(&exec, &a, "calc.spin.v1", json!({"ms": 1500}), env).await })
    };
    tokio::time::sleep(Duration::from_millis(100)).await;
    let nap = {
        let (exec, a, env) = (exec.clone(), a.clone(), env.clone());
        tokio::spawn(async move { run(&exec, &a, "calc.nap.v1", json!({"ms": 1500}), env).await })
    };
    tokio::time::sleep(Duration::from_millis(100)).await;
    let t = Instant::now();
    assert_eq!(
        run(&exec, &a, "calc.quick.v1", json!({}), env.clone())
            .await
            .unwrap(),
        json!("quick")
    );
    let waited = t.elapsed();
    assert!(
        waited < Duration::from_millis(400),
        "the trivial call waited {waited:?} behind the spinner"
    );
    assert_eq!(spin.await.unwrap().unwrap(), json!("spun"));
    assert_eq!(nap.await.unwrap().unwrap(), json!("napped"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore]
async fn runtime_perf_report() {
    let _serial = serial().await;
    let a = app(
        r#"export default {
            async "calc.add.v1"(input) { return { sum: input.a + input.b }; },
            async "calc.bad.v1"() { throw Object.assign(new Error("a must be a number"), { code: "invalid" }); },
            async "calc.spin.v1"(input) { const end = Date.now() + input.ms; while (Date.now() < end) {} return "spun"; },
        };"#,
        json!([
            action("calc.add.v1"),
            action("calc.bad.v1"),
            action("calc.spin.v1")
        ]),
    );
    let env = Arc::new(FakeEnv::default());
    for (label, name, ok) in [
        ("succeeds", "calc.add.v1", true),
        ("throws invalid", "calc.bad.v1", false),
    ] {
        // An executor of its own: the throwing action must not find bytecode a succeeding call cached.
        let exec = QuickJsExecutor::new(Limits::default());
        for _ in 0..20 {
            let _ = run(&exec, &a, name, json!({"a": 1, "b": 2}), env.clone()).await;
        }
        let compiles = exec.compiles();
        let mut samples = Vec::with_capacity(500);
        for i in 0..500 {
            let t = Instant::now();
            let r = run(&exec, &a, name, json!({"a": i, "b": 2}), env.clone()).await;
            samples.push(t.elapsed());
            assert_eq!(r.is_ok(), ok, "{label}: {r:?}");
        }
        samples.sort();
        eprintln!(
            "perf [warm, {label}]: p50 {:?}, p99 {:?}, compiles in 500 calls: {}",
            percentile(&samples, 0.50),
            percentile(&samples, 0.99),
            exec.compiles() - compiles
        );
    }

    let cold = QuickJsExecutor::new(Limits::default());
    let t = Instant::now();
    let outs = futures_util::future::join_all((0..8).map(|i| {
        run(
            &cold,
            &a,
            "calc.add.v1",
            json!({"a": i, "b": 1}),
            env.clone(),
        )
    }))
    .await;
    assert!(outs.iter().all(|r| r.is_ok()), "{outs:?}");
    eprintln!(
        "perf [cold, 8 concurrent first calls]: {} compiles, {:?} wall",
        cold.compiles(),
        t.elapsed()
    );

    let exec = QuickJsExecutor::new(Limits {
        threads: 2,
        ..Limits::default()
    });
    for _ in 0..4 {
        run(
            &exec,
            &a,
            "calc.add.v1",
            json!({"a": 1, "b": 2}),
            env.clone(),
        )
        .await
        .unwrap();
    }
    let (e, app2, env2) = (exec.clone(), a.app.clone(), env.clone());
    let spin = tokio::spawn(async move {
        e.run(
            app2,
            "calc.spin.v1".into(),
            json!({"ms": 1500}),
            Actor::User,
            ctx(),
            None,
            env2,
        )
        .await
    });
    tokio::time::sleep(Duration::from_millis(150)).await;
    let mut worst = Duration::ZERO;
    for _ in 0..5 {
        let t = Instant::now();
        let outs = futures_util::future::join_all((0..2).map(|i| {
            run(
                &exec,
                &a,
                "calc.add.v1",
                json!({"a": i, "b": 1}),
                env.clone(),
            )
        }))
        .await;
        worst = worst.max(t.elapsed());
        assert!(outs.iter().all(|r| r.is_ok()));
    }
    eprintln!(
        "perf [pairs of trivial calls beside a 1.5 s spinner, 2 threads]: worst pair {worst:?}"
    );
    assert_eq!(spin.await.unwrap().unwrap(), json!("spun"));
}

/// S3 bench: the call path of a warm action that logs one line. Three actions interleaved so machine load
/// hits each alike: no log, one line logged (the activity write runs before the reply, by contract), and one
/// line with a 250 µs host write. The third arm prices the write on the reply path that item 4 would have
/// moved off it.
/// `cargo test --release -p mini-runtime --locked --test worker call_path_perf -- --ignored --nocapture`
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore]
async fn call_path_perf() {
    let _serial = serial().await;
    let a = app(
        r#"export default {
            async "calc.add.v1"(input) { return { sum: input.a + input.b }; },
            async "calc.log.v1"(input) { console.log("adding", input.a); return { sum: input.a + input.b }; },
        };"#,
        json!([action("calc.add.v1"), action("calc.log.v1")]),
    );
    let quiet_env = Arc::new(FakeEnv::default());
    let slow_env = Arc::new(FakeEnv::default());
    *slow_env.log_cost.lock().unwrap() = Duration::from_micros(250);
    let arms = [
        ("no log", "calc.add.v1", quiet_env.clone()),
        ("1 line logged", "calc.log.v1", quiet_env.clone()),
        ("1 line, 250us host write", "calc.log.v1", slow_env.clone()),
    ];
    let exec = QuickJsExecutor::new(Limits::default());
    for (_, name, env) in &arms {
        for i in 0..50 {
            run(&exec, &a, name, json!({"a": i, "b": 2}), env.clone())
                .await
                .unwrap();
        }
    }
    const N: usize = 2000;
    let mut samples = vec![Vec::with_capacity(N); arms.len()];
    let rows = |env: &FakeEnv| env.activity.lock().unwrap().len();
    for i in 0..N {
        for (k, (_, name, env)) in arms.iter().enumerate() {
            let before = rows(env);
            let t = Instant::now();
            let out = run(&exec, &a, name, json!({"a": i, "b": 2}), env.clone())
                .await
                .unwrap();
            samples[k].push(t.elapsed());
            assert_eq!(out["sum"], i + 2);
            // The activity row is there the moment the call returns (checked outside the timed span).
            let wrote = usize::from(*name == "calc.log.v1");
            assert_eq!(rows(env), before + wrote, "{name}: row missing at return");
        }
    }
    for ((label, _, _), s) in arms.iter().zip(samples.iter_mut()) {
        s.sort();
        eprintln!(
            "perf [warm call, {label}, n={N}]: p50 {:?}, p99 {:?}",
            percentile(s, 0.50),
            percentile(s, 0.99)
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn structured_clone_copies_deeply_and_refuses_what_cannot_be_copied() {
    let a = app(
        r#"
export default { async "calc.clone.v1"() {
  const a = { n: 1, gone: undefined, list: [1, { deep: true }], when: new Date(5), word: /a+/gi,
    map: new Map([["k", { v: 1 }]]), set: new Set([1, 2]), bytes: new Uint8Array([1, 2, 3]).subarray(1) };
  a.self = a;
  const b = structuredClone(a);
  a.list[1].deep = false; a.map.get("k").v = 2; a.bytes[0] = 9;
  const refused = (v) => { try { structuredClone(v); return "copied"; } catch (e) { return e.name; } };
  class Point { constructor() { this.x = 1; } get far() { return true; } }
  return {
    other: b !== a, loop: b.self === b, deep: b.list[1].deep, has: "gone" in b, when: b.when instanceof Date && b.when.getTime(),
    word: String(b.word), map: b.map.get("k").v, set: [...b.set], bytes: [...b.bytes], plain: Object.getPrototypeOf(structuredClone(new Point())) === Object.prototype,
    values: [structuredClone(null), structuredClone("s"), structuredClone(3)], error: structuredClone(new TypeError("no")).message,
    refused: [refused(() => 1), refused({ f() {} }), refused(Symbol("s")), refused(Promise.resolve())],
  };
} };
"#,
        json!([action("calc.clone.v1")]),
    );
    let out = run(
        &QuickJsExecutor::new(Limits::default()),
        &a,
        "calc.clone.v1",
        json!({}),
        Arc::new(FakeEnv::default()),
    )
    .await
    .unwrap();
    assert_eq!(
        out,
        json!({
            "other": true, "loop": true, "deep": true, "has": true, "when": 5, "word": "/a+/gi", "map": 1, "set": [1, 2], "bytes": [2, 3], "plain": true,
            "values": [null, "s", 3], "error": "no",
            "refused": ["DataCloneError", "DataCloneError", "DataCloneError", "DataCloneError"],
        })
    );
}

/// The expected answers are Node's own for the same lines, so that what an app's unit tests see is what its worker does.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_web_address_reads_and_changes_in_a_worker_as_it_does_on_a_page() {
    let a = app(
        r##"
export default { async "calc.url.v1"() {
  const all = (u) => [u.href, u.origin, u.protocol, u.username, u.password, u.host, u.hostname, u.port, u.pathname, u.search, u.hash];
  const refused = (f) => { try { f(); return "read"; } catch (e) { return `${e.name}: ${e.message}`; } };
  const u = new URL("https://Ann:p%40ss@WWW.Example.com:443/a/../b c?q=1&q=2&t=a+b%20c&e=%zz&bad=%ff#Top");
  const start = all(u);
  const q = [u.searchParams === u.searchParams, u.searchParams.get("q"), u.searchParams.getAll("q"), u.searchParams.get("t"), u.searchParams.get("e"), u.searchParams.get("bad"), u.searchParams.get("none")];
  u.searchParams.delete("bad"); u.searchParams.delete("e"); u.searchParams.set("q", "new & é ~'"); u.searchParams.append("x", "😀");
  const mutated = u.href;
  const p = u.searchParams; u.search = "?z=9"; const seen = [...p]; u.search = ""; const none = [u.href, p.size];
  u.username = ""; u.password = ""; u.port = "8080"; u.port = "x"; u.protocol = "http"; u.hash = "a b"; u.pathname = "/ü"; u.hostname = "bücher.example";
  const changed = all(u);
  const s = new URLSearchParams([["b", "2"], ["a", "1"], ["b", "3"]]);
  const before = `${s}`; s.sort(); const each = []; s.forEach((v, k) => each.push(k + v));
  return { start, q, mutated, seen, none, changed, before, sorted: s.toString(), each, has: [s.has("b", "3"), s.has("b", "4"), s.has("c")], keys: [...s.keys()], values: [...s.values()],
    from: [new URLSearchParams({ a: 1, b: "x y" }).toString(), new URLSearchParams("?a=1&&b").toString(), new URLSearchParams().toString(), new URLSearchParams(new URLSearchParams("k=v")).get("k"), new URLSearchParams(new Map([["m", "n"]])).get("m")],
    base: [new URL("../x?y#z", "https://a.example/b/c/d").href, new URL("//o.example", "http://a.example").href], file: [new URL("file:///C:/a b.txt").pathname, new URL("mini://open?app=a").searchParams.get("app"), new URL("data:text/plain,hi").origin],
    refused: [refused(() => new URL("not an address")), refused(() => new URL("/x")), refused(() => { u.href = "no"; }), refused(() => { new URLSearchParams([["a"]]); })],
    can: [URL.canParse("https://a"), URL.canParse("a"), URL.parse("a")], json: JSON.stringify({ u }), text: `${u}`, kind: Object.prototype.toString.call(u), is: u instanceof URL,
    ip: [new URL("http://0x7f.1/").hostname, new URL("http://[::1]:80/").host],
    digest: [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("abc")))].map((b) => b.toString(16).padStart(2, "0")).join(""),
  };
} };
"##,
        json!([action("calc.url.v1")]),
    );
    let out = run(&QuickJsExecutor::new(Limits::default()), &a, "calc.url.v1", json!({}), Arc::new(FakeEnv::default()))
        .await
        .unwrap();
    let expected: Value = serde_json::from_str(r##"{"start": ["https://Ann:p%40ss@www.example.com/b%20c?q=1&q=2&t=a+b%20c&e=%zz&bad=%ff#Top", "https://www.example.com", "https:", "Ann", "p%40ss", "www.example.com", "www.example.com", "", "/b%20c", "?q=1&q=2&t=a+b%20c&e=%zz&bad=%ff", "#Top"], "q": [true, "1", ["1", "2"], "a b c", "%zz", "�", null], "mutated": "https://Ann:p%40ss@www.example.com/b%20c?q=new+%26+%C3%A9+%7E%27&t=a+b+c&x=%F0%9F%98%80#Top", "seen": [["z", "9"]], "none": ["https://Ann:p%40ss@www.example.com/b%20c#Top", 0], "changed": ["http://xn--bcher-kva.example:8080/%C3%BC#a%20b", "http://xn--bcher-kva.example:8080", "http:", "", "", "xn--bcher-kva.example:8080", "xn--bcher-kva.example", "8080", "/%C3%BC", "", "#a%20b"], "before": "b=2&a=1&b=3", "sorted": "a=1&b=2&b=3", "each": ["a1", "b2", "b3"], "has": [true, false, false], "keys": ["a", "b", "b"], "values": ["1", "2", "3"], "from": ["a=1&b=x+y", "a=1&b=", "", "v", "n"], "base": ["https://a.example/b/x?y#z", "http://o.example/"], "file": ["/C:/a%20b.txt", "a", "null"], "refused": ["TypeError: Invalid URL", "TypeError: Invalid URL", "TypeError: Invalid URL", "TypeError: Each query pair must be a name and a value"], "can": [true, false, null], "json": "{\"u\":\"http://xn--bcher-kva.example:8080/%C3%BC#a%20b\"}", "text": "http://xn--bcher-kva.example:8080/%C3%BC#a%20b", "kind": "[object URL]", "is": true, "ip": ["127.0.0.1", "[::1]"], "digest": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}"##).unwrap();
    for (k, v) in expected.as_object().unwrap() {
        assert_eq!(&out[k], v, "{k}");
    }
}
