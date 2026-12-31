//! Durable schedules (schedule.rs, "Durable schedules"): the Agent's bot schedules are host schedules it owns, so they fire with
//! no window open, and every window that comes due is written down before it runs. Windows that passed while the host was
//! stopped are made up as each entry's `missed` policy says (skip, once, each up to a cap); windows that come while background
//! work is paused wait, and run once when it resumes. The Agent is the bundled package (its manifest asks for `schedule`); its
//! worker is a stub that keeps the Agent's side of the contract: a firing whose rule asks first goes to a queue on this device
//! keyed by (trigger, `scheduledFor`), so a window the host delivers twice is still one item. The host is signed in to a fake
//! portal that records every request: none of this reaches it.

use axum::extract::State;
use axum::http::{Method, StatusCode, Uri};
use axum::response::IntoResponse;
use axum::{Json, Router};
use mini_contract::{now_ms, Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, RunStats, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const AGENT: &str = "dev.mini.agent";
const TRIGGER: &str = "agent.bot.trigger.v1";
const NS: &str = "test:agent";
const HOUR: i64 = 3_600_000;
const MINUTE: i64 = 60_000;

/// The stub Agent's records, in the host's own store (`NS`): `rule:<trigger>` (start, ask or never), `runs`, `queue`, `never`,
/// and `fired` (every delivery, whatever the rule).
fn list(env: &Arc<dyn HostEnv>, key: &str) -> Vec<Value> {
    env.kv_get(NS, key).ok().flatten().and_then(|v| v.as_array().cloned()).unwrap_or_default()
}
fn push(env: &Arc<dyn HostEnv>, key: &str, v: Value) {
    // Runs of two schedules can end together: one at a time, or the later write would drop the other's record.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut l = list(env, key);
    l.push(v);
    env.kv_set(NS, key, &Value::Array(l)).unwrap();
}

/// The Agent's worker, as far as schedules go: its work gate (the trigger's rule) and its queue of runs that wait for the owner.
struct Agent;

impl WorkerExecutor for Agent {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let f = self.run_measured(app, action, input, actor, context, task, env);
        Box::pin(async move { f.await.map(|(v, _)| v) })
    }
    fn run_measured(&self, _app: InstalledApp, action: String, input: Value, actor: Actor, _context: Context, _task: Option<String>, env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        Box::pin(async move {
            let out = match action.as_str() {
                TRIGGER => {
                    // fired by the host's scheduler, as the Agent itself, with the window it was due for
                    assert!(matches!(&actor, Actor::App { app_id } if app_id == AGENT), "{actor:?}");
                    let trigger = input["triggerId"].as_str().unwrap_or_default().to_string();
                    let at = input["scheduledFor"].as_i64().expect("a scheduled firing names its window");
                    push(&env, "fired", json!({ "trigger": trigger, "at": at }));
                    let rule = env.kv_get(NS, &format!("rule:{trigger}")).ok().flatten().and_then(|v| v.as_str().map(String::from)).unwrap_or_else(|| "start".into());
                    match rule.as_str() {
                        "ask" => {
                            let id = format!("{trigger}@{at}");
                            if !list(&env, "queue").iter().any(|q| q["id"] == id) {
                                push(&env, "queue", json!({ "id": id, "trigger": trigger, "at": at }));
                            }
                            json!({ "fired": false, "reason": "queued" })
                        }
                        "never" => {
                            push(&env, "never", json!({ "trigger": trigger, "at": at }));
                            json!({ "fired": false, "reason": "not_accepted" })
                        }
                        _ => {
                            push(&env, "runs", json!({ "trigger": trigger, "at": at }));
                            json!({ "fired": true })
                        }
                    }
                }
                // the owner's Start on the Work page: the item leaves the queue and runs, once
                "agent.bot.work.v1" if input["op"] == "queue_start" => {
                    let id = input["id"].as_str().unwrap_or_default();
                    let queue = list(&env, "queue");
                    match queue.iter().find(|q| q["id"] == id).cloned() {
                        Some(item) => {
                            env.kv_set(NS, "queue", &Value::Array(queue.into_iter().filter(|q| q["id"] != id).collect())).unwrap();
                            push(&env, "runs", json!({ "trigger": item["trigger"], "at": item["at"], "started": true }));
                            json!({ "started": true })
                        }
                        None => json!({ "started": false }),
                    }
                }
                "agent.bots.list.v1" => json!({ "bots": [] }),
                _ => json!({}),
            };
            Ok((out, RunStats { cpu_micros: 1_000, heap_bytes: 1024 }))
        })
    }
}

