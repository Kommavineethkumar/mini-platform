//! Static serving: the embedded shell and unpacked app packages.

use crate::state::S;
use axum::body::{Body, Bytes};
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use flate2::write::GzEncoder;
use flate2::Compression;
use include_dir::{include_dir, Dir};
use std::collections::HashMap;
use std::io::Write as _;
use std::path::{Component, PathBuf};
use std::sync::{Mutex, OnceLock};

static SHELL: Dir<'static> = include_dir!("$MINI_SHELL_DIST");

fn accepts_gzip(headers: &HeaderMap) -> bool {
    headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split(',').any(|part| {
                let mut segs = part.split(';');
                let enc = segs.next().unwrap_or("").trim();
                if !enc.eq_ignore_ascii_case("gzip") {
                    return false;
                }
                !segs.any(|p| p.trim().eq_ignore_ascii_case("q=0") || p.trim().eq_ignore_ascii_case("q=0.0"))
            })
        })
}

fn is_compressible(ctype: &str) -> bool {
    ctype.starts_with("text/")
        || ctype.contains("javascript")
        || ctype.contains("json")
        || ctype.contains("svg")
        || ctype.contains("xml")
        || ctype == "application/wasm"
}

fn etag_matches(headers: &HeaderMap, etag: &str) -> bool {
    headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == etag || t.trim() == "*"))
}

fn gzip_bytes(raw: &[u8]) -> Option<Bytes> {
    let mut enc = GzEncoder::new(Vec::with_capacity(raw.len() / 3), Compression::fast());
    enc.write_all(raw).ok()?;
    enc.finish().ok().map(Bytes::from)
}

fn embedded_etag_and_gz(key: &str, raw: &'static [u8], compress: bool) -> (String, Option<Bytes>) {
    static ETAGS: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    static GZ_CACHE: OnceLock<Mutex<HashMap<String, Bytes>>> = OnceLock::new();
    let etags = ETAGS.get_or_init(Default::default);
    let etag = if let Ok(g) = etags.lock() {
        g.get(key).cloned()
    } else {
        None
    }
    .unwrap_or_else(|| {
        let e = format!("\"{}\"", &crate::state::sha256_hex(raw)[..16]);
        if let Ok(mut g) = etags.lock() {
            if g.len() < 256 {
                g.insert(key.to_string(), e.clone());
            }
        }
        e
    });
    let gz = if compress && raw.len() >= 1024 {
        let cache = GZ_CACHE.get_or_init(Default::default);
        let hit = cache.lock().ok().and_then(|g| g.get(key).cloned());
        match hit {
            Some(b) => Some(b),
            None => {
                let b = gzip_bytes(raw);
                if let (Some(ref bytes), Ok(mut g)) = (&b, cache.lock()) {
                    if g.len() < 128 {
                        g.insert(key.to_string(), bytes.clone());
                    }
                }
                b
            }
        }
    } else {
        None
    };
    (etag, gz)
}

// Shared @mini/kit fonts embedded once in the host binary and served at `/shared/v1/fonts/*` (and reused by relay).
// This avoids duplicating ~71 KB of identical woff2 fonts inside every .minipkg bundle and the shell.
pub(crate) static FONT_SANS: &[u8] = include_bytes!("../../../ui/kit/src/fonts/GoogleSans-Variable-Latin.woff2");
pub(crate) static FONT_MONO: &[u8] = include_bytes!("../../../ui/kit/src/fonts/GoogleSansCode-Variable-Latin.woff2");

/// `GET /shared/v1/fonts/{name}`: host-shared kit fonts with CORS (`*`) for sandboxed app iframes and immutable caching.
pub async fn shared_font(Path(name): Path<String>) -> Response {
    let bytes: &'static [u8] = match name.as_str() {
        "GoogleSans-Variable-Latin.woff2" => FONT_SANS,
        "GoogleSansCode-Variable-Latin.woff2" => FONT_MONO,
        _ => return not_found(),
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "font/woff2")
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("x-content-type-options", "nosniff")
        .body(Body::from(bytes))
        .unwrap()
}

