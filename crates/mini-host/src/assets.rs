//! Static serving: the embedded shell and unpacked app packages.

use crate::state::S;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use include_dir::{include_dir, Dir};
use std::path::{Component, PathBuf};

static SHELL: Dir<'static> = include_dir!("$MINI_SHELL_DIST");

/// SHA-256 (64 lowercase hex chars) of the embedded shell, computed by build.rs. It is the embedded shell's id even when
/// `MINI_DEV_UI=1` serves the files from disk, so a client and a server can tell whether they run the same shell.
pub fn shell_build_id() -> &'static str {
    env!("MINI_SHELL_BUILD_ID")
}

// About > Licences and `mini --licenses` (docs/LICENSING.md): the repository's own notices, embedded so the
// screen works in the desktop window and in `mini serve` without any file on disk.
pub const LICENSE_TEXT: &str = include_str!("../../../LICENSE");
pub const NOTICE_TEXT: &str = include_str!("../../../NOTICE");
pub const THIRD_PARTY_JSON: &str = include_str!("../../../third-party-licenses.json");

/// `GET /licenses/{name}`: the embedded notice files. `None` for any other path.
pub fn notice_file(rel: &str) -> Option<(&'static str, &'static str)> {
    match rel {
        "licenses/LICENSE" => Some(("text/plain; charset=utf-8", LICENSE_TEXT)),
        "licenses/NOTICE" => Some(("text/plain; charset=utf-8", NOTICE_TEXT)),
        "licenses/third-party-licenses.json" => Some(("application/json", THIRD_PARTY_JSON)),
        _ => None,
    }
}

fn safe_rel(path: &str) -> Option<PathBuf> {
    let p = std::path::Path::new(path);
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(x) => out.push(x),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

fn mime(path: &str) -> String {
    mime_guess::from_path(path).first_or_octet_stream().essence_str().to_string()
}

fn not_found() -> Response {
    (StatusCode::NOT_FOUND, [("content-type", "text/plain; charset=utf-8")], "Not found").into_response()
}

/// `GET /` and any non-API path: the shell (SPA fallback to index.html).
pub async fn shell(State(s): State<S>, uri: Uri) -> Response {
    let raw = uri.path().trim_start_matches('/');
    if raw.starts_with("api/") {
        return not_found();
    }
    let rel = if raw.is_empty() { "index.html".to_string() } else { raw.to_string() };
    let Some(rel_path) = safe_rel(&rel) else { return not_found() };
    let rel_str = rel_path.to_string_lossy().replace('\\', "/");
    if let Some((ctype, body)) = notice_file(&rel_str) {
        return Response::builder()
            .header("content-type", ctype)
            .header("cache-control", "max-age=3600")
            .header("x-content-type-options", "nosniff")
            .header("content-security-policy", "frame-ancestors 'none'")
            .body(Body::from(body))
            .unwrap();
    }
    let is_route = !rel_str.rsplit('/').next().unwrap_or("").contains('.');

    let (bytes, name): (Vec<u8>, String) = if let Some(dir) = &s.ui_dir {
        let p = dir.join(&rel_path);
        match tokio::fs::read(&p).await {
            Ok(b) => (b, rel_str),
            Err(_) if is_route => match tokio::fs::read(dir.join("index.html")).await {
                Ok(b) => (b, "index.html".into()),
                Err(_) => return not_found(),
            },
            Err(_) => return not_found(),
        }
    } else {
        match SHELL.get_file(&rel_str) {
            Some(f) => (f.contents().to_vec(), rel_str),
            None if is_route => match SHELL.get_file("index.html") {
                Some(f) => (f.contents().to_vec(), "index.html".into()),
                None => return not_found(),
            },
            None => return not_found(),
        }
    };
    let cache = if name == "index.html" { "no-cache" } else { "max-age=3600" };
    Response::builder()
        .header("content-type", mime(&name))
        .header("cache-control", cache)
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "frame-ancestors 'none'")
        .body(Body::from(bytes))
        .unwrap()
}

