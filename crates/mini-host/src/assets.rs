//! Static serving: the embedded shell and unpacked app packages.

use crate::state::S;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use include_dir::{include_dir, Dir};
use std::path::{Component, PathBuf};

static SHELL: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../../ui/shell/dist");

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
        .header("x-content-type-options", "nosniff")
        .header("cache-control", cache)
        .body(Body::from(bytes))
        .unwrap()
}
