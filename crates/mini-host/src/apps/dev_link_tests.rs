//! `dev_link` tells the shell whether the folder is new to the host or linked over an app that is already there: the shell reloads
//! the open views of a relinked app (`apps.changed {change: "relinked"}`) and treats a first link as an install.

use super::*;
use crate::HostBuilder;

fn folder(version: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let m = json!({"schema": "mini.app/v1", "id": "dev.acme.reload", "name": "Reload", "version": version, "publisher": {"id": "acme", "name": "Acme"},
        "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}]});
    std::fs::write(dir.path().join("manifest.json"), m.to_string()).unwrap();
    dir
}

fn changes(rx: &mut tokio::sync::broadcast::Receiver<std::sync::Arc<Event>>) -> Vec<(String, String)> {
    let mut out = Vec::new();
    while let Ok(e) = rx.try_recv() {
        if e.kind == "apps.changed" {
            out.push((e.payload["appId"].as_str().unwrap().to_string(), e.payload["change"].as_str().unwrap().to_string()));
        }
    }
    out
}

#[test]
fn the_first_link_is_an_install_and_every_link_after_it_is_a_relink() {
    let profile = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(profile.path()).memory_keystore().port(0).ui_dir(None).dev(true).build().unwrap();
    let mut rx = host.state.events.subscribe();
    let first = folder("0.0.1");
    dev_link(&host.state, first.path()).unwrap();
    assert_eq!(changes(&mut rx), [("dev.acme.reload".to_string(), "installed".to_string())]);
    dev_link(&host.state, first.path()).unwrap();
    let again = folder("0.0.2");
    dev_link(&host.state, again.path()).unwrap();
    let relinked = ("dev.acme.reload".to_string(), "relinked".to_string());
    assert_eq!(changes(&mut rx), [relinked.clone(), relinked]);
}
