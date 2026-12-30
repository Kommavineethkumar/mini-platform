//! `mini approve` and `mini deny`, as the real binary against a real host (port 0).
//!
//! An agent drives the command line under its own name (`--as-agent Demo`) and is held. The same agent cannot decide the
//! request, with the flag (refused by the command) or with the header (refused by the host). The person, who gives no
//! agent name, allows it once or says no, and the agent's next identical call runs.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::Arc;
use std::time::Duration;

struct Ok200;
impl WorkerExecutor for Ok200 {
    fn run(&self, _a: InstalledApp, action: String, input: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "ran": action, "input": input })) })
    }
}

/// One HTTP call. `agent` is the `x-mini-as-agent` header.
async fn http(method: &str, url: String, token: &str, agent: Option<&str>, body: Value) -> (u16, Value) {
    let (method, token, agent) = (method.to_string(), format!("Bearer {token}"), agent.map(String::from));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
        let b = if method == "PUT" { a.put(&url) } else { a.post(&url) };
        let mut b = b.header("Authorization", &token).header("Content-Type", "application/json");
        if let Some(name) = &agent {
            b = b.header("x-mini-as-agent", name);
        }
        let mut resp = b.send(serde_json::to_vec(&body).unwrap()).unwrap_or_else(|e| panic!("{method} {url}: {e}"));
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

/// A host with one app (`work.edit.v1`, `work.purge.v1`) and the agent mode set to ask.
async fn start(dir: &Path) -> (RunningHost, PathBuf) {
    let profile = dir.join("profile");
    let host = HostBuilder::new(profile.clone()).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Ok200)).build().unwrap().serve().await.unwrap();
    let s = json!({ "type": "string" });
    let action = |id: &str, side: &str| json!({ "id": id, "title": id, "sideEffect": side, "handler": "worker", "input": { "type": "object", "properties": { "path": s, "text": s } } });
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.work", "name": "Work", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [action("work.edit.v1", "local"), action("work.purge.v1", "destructive")],
        "capabilities": []
    });
    let path = pkg(dir, "dev.test.work", &manifest);
    let shell = host.shell_token.clone();
    let (st, r) = http("POST", format!("{}/api/v1/apps/install", host.url()), &shell, None, json!({ "source": { "kind": "file", "path": path } })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] != "installed" {
        let (st, r) = http("POST", format!("{}/api/v1/apps/install/confirm", host.url()), &shell, None, json!({ "reviewId": r["review"]["id"], "grants": [] })).await;
        assert_eq!(st, 200, "{r}");
    }
    let (st, r) = http("PUT", format!("{}/api/v1/settings", host.url()), &shell, None, json!({ "agent.mode": "ask" })).await;
    assert_eq!(st, 200, "{r}");
    (host, profile)
}

/// Runs the real binary against the profile's `runtime.json`.
async fn mini(profile: &Path, args: &[&str]) -> (Option<i32>, String, String) {
    let (profile, args) = (profile.to_path_buf(), args.iter().map(|a| a.to_string()).collect::<Vec<_>>());
    let out: Output = tokio::task::spawn_blocking(move || Command::new(env!("CARGO_BIN_EXE_mini")).args(&args).arg("--profile").arg(&profile).stdin(Stdio::null()).output().unwrap())
        .await
        .unwrap();
    (out.status.code(), String::from_utf8_lossy(&out.stdout).to_string(), String::from_utf8_lossy(&out.stderr).to_string())
}

