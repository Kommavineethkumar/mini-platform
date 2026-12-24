//! `schedule/set` with `when`: a file that arrives in a folder starts a run (docs/design/recipes-when.md). Real host on port 0,
//! real folders; the worker is a stub that keeps the inputs it got. Files settle in a fraction of the real two seconds.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Semaphore;

const SETTLE: i64 = 200;
/// Long enough for a file to be seen, settle and start a run, several times over.
const QUIET: Duration = Duration::from_millis(900);

#[derive(Clone)]
struct Work {
    inputs: Arc<Mutex<Vec<Value>>>,
    folder: PathBuf,
    /// Write a new file into the folder on every run: 1 names it in the answer, 2 does not.
    writes: Arc<std::sync::atomic::AtomicU8>,
    /// Runs wait here while this is on.
    hold: Arc<AtomicBool>,
    gate: Arc<Semaphore>,
}

impl WorkerExecutor for Work {
    fn run(&self, _app: InstalledApp, _action: String, input: Value, _actor: Actor, _context: Context, _task: Option<String>, _env: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        let w = self.clone();
        Box::pin(async move {
            let n = {
                let mut inputs = w.inputs.lock().unwrap();
                inputs.push(input);
                inputs.len()
            };
            if w.hold.load(Ordering::SeqCst) {
                w.gate.acquire().await.unwrap().forget();
            }
            let name = format!("made-{n}.md");
            Ok(match w.writes.load(Ordering::SeqCst) {
                0 => json!({ "ok": true }),
                how => {
                    std::fs::write(w.folder.join(&name), "x").unwrap();
                    if how == 1 { json!({ "text": format!("Wrote {name}.") }) } else { json!({ "ok": true }) }
                }
            })
        })
    }
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    work: Work,
    tok: String,
    inbox: PathBuf,
    keys: mini_seal::osstore::MemoryKeyStore,
}

const A: &str = "dev.test.alpha";
const JOB: &str = "devtestalpha.job.v1";

