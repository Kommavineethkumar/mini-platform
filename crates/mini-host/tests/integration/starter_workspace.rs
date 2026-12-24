//! Exercise starter workspace provisioning through the real host and filesystem capability.
use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::sync::Arc;

use std::time::Duration;

async fn call(method: &str, url: String, token: Option<String>, body: Value) -> (u16, Value) {
    let method = method.to_owned();
    tokio::task::spawn_blocking(move || {
        let auth = token.map(|token| format!("Bearer {token}"));
        let mut attempts = 0;
        let mut response = loop {
            attempts += 1;
            let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
            let res = if method == "GET" {
                let mut request = agent.get(&url);
                if let Some(auth) = &auth { request = request.header("Authorization", auth); }
                request.call()
            } else {
                let mut request = if method == "PATCH" { agent.patch(&url) } else { agent.post(&url) };
                if let Some(auth) = &auth { request = request.header("Authorization", auth); }
                request.send_json(body.clone())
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
        let status = response.status().as_u16();
        let body = response.body_mut().read_json().unwrap();
        (status, body)
    }).await.unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn shell_seed_is_private_idempotent_and_ready_for_apps() {
    let temp = tempfile::tempdir().unwrap();
    let profile = temp.path().join("profile");
    let host = HostBuilder::new(&profile).memory_keystore().port(0)
        .capability(Arc::new(mini_caps::fs::FsCap)).build().unwrap().serve().await.unwrap();
    let url = |path: &str| format!("{}/api/v1{path}", host.url());
    let shell = Some(host.shell_token.clone());
    let (_, contexts) = call("GET", url("/contexts"), shell.clone(), json!({})).await;
    let id = contexts["active"]["workspace"].as_str().unwrap();
    assert!(contexts["local"][0]["folder"].is_null());
    let seed = format!("/local/workspaces/{id}/seed");
    assert_eq!(call("POST", url(&seed), None, json!({})).await.0, 401);

    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.starter", "name": "Starter test", "version": "0.1.0",
        "publisher": {"id": "test", "name": "Test"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "host.fs", "roots": ["${workspace}"], "mode": "rw", "reason": "Read workspace"}]
    });
    let package = temp.path().join("test.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&package).unwrap());
    let options = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", options).unwrap();
    zip.write_all(manifest.to_string().as_bytes()).unwrap();
    zip.start_file("ui/index.html", options).unwrap();
    zip.write_all(b"<p>test</p>").unwrap();
    zip.finish().unwrap();
    let (status, install) = call("POST", url("/apps/install"), shell.clone(), json!({"source": {"kind": "file", "path": package}, "scope": {"kind": "user"}})).await;
    assert_eq!(status, 200, "{install}");
    assert_eq!(install["status"], "review");
    let (status, result) = call("POST", url("/apps/install/confirm"), shell.clone(), json!({"reviewId": install["review"]["id"], "grants": ["host.fs"]})).await;
    assert_eq!(status, 200, "{result}");
    let (status, token) = call("POST", url("/apps/dev.test.starter/token"), shell.clone(), json!({"instance": "i1"})).await;
    assert_eq!(status, 200, "{token}");
    let app = Some(token["token"].as_str().unwrap().to_owned());
    assert_eq!(call("POST", url(&seed), app.clone(), json!({})).await.0, 403);

    assert_eq!(call("GET", url(&seed), app.clone(), json!({})).await.0, 403);
    // Walking the computer's folders is the shell's: an app keeps to its own roots.
    let walk = format!("/local/folders?path={}", temp.path().to_str().unwrap());
    assert_eq!(call("GET", url(&walk), app.clone(), json!({})).await.0, 403);
    assert_eq!(call("GET", url(&walk), None, json!({})).await.0, 401);
    let (status, walked) = call("GET", url(&walk), shell.clone(), json!({})).await;
    assert_eq!((status, &walked["folders"][0]["name"]), (200, &json!("profile")), "{walked}");
    let (status, place) = call("GET", url(&seed), shell.clone(), json!({})).await;
    assert_eq!((status, place), (200, json!({ "folder": profile.join("workspaces").join("personal") })));
    assert!(!profile.join("workspaces").exists(), "asking makes nothing");

    let (status, workspace) = call("POST", url(&seed), shell.clone(), json!({})).await;
    assert_eq!(status, 200, "{workspace}");
    let dir = profile.join("workspaces/personal").canonicalize().unwrap();
    assert_eq!(workspace["folder"], dir.to_str().unwrap());
    #[cfg(unix)] {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(dir.parent().unwrap()).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
    }
    let (status, list) = call("POST", url("/cap/host.fs/list"), app.clone(), json!({"path": "."})).await;
    assert_eq!(status, 200, "{list}");
    for name in ["Welcome to Mini.md", "Scratchpad.md"] {
        assert!(list["entries"].as_array().unwrap().iter().any(|entry| entry["name"] == name));
        let (status, read) = call("POST", url("/cap/host.fs/read"), app.clone(), json!({"path": name})).await;
        assert_eq!(status, 200, "{read}");
        let content = read["content"].as_str().unwrap();
        assert_eq!(content, std::fs::read_to_string(dir.join(name)).unwrap());
        // A shortcut is named for every system, never for a Mac alone.
        assert_eq!(content.contains("⌘K"), content.contains("Ctrl+K"), "{name}");
    }
    let scratchpad = std::fs::read_to_string(dir.join("Scratchpad.md")).unwrap();
    assert!((3..=5).contains(&scratchpad.matches("- [ ] ").count()), "a short list of things to do");
    let edited = b"My edits\n\0remain byte-for-byte\n";
    std::fs::write(dir.join("Scratchpad.md"), edited).unwrap();
    assert_eq!(call("POST", url(&seed), shell.clone(), json!({})).await.0, 200);
    assert_eq!(std::fs::read(dir.join("Scratchpad.md")).unwrap(), edited);
    host.shutdown.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn creation_requires_opt_in_and_preserves_custom_folders() {
    let temp = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(temp.path().join("profile")).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
    let url = |path: &str| format!("{}/api/v1{path}", host.url());
    let shell = Some(host.shell_token.clone());
    let custom = temp.path().join("custom");
    std::fs::create_dir(&custom).unwrap();
    let (status, ws) = call("POST", url("/local/workspaces"), shell.clone(), json!({"name": "Custom", "folder": custom, "seedStarter": true})).await;
    assert_eq!(status, 200, "{ws}");
    assert_eq!(ws["folder"], custom.to_str().unwrap());
    let (status, same) = call("POST", url(&format!("/local/workspaces/{}/seed", ws["id"].as_str().unwrap())), shell.clone(), json!({})).await;
    assert_eq!(status, 200, "{same}");
    assert_eq!(same["folder"], ws["folder"]);
    assert_eq!(std::fs::read_dir(custom).unwrap().count(), 0);
    let (status, plain) = call("POST", url("/local/workspaces"), shell.clone(), json!({"name": "Unseeded"})).await;
    assert_eq!(status, 200, "{plain}");
    assert!(plain["folder"].is_null());
    let existing = temp.path().join("profile/workspaces/personal");
    std::fs::create_dir_all(&existing).unwrap();
    std::fs::write(existing.join("Scratchpad.md"), b"existing content").unwrap();
    let (status, seeded) = call("POST", url("/local/workspaces"), shell.clone(), json!({"name": "Seeded", "seedStarter": true})).await;
    assert_eq!(status, 200, "{seeded}");
    assert!(std::path::Path::new(seeded["folder"].as_str().unwrap()).join("Welcome to Mini.md").is_file());
    assert_eq!(std::fs::read(existing.join("Scratchpad.md")).unwrap(), b"existing content");
    assert!(seeded["folder"].as_str().unwrap().ends_with("seeded"), "a folder of its own: {seeded}");
    assert_eq!(call("POST", url("/local/workspaces/local:missing/seed"), shell, json!({})).await.0, 404);
    host.shutdown.shutdown();
}

/// A host with nothing in it, driven as the shell drives it.
struct Mini {
    temp: tempfile::TempDir,
    host: mini_host::RunningHost,
}

impl Mini {
    async fn new() -> Mini {
        let temp = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(temp.path().join("profile")).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
        Mini { temp, host }
    }
    fn folder(&self, name: &str) -> std::path::PathBuf {
        self.temp.path().join("profile/workspaces").join(name)
    }
    async fn ask(&self, method: &str, path: &str, body: Value) -> (u16, Value) {
        call(method, format!("{}/api/v1{path}", self.host.url()), Some(self.host.shell_token.clone()), body).await
    }
    async fn workspace(&self, body: Value) -> String {
        let (status, ws) = self.ask("POST", "/local/workspaces", body).await;
        assert_eq!(status, 200, "{ws}");
        ws["id"].as_str().unwrap().to_string()
    }
    /// Makes a workspace's folder, and answers its name. Where it goes was said before.
    async fn seed(&self, id: &str) -> String {
        let seed = format!("/local/workspaces/{id}/seed");
        let (_, place) = self.ask("GET", &seed, json!({})).await;
        let (status, ws) = self.ask("POST", &seed, json!({})).await;
        assert_eq!(status, 200, "{ws}");
        let folder = std::path::PathBuf::from(ws["folder"].as_str().unwrap());
        assert_eq!(std::path::Path::new(place["folder"].as_str().unwrap()).canonicalize().unwrap(), folder);
        assert!(folder.join("Welcome to Mini.md").is_file() && folder.join("Scratchpad.md").is_file());
        assert_eq!(folder.parent().unwrap(), self.folder("").canonicalize().unwrap());
        folder.file_name().unwrap().to_str().unwrap().to_string()
    }
    async fn made(&self, name: &str) -> (String, String) {
        let id = self.workspace(json!({ "name": name })).await;
        let folder = self.seed(&id).await;
        (id, folder)
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn every_workspace_gets_a_folder_of_its_own() {
    let t = Mini::new().await;
    for (name, folder) in [("Personal", "personal"), ("Garden", "garden"), ("GARDEN!", "garden-2"), ("Personal 2", "personal-2"), ("personal", "personal-3"), ("aux", "aux-workspace"), ("../..", "workspace")] {
        assert_eq!(t.made(name).await.1, folder, "{name}");
    }
    // Pressed twice at once, one folder.
    let id = t.workspace(json!({ "name": "Twice" })).await;
    let seed = format!("/local/workspaces/{id}/seed");
    let (a, b) = tokio::join!(t.ask("POST", &seed, json!({})), t.ask("POST", &seed, json!({})));
    assert_eq!((a.0, &a.1["folder"]), (200, &b.1["folder"]));
    assert!(!t.folder("twice-2").exists());
    t.host.shutdown.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_rename_keeps_the_folder_and_asking_again_finds_it() {
    let t = Mini::new().await;
    let (id, folder) = t.made("Garden").await;
    let at = format!("/local/workspaces/{id}");
    assert_eq!(t.ask("PATCH", &at, json!({ "name": "Allotment" })).await.0, 200);
    assert_eq!(t.seed(&id).await, folder);
    // Taken away and asked for again: the same folder, with what is in it, though another "Garden" came meanwhile.
    std::fs::write(t.folder("garden").join("Seeds.md"), "beans").unwrap();
    assert_eq!(t.ask("PATCH", &at, json!({ "folder": null })).await.0, 200);
    assert_eq!(t.made("Garden").await.1, "garden-2");
    assert_eq!(t.seed(&id).await, folder);
    assert_eq!(std::fs::read_to_string(t.folder("garden").join("Seeds.md")).unwrap(), "beans");
    // Deleted outside Mini: made again in the same place.
    std::fs::remove_dir_all(t.folder("garden")).unwrap();
    assert_eq!(t.seed(&id).await, folder);
    t.host.shutdown.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_folder_in_use_or_with_something_in_it_is_left_alone() {
    let t = Mini::new().await;
    std::fs::create_dir_all(t.folder("garden")).unwrap();
    std::fs::write(t.folder("garden").join("mine.txt"), "mine").unwrap();
    assert_eq!(t.made("Garden").await.1, "garden-2");
    assert_eq!(std::fs::read_dir(t.folder("garden")).unwrap().count(), 1);
    // A file by that name, and a folder that holds the one another workspace uses.
    std::fs::write(t.folder("work"), "a file").unwrap();
    assert_eq!(t.made("Work").await.1, "work-2");
    std::fs::create_dir_all(t.folder("reading/papers")).unwrap();
    t.workspace(json!({ "name": "Papers", "folder": t.folder("reading/papers") })).await;
    assert_eq!(t.made("Reading").await.1, "reading-2");
    // An empty one is as good as none.
    std::fs::create_dir(t.folder("recipes")).unwrap();
    assert_eq!(t.made("Recipes").await.1, "recipes");
    t.host.shutdown.shutdown();
}

/// An older Mini kept no note of whose `personal` is. It is "Personal"'s while no workspace has it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_folder_an_older_mini_made_is_found_again() {
    let t = Mini::new().await;
    std::fs::create_dir_all(t.folder("personal")).unwrap();
    std::fs::write(t.folder("personal").join("Scratchpad.md"), "mine").unwrap();
    assert_eq!(t.made("Garden").await.1, "garden");
    assert_eq!(t.made("Personal").await.1, "personal");
    assert_eq!(std::fs::read_to_string(t.folder("personal").join("Scratchpad.md")).unwrap(), "mine");
    assert_eq!(t.made("Personal").await.1, "personal-2");
    t.host.shutdown.shutdown();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn choosing_a_folder_shows_the_names_of_folders_and_nothing_else() {
    let t = Mini::new().await;
    let at = t.temp.path().join("Things");
    for name in ["b", "Alpha", ".ssh", "c d"] {
        std::fs::create_dir_all(at.join(name)).unwrap();
    }
    std::fs::write(at.join("secret.txt"), "x").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(at.join("secret.txt"), at.join("a-link-to-a-file")).unwrap();
    let walk = |path: &str| format!("/local/folders?path={path}");
    let (status, list) = t.ask("GET", &walk(at.to_str().unwrap()), json!({})).await;
    assert_eq!(status, 200, "{list}");
    let names: Vec<_> = list["folders"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Alpha", "b", "c d"]);
    assert_eq!((&list["path"], &list["parent"], &list["more"]), (&json!(at), &json!(t.temp.path()), &json!(false)));
    assert_eq!(list["folders"][0]["path"], json!(at.join("Alpha")));
    // It starts at home, and takes only a full path.
    assert_eq!(t.ask("GET", "/local/folders", json!({})).await.1["path"], json!(std::env::home_dir().unwrap()));
    for path in ["Documents", "../etc", "~/../etc"] {
        assert_eq!(t.ask("GET", &walk(path), json!({})).await.0, 400, "{path}");
    }
    assert_eq!(t.ask("GET", &walk(at.join("gone").to_str().unwrap()), json!({})).await.0, 404);
    for n in 0..501 {
        std::fs::create_dir(at.join("b").join(format!("f{n}"))).unwrap();
    }
    let (_, long) = t.ask("GET", &walk(at.join("b").to_str().unwrap()), json!({})).await;
    assert_eq!((long["folders"].as_array().unwrap().len(), &long["more"]), (500, &json!(true)));
    t.host.shutdown.shutdown();
}