pub(crate) fn app_asset_selector(app: &mini_contract::InstalledApp) -> String {
    if app.source == "dev" || app.sha256.is_empty() {
        app.version.clone()
    } else {
        format!("{}~{}", app.version, app.sha256)
    }
}

fn build_app_csp(app: &mini_contract::InstalledApp, selector: &str, port: u16) -> String {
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
    let own = format!("/apps/{}/{selector}/", app.id);
    let mut csp = format!(
        "default-src 'self' 'unsafe-inline' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own}; \
         img-src 'self' data: blob: http://127.0.0.1:{port} http://localhost:{port}; \
         font-src 'self' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own} http://127.0.0.1:{port}/shared/v1/fonts/ http://localhost:{port}/shared/v1/fonts/; \
         connect-src {connect}"
    );
    if app.manifest.declares("host.webview").is_some() {
        csp.push_str("; frame-src http: https:");
    }
    csp.push_str("; sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads");
    csp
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
pub async fn shell(State(s): State<S>, headers: HeaderMap, uri: Uri) -> Response {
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
    let want_gz = accepts_gzip(&headers);

    if let Some(dir) = &s.ui_dir {
        let p = dir.join(&rel_path);
        let (bytes, name) = match tokio::fs::read(&p).await {
            Ok(b) => (b, rel_str),
            Err(_) if is_route => match tokio::fs::read(dir.join("index.html")).await {
                Ok(b) => (b, "index.html".into()),
                Err(_) => return not_found(),
            },
            Err(_) => return not_found(),
        };
        let ctype = mime(&name);
        let cache = if name == "index.html" {
            "no-cache"
        } else if name.starts_with("assets/") {
            "public, max-age=31536000, immutable"
        } else {
            "max-age=3600"
        };
        let mut b = Response::builder()
            .header("content-type", &ctype)
            .header("cache-control", cache)
            .header("vary", "accept-encoding")
            .header("x-content-type-options", "nosniff")
            .header("content-security-policy", "frame-ancestors 'none'");
        if want_gz && is_compressible(&ctype) && bytes.len() >= 1024 {
            if let Some(gz) = gzip_bytes(&bytes) {
                b = b.header("content-encoding", "gzip");
                return b.body(Body::from(gz)).unwrap();
            }
        }
        return b.body(Body::from(bytes)).unwrap();
    }

    let (static_bytes, name): (&'static [u8], String) = match SHELL.get_file(&rel_str) {
        Some(f) => (f.contents(), rel_str),
        None if is_route => match SHELL.get_file("index.html") {
            Some(f) => (f.contents(), "index.html".into()),
            None => return not_found(),
        },
        None => return not_found(),
    };
    let ctype = mime(&name);
    let cache = if name == "index.html" {
        "no-cache"
    } else if name.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "max-age=3600"
    };
    let compress = want_gz && is_compressible(&ctype);
    let (etag, gz) = embedded_etag_and_gz(&name, static_bytes, compress);
    if etag_matches(&headers, &etag) {
        return Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header("etag", &etag)
            .header("cache-control", cache)
            .header("vary", "accept-encoding")
            .body(Body::empty())
            .unwrap();
    }
    let mut b = Response::builder()
        .header("content-type", &ctype)
        .header("etag", &etag)
        .header("cache-control", cache)
        .header("vary", "accept-encoding")
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "frame-ancestors 'none'");
    if let Some(gz) = gz {
        b = b.header("content-encoding", "gzip");
        b.body(Body::from(gz)).unwrap()
    } else {
        b.body(Body::from(static_bytes)).unwrap()
    }
}

