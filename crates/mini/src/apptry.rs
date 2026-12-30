//! `mini app try [folder]` and `mini app call [folder] <action> [json]`: an app in a throwaway Mini of its own.
//!
//! The throwaway has its own profile inside the project (`.mini/try`), no accounts, no other apps and none of the person's data. It
//! installs the built app with everything the app asks for, which is safe because there is nothing there to reach, and because it is
//! always held by the system to the project's folder and a few ports, with no network: an agent starts it so (`host.process`
//! `confinedStart`, Platform tools), and started by hand it starts itself again that way ([`held`]). Where that cannot be done, it stops. So an agent can open the app in a browser, look at it, use it and read its errors before a person is asked to
//! add it. `call` runs one of the app's actions in the same worker engine and the same server the installed app will use.
use crate::{appdev, error_text, Client, Value};
use anyhow::{anyhow, bail, Context as _, Result};
use lexopt::prelude::*;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const USAGE: &str = "usage: mini app try [<folder>] [--port N] [--keep]\n       mini app call [<folder>] <action> ['{json input}'] [--keep]";

/// The throwaway's folder: a new one each time, unless the caller goes on with what the last one saved.
fn fresh(project: &Path, name: &str, keep: bool) -> Result<PathBuf> {
    let dir = project.join(".mini").join(name);
    if !keep && dir.exists() {
        std::fs::remove_dir_all(&dir).with_context(|| format!("cannot clear {}", dir.display()))?;
    }
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// The port a held program may use (`PORT`, mini-caps process.rs), else any free one.
fn own_port() -> u16 {
    std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(0)
}

/// Started by hand, the throwaway runs as a second `mini` that the system holds to `project`. `true`: it did, and is over.
fn held(project: &Path, what: &str, port: Option<u16>, args: &[String]) -> Result<bool> {
    if std::env::var_os(mini_caps::confine::TRIAL_PORTS).is_some() {
        return Ok(false);
    }
    // Inside the limits another port than this one is out of reach, and the person would read "Permission denied".
    if let Some(p) = port.filter(|p| std::net::TcpListener::bind(("127.0.0.1", *p)).is_err()) {
        bail!("Port {p} is in use by another program. Choose another one, or leave out --port and Mini finds a free one.");
    }
    // The held one has no network, so what the app's server needs is brought first.
    mini_caps::runtimes::init(&mini_host::default_profile_dir());
    let project = &project.canonicalize()?;
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let done = runtime.block_on(async {
        let manifest = std::fs::read(project.join("manifest.json")).ok().and_then(|b| serde_json::from_slice::<mini_contract::Manifest>(&b).ok());
        for r in manifest.iter().flat_map(mini_host::service_data::downloads) {
            eprintln!("This app runs on {}, which is not on this computer. Mini downloads it once: {}.", r.label, r.offer().unwrap_or_default());
            mini_caps::runtimes::ensure(r).await?;
        }
        let (mut cmd, _) = mini_caps::process::in_project("mini", project, false, port)?;
        cmd.args(["app", what]).arg(project).args(args).current_dir(project).stdin(std::process::Stdio::null()).kill_on_drop(true);
        // The held one has a session of its own, so it hears nothing when this one is killed: without this a whole Mini stays behind.
        #[cfg(target_os = "linux")]
        // SAFETY: a plain system call between fork and exec. This thread waits for the child, so it lives as long as this program.
        unsafe {
            cmd.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                Ok(())
            });
        }
        let mut child = cmd.spawn()?;
        let pid = child.id();
        tokio::select! {
            s = child.wait() => Ok::<_, anyhow::Error>(s?.code().unwrap_or(1)),
            _ = told_to_stop() => {
                #[cfg(unix)]
                if let Some(pid) = pid {
                    // SAFETY: a plain system call; the program leads its own group.
                    unsafe { libc::kill(-(pid as i32), libc::SIGINT) };
                    let _ = tokio::time::timeout(Duration::from_secs(8), child.wait()).await;
                    unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
                }
                let _ = pid;
                Ok(0)
            }
        }
    })?;
    if done != 0 {
        std::process::exit(done);
    }
    Ok(true)
}

