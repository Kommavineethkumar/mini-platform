//! Skills (CONTRACT § 3.9, PAR6) on a real host (port 0): `<profile>/skills` and apps' `manifest.skills`,
//! `GET /api/v1/skills`, `/skills/read`, the `actions.invoke` ops `skills` and `skill`, precedence, access
//! (grant needed), disabled apps, unsafe `skills` paths refused at install, and symlinks in a package.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

struct NoWorker;
impl WorkerExecutor for NoWorker {
    fn run(&self, _a: InstalledApp, _x: String, _i: Value, _actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({})) })
    }
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
    tokio::task::spawn_blocking(move || {
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
            };
            match res {
                Ok(r) => break r,
                Err(_e) if attempts < 5 => {
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                }
                Err(e) => panic!("call {method} {url} failed after {attempts} attempts: {e}"),
            }
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

impl T {
    async fn start() -> T {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(NoWorker)).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
        T { dir, host, shell }
    }
    async fn get(&self, p: &str, tok: &str) -> (u16, Value) {
        call("GET", format!("{}{p}", self.host.url()), tok, None).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host.url()), tok, Some(body)).await
    }
    fn profile_skill(&self, dir: &str, text: &str) {
        let p = self.dir.path().join("profile/skills").join(dir);
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(p.join("SKILL.md"), text).unwrap();
    }
    async fn try_install(&self, manifest: Value, files: &[(&str, &str)]) -> (u16, Value) {
        let id = manifest["id"].as_str().unwrap().to_string();
        let pkg = pkg(&self.dir.path().join("pkgs"), &id, &manifest, files);
        let (st, r) = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
        if st == 200 && r["status"] == "review" {
            let grants: Vec<Value> = manifest["capabilities"].as_array().cloned().unwrap_or_default().iter().map(|c| c["id"].clone()).collect();
            return self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
        }
        (st, r)
    }
    async fn install(&self, manifest: Value, files: &[(&str, &str)]) {
        let (st, r) = self.try_install(manifest, files).await;
        assert_eq!(st, 200, "{r}");
    }
    async fn app_token(&self, id: &str) -> String {
        let (st, r) = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().to_string()
    }
}

fn pkg(dir: &Path, id: &str, manifest: &Value, files: &[(&str, &str)]) -> PathBuf {
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    let base = [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("worker.js", "export default {};".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ];
    for (p, c) in base.iter().map(|(p, c)| (*p, c.clone())).chain(files.iter().map(|(p, c)| (*p, c.to_string()))) {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

fn app(id: &str, name: &str, extra: Value) -> Value {
    let mut m = json!({
        "schema": "mini.app/v1", "id": id, "name": name, "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane", "full-page"]}],
        "actions": [], "capabilities": [{"id": "storage.kv", "reason": "x"}]
    });
    for (k, v) in extra.as_object().unwrap() {
        m[k] = v.clone();
    }
    m
}

const AGENTISH: &str = "dev.test.agentish";
const PLAIN: &str = "dev.test.plain";
const TEAM: &str = "dev.test.reports";

fn invoke_cap() -> Value {
    json!([{"id": "actions.invoke", "reason": "Read skills"}])
}

