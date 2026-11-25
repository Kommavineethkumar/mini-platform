//! Static serving: the embedded shell and unpacked app packages.

use crate::state::S;
use axum::body::Body;
use crate::relay::gateway::Relayed;
use axum::extract::{Path, State};
use axum::Extension;
use axum::http::{HeaderMap, StatusCode, Uri};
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

pub(crate) fn mime(path: &str) -> String {
    mime_guess::from_path(path).first_or_octet_stream().essence_str().to_string()
}

fn not_found() -> Response {
    (StatusCode::NOT_FOUND, [("content-type", "text/plain; charset=utf-8")], "Not found").into_response()
}

/// A shell request's file, relative to the shell's root: `None` for API paths and paths that leave the root.
fn shell_rel(path: &str) -> Option<PathBuf> {
    let raw = path.trim_start_matches('/');
    if raw.starts_with("api/") {
        return None;
    }
    safe_rel(if raw.is_empty() { "index.html" } else { raw })
}

/// A path that names no file (no `.` in its last segment) is a shell route: the SPA answers it with index.html.
fn is_route(rel: &str) -> bool {
    !rel.rsplit('/').next().unwrap_or("").contains('.')
}

/// The notice file at `rel`, as the shell serves it.
fn notice_response(rel: &str) -> Option<Response> {
    let (ctype, body) = notice_file(rel)?;
    Some(
        Response::builder()
            .header("content-type", ctype)
            .header("cache-control", "max-age=3600")
            .header("x-content-type-options", "nosniff")
            .header("content-security-policy", "frame-ancestors 'none'")
            .body(Body::from(body))
            .unwrap(),
    )
}

/// The shell file `name` with its headers: index.html is revalidated, every other file is cached for an hour.
fn shell_file(bytes: Vec<u8>, name: &str) -> Response {
    let cache = if name == "index.html" { "no-cache" } else { "max-age=3600" };
    Response::builder()
        .header("content-type", mime(name))
        .header("cache-control", cache)
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "frame-ancestors 'none'")
        .body(Body::from(bytes))
        .unwrap()
}

/// The embedded shell's answer to `GET {path}` (SPA fallback to index.html), or `None` where it has no file.
/// Unlike [`shell`] it never reads `MINI_DEV_UI`'s files from disk: it is what [`shell_build_id`] names.
pub(crate) fn embedded(path: &str) -> Option<Response> {
    let rel = shell_rel(path)?.to_string_lossy().replace('\\', "/");
    if let Some(response) = notice_response(&rel) {
        return Some(response);
    }
    let (file, name) = match SHELL.get_file(&rel) {
        Some(file) => (file, rel.as_str()),
        None if is_route(&rel) => (SHELL.get_file("index.html")?, "index.html"),
        None => return None,
    };
    Some(shell_file(file.contents().to_vec(), name))
}

/// `GET /` and any non-API path: the shell (SPA fallback to index.html).
pub async fn shell(State(s): State<S>, uri: Uri, headers: HeaderMap, relayed: Option<Extension<Relayed>>) -> Response {
    if let Some(refused) = refused(&s, &headers, relayed.map(|r| r.0)) {
        return refused;
    }
    let Some(dir) = &s.ui_dir else { return embedded(uri.path()).unwrap_or_else(not_found) };
    let Some(rel_path) = shell_rel(uri.path()) else { return not_found() };
    let rel_str = rel_path.to_string_lossy().replace('\\', "/");
    if let Some(response) = notice_response(&rel_str) {
        return response;
    }
    let (bytes, name) = match tokio::fs::read(dir.join(&rel_path)).await {
        Ok(b) => (b, rel_str),
        Err(_) if is_route(&rel_str) => match tokio::fs::read(dir.join("index.html")).await {
            Ok(b) => (b, "index.html".into()),
            Err(_) => return not_found(),
        },
        Err(_) => return not_found(),
    };
    shell_file(bytes, &name)
}