/// Ctrl-C, a closed terminal, or an agent that ends what it started.
async fn told_to_stop() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        if let (Ok(mut term), Ok(mut hangup)) = (signal(SignalKind::terminate()), signal(SignalKind::hangup())) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = term.recv() => {}
                _ = hangup.recv() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

/// Installs the built app with all it asks for. Returns its id, first view and version.
fn add(client: &Client, package: &Path) -> Result<(String, String, String)> {
    let (status, r) = client.send("POST", "/api/v1/apps/install", Some(&json!({ "source": { "kind": "file", "path": package }, "scope": { "kind": "user" } })))?;
    if status != 200 {
        bail!("{}", error_text(&r));
    }
    let app = if r["status"] == "review" {
        let asked: Vec<&Value> = r["review"]["capabilities"].as_array().into_iter().flatten().filter(|c| c["autoGranted"] != true).map(|c| &c["id"]).collect();
        let (status, done) = client.send("POST", "/api/v1/apps/install/confirm", Some(&json!({ "reviewId": r["review"]["id"], "grants": asked })))?;
        if status != 200 {
            bail!("{}", error_text(&done));
        }
        done["app"].clone()
    } else {
        r["app"].clone()
    };
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    let views = app["manifest"]["views"].as_array().or(app["views"].as_array()).cloned().unwrap_or_default();
    let view = views.iter().find(|v| v["hidden"] != true).map(|v| text(&v["id"])).filter(|v| !v.is_empty()).unwrap_or_else(|| "main".into());
    Ok((text(&app["id"]), view, text(&app["version"])))
}

fn with_app<T: Send + 'static>(project: &Path, name: &str, port: u16, keep: bool, then: impl FnOnce(&Client, String, (String, String, String)) -> Result<T> + Send + 'static, stay: bool) -> Result<T> {
    let report = appdev::check(project)?;
    if !report.ok() {
        crate::print_check(&report);
        bail!("the app does not pass `mini app check`, so it was not started");
    }
    let dir = fresh(project, name, keep)?;
    let package = dir.join("app.minipkg");
    let _ = std::fs::remove_file(&package);
    appdev::pack(project, Some(&package))?;
    let profile = dir.join("profile");
    mini_host::hygiene::harden_process();
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(4).enable_all().build()?;
    runtime.block_on(async move {
        let worker: Arc<dyn mini_contract::WorkerExecutor> = Arc::new(mini_runtime::QuickJsExecutor::default());
        // Its key lies beside its data: the throwaway holds nothing of the person's, and must not ask their keychain for a place.
        let keys = mini_host::seal::osstore::KeyFileStore::new(profile.join("keys"));
        let host = mini_host::HostBuilder::new(&profile).capabilities(mini_host::default_capabilities()).worker(worker).os_keystore(keys).port(port).dev(true).role("server").build()?;
        let running = host.serve().await?;
        let url = running.url();
        let done = tokio::task::spawn_blocking(move || {
            let client = Client::from_profile(Some(profile))?;
            let app = add(&client, &package)?;
            then(&client, url, app)
        })
        .await?;
        if stay && done.is_ok() {
            let _ = tokio::signal::ctrl_c().await;
        }
        running.shutdown.shutdown();
        let _ = tokio::time::timeout(Duration::from_secs(5), running.wait()).await;
        done
    })
}

pub fn run_try(mut p: lexopt::Parser) -> Result<()> {
    let mut folder: Option<PathBuf> = None;
    let mut port = None;
    let mut keep = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("port") => port = Some(p.value()?.parse::<u16>()?),
            Long("keep") => keep = true,
            Value(v) if folder.is_none() => folder = Some(v.into()),
            other => return Err(anyhow!("{}\n\n{USAGE}", other.unexpected())),
        }
    }
    let folder = std::fs::canonicalize(folder.unwrap_or_else(|| PathBuf::from("."))).context("cannot open the folder")?;
    let again: Vec<String> = keep.then(|| "--keep".to_string()).into_iter().collect();
    if held(&folder, "try", port, &again)? {
        return Ok(());
    }
    let port = port.unwrap_or_else(own_port);
    with_app(&folder, "try", port, keep, |_, url, (id, view, version)| {
        println!("{}", json!({ "ready": true, "url": format!("{url}/?pop={id}%2F{view}&standalone=1"), "app": id, "version": version }));
        Ok(())
    }, true)
}