/// Asset URLs emitted by Mini carry `version~sha256`. Bare versions remain revalidating aliases.
pub async fn app_asset(State(s): State<S>, headers: HeaderMap, Path((id, selector, path)): Path<(String, String, String)>) -> Response {
    let generation = selector.split_once('~');
    let key = (id.clone(), selector.clone());
    let rev = s.store.app_revision();
    let cached = generation.and_then(|_| {
        s.caches.app_assets.read().ok().filter(|g| g.0 == rev).and_then(|g| g.1.get(&key).cloned())
    });
    let (root, csp, sha256, is_dev) = match cached {
        Some(v) => v,
        None => {
            let Ok(all) = s.cached_apps() else { return not_found() };
            let (version, digest) = generation.map_or((selector.as_str(), None), |(v, sha)| (v, Some(sha)));
            let mut candidates = all.iter().filter(|a| a.id == id && a.version == version);
            let app = if let Some(digest) = digest {
                candidates.filter(|a| a.source != "dev" && a.sha256 == digest)
                    .max_by_key(|a| a.dir.file_name().is_some_and(|name| name == digest)).cloned()
            } else {
                s.current_context().ok().and_then(|ctx| crate::apps::visible_app(&s, &ctx, &id).ok().flatten())
                    .filter(|a| a.version == version)
                    .or_else(|| candidates.next().cloned())
            };
            let Some(app) = app else { return not_found() };
            let Ok(root) = tokio::fs::canonicalize(&app.dir).await else { return not_found() };
            let is_dev = app.source == "dev";
            if !is_dev && !tokio::fs::read_to_string(root.join(".sha256")).await.is_ok_and(|s| s.trim() == app.sha256) {
                return not_found();
            }
            let csp = build_app_csp(&app, &selector, s.port());
            let entry = (root, csp, app.sha256, is_dev);
            if let Some(mut g) = digest.and_then(|_| s.caches.app_assets.write().ok()) {
                if g.0 != rev || g.1.len() > 256 {
                    g.0 = rev;
                    g.1.clear();
                }
                g.1.insert(key, entry.clone());
            }
            entry
        }
    };
    let mut rel = path.clone();
    if rel.is_empty() || rel.ends_with('/') {
        rel.push_str("index.html");
    }
    let Some(rel_path) = safe_rel(&rel) else { return not_found() };
    // Only package content: never the manifest's sibling metadata like .sha256.
    if rel_path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
        return not_found();
    }
    let cache = if is_dev || generation.is_none() {
        "no-cache"
    } else if rel.contains("/assets/") || rel.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "max-age=3600"
    };
    let etag = if !is_dev && !sha256.is_empty() {
        Some(format!("\"{}-{}\"", &sha256[..sha256.len().min(12)], &crate::state::sha256_hex(rel.as_bytes())[..8]))
    } else {
        None
    };
    if let Some(ref e) = etag {
        if etag_matches(&headers, e) {
            return Response::builder()
                .status(StatusCode::NOT_MODIFIED)
                .header("etag", e)
                .header("cache-control", cache)
                .header("vary", "accept-encoding")
                .header("access-control-allow-origin", "*")
                .body(Body::empty())
                .unwrap();
        }
    }
    let full = root.join(&rel_path);
    let Ok(canon) = tokio::fs::canonicalize(&full).await else { return not_found() };
    if !canon.starts_with(&root) {
        return not_found();
    }
    let Ok(meta) = tokio::fs::metadata(&canon).await else { return not_found() };
    if !meta.is_file() {
        return not_found();
    }
    let Ok(bytes) = tokio::fs::read(&canon).await else { return not_found() };
    let ctype = mime(&rel);
    let mut b = Response::builder()
        .header("content-type", &ctype)
        .header("content-security-policy", &csp)
        .header("access-control-allow-origin", "*")
        .header("x-content-type-options", "nosniff")
        .header("cache-control", cache)
        .header("vary", "accept-encoding");
    if let Some(ref e) = etag {
        b = b.header("etag", e);
    }
    if accepts_gzip(&headers) && is_compressible(&ctype) && bytes.len() >= 1024 {
        if let Some(gz) = gzip_bytes(&bytes) {
            b = b.header("content-encoding", "gzip");
            return b.body(Body::from(gz)).unwrap();
        }
    }
    b.body(Body::from(bytes)).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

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