// ---------------------------------------------------------------- a portal that only records

type Requests = Arc<Mutex<Vec<(String, String)>>>;

async fn fake_portal(seen: Requests) -> String {
    async fn any(State(seen): State<Requests>, method: Method, uri: Uri) -> axum::response::Response {
        let path = uri.path().to_string();
        seen.lock().unwrap().push((method.to_string(), path.clone()));
        match (method.as_str(), path.as_str()) {
            ("POST", "/portal/v1/auth/login") => Json(json!({ "token": "ptok", "user": { "id": "u1", "email": "ada@acme.test", "name": "Ada" }, "device": { "id": "dev_1" } })).into_response(),
            ("GET", "/portal/v1/me") => Json(json!({ "user": { "id": "u1", "email": "ada@acme.test", "name": "Ada" }, "orgs": [{ "id": "org_1", "name": "Acme", "role": "member", "workspaces": [{ "id": "ws_1", "name": "Eng", "role": "member", "projects": [] }] }] })).into_response(),
            ("GET", p) if p.ends_with("/events") => Json(json!({ "events": [], "nextSeq": 0, "resync": false })).into_response(),
            ("GET", p) if p.ends_with("/work") => Json(json!({ "tasks": [] })).into_response(),
            _ => (StatusCode::NOT_FOUND, Json(json!({ "error": { "code": "not_found", "message": "no such route" } }))).into_response(),
        }
    }
    let app = Router::new().fallback(any).with_state(seen);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

/// Everything the host asked the portal since `from`: only the reads any signed-in host makes when it starts or follows the org
/// (the account, the org's policy, skills and gateway, its feed and work queue, and the skills of its workspaces and
/// projects), never a write, and nothing about schedules.
fn assert_no_portal_work(seen: &Requests, from: usize) {
    let all = seen.lock().unwrap().clone();
    const READS: &[&str] = &["/events", "/work", "/policy", "/skills", "/gateway"];
    let scoped_skills = |p: &str| (p.starts_with("/portal/v1/workspaces/") || p.starts_with("/portal/v1/projects/")) && p.ends_with("/skills");
    for (m, p) in &all[from.min(all.len())..] {
        let read = m == "GET"
            && (p == "/portal/v1/me" || scoped_skills(p) || (p.starts_with("/portal/v1/orgs/org_1/") && READS.iter().any(|r| p.ends_with(r))));
        assert!(read || (m == "POST" && p == "/portal/v1/auth/login"), "the schedules reached the portal: {m} {p} (all: {all:?})");
        assert!(!p.contains("sched") && !p.contains("queue"), "{m} {p}");
    }
}

// ---------------------------------------------------------------- the host

struct T {
    dir: tempfile::TempDir,
    keys: mini_seal::osstore::MemoryKeyStore,
    host: Option<RunningHost>,
    shell: String,
    token: String,
    seen: Requests,
    portal: String,
}

async fn http(method: &'static str, url: String, token: String, body: Option<Value>) -> (u16, Value) {
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(body.unwrap_or(json!({})).to_string()).unwrap(),
        };
        let st = r.status().as_u16();
        let text = r.body_mut().read_to_string().unwrap_or_default();
        (st, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

async fn serve(profile: PathBuf, keys: &mini_seal::osstore::MemoryKeyStore) -> RunningHost {
    HostBuilder::new(profile).os_keystore(keys.clone()).port(0).worker(Arc::new(Agent)).ui_dir(None).build().unwrap().serve().await.unwrap()
}

impl T {
    /// A host with the bundled Agent (every grant it asks for), signed in to the recording portal.
    async fn new() -> T {
        let dir = tempfile::tempdir().unwrap();
        let keys = mini_seal::osstore::MemoryKeyStore::new();
        let seen: Requests = Default::default();
        let portal = fake_portal(seen.clone()).await;
        let host = serve(dir.path().join("profile"), &keys).await;
        let shell = host.shell_token.clone();
        let (st, r) = http("POST", format!("{}/api/v1/apps/install", host.url()), shell.clone(), Some(json!({ "source": { "kind": "catalog", "from": "local", "packageId": AGENT }, "scope": { "kind": "user" } }))).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let grants: Vec<Value> = r["review"]["capabilities"].as_array().unwrap().iter().filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
            assert!(grants.contains(&json!("schedule")), "the Agent asks for the schedule capability: {grants:?}");
            let (st, c) = http("POST", format!("{}/api/v1/apps/install/confirm", host.url()), shell.clone(), Some(json!({ "reviewId": r["review"]["id"], "grants": grants }))).await;
            assert_eq!(st, 200, "{c}");
        }
        let (st, r) = http("POST", format!("{}/api/v1/apps/{AGENT}/token", host.url()), shell.clone(), Some(json!({ "instance": "i1" }))).await;
        assert_eq!(st, 200, "{r}");
        let token = r["token"].as_str().unwrap().to_string();
        let (st, acct) = http("POST", format!("{}/api/v1/accounts", host.url()), shell.clone(), Some(json!({ "portalUrl": portal, "email": "ada@acme.test", "password": "x" }))).await;
        assert_eq!(st, 200, "{acct}");
        T { dir, keys, host: Some(host), shell, token, seen, portal }
    }
    fn host(&self) -> &RunningHost {
        self.host.as_ref().unwrap()
    }
    fn env(&self) -> Arc<dyn HostEnv> {
        self.host().env()
    }
    async fn sched(&self, op: &str, body: Value) -> Value {
        let (st, r) = http("POST", format!("{}/api/v1/cap/schedule/{op}", self.host().url()), self.token.clone(), Some(body)).await;
        assert_eq!(st, 200, "{op}: {r}");
        r
    }
    /// One of a bot's schedules, as the Agent registers it: hourly, with its missed-run policy.
    async fn bot_schedule(&self, id: &str, trigger: &str, missed: Value) -> Value {
        let mut body = json!({ "id": id, "action": TRIGGER, "input": { "conversationId": "bot_1", "triggerId": trigger }, "every": 60, "label": trigger });
        for (k, v) in missed.as_object().unwrap() {
            body[k] = v.clone();
        }
        self.sched("set", body).await["schedule"].clone()
    }
    async fn entry(&self, id: &str) -> Value {
        let l = self.sched("list", json!({})).await;
        l["schedules"].as_array().unwrap().iter().find(|s| s["id"] == id).cloned().unwrap_or_else(|| panic!("no {id} in {l}"))
    }
    fn rule(&self, trigger: &str, rule: &str) {
        self.env().kv_set(NS, &format!("rule:{trigger}"), &json!(rule)).unwrap();
    }
    fn of(&self, key: &str, trigger: &str) -> Vec<Value> {
        list(&self.env(), key).into_iter().filter(|x| x["trigger"] == trigger).collect()
    }
    /// The host was stopped through these windows: the entry's next run is moved back by `ago`, as if it had been due then
    /// (and, with `queued`, a window it had written down and not finished, as a crash would leave it). Then the host stops.
    async fn stop_with_due(&mut self, entry: &Value, ago: i64, queued: &[i64]) -> i64 {
        let due = now_ms() - ago;
        let mut stored = entry.clone();
        stored["nextAt"] = json!(due);
        stored["queued"] = json!(queued);
        for k in ["describe", "workspace"] {
            stored.as_object_mut().unwrap().remove(k);
        }
        let key = format!("e\u{1f}{AGENT}\u{1f}{}\u{1f}{}", entry["workspace"].as_str().unwrap(), entry["id"].as_str().unwrap());
        self.env().kv_set("core:schedule", &key, &stored).unwrap();
        self.env().kv_set("core:schedule", "~next", &json!({ "at": due, "queued": !queued.is_empty() })).unwrap();
        self.stop().await;
        due
    }
    async fn stop(&mut self) {
        self.host.take().unwrap().stop().await.unwrap();
    }
    /// The same profile again: the start-up tick sees what came due while it was stopped.
    async fn restart(&mut self) {
        let host = serve(self.dir.path().join("profile"), &self.keys).await;
        self.shell = host.shell_token.clone();
        let (st, r) = http("POST", format!("{}/api/v1/apps/{AGENT}/token", host.url()), self.shell.clone(), Some(json!({ "instance": "i1" }))).await;
        assert_eq!(st, 200, "{r}");
        self.token = r["token"].as_str().unwrap().to_string();
        self.host = Some(host);
    }
}

async fn until(what: &str, secs: u64, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while !ok() {
        assert!(Instant::now() < end, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

/// Long enough for a run the host should not make to have shown up.
async fn settle() {
    tokio::time::sleep(Duration::from_millis(600)).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_schedule_that_asks_first_and_came_due_while_the_host_was_stopped_is_queued_once_across_restarts() {
    let mut t = T::new().await;
    let from = t.seen.lock().unwrap().len();
    let e = t.bot_schedule("bt.ask", "t-ask", json!({ "missed": "once" })).await;
    assert_eq!((e["missed"].as_str(), e["queued"].as_array().map(|q| q.len())), (Some("once"), None), "{e}");
    t.rule("t-ask", "ask");
    // the host is stopped across the window; it starts again 50 minutes after it
    let due = t.stop_with_due(&e, 50 * MINUTE, &[]).await;
    t.restart().await;
    until("the missed window to be delivered", 30, || t.of("fired", "t-ask").len() == 1).await;
    // The bot notes that it was asked before it writes the item down.
    until("its item to be written down", 10, || !t.of("queue", "t-ask").is_empty()).await;
    let queue = t.of("queue", "t-ask");
    assert_eq!(queue.len(), 1, "one item waits for the owner's Start: {queue:?}");
    assert_eq!(queue[0]["at"], json!(due), "keyed by the window it was due for");
    assert!(t.of("runs", "t-ask").is_empty(), "it did not run on its own");
    settle().await;
    let after = t.entry("bt.ask").await;
    assert!(after.get("queued").is_none(), "the window left the host's list once delivered: {after}");
    assert!(after["nextAt"].as_i64().unwrap() > now_ms(), "{after}");

    // a plain second restart: nothing is due, nothing is delivered again
    t.stop().await;
    t.restart().await;
    settle().await;
    assert_eq!((t.of("fired", "t-ask").len(), t.of("queue", "t-ask").len()), (1, 1));

    // the host stopped after delivering the window but before writing that down: it delivers the same window again on start,
    // and it is still one item
    let e = t.entry("bt.ask").await;
    let next = e["nextAt"].as_i64().unwrap();
    let mut stored = e.clone();
    stored["nextAt"] = json!(next);
    t.stop_with_due(&stored, -HOUR, &[due]).await;
    t.restart().await;
    until("the unfinished window to be delivered again", 30, || t.of("fired", "t-ask").len() == 2).await;
    settle().await;
    assert_eq!(t.of("fired", "t-ask").iter().map(|f| f["at"].clone()).collect::<Vec<_>>(), vec![json!(due), json!(due)], "the same window, twice");
    assert_eq!(t.of("queue", "t-ask").len(), 1, "still one item");
    assert!(t.entry("bt.ask").await.get("queued").is_none());

    // the owner's Start runs it once; a second Start finds nothing
    let id = t.of("queue", "t-ask")[0]["id"].clone();
    for _ in 0..2 {
        let (st, r) = http("POST", format!("{}/api/v1/actions/invoke", t.host().url()), t.shell.clone(), Some(json!({ "action": "agent.bot.work.v1", "input": { "op": "queue_start", "id": id }, "waitMs": 10_000 }))).await;
        assert_eq!(st, 200, "{r}");
    }
    assert_eq!(t.of("runs", "t-ask").len(), 1);
    assert!(t.of("queue", "t-ask").is_empty());
    assert_no_portal_work(&t.seen, from);
    let _ = t.portal.len();
    t.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn missed_windows_are_made_up_as_each_schedule_says_after_a_restart() {
    let mut t = T::new().await;
    let from = t.seen.lock().unwrap().len();
    let once = t.bot_schedule("bt.once", "t-once", json!({ "missed": "once" })).await;
    let each = t.bot_schedule("bt.each", "t-each", json!({ "missed": "each", "missedCap": 2 })).await;
    let skip = t.bot_schedule("bt.skip", "t-skip", json!({ "missed": "skip" })).await;
    assert_eq!(each["missedCap"], 2);
    // three hourly windows each passed while the host was stopped (150, 90 and 30 minutes ago)
    for e in [&skip, &each] {
        let due = now_ms() - 150 * MINUTE;
        let mut stored = e.clone();
        stored["nextAt"] = json!(due);
        for k in ["describe", "workspace"] {
            stored.as_object_mut().unwrap().remove(k);
        }
        let key = format!("e\u{1f}{AGENT}\u{1f}{}\u{1f}{}", e["workspace"].as_str().unwrap(), e["id"].as_str().unwrap());
        t.env().kv_set("core:schedule", &key, &stored).unwrap();
    }
    t.stop_with_due(&once, 150 * MINUTE, &[]).await;
    t.restart().await;
    until("the made-up runs", 30, || t.of("runs", "t-once").len() + t.of("runs", "t-each").len() >= 3).await;
    settle().await;
    let (o, e, s) = (t.of("runs", "t-once"), t.of("runs", "t-each"), t.of("runs", "t-skip"));
    assert_eq!((o.len(), e.len(), s.len()), (1, 2, 0), "once {o:?}, each with cap 2 {e:?}, skip {s:?}");
    // once runs the newest window; each the newest two, oldest first
    assert!(e[0]["at"].as_i64() < e[1]["at"].as_i64());
    assert_eq!(o[0]["at"], e[1]["at"]);
    for id in ["bt.once", "bt.each", "bt.skip"] {
        let x = t.entry(id).await;
        assert!(x.get("queued").is_none() && x["nextAt"].as_i64().unwrap() > now_ms(), "{x}");
    }
    // the skipped windows are in the activity log
    let (_, act) = http("GET", format!("{}/api/v1/activity?limit=200", t.host().url()), t.shell.clone(), None).await;
    let rows = act.as_array().cloned().or_else(|| act["items"].as_array().cloned()).unwrap_or_default();
    let missed = |id: &str| rows.iter().filter(|a| a["kind"] == "schedule.missed" && a["detail"]["schedule"] == id).map(|a| a["detail"]["skipped"].as_u64().unwrap_or(0)).sum::<u64>();
    assert_eq!((missed("bt.once"), missed("bt.each"), missed("bt.skip")), (2, 1, 3));
    // another restart makes up nothing more
    t.stop().await;
    t.restart().await;
    settle().await;
    assert_eq!(list(&t.env(), "runs").len(), 3);
    assert_no_portal_work(&t.seen, from);
    t.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn after_the_clock_jumped_forward_and_back_a_durable_schedule_is_due_at_its_next_real_time() {
    let mut t = T::new().await;
    let e = t.bot_schedule("bt.clock", "t-clock", json!({ "missed": "once" })).await;
    const YEAR: i64 = 365 * 24 * HOUR;
    // the clock jumps a year ahead and the host looks there: it makes up the newest window, and the entry moves on a year out
    t.host().run_schedules(now_ms() + YEAR).await;
    until("the window the forward clock made up", 30, || t.of("fired", "t-clock").len() == 1).await;
    assert!(t.entry("bt.clock").await["nextAt"].as_i64().unwrap() > now_ms() + YEAR - HOUR);
    // the clock is put right: the Agent sets its schedules again, unchanged, and the entry is due within the hour again
    let again = t.bot_schedule("bt.clock", "t-clock", json!({ "missed": "once" })).await;
    let next = again["nextAt"].as_i64().unwrap();
    assert!(next > now_ms() && next <= now_ms() + HOUR + MINUTE, "{again}");
    // the same jump, and a restart (the clock was put right while Mini was closed): the host moves it back when it starts
    t.host().run_schedules(now_ms() + YEAR).await;
    assert!(t.entry("bt.clock").await["nextAt"].as_i64().unwrap() > now_ms() + YEAR - HOUR);
    t.stop().await;
    t.restart().await;
    let mut next = i64::MAX;
    until("the entry to be due at its next real time", 30, || {
        let key = format!("e\u{1f}{AGENT}\u{1f}{}\u{1f}bt.clock", e["workspace"].as_str().unwrap());
        next = t.env().kv_get("core:schedule", &key).unwrap().unwrap()["nextAt"].as_i64().unwrap_or(i64::MAX);
        next <= now_ms() + HOUR + MINUTE
    })
    .await;
    assert!(next > now_ms() - MINUTE);
    t.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_window_left_waiting_across_a_restart_runs_only_if_its_policy_keeps_it_and_it_is_not_stale() {
    let mut t = T::new().await;
    let stale = t.bot_schedule("bt.stale", "t-stale", json!({ "missed": "each", "missedCap": 5 })).await;
    let skip = t.bot_schedule("bt.left", "t-left", json!({ "missed": "skip" })).await;
    let kept = t.bot_schedule("bt.kept", "t-kept", json!({ "missed": "once" })).await;
    // the host stopped (a quit, a crash) with windows written down and not run: 20 hours old; half an hour old under skip;
    // and two under once, 50 and 30 minutes old
    let now = now_ms();
    let write = |e: &Value, queued: &[i64]| {
        let mut stored = e.clone();
        stored["nextAt"] = json!(now + HOUR);
        stored["queued"] = json!(queued);
        for k in ["describe", "workspace"] {
            stored.as_object_mut().unwrap().remove(k);
        }
        let key = format!("e\u{1f}{AGENT}\u{1f}{}\u{1f}{}", e["workspace"].as_str().unwrap(), e["id"].as_str().unwrap());
        t.env().kv_set("core:schedule", &key, &stored).unwrap();
    };
    write(&stale, &[now - 20 * HOUR]);
    write(&skip, &[now - 30 * MINUTE]);
    t.stop_with_due(&kept, -HOUR, &[now - 50 * MINUTE, now - 30 * MINUTE]).await;
    t.restart().await;
    until("the window once keeps", 30, || t.of("fired", "t-kept").len() == 1).await;
    settle().await;
    assert_eq!(t.of("fired", "t-kept")[0]["at"], json!(now - 30 * MINUTE), "the newest of the left-over windows");
    assert!(t.of("fired", "t-stale").is_empty(), "a window 20 hours old is not made up");
    assert!(t.of("fired", "t-left").is_empty(), "skip makes up none of the windows left from before the restart");
    for id in ["bt.stale", "bt.left", "bt.kept"] {
        assert!(t.entry(id).await.get("queued").is_none(), "{id}");
    }
    let (_, act) = http("GET", format!("{}/api/v1/activity?limit=200", t.host().url()), t.shell.clone(), None).await;
    let rows = act.as_array().cloned().or_else(|| act["items"].as_array().cloned()).unwrap_or_default();
    let missed = |id: &str| rows.iter().filter(|a| a["kind"] == "schedule.missed" && a["detail"]["schedule"] == id).map(|a| a["detail"]["skipped"].as_u64().unwrap_or(0)).sum::<u64>();
    assert_eq!((missed("bt.stale"), missed("bt.left"), missed("bt.kept")), (1, 1, 1));
    t.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_window_due_while_background_work_is_paused_waits_and_runs_once_on_resume() {
    let mut t = T::new().await;
    let from = t.seen.lock().unwrap().len();
    let run = t.bot_schedule("bt.run", "t-run", json!({ "missed": "once" })).await;
    let ask = t.bot_schedule("bt.wait", "t-wait", json!({ "missed": "once" })).await;
    t.rule("t-wait", "ask");
    let next = run["nextAt"].as_i64().unwrap();
    assert_eq!(ask["nextAt"].as_i64(), Some(next));
    t.host().background().pause(60).await;
    // paused through the window, and through the next one too: nothing runs, one item waits for each
    assert_eq!(t.host().run_schedules(next + 500).await, 0);
    assert_eq!(t.host().run_schedules(next + HOUR + 500).await, 0);
    settle().await;
    assert!(list(&t.env(), "fired").is_empty(), "nothing ran while paused");
    for id in ["bt.run", "bt.wait"] {
        let e = t.entry(id).await;
        assert_eq!(e["queued"], json!([next + HOUR]), "the newest window waits ({id}): {e}");
    }
    // Resume: each runs or is queued once, at once
    t.host().background().resume();
    until("the held windows to run on resume", 30, || list(&t.env(), "fired").len() == 2).await;
    // A firing is noted before what it leads to is written down, which on a busy computer can take a while.
    until("the run and the item to be written down", 30, || !t.of("runs", "t-run").is_empty() && !t.of("queue", "t-wait").is_empty()).await;
    settle().await;
    assert_eq!(t.of("runs", "t-run").len(), 1);
    assert_eq!((t.of("runs", "t-wait").len(), t.of("queue", "t-wait").len()), (0, 1));
    assert_eq!(t.of("queue", "t-wait")[0]["at"], json!(next + HOUR));
    // nothing is left to run: later looks and a restart run nothing more
    assert_eq!(t.host().run_schedules(next + HOUR + 2_000).await, 0);
    t.stop().await;
    t.restart().await;
    settle().await;
    assert_eq!(list(&t.env(), "fired").len(), 2);
    // a pause that runs out by itself releases what it held too, within a minute
    // (asked for before the pause: on a busy computer the pause could be over by the time the answer came)
    let n = t.entry("bt.run").await["nextAt"].as_i64().unwrap();
    let over = t.host().background().pause_ms(5_000).await;
    assert_eq!(t.host().run_schedules(n + 500).await, 0, "paused");
    until("the pause to run out", 30, || now_ms() > over + 100).await;
    // A look now stands in for the minute tick. The host's own tick may have come just before it and left it nothing to run:
    // either way what the pause held runs, and once.
    t.host().run_schedules(now_ms()).await;
    until("the held window after the pause ran out", 30, || t.of("runs", "t-run").len() == 2).await;
    settle().await;
    assert_eq!(t.of("runs", "t-run").len(), 2, "the held window runs once");
    assert_no_portal_work(&t.seen, from);
    t.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_window_due_while_the_agent_is_turned_off_waits_for_it_and_runs_once_it_is_back() {
    let mut t = T::new().await;
    let from = t.seen.lock().unwrap().len();
    let e = t.bot_schedule("bt.off", "t-off", json!({ "missed": "once" })).await;
    let next = e["nextAt"].as_i64().unwrap();
    let (st, r) = http("POST", format!("{}/api/v1/apps/{AGENT}/disable", t.host().url()), t.shell.clone(), Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    // the window comes while the Agent is off: it is written down and kept, not run and not lost
    t.host().run_schedules(next + 500).await;
    settle().await;
    assert!(list(&t.env(), "fired").is_empty(), "nothing ran while the Agent was off");
    let (_, l) = http("GET", format!("{}/api/v1/activity?limit=200", t.host().url()), t.shell.clone(), None).await;
    let rows = l.as_array().cloned().or_else(|| l["items"].as_array().cloned()).unwrap_or_default();
    assert!(!rows.iter().any(|a| a["kind"] == "schedule.run" && a["detail"]["schedule"] == "bt.off"), "no failed run was recorded");
    let key = format!("e\u{1f}{AGENT}\u{1f}{}\u{1f}bt.off", e["workspace"].as_str().unwrap());
    let stored = t.env().kv_get("core:schedule", &key).unwrap().unwrap();
    assert_eq!(stored["queued"], json!([next]), "{stored}");
    // turned on again: the next look runs it, once
    let (st, r) = http("POST", format!("{}/api/v1/apps/{AGENT}/enable", t.host().url()), t.shell.clone(), Some(json!({}))).await;
    assert_eq!(st, 200, "{r}");
    t.host().run_schedules(next + MINUTE).await;
    until("the kept window to run once the Agent is back", 30, || t.of("runs", "t-off").len() == 1).await;
    assert_eq!(t.host().run_schedules(next + 2 * MINUTE).await, 0);
    settle().await;
    assert_eq!(t.of("fired", "t-off").iter().map(|f| f["at"].clone()).collect::<Vec<_>>(), vec![json!(next)]);
    assert_no_portal_work(&t.seen, from);
    t.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn setting_a_durable_schedule_again_unchanged_keeps_its_next_run_and_what_waits() {
    let mut t = T::new().await;
    let e = t.bot_schedule("bt.same", "t-same", json!({ "missed": "each", "missedCap": 3 })).await;
    t.host().background().pause(60).await;
    // a window due a minute ago (as the host keeps it), looked at now, while background work is paused: it waits
    // (a look at a time ahead of the clock, then a set at the clock's time, would be a clock that was put right)
    let next = (now_ms() / MINUTE) * MINUTE - MINUTE;
    let mut stored = e.clone();
    stored["nextAt"] = json!(next);
    for k in ["describe", "workspace"] {
        stored.as_object_mut().unwrap().remove(k);
    }
    t.env().kv_set("core:schedule", &format!("e\u{1f}{AGENT}\u{1f}{}\u{1f}bt.same", e["workspace"].as_str().unwrap()), &stored).unwrap();
    t.env().kv_set("core:schedule", "~next", &json!({ "at": next, "queued": false })).unwrap();
    assert_eq!(t.host().run_schedules(now_ms()).await, 0);
    let again = t.bot_schedule("bt.same", "t-same", json!({ "missed": "each", "missedCap": 3 })).await;
    assert_eq!((again["nextAt"].as_i64(), again["queued"].clone()), (Some(next + HOUR), json!([next])), "{again}");
    // changing when it runs starts afresh, keeping what waits
    let moved = t.sched("set", json!({ "id": "bt.same", "action": TRIGGER, "input": { "conversationId": "bot_1", "triggerId": "t-same" }, "every": 30, "missed": "each", "missedCap": 3 })).await["schedule"].clone();
    assert_eq!(moved["queued"], json!([next]));
    // turned off: nothing waits any more
    let off = t.sched("set", json!({ "id": "bt.same", "action": TRIGGER, "input": { "conversationId": "bot_1", "triggerId": "t-same" }, "every": 30, "enabled": false })).await["schedule"].clone();
    assert!(off.get("queued").is_none(), "{off}");
    t.host().background().resume();
    settle().await;
    assert!(list(&t.env(), "fired").is_empty());
    t.stop().await;
}