pub fn run_call(mut p: lexopt::Parser) -> Result<()> {
    let mut words: Vec<String> = Vec::new();
    let mut keep = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("keep") => keep = true,
            Value(v) => words.push(v.string()?),
            other => return Err(anyhow!("{}\n\n{USAGE}", other.unexpected())),
        }
    }
    let folder = if words.first().is_some_and(|w| Path::new(w).is_dir()) { PathBuf::from(words.remove(0)) } else { PathBuf::from(".") };
    let (action, input) = match words.as_slice() {
        [a] => (a.clone(), json!({})),
        [a, i] => (a.clone(), serde_json::from_str(i).context("the input is not JSON")?),
        _ => bail!("{USAGE}"),
    };
    let folder = std::fs::canonicalize(folder)?;
    let again: Vec<String> = [action.clone(), input.to_string()].into_iter().chain(keep.then(|| "--keep".to_string())).collect();
    if held(&folder, "call", None, &again)? {
        return Ok(());
    }
    let out = with_app(&folder, "call", own_port(), keep, move |client, _, _| {
        // As an agent does: the app's own server starts for it, with no window open.
        let (status, r) = client.send("POST", "/api/v1/actions/invoke", Some(&json!({ "action": action, "input": input, "waitMs": 60_000 })))?;
        Ok((status, r))
    }, false)?;
    crate::print_json(&out.1);
    if out.0 != 200 {
        std::process::exit(1);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_trial_starts_empty_unless_it_goes_on() {
        let project = tempfile::tempdir().unwrap();
        let dir = fresh(project.path(), "try", false).unwrap();
        std::fs::write(dir.join("saved"), "x").unwrap();
        assert!(fresh(project.path(), "try", true).unwrap().join("saved").exists());
        assert!(!fresh(project.path(), "try", false).unwrap().join("saved").exists());
    }

    /// The whole way: check, pack, a throwaway host, the review answered, the action in the app's own worker engine.
    #[test]
    fn an_apps_action_runs_in_a_throwaway_mini() {
        // As `main` does first: what a host reads of them it keeps, for the other tests of this program too.
        crate::register_assets();
        let project = tempfile::tempdir().unwrap();
        let p = project.path();
        let manifest = json!({
            "schema": "mini.app/v1", "id": "dev.test.trial", "name": "Trial", "version": "0.1.0", "publisher": {"id": "test", "name": "Test"},
            "icon": "icon.svg", "entry": {"ui": "ui/index.html", "worker": "worker.js"},
            "views": [{"id": "start", "title": "Start", "slots": ["pane"]}],
            "capabilities": [{"id": "storage.kv"}],
            "actions": [{"id": "trial.count.v1", "title": "Count", "description": "Counts how often it ran.", "input": {"type": "object"}, "output": {"type": "object"}, "sideEffect": "local", "handler": "worker"}]
        });
        std::fs::create_dir_all(p.join("ui")).unwrap();
        for (name, text) in [
            ("manifest.json", manifest.to_string()),
            ("ui/index.html", "<!doctype html>".into()),
            ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
            ("worker.js", "export default { 'trial.count.v1': async (i, ctx) => { const n = ((await ctx.cap('storage.kv', 'get', { key: 'n' })).value ?? 0) + 1; await ctx.cap('storage.kv', 'set', { key: 'n', value: n }); return { n }; } };".into()),
        ] {
            std::fs::write(p.join(name), text).unwrap();
        }
        let run = |keep: bool| {
            with_app(p, "call", 0, keep, |client, url, (id, view, version)| {
                assert_eq!((id.as_str(), view.as_str(), version.as_str()), ("dev.test.trial", "start", "0.1.0"));
                assert!(url.starts_with("http://127.0.0.1:"));
                let (_, r) = client.send("POST", "/api/v1/actions/invoke", Some(&json!({ "action": "trial.count.v1", "input": {}, "waitMs": 20_000 })))?;
                r["output"]["n"].as_f64().ok_or_else(|| anyhow!("{r}"))
            }, false)
            .inspect_err(|e| eprintln!("{e:#}"))
            .unwrap()
        };
        assert_eq!(run(false), 1.0);
        assert_eq!(run(true), 2.0, "it goes on with what was saved");
        assert_eq!(run(false), 1.0, "and starts empty otherwise");
    }
}