fn pkg(dir: &Path) -> PathBuf {
    let manifest = json!({
        "schema": "mini.app/v1", "id": A, "name": "Alpha", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [
            { "id": JOB, "title": "Job", "sideEffect": "local", "handler": "worker",
              "input": { "type": "object", "properties": { "keep": { "type": "string" }, "event": { "type": "object" } } } },
            { "id": "devtestalpha.plain.v1", "title": "Plain", "sideEffect": "local", "handler": "worker", "input": { "type": "object" } }
        ],
        "capabilities": [
            {"id": "schedule", "reason": "Run on time"},
            {"id": "host.fs", "reason": "Read your files", "roots": ["${workspace}"]}
        ]
    });
    let out = dir.join("alpha.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (path, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<title>x</title>".into()), ("worker.js", "export default {}".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(path, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

async fn serve(dir: &Path, work: &Work, keys: &mini_seal::osstore::MemoryKeyStore) -> RunningHost {
    let host = HostBuilder::new(dir.join("profile")).os_keystore(keys.clone()).port(0).worker(Arc::new(work.clone())).ui_dir(None).build().unwrap().serve().await.unwrap();
    host.set_arrival_settle(SETTLE);
    host
}

/// A host whose personal workspace has the folder `work`, with `work/Invoices` in it and the app installed.
async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let inbox = dir.path().join("work").join("Invoices");
    std::fs::create_dir_all(&inbox).unwrap();
    let work = Work { inputs: Arc::default(), folder: inbox.clone(), writes: Arc::default(), hold: Arc::default(), gate: Arc::new(Semaphore::new(0)) };
    let keys = mini_seal::osstore::MemoryKeyStore::new();
    let host = serve(dir.path(), &work, &keys).await;
    let mut t = T { host, work, tok: String::new(), inbox, keys, dir };
    let ws = t.host.current_workspace().unwrap();
    let (st, r) = t.shell("PATCH", &format!("/api/v1/local/workspaces/{ws}"), json!({ "folder": t.dir.path().join("work") })).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.shell("POST", "/api/v1/apps/install", json!({ "source": { "kind": "file", "path": pkg(t.dir.path()) }, "scope": { "kind": "user" } })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let (st, r) = t.shell("POST", "/api/v1/apps/install/confirm", json!({ "reviewId": r["review"]["id"], "grants": ["schedule", "host.fs"] })).await;
        assert_eq!(st, 200, "{r}");
    }
    t.token().await;
    t
}

impl T {
    async fn call(&self, method: &str, path: &str, token: &str, body: Value) -> (u16, Value) {
        let (method, url, token) = (method.to_string(), format!("{}{path}", self.host.url()), format!("Bearer {token}"));
        tokio::task::spawn_blocking(move || {
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                "DELETE" => a.delete(&url).header("Authorization", &token).call(),
                "PATCH" => a.patch(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body).unwrap()),
                _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body).unwrap()),
            };
            let mut res = res.unwrap();
            let text = res.body_mut().read_to_string().unwrap_or_default();
            (res.status().as_u16(), serde_json::from_str(&text).unwrap_or(Value::String(text)))
        })
        .await
        .unwrap()
    }
    async fn shell(&self, method: &str, path: &str, body: Value) -> (u16, Value) {
        self.call(method, path, &self.host.shell_token.clone(), body).await
    }
    async fn token(&mut self) {
        let (st, r) = self.shell("POST", &format!("/api/v1/apps/{A}/token"), json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        self.tok = r["token"].as_str().unwrap().to_string();
    }
    async fn sched(&self, op: &str, body: Value) -> (u16, Value) {
        self.call("POST", &format!("/api/v1/cap/schedule/{op}"), &self.tok, body).await
    }
    /// Wait for files in `Invoices`, with these extra arguments.
    async fn wait(&self, more: Value) -> Value {
        let mut args = json!({ "id": "in", "label": "File invoices", "action": JOB, "input": { "keep": "me" }, "when": { "folder": "${workspace}/Invoices" } });
        args.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        let (st, r) = self.sched("set", args).await;
        assert_eq!(st, 200, "{r}");
        r["schedule"].clone()
    }
    async fn entry(&self) -> Value {
        let (st, l) = self.sched("list", json!({})).await;
        assert_eq!(st, 200, "{l}");
        l["schedules"][0].clone()
    }
    fn drop_in(&self, name: &str) {
        std::fs::write(self.inbox.join(name), "hello").unwrap();
    }
    fn runs(&self) -> usize {
        self.work.inputs.lock().unwrap().len()
    }
    /// The event of run `n` (from 1), once there have been that many.
    async fn event(&self, n: usize) -> Value {
        for _ in 0..400 {
            if let Some(input) = self.work.inputs.lock().unwrap().get(n - 1) {
                assert_eq!(input["keep"], "me");
                return input["event"].clone();
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("run {n} did not start");
    }
    async fn activity(&self, kind: &str) -> Vec<Value> {
        let (st, r) = self.shell("GET", "/api/v1/activity?limit=200", json!({})).await;
        assert_eq!(st, 200, "{r}");
        let rows = r.as_array().cloned().or_else(|| r["items"].as_array().cloned()).unwrap_or_default();
        rows.into_iter().filter(|a| a["kind"] == kind).collect()
    }
    async fn finished(&self, runs: u64) {
        for _ in 0..400 {
            if self.entry().await["runs"].as_u64() >= Some(runs) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("run {runs} did not finish");
    }
}

fn names(event: &Value) -> Vec<&str> {
    event["files"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_that_arrives_starts_one_run_with_what_arrived() {
    let t = start().await;
    t.drop_in("old.pdf");
    let e = t.wait(json!({ "when": { "folder": "${workspace}/Invoices", "match": "*.pdf" }, "missed": "once" })).await;
    assert_eq!(e["spec"], json!({ "kind": "arrives", "folder": "${workspace}/Invoices", "match": "*.pdf" }));
    assert_eq!((e["describe"].clone(), e["enabled"].clone()), (json!("When a file arrives in Invoices (*.pdf)"), json!(true)));
    assert!(e["nextAt"].is_null() && e["missed"].is_null(), "{e}");

    t.drop_in("notes.txt");
    t.drop_in("a.pdf.part");
    std::fs::rename(t.inbox.join("a.pdf.part"), t.inbox.join("a.pdf")).unwrap();
    let event = t.event(1).await;
    let at = event["at"].as_i64().unwrap();
    assert!((mini_contract::now_ms() - at).abs() < 60_000);
    assert_eq!(event, json!({ "type": "file", "folder": "Invoices", "files": [{ "name": "a.pdf", "path": "Invoices/a.pdf", "size": 5 }], "count": 1, "at": at }));

    // a change to a file already there is not an arrival, and the minute tick has nothing to do with it
    std::fs::write(t.inbox.join("a.pdf"), "hello again").unwrap();
    std::fs::write(t.inbox.join("old.pdf"), "newer").unwrap();
    assert_eq!(t.host.run_schedules(mini_contract::now_ms() + 86_400_000).await, 0);
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 1);

    let e = t.entry().await;
    assert_eq!((e["runs"].clone(), e["lastStatus"].clone(), e["enabled"].clone()), (json!(1), json!("ok"), json!(true)), "{e}");
    let row = t.activity("schedule.run").await.remove(0);
    assert_eq!(row["summary"], "Run of File invoices (When a file arrives in Invoices (*.pdf)) finished");
    assert_eq!(row["detail"]["files"], 1);
    assert!(!row.to_string().contains("a.pdf\""), "how many, never which: {row}");

    // Set again as it is: nothing is written, and it goes on waiting.
    let (_, r) = t.sched("set", json!({ "id": "in", "label": "File invoices", "action": JOB, "input": { "keep": "me" }, "when": { "folder": "${workspace}/Invoices", "match": "*.pdf" } })).await;
    assert_eq!(r["unchanged"], true, "{r}");

    // Run now works, and there is no event to give it.
    let (st, r) = t.sched("run", json!({ "id": "in", "wait": true })).await;
    assert_eq!((st, r["finished"].clone()), (200, json!(true)), "{r}");
    assert_eq!(t.work.inputs.lock().unwrap()[1], json!({ "keep": "me" }));
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn files_that_arrive_together_or_during_a_run_start_one_run() {
    let t = start().await;
    t.wait(json!({})).await;
    t.work.hold.store(true, Ordering::SeqCst);
    for n in 0..25 {
        t.drop_in(&format!("f{n:02}.csv"));
    }
    let event = t.event(1).await;
    assert_eq!((event["count"].clone(), names(&event).len()), (json!(25), 20), "20 are listed, all are counted");
    // While that run goes: two more, at different times, start one run after it.
    t.drop_in("late-1.csv");
    tokio::time::sleep(QUIET).await;
    t.drop_in("late-2.csv");
    t.drop_in("gone.csv");
    tokio::time::sleep(QUIET).await;
    std::fs::remove_file(t.inbox.join("gone.csv")).unwrap();
    assert_eq!(t.runs(), 1);
    t.work.hold.store(false, Ordering::SeqCst);
    t.work.gate.add_permits(1);
    assert_eq!(names(&t.event(2).await), ["late-1.csv", "late-2.csv"]);
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 2);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn paused_removed_and_turned_off_entries_do_not_fire() {
    let mut t = start().await;
    t.wait(json!({ "enabled": false })).await;
    t.drop_in("while-paused.pdf");
    tokio::time::sleep(QUIET).await;
    // On again: what came meanwhile is not new.
    t.wait(json!({})).await;
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 0);
    t.drop_in("a.pdf");
    assert_eq!(names(&t.event(1).await), ["a.pdf"]);

    let (st, r) = t.shell("POST", &format!("/api/v1/apps/{A}/disable"), json!({})).await;
    assert_eq!(st, 200, "{r}");
    tokio::time::sleep(QUIET).await;
    t.drop_in("while-off.pdf");
    tokio::time::sleep(QUIET).await;
    let (st, r) = t.shell("POST", &format!("/api/v1/apps/{A}/enable"), json!({})).await;
    assert_eq!(st, 200, "{r}");
    tokio::time::sleep(QUIET).await;
    t.drop_in("b.pdf");
    assert_eq!(names(&t.event(2).await), ["b.pdf"], "watched again once the app is on");
    t.token().await;

    let (_, r) = t.sched("remove", json!({ "id": "in" })).await;
    assert_eq!(r["removed"], true);
    t.drop_in("after.pdf");
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 2);

    // Uninstalled: the entry goes with the app.
    t.wait(json!({})).await;
    let (st, r) = t.shell("DELETE", &format!("/api/v1/apps/{A}"), json!({})).await;
    assert_eq!(st, 200, "{r}");
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.host.background().glance().routines, 0);
    assert_eq!(t.activity("schedule.removed").await[0]["summary"], "Removed the schedule for File invoices: the app is no longer installed in this workspace");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_the_run_made_and_named_does_not_start_another() {
    let t = start().await;
    t.wait(json!({})).await;
    t.work.writes.store(1, Ordering::SeqCst);
    t.drop_in("a.pdf");
    t.event(1).await;
    t.finished(1).await;
    assert!(t.inbox.join("made-1.md").exists());
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 1);
    // the same for Run now
    let _ = t.sched("run", json!({ "id": "in", "wait": true })).await;
    assert!(t.inbox.join("made-2.md").exists());
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 2);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_entry_that_keeps_starting_itself_is_switched_off() {
    let t = start().await;
    t.host.set_arrival_settle(20);
    t.wait(json!({})).await;
    let mut events = t.host.background().events();
    t.work.writes.store(2, Ordering::SeqCst);
    t.drop_in("a.pdf");
    t.event(12).await;
    let paused = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            match events.recv().await {
                Ok(ev) if ev.kind == "schedule.paused" => return ev.payload.clone(),
                _ => {}
            }
        }
    })
    .await
    .unwrap();
    let why = "It started 12 times in 10 minutes, so Mini paused it. It may be starting itself.";
    assert_eq!((paused["id"].clone(), paused["reason"].clone(), paused["failures"].clone()), (json!("in"), json!(why), json!(0)), "{paused:?}");
    let e = t.entry().await;
    assert_eq!((e["enabled"].clone(), e["pausedReason"].clone(), e["runs"].clone()), (json!(false), json!(why), json!(12)), "{e}");
    assert_eq!(t.activity("schedule.paused").await[0]["summary"], format!("Paused File invoices: {why}"));
    t.drop_in("b.pdf");
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 12);
    // Turned on again by the person, it starts from a clean count.
    t.work.writes.store(0, Ordering::SeqCst);
    let e = t.wait(json!({})).await;
    assert!(e["pausedReason"].is_null() && e["enabled"] == true, "{e}");
    t.drop_in("c.pdf");
    assert_eq!(names(&t.event(13).await), ["c.pdf"]);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_background_pause_holds_files_and_one_run_starts_when_it_ends() {
    let t = start().await;
    t.wait(json!({})).await;
    t.host.background().pause(60).await;
    t.drop_in("a.pdf");
    tokio::time::sleep(QUIET).await;
    t.drop_in("b.pdf");
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 0);
    t.host.background().resume();
    assert_eq!(names(&t.event(1).await), ["a.pdf", "b.pdf"]);
    t.finished(1).await;
    // a pause that runs out says nothing: the host looks by itself
    t.host.background().pause_ms(1_200).await;
    t.drop_in("c.pdf");
    tokio::time::sleep(QUIET).await;
    assert_eq!(t.runs(), 1);
    assert_eq!(names(&t.event(2).await), ["c.pdf"]);
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_folder_that_was_deleted_and_made_again_is_still_watched_and_so_is_one_after_a_restart() {
    let t = start().await;
    t.wait(json!({})).await;
    std::fs::remove_dir_all(&t.inbox).unwrap();
    tokio::time::sleep(QUIET).await;
    std::fs::create_dir(&t.inbox).unwrap();
    tokio::time::sleep(QUIET).await;
    t.drop_in("a.pdf");
    assert_eq!(names(&t.event(1).await), ["a.pdf"]);
    t.finished(1).await;

    let T { dir, host, work, keys, inbox, .. } = t;
    host.stop().await.unwrap();
    std::fs::write(work.folder.join("while-closed.pdf"), "x").unwrap();
    let host = serve(dir.path(), &work, &keys).await;
    let mut t = T { host, work, tok: String::new(), inbox, keys, dir };
    t.token().await;
    tokio::time::sleep(QUIET).await;
    t.drop_in("b.pdf");
    assert_eq!(names(&t.event(2).await), ["b.pdf"], "what came while Mini was closed starts nothing");
    let _ = t.host.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn set_says_what_is_wrong_and_keeps_an_entry_whose_drive_is_away() {
    let t = start().await;
    let set = |more: Value| {
        let mut args = json!({ "id": "in", "action": JOB });
        args.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        args
    };
    for (args, code, words) in [
        (json!({ "when": { "folder": "Invoices" }, "every": 5 }), "invalid_input", "exactly one"),
        (json!({ "when": { "folder": "" } }), "invalid_input", "must name a folder"),
        (json!({ "when": "Invoices" }), "invalid_input", "when looks like"),
        (json!({ "when": { "folder": "Invoices", "files": 1 } }), "invalid_input", "no field files"),
        (json!({ "when": { "folder": "Invoices", "match": "../*.pdf" } }), "invalid_input", "file name pattern"),
        (json!({ "when": { "folder": "Missing" } }), "not_found", "not there"),
        (json!({ "when": { "folder": "Invoices" }, "action": "devtestalpha.plain.v1" }), "invalid_input", "event object input"),
    ] {
        let (st, r) = t.sched("set", set(args.clone())).await;
        assert_ne!(st, 200, "{args}");
        assert_eq!(r["error"]["code"], code, "{args}: {r}");
        assert!(r["error"]["message"].as_str().unwrap().contains(words), "{args}: {r}");
    }
    // A bare name is inside the workspace's folder.
    let (st, r) = t.sched("set", set(json!({ "when": { "folder": "Invoices" } }))).await;
    assert_eq!((st, r["schedule"]["describe"].clone()), (200, json!("When a file arrives in Invoices")), "{r}");
    // Set again while the folder is away (its app registers its schedules at start), it is kept.
    std::fs::remove_dir_all(&t.inbox).unwrap();
    let (st, r) = t.sched("set", set(json!({ "when": { "folder": "Invoices" }, "label": "x" }))).await;
    assert_eq!(st, 200, "{r}");
    // At most 20 folders for one app; a time may take the entry's place.
    for n in 0..20 {
        std::fs::create_dir_all(t.dir.path().join(format!("work/f{n}"))).unwrap();
        let (st, r) = t.sched("set", json!({ "id": format!("f{n}"), "action": JOB, "when": { "folder": format!("f{n}") } })).await;
        assert_eq!(st, if n < 19 { 200 } else { 409 }, "{n}: {r}");
    }
    let (st, r) = t.sched("set", set(json!({ "every": 5 }))).await;
    assert_eq!((st, r["schedule"]["nextAt"].is_i64()), (200, true), "{r}");
    let _ = t.host.stop().await;
}
