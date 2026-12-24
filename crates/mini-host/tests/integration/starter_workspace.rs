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
                let mut request = agent.post(&url);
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
    assert_eq!(call("POST", url("/local/workspaces/local:missing/seed"), shell, json!({})).await.0, 404);
    host.shutdown.shutdown();
}