/// The local host's grants for app files (`/_grant/{grant}/apps/...`). One table for the process: a
/// grant is an unguessable path, so hosts sharing it can neither guess nor use each other's.
fn grants() -> std::sync::MutexGuard<'static, crate::grants::Grants<()>> {
    static GRANTS: std::sync::OnceLock<std::sync::Mutex<crate::grants::Grants<()>>> = std::sync::OnceLock::new();
    GRANTS.get_or_init(Default::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// `GET /apps/{id}/{version}/{*path}`, the public name of an app's file. The shell's navigation (or the
/// person) gets a redirect to a fresh grant path; an app's own frame (`Sec-Fetch-Site` `cross-site` or
/// `same-site`) is refused, so it cannot read another app's files by name, nor get a grant for its
/// own. Through the Relay tunnel an app file is served only under the gateway's grant path: a
/// relayed request for the public path did not come through a grant and is refused here too, so the
/// gateway is not the only guard. The one exception is a paired Mini's link reading with its own
/// session token, which the gateway marks (`link_read`): the session is its authority.
pub async fn app_asset(
    State(s): State<S>,
    uri: Uri,
    Path((id, version, path)): Path<(String, String, String)>,
    headers: HeaderMap,
    relayed: Option<Extension<Relayed>>,
) -> Response {
    let relayed = relayed.map(|r| r.0);
    if relayed.is_some_and(|relayed| !session_authorized(relayed)) {
        return (StatusCode::FORBIDDEN, crate::auth::NOT_OWN_PAGE).into_response();
    }
    if let Some(refused) = refused(&s, &headers, relayed) {
        return refused;
    }
    if relayed.is_none() {
        if crate::grants::asker(&headers) == crate::grants::Asker::Foreign {
            return (StatusCode::FORBIDDEN, crate::auth::NOT_OWN_PAGE).into_response();
        }
        let Some(package) = crate::grants::Package::of_path(uri.path()) else { return not_found() };
        let grant = grants().mint((), package, mini_contract::now_ms());
        let location = format!("{}{grant}{}", crate::grants::GRANT_PREFIX, uri.path_and_query().map_or(uri.path(), |p| p.as_str()));
        let mut response = axum::response::Redirect::temporary(&location).into_response();
        response.headers_mut().insert("cache-control", axum::http::HeaderValue::from_static("no-store"));
        return response;
    }
    serve_app_file(&s, &id, &version, &path, None).await
}

/// `GET /_grant/{grant}/apps/{id}/{version}/{*path}`: an app's file under a live grant that covers
/// exactly that app and version. The grant is the authority, so no `Referer` or fetch metadata is
/// asked of the opaque frame; the request must still arrive under one of this server's own names.
pub async fn granted_app_asset(
    State(s): State<S>,
    uri: Uri,
    Path((grant, id, version, path)): Path<(String, String, String, String)>,
    headers: HeaderMap,
) -> Response {
    let host = headers.get(axum::http::header::HOST).and_then(|value| value.to_str().ok());
    if !crate::auth::names_this_server(host, s.port()) {
        return (StatusCode::FORBIDDEN, crate::auth::NOT_OWN_NAME).into_response();
    }
    let public = uri
        .path()
        .strip_prefix(crate::grants::GRANT_PREFIX)
        .and_then(|rest| rest.split_once('/'))
        .map(|(_, public)| format!("/{public}"));
    let live = public.is_some_and(|public| grants().open(&grant, &public, mini_contract::now_ms()).is_some());
    if !live {
        return (StatusCode::FORBIDDEN, crate::auth::NOT_OWN_PAGE).into_response();
    }
    serve_app_file(&s, &id, &version, &path, Some(&grant)).await
}

/// An installed app's file with the app CSP. `grant` is the grant path it is served under, if any.
async fn serve_app_file(s: &S, id: &str, version: &str, path: &str, grant: Option<&str>) -> Response {
    let Ok(installs) = s.store.apps_by_id(id) else { return not_found() };
    let Some(app) = installs.into_iter().find(|a| a.version == version) else { return not_found() };
    let mut rel = path.to_owned();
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
    // an app cannot load another app's code), which under a grant is the grant path. Images may come
    // from the own path and from the icon endpoint, not from other apps' files.
    let own = match grant {
        Some(grant) => format!("{}{grant}/apps/{}/{}/", crate::grants::GRANT_PREFIX, app.id, app.version),
        None => format!("/apps/{}/{}/", app.id, app.version),
    };
    let mut csp = format!(
        "default-src 'self' 'unsafe-inline' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own}; \
         img-src 'self' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own} http://127.0.0.1:{port}/api/v1/apps/ http://localhost:{port}/api/v1/apps/; connect-src {connect}"
    );
    // The Browser's iframe fallback (mini serve) frames arbitrary sites.
    if app.manifest.declares("host.webview").is_some() {
        csp.push_str("; frame-src http: https:");
    }
    // Even when opened directly (not in the shell's sandboxed iframe), app content gets an opaque
    // origin: never the host's, so it cannot read the shell's storage or call the API as the shell.
    csp.push_str("; sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads");
    let cache = if app.source == "dev" { "no-cache" } else { "max-age=600" };
    let mut response = Response::builder()
        .header("content-type", mime(&rel))
        .header("content-security-policy", csp)
        .header("access-control-allow-origin", "*")
        .header("x-content-type-options", "nosniff")
        .header("cache-control", cache)
        .body(Body::from(bytes))
        .unwrap();
    crate::auth::send_own_referer(response.headers_mut());
    response
}

/// The refusal of a token-less file request, if it gets one: it must arrive under one of this
/// server's own names ([`crate::auth::names_this_server`], or delivered by the Relay gateway,
/// `relayed`), so a page rebound to 127.0.0.1 is refused, and come from a page of this server
/// ([`crate::auth::from_own_page`]) unless the gateway checked the Relay session's asset grant
/// it names, or a link's own session read the file, which then is its authority.
fn refused(s: &S, headers: &HeaderMap, relayed: Option<Relayed>) -> Option<Response> {
    let host = headers.get(axum::http::header::HOST).and_then(|value| value.to_str().ok());
    if relayed.is_none() && !crate::auth::names_this_server(host, s.port()) {
        return Some((StatusCode::FORBIDDEN, crate::auth::NOT_OWN_NAME).into_response());
    }
    if relayed.is_some_and(session_authorized) {
        return None;
    }
    if !crate::auth::from_own_page(headers) {
        return Some((StatusCode::FORBIDDEN, crate::auth::NOT_OWN_PAGE).into_response());
    }
    None
}

/// Whether the gateway let a relayed file request through on a Relay session's authority: an asset
/// grant it checked, or a link's own session reading a package file.
fn session_authorized(relayed: Relayed) -> bool {
    relayed.asset_grant || relayed.link_read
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

    /// The local host's table: every refusal of the public path (another name, another page, a
    /// foreign asker, a relayed request without a grant) comes before the mint and adds nothing; the
    /// shell's own navigation adds one. The only test in this binary that touches the table.
    #[tokio::test]
    async fn a_refused_request_mints_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let s = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        s.set_port(7410);
        let path = "/apps/dev.test.notes/1.0.0/main.js";
        let ask = |pairs: &[(&'static str, &'static str)], relayed: Option<Relayed>| {
            let mut headers = HeaderMap::new();
            for (name, value) in pairs {
                headers.append(*name, axum::http::HeaderValue::from_static(value));
            }
            let parts = ("dev.test.notes".to_owned(), "1.0.0".to_owned(), "main.js".to_owned());
            app_asset(State(s.clone()), Uri::from_static(path), Path(parts), headers, relayed.map(Extension))
        };
        const OWN_PAGE: (&str, &str) = ("referer", "http://127.0.0.1:7410/");
        let before = grants().len();
        /// Request headers, whether the gateway relayed it, and the refusal's body.
        type Refusal = (&'static [(&'static str, &'static str)], Option<Relayed>, &'static str);
        let refusals: [Refusal; 6] = [
            (&[("host", "evil.example:7410"), OWN_PAGE], None, crate::auth::NOT_OWN_NAME),
            (&[("host", "127.0.0.1:7410"), ("referer", "https://evil.example/")], None, crate::auth::NOT_OWN_PAGE),
            (&[("host", "127.0.0.1:7410"), ("sec-fetch-site", "same-origin"), ("referer", "https://evil.example/")], None, crate::auth::NOT_OWN_PAGE),
            (&[("host", "127.0.0.1:7410"), OWN_PAGE, ("sec-fetch-site", "cross-site")], None, crate::auth::NOT_OWN_PAGE),
            (&[("host", "127.0.0.1:7410"), OWN_PAGE, ("sec-fetch-site", "same-site")], None, crate::auth::NOT_OWN_PAGE),
            (&[("host", "relay.test"), ("sec-fetch-site", "same-origin")], Some(Relayed { asset_grant: false, link_read: false }), crate::auth::NOT_OWN_PAGE),
        ];
        for (headers, relayed, body) in refusals {
            let response = ask(headers, relayed).await;
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{headers:?}");
            assert!(response.headers().get("location").is_none(), "{headers:?}");
            let bytes = axum::body::to_bytes(response.into_body(), 1024).await.unwrap();
            assert_eq!(bytes, body.as_bytes(), "{headers:?}");
        }
        assert_eq!(grants().len(), before);
        let response = ask(&[("host", "127.0.0.1:7410"), ("sec-fetch-site", "same-origin")], None).await;
        assert_eq!(response.status(), StatusCode::TEMPORARY_REDIRECT);
        assert_eq!(grants().len(), before + 1);
    }
}