/// `GET /apps/{id}/{version}/{*path}` from the unpacked package, with the app CSP.
pub async fn app_asset(State(s): State<S>, Path((id, version, path)): Path<(String, String, String)>) -> Response {
    let Ok(installs) = s.store.apps_by_id(&id) else { return not_found() };
    let Some(app) = installs.into_iter().find(|a| a.version == version) else { return not_found() };
    let mut rel = path.clone();
    if rel.is_empty() || rel.ends_with('/') {
        rel.push_str("index.html");
    }
    let Some(rel_path) = safe_rel(&rel) else { return not_found() };
    // Only package content: never the manifest's sibling metadata like .sha256.
    if rel_path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
        return not_found();
    }
    let full = app.dir.join(&rel_path);
    let (Ok(canon), Ok(root)) = (tokio::fs::canonicalize(&full).await, tokio::fs::canonicalize(&app.dir).await) else {
        return not_found();
    };
    if !canon.starts_with(&root) || !canon.is_file() {
        return not_found();
    }
    let Ok(bytes) = tokio::fs::read(&canon).await else { return not_found() };
    let port = s.port();
    let mut connect = format!("http://127.0.0.1:{port} ws://127.0.0.1:{port} http://localhost:{port} ws://localhost:{port}");
    if let Some(net) = app.manifest.declares("net.fetch") {
        if let Some(hosts) = net.constraints.get("hosts").and_then(|h| h.as_array()) {
            for h in hosts.iter().filter_map(|h| h.as_str()) {
                if h.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '*' | ':')) && h != "*" {
                    connect.push_str(&format!(" https://{h} wss://{h}"));
                }
            }
        }
    }
    // `'self'` alone is not enough: the content runs in a sandboxed (opaque-origin) document, and
    // WebKit (WKWebView, WebKitGTK) matches `'self'` against that opaque origin, so it would block
    // the app's own scripts and styles. Name the app's own package path explicitly (path-scoped, so
    // an app cannot load another app's code); images may come from anywhere on the host (app icons).
    let own = format!("/apps/{}/{}/", app.id, app.version);
    let mut csp = format!(
        "default-src 'self' 'unsafe-inline' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own}; \
         img-src 'self' data: blob: http://127.0.0.1:{port} http://localhost:{port}; connect-src {connect}"
    );
    // The Browser's iframe fallback (mini serve) frames arbitrary sites.
    if app.manifest.declares("host.webview").is_some() {
        csp.push_str("; frame-src http: https:");
    }
    // Even when opened directly (not in the shell's sandboxed iframe), app content gets an opaque
    // origin: never the host's, so it cannot read the shell's storage or call the API as the shell.
    csp.push_str("; sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads");
    let cache = if app.source == "dev" { "no-cache" } else { "max-age=600" };
    Response::builder()
        .header("content-type", mime(&rel))
        .header("content-security-policy", csp)
        .header("access-control-allow-origin", "*")
        .header("x-content-type-options", "nosniff")
        .header("cache-control", cache)
        .body(Body::from(bytes))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    /// The build.rs rule, recomputed at run time from the embedded `Dir`.
    fn digest_of(dir: &Dir<'_>) -> String {
        fn files<'a>(dir: &'a Dir<'a>, out: &mut Vec<(String, &'a [u8])>) {
            for f in dir.files() {
                out.push((f.path().to_string_lossy().replace('\\', "/"), f.contents()));
            }
            for d in dir.dirs() {
                files(d, out);
            }
        }
        let mut all = Vec::new();
        files(dir, &mut all);
        all.sort_by(|a, b| a.0.cmp(&b.0));
        let mut h = Sha256::new();
        for (path, bytes) in all {
            h.update(path.as_bytes());
            h.update([0u8]);
            h.update(bytes);
            h.update([0u8]);
        }
        hex::encode(h.finalize())
    }

    #[test]
    fn shell_build_id_is_sha256_hex_of_the_embedded_shell() {
        let id = shell_build_id();
        assert_eq!(id.len(), 64);
        assert!(id.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
        assert_eq!(id, digest_of(&SHELL)); // recomputed at run time from the embedded Dir
    }

    #[test]
    fn notices_are_embedded_and_served_only_by_exact_name() {
        let (ct, lic) = notice_file("licenses/LICENSE").unwrap();
        assert!(ct.starts_with("text/plain") && lic.contains("Apache License"));
        assert!(!notice_file("licenses/NOTICE").unwrap().1.trim().is_empty());
        let (ct, json) = notice_file("licenses/third-party-licenses.json").unwrap();
        assert_eq!(ct, "application/json");
        let v: serde_json::Value = serde_json::from_str(json).unwrap();
        assert!(v["components"].as_array().unwrap().len() > 100);
        assert!(v["texts"].is_object() && v["notBundled"].is_array());
        for bad in ["licenses/", "licenses/../Cargo.toml", "licenses/other", "LICENSE"] {
            assert!(notice_file(bad).is_none(), "{bad}");
        }
    }
}