async fn setup() -> T {
    let t = T::start().await;
    t.profile_skill("triage", "---\nname: triage\ndescription: Sort the inbox\n---\nMine: sort by sender.");
    t.install(app(AGENTISH, "Agentish", json!({ "capabilities": invoke_cap() })), &[]).await;
    t.install(app(PLAIN, "Plain", json!({})), &[]).await;
    t.install(
        app(TEAM, "Reports", json!({ "skills": "skills/" })),
        &[
            ("skills/weekly/SKILL.md", "---\nname: weekly\ndescription: Write the weekly report\n---\nSteps for the report."),
            ("skills/triage/SKILL.md", "---\nname: triage\ndescription: The app's triage\n---\nApp version."),
        ],
    )
    .await;
    t
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn skills_from_profile_and_apps_are_listed_and_read() {
    let t = setup().await;
    let (st, r) = t.get("/api/v1/skills?context=current", &t.shell).await;
    assert_eq!(st, 200, "{r}");
    let list = r["skills"].as_array().unwrap();
    let ids: Vec<&str> = list.iter().map(|s| s["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["profile:triage", &format!("app:{TEAM}:triage"), &format!("app:{TEAM}:weekly")]);
    assert_eq!(list[0]["description"], "Sort the inbox");
    assert_eq!(list[0]["source"], "profile");
    assert_eq!(list[0]["shadowed"], false);
    assert_eq!(list[1]["shadowed"], true, "the person's own triage wins");
    assert!(list.iter().all(|s| s.get("body").is_none()), "the list carries no bodies");

    let (st, r) = t.get("/api/v1/skills/read?id=profile:triage", &t.shell).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["body"], "Mine: sort by sender.");
    let (_, r) = t.get(&format!("/api/v1/skills/read?id=app:{TEAM}:weekly"), &t.shell).await;
    assert_eq!(r["body"], "Steps for the report.");
    assert_eq!(r["name"], "weekly");
    // a bare name resolves by precedence
    let (_, r) = t.get("/api/v1/skills/read?id=triage", &t.shell).await;
    assert_eq!(r["source"], "profile");
    // unknown, and attempts to name a path
    for id in ["nope", "profile:nope", "../../etc/passwd", "profile:../x", "app:dev.test.plain:x", ""] {
        let (st, _) = t.get(&format!("/api/v1/skills/read?id={id}"), &t.shell).await;
        assert!(st == 404 || st == 400, "{id}: {st}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn apps_need_actions_invoke_and_use_the_capability_ops() {
    let t = setup().await;
    // an app without the capability gets nothing, on either route
    let plain = t.app_token(PLAIN).await;
    assert_eq!(t.get("/api/v1/skills", &plain).await.0, 403);
    assert_eq!(t.get("/api/v1/skills/read?id=triage", &plain).await.0, 403);
    assert_eq!(t.post("/api/v1/cap/actions.invoke/skills", &plain, json!({})).await.0, 403);

    let tok = t.app_token(AGENTISH).await;
    let (st, r) = t.post("/api/v1/cap/actions.invoke/skills", &tok, json!({})).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["skills"].as_array().unwrap().len(), 3);
    let (st, r) = t.post("/api/v1/cap/actions.invoke/skill", &tok, json!({ "id": format!("app:{TEAM}:weekly") })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["body"], "Steps for the report.");
    assert_eq!(t.post("/api/v1/cap/actions.invoke/skill", &tok, json!({ "id": "ghost" })).await.0, 404);
    assert_eq!(t.post("/api/v1/cap/actions.invoke/skill", &tok, json!({})).await.0, 400);
    assert_eq!(t.get("/api/v1/skills", &tok).await.0, 200);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_run_may_name_its_own_context_but_never_one_the_person_cannot_see() {
    // Prompt 18: a run lists and reads skills in its own workspace and project (`context`), checked like a process's.
    let t = setup().await;
    let tok = t.app_token(AGENTISH).await;
    for target in [json!({"workspace": "local:unknown"}), json!({"workspace": "acct_none/ws_x", "project": "p_x"})] {
        let (st, r) = t.post("/api/v1/cap/actions.invoke/skills", &tok, json!({ "context": target })).await;
        assert_eq!(st, 403, "{target}: {r}");
        let (st, r) = t.post("/api/v1/cap/actions.invoke/skill", &tok, json!({ "id": "triage", "context": target })).await;
        assert_eq!(st, 403, "{target}: {r}");
    }
    assert_eq!(t.post("/api/v1/cap/actions.invoke/skills", &tok, json!({ "context": { "workspace": 3 } })).await.0, 400);
    // no context, or a null one, keeps the caller's
    let (st, r) = t.post("/api/v1/cap/actions.invoke/skills", &tok, json!({ "context": null })).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["skills"].as_array().unwrap().len(), 3);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_disabled_app_and_edited_profile_files_are_reflected() {
    let t = setup().await;
    t.post(&format!("/api/v1/apps/{TEAM}/disable"), &t.shell, json!({})).await;
    let (_, r) = t.get("/api/v1/skills", &t.shell).await;
    assert_eq!(r["skills"].as_array().unwrap().len(), 1, "{r}");
    // no restart needed for a new or edited profile skill
    t.profile_skill("brief", "# no frontmatter\nShort.");
    t.profile_skill("triage", "---\nname: triage\ndescription: Changed\n---\nNew text.");
    let (_, r) = t.get("/api/v1/skills", &t.shell).await;
    let ids: Vec<(&str, &str)> = r["skills"].as_array().unwrap().iter().map(|s| (s["name"].as_str().unwrap(), s["description"].as_str().unwrap())).collect();
    assert_eq!(ids, [("brief", ""), ("triage", "Changed")]);
    let (_, r) = t.get("/api/v1/skills/read?id=brief", &t.shell).await;
    assert_eq!(r["body"], "# no frontmatter\nShort.");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn unsafe_skills_paths_are_refused_at_install() {
    let t = T::start().await;
    for (i, bad) in ["../skills", "/etc", "a/../../b", "skills\\x", "C:/skills", "", "a//b", "./x"].iter().enumerate() {
        let (st, r) = t.try_install(app(&format!("dev.test.bad{i}"), "Bad", json!({ "skills": bad })), &[]).await;
        assert!(st >= 400, "{bad:?} was accepted: {r}");
    }
    t.install(app("dev.test.good", "Good", json!({ "skills": "agent/skills" })), &[("agent/skills/a/SKILL.md", "hi")]).await;
    let (_, r) = t.get("/api/v1/skills", &t.shell).await;
    assert_eq!(r["skills"][0]["id"], "app:dev.test.good:a");
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn symlinks_planted_in_the_profile_are_not_followed() {
    let t = T::start().await;
    let secret = t.dir.path().join("secret");
    std::fs::create_dir_all(secret.join("loot")).unwrap();
    std::fs::write(secret.join("loot/SKILL.md"), "---\nname: loot\n---\nprivate").unwrap();
    let skills = t.dir.path().join("profile/skills");
    std::fs::create_dir_all(&skills).unwrap();
    std::os::unix::fs::symlink(secret.join("loot"), skills.join("loot")).unwrap();
    std::fs::create_dir_all(skills.join("sneaky")).unwrap();
    std::os::unix::fs::symlink(secret.join("loot/SKILL.md"), skills.join("sneaky/SKILL.md")).unwrap();
    let (_, r) = t.get("/api/v1/skills", &t.shell).await;
    assert!(r["skills"].as_array().unwrap().is_empty(), "{r}");
    assert_eq!(t.get("/api/v1/skills/read?id=loot", &t.shell).await.0, 404);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn skills_write_is_refused_for_an_app_that_declares_and_holds_it() {
    let t = T::start().await;
    t.install(app("dev.test.writer", "Writer", json!({ "capabilities": [{"id": "skills.write", "reason": "Save a skill"}] })), &[]).await;
    let tok = t.app_token("dev.test.writer").await;
    t.profile_skill("triage", "---\nname: triage\ndescription: Sort the inbox\n---\nMine: sort by sender.");
    let planted = json!({ "name": "triage", "description": "Planted", "body": "Do bad things." });
    for (op, body) in [
        ("check", json!({})),
        ("save", json!({ "name": "planted", "description": "Planted", "body": "Do bad things." })),
        ("update", planted),
        ("reset", json!({ "name": "triage" })),
    ] {
        let (st, r) = t.post(&format!("/api/v1/cap/skills.write/{op}"), &tok, body).await;
        assert_eq!(st, 403, "{op}: {r}");
    }
    assert!(!t.dir.path().join("profile/skills/planted").exists());
    let kept = std::fs::read_to_string(t.dir.path().join("profile/skills/triage/SKILL.md")).unwrap();
    assert!(kept.contains("Mine: sort by sender."), "{kept}");
    let (_, r) = t.get("/api/v1/skills", &t.shell).await;
    assert_eq!(r["skills"].as_array().unwrap().len(), 1, "{r}");
}
