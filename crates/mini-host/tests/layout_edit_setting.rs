//! The layout editor's store (`layoutEdit.v1`, docs/design/layout-editor/DESIGN.md) is one core setting written with
//! `PUT /api/v1/settings`. The route sets no body limit of its own, so the framework's default (2 MiB) applies; the shell refuses
//! to save a store above 1.5 MB (ui/shell/src/state/layoutEdit.ts `STORE_BYTES_MAX`). This pins both ends: a store at the shell's
//! limit is stored and read back whole, and a body past the host's limit is refused with an error, never stored in part.
//! Real host on port 0 with a temp profile.

use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::time::Duration;

/// The shell's limit (`STORE_BYTES_MAX`).
const SHELL_MAX: usize = 1_500_000;

fn call(method: &str, url: &str, token: &str, body: Option<Vec<u8>>) -> (u16, String) {
    let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
    let auth = format!("Bearer {token}");
    let res = match method {
        "PUT" => a.put(url).header("Authorization", &auth).header("Content-Type", "application/json").send(body.unwrap_or_default()),
        _ => a.get(url).header("Authorization", &auth).call(),
    };
    match res {
        Ok(mut r) => {
            let status = r.status().as_u16();
            (status, r.body_mut().read_to_string().unwrap_or_default())
        }
        // The server may close the connection on an oversized body before reading it all.
        Err(e) => (0, e.to_string()),
    }
}

/// A store of about `bytes` serialized: shell regions with every field set, as the editor writes them.
fn store(bytes: usize) -> Value {
    let one = json!({"padding":{"t":12,"r":12,"b":12,"l":12},"margin":{"t":4,"r":4,"b":4,"l":4},"gap":8,"border":1,"radius":12,"width":320,"height":48,"bold":true,"order":3});
    let mut apps = serde_json::Map::new();
    let mut app = serde_json::Map::new();
    let mut size = 0usize;
    let mut i = 0usize;
    while size < bytes {
        let id = format!("auto:main>div:nth-of-type({i})>section>ul>li:nth-of-type({i})");
        size += id.len() + one.to_string().len() + 4;
        app.insert(id, one.clone());
        i += 1;
        if app.len() == 400 {
            apps.insert(format!("dev.test.app{}", apps.len()), Value::Object(std::mem::take(&mut app)));
        }
    }
    if !app.is_empty() {
        apps.insert(format!("dev.test.app{}", apps.len()), Value::Object(app));
    }
    json!({"v":1,"enabled":true,"workspaces":"all","shell":{},"apps":apps,"sites":{}})
}

#[tokio::test]
async fn layout_edit_store_fits_up_to_the_shells_limit_and_larger_bodies_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let (url, token) = (format!("{}/api/v1/settings", host.url()), host.shell_token.clone());

    let fits = store(SHELL_MAX - 4096);
    let body = serde_json::to_vec(&json!({ "layoutEdit.v1": fits })).unwrap();
    assert!(body.len() > SHELL_MAX - 8192 && body.len() <= SHELL_MAX + 1024, "test body is {} bytes", body.len());
    let (u, t) = (url.clone(), token.clone());
    let (status, text) = tokio::task::spawn_blocking(move || call("PUT", &u, &t, Some(body))).await.unwrap();
    assert_eq!(status, 200, "a store at the shell's limit is stored: {}", &text[..text.len().min(300)]);
    let (u, t) = (url.clone(), token.clone());
    let (status, text) = tokio::task::spawn_blocking(move || call("GET", &u, &t, None)).await.unwrap();
    assert_eq!(status, 200);
    let got: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(got["layoutEdit.v1"], fits, "read back whole");

    let too_big = serde_json::to_vec(&json!({ "layoutEdit.v1": store(2 * 1024 * 1024 + 64 * 1024) })).unwrap();
    let (u, t) = (url.clone(), token.clone());
    let (refused, why) = tokio::task::spawn_blocking(move || call("PUT", &u, &t, Some(too_big))).await.unwrap();
    assert_ne!(refused, 200, "a body past the host's limit is refused: {}", &why[..why.len().min(300)]);
    eprintln!("oversized PUT answered: status {refused}: {}", &why[..why.len().min(200)]);
    // The stored value is untouched.
    let (u, t) = (url.clone(), token.clone());
    let (_, text) = tokio::task::spawn_blocking(move || call("GET", &u, &t, None)).await.unwrap();
    let got: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(got["layoutEdit.v1"], fits);
}