/// Many work computers set a proxy for every program. The command line talks to this computer, and its calls carry the
/// person's own token: they never go to the proxy.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_command_line_does_not_send_its_calls_to_a_proxy() {
    let dir = tempfile::tempdir().unwrap();
    let (_host, profile) = start(dir.path()).await;
    // A proxy that writes down what it is asked and answers nothing useful.
    let proxy = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let at = format!("http://{}", proxy.local_addr().unwrap());
    let asked = Arc::new(std::sync::Mutex::new(0));
    let seen = asked.clone();
    std::thread::spawn(move || {
        for stream in proxy.incoming().flatten() {
            *seen.lock().unwrap() += 1;
            drop(stream);
        }
    });
    let run = move |args: &'static [&'static str]| {
        let mut c = Command::new(env!("CARGO_BIN_EXE_mini"));
        c.args(args).arg("--profile").arg(&profile).envs(["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"].map(|k| (k, &at))).env_remove("NO_PROXY").env_remove("no_proxy");
        c.stdin(Stdio::null()).output().unwrap()
    };
    let (call, doctor) = tokio::task::spawn_blocking(move || (run(&["call", "work.edit.v1", r#"{"path":"/a.md","text":"one"}"#]), run(&["doctor"]))).await.unwrap();
    assert!(call.status.success(), "{}{}", String::from_utf8_lossy(&call.stdout), String::from_utf8_lossy(&call.stderr));
    let said = String::from_utf8_lossy(&doctor.stdout).to_string();
    assert_eq!(*asked.lock().unwrap(), 0, "no call may reach the proxy; doctor said {said}");
}

/// The request id a held call names on standard error.
fn held(result: &(Option<i32>, String, String)) -> String {
    let (code, out, err) = result;
    assert_eq!(*code, Some(2), "a held call exits 2: {out} {err}");
    err.split("approval: request ").nth(1).and_then(|rest| rest.split_whitespace().next()).unwrap_or_else(|| panic!("no request id in {err}")).to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_is_held_cannot_decide_and_the_person_approves_or_denies() {
    let dir = tempfile::tempdir().unwrap();
    let (host, profile) = start(dir.path()).await;
    let edit = ["call", "work.edit.v1", r#"{"path":"/notes/a.md","text":"one"}"#, "--as-agent", "Demo", "--no-wait"];

    // The agent's call is held: agent mode applies because the call named an agent.
    let id = held(&mini(&profile, &edit).await);

    // The agent cannot decide it through the command...
    for word in ["approve", "deny"] {
        for args in [[word, id.as_str(), "--as-agent", "Demo"], [word, "--as-agent", "Demo", id.as_str()]] {
            let (code, out, err) = mini(&profile, &args).await;
            assert_eq!(code, Some(1), "{args:?}: {out} {err}");
            assert!(err.contains("an agent cannot approve or deny a request"), "{args:?}: {err}");
            assert_eq!(out, "", "{args:?}");
        }
    }
    // ...nor by calling the route itself with the agent header and the command line's token.
    for decision in ["allow_once", "deny"] {
        let (st, r) = http("POST", format!("{}/api/v1/requests/{id}/decide", host.url()), &host.cli_token, Some("Demo"), json!({ "decision": decision })).await;
        assert_eq!((st, r["error"]["detail"]["reason"].as_str()), (403, Some("agent_cannot_decide")), "{r}");
    }
    let (code, out, _) = mini(&profile, &["requests", "wait", &id, "--timeout", "0", "--as-agent", "Demo"]).await;
    assert_eq!((code, out.trim()), (Some(2), "status: pending"), "nothing was decided");

    // The person allows it once. No agent name: the call carries the person's identity.
    let (code, out, err) = mini(&profile, &["approve", &id]).await;
    assert_eq!((code, out.trim()), (Some(0), "status: allowed"), "{err}");
    // Deciding twice is the host's error, and an error exits 1.
    let (code, _, err) = mini(&profile, &["approve", &id]).await;
    assert_eq!(code, Some(1), "{err}");
    assert!(err.contains("already allowed"), "{err}");

    // The agent sees the decision and its same call now runs, once.
    let (code, out, _) = mini(&profile, &["requests", "wait", &id, "--as-agent", "Demo"]).await;
    assert_eq!((code, out.trim()), (Some(0), "status: allowed"));
    let (code, out, err) = mini(&profile, &edit).await;
    assert_eq!(code, Some(0), "{out} {err}");
    assert!(out.contains("work.edit.v1"), "{out}");
    let again = held(&mini(&profile, &edit).await);
    assert_ne!(again, id, "allow once covered one call");

    // The person says no, with a note; --json prints the decided request.
    let purge = held(&mini(&profile, &["call", "work.purge.v1", r#"{"path":"/notes/b.md"}"#, "--as-agent", "Demo", "--no-wait"]).await);
    let (code, out, err) = mini(&profile, &["deny", &purge, "--note", "not today", "--json"]).await;
    assert_eq!(code, Some(0), "{err}");
    let decided: Value = serde_json::from_str(&out).unwrap();
    assert_eq!((decided["status"].as_str(), decided["detail"]["decidedVia"].as_str()), (Some("denied"), Some("cli")), "{decided}");
    let (code, out, _) = mini(&profile, &["requests", "wait", &purge, "--as-agent", "Demo"]).await;
    assert_eq!((code, out.trim()), (Some(0), "status: denied"));

    // A longer yes has no flag, and an id that is not one is refused before anything is sent.
    let (code, _, err) = mini(&profile, &["approve", &again, "--always"]).await;
    assert_eq!(code, Some(1), "{err}");
    let (code, _, err) = mini(&profile, &["approve", "../x"]).await;
    assert_eq!(code, Some(1));
    assert!(err.contains("invalid request id"), "{err}");
    let (code, _, err) = mini(&profile, &["deny"]).await;
    assert_eq!(code, Some(1));
    assert!(err.contains("deny requires one request id"), "{err}");
    host.stop().await.unwrap();
}
