//! Static serving: the embedded shell and unpacked app packages.

use crate::bundled::{bundled, ShellFileRef};
use crate::relay::gateway::Relayed;
use crate::state::{HostState, S};
use axum::body::{Body, Bytes};
use axum::extract::{Path, RawQuery, State};
use axum::http::{header, HeaderMap, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::Extension;
use flate2::write::GzEncoder;
use flate2::Compression;
use std::io::{Read as _, Write as _};
use std::path::{Component, PathBuf};
use std::sync::{LazyLock, OnceLock};

impl ShellFileRef {
    /// The file's own bytes: the stored ones, or the stored gzip decoded on first use and kept. `None` only if the
    /// stored gzip does not decode, which `tests::every_embedded_shell_file_decodes_to_the_shell_build` rules out.
    fn plain(self) -> Option<&'static [u8]> {
        if !self.gzip {
            return Some(self.stored);
        }
        self.plain.get_or_init(|| gunzip(self.stored, self.len).map(Vec::into_boxed_slice)).as_deref()
    }
}

/// The embedded shell file at `rel` (relative, forward slashes).
fn shell_file_at(rel: &str) -> Option<ShellFileRef> {
    let b = bundled();
    let mut lo = 0usize;
    let mut hi = (b.shell_len)();
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let entry = (b.shell_get)(mid)?;
        match entry.path.cmp(rel) {
            std::cmp::Ordering::Equal => return Some(entry),
            std::cmp::Ordering::Less => lo = mid + 1,
            std::cmp::Ordering::Greater => hi = mid,
        }
    }
    None
}

/// The bytes `gz` (one gzip member) stands for, when it decodes to exactly `len` bytes.
fn gunzip(gz: &[u8], len: usize) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(len);
    flate2::read::GzDecoder::new(gz).read_to_end(&mut out).ok()?;
    (out.len() == len).then_some(out)
}

/// SHA-256 (64 lowercase hex chars) of the embedded shell, computed by build.rs. It is the embedded shell's id even when
/// `MINI_DEV_UI=1` serves the files from disk, so a client and a server can tell whether they run the same shell.
pub fn shell_build_id() -> &'static str {
    bundled().shell_build_id
}

pub(crate) fn accepts_gzip(headers: &HeaderMap) -> bool {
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

pub(crate) fn etag_matches(headers: &HeaderMap, etag: &str) -> bool {
    headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == etag || t.trim() == "*"))
}

pub(crate) fn gzip_bytes(raw: &[u8]) -> Option<Bytes> {
    gzip_at(raw, Compression::fast())
}

/// For a large body that is compressed once and answered many times: the slower level is paid once and saves bytes on
/// every answer (the catalog is 40% smaller than at the fast level).
pub(crate) async fn gzip_to_keep(bytes: Bytes) -> Option<Bytes> {
    tokio::task::spawn_blocking(move || gzip_at(&bytes, Compression::default())).await.ok().flatten()
}

fn gzip_at(raw: &[u8], level: Compression) -> Option<Bytes> {
    let mut enc = GzEncoder::new(Vec::with_capacity(raw.len() / 3), level);
    enc.write_all(raw).ok()?;
    enc.finish().ok().map(Bytes::from)
}

// Shared @mini/kit fonts embedded once in the host binary and served at `/shared/v1/fonts/*` (and reused by relay).
// This avoids duplicating ~71 KB of identical woff2 fonts inside every .minipkg bundle and the shell.
pub(crate) static FONT_SANS: &[u8] = include_bytes!("../../../ui/kit/src/fonts/GoogleSans-Variable-Latin.woff2");
pub(crate) static FONT_MONO: &[u8] = include_bytes!("../../../ui/kit/src/fonts/GoogleSansCode-Variable-Latin.woff2");

/// Where the shared fonts are served: `/shared/v1/fonts/{name}`.
const SHARED_FONTS: &str = "/shared/v1/fonts/";

/// The shared font called `name`, if there is one.
fn shared_font_bytes(name: &str) -> Option<&'static [u8]> {
    match name {
        "GoogleSans-Variable-Latin.woff2" => Some(FONT_SANS),
        "GoogleSansCode-Variable-Latin.woff2" => Some(FONT_MONO),
        _ => None,
    }
}

/// A shared font's answer. The fonts are the same public bytes on every Mini and carry no user data, so they are
/// readable by any page (`*`), the sandboxed (opaque-origin) app frames included, with no same-server rule.
fn shared_font_response(bytes: &'static [u8]) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "font/woff2")
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("x-content-type-options", "nosniff")
        .body(Body::from(bytes))
        .unwrap()
}

/// Where the kit's shared base stylesheet is served. `@mini/kit`'s Vite plugin leaves these stylesheets out of each
/// app's bundle and links this path instead (`SHARED_KIT_CSS_HREF` in `sdk/js/src/vite.ts`).
pub(crate) const SHARED_KIT_CSS: &str = "/shared/v1/kit.css";

/// Where the script that shows documents is served (`SHARED_DOCUMENTS_HREF` in tools/build-esbuild.mjs).
pub(crate) const SHARED_DOCUMENTS: &str = "/shared/v1/documents.js";

/// The five stylesheets `@mini/kit` loads for every app, in its `index.ts` import order. Not `widgets.css`. The last holds only
/// rules for the Linux desktop (every selector names `data-platform="linux"`), here so an app built before it gets them too.
static KIT_BASE_CSS: [&str; 5] = [
    include_str!("../../../ui/kit/src/tokens.css"),
    include_str!("../../../ui/kit/src/tactile.css"),
    include_str!("../../../ui/kit/src/keyboard.css"),
    include_str!("../../../ui/kit/src/flow.css"),
    include_str!("../../../ui/kit/src/linux.css"),
];

/// Safe CSS comment stripper and whitespace compactor for `/shared/v1/kit.css`.
/// Preserves string literals, `url(...)`, and `calc(...)` spacing while cutting ~35% raw bytes before gzip.
fn minify_css(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(bytes.len());
    let mut i = 0usize;
    let mut in_str: Option<u8> = None;
    let mut prev_space = false;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = in_str {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            if b == b'\\' && i < bytes.len() {
                let next = input[i..].chars().next().unwrap();
                out.push(next);
                i += next.len_utf8();
            } else if b == q {
                in_str = None;
            }
            prev_space = false;
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            continue;
        }
        if b == b'"' || b == b'\'' {
            in_str = Some(b);
            out.push(b as char);
            i += 1;
            prev_space = false;
            continue;
        }
        if b.is_ascii_whitespace() {
            if !prev_space && !out.is_empty() {
                out.push(' ');
                prev_space = true;
            }
            i += 1;
            continue;
        }
        // Trim space right before structural delimiters (safe outside strings and calc()). `prev_space` is also
        // set after a delimiter, where nothing was written, so only a real space is removed: never the `}` before.
        if matches!(b, b'{' | b'}' | b';' | b',') && prev_space && out.ends_with(' ') {
            out.pop();
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
        prev_space = matches!(b, b'{' | b'}' | b';' | b',');
    }
    out
}

struct SharedKitCss {
    plain: Bytes,
    gz: Option<Bytes>,
    etag: String,
    /// 16 hex digits of the bytes' SHA-256. `{SHARED_KIT_CSS}?v={version}` is the stylesheet's versioned address.
    version: String,
    /// [`HTML_PRELOAD_LINK`] with the stylesheet at its versioned address, for a page whose link is stamped.
    preload: String,
}

/// [`KIT_BASE_CSS`] as one minified file with pre-compressed gzip bytes, its `./fonts/` URLs pointed at the shared
/// fonts ([`SHARED_FONTS`]) so a page on any path finds them. Built and compressed once.
fn shared_kit_css() -> &'static SharedKitCss {
    static CSS: OnceLock<SharedKitCss> = OnceLock::new();
    CSS.get_or_init(|| {
        let joined = KIT_BASE_CSS.join("\n").replace("url(\"./fonts/", &format!("url(\"{SHARED_FONTS}"));
        let minified = minify_css(&joined);
        let version = crate::state::sha256_hex(minified.as_bytes())[..16].to_owned();
        let etag = format!("\"{version}\"");
        let preload = HTML_PRELOAD_LINK.replacen(SHARED_KIT_CSS, &format!("{SHARED_KIT_CSS}?v={version}"), 1);
        let gz = {
            let mut enc = GzEncoder::new(Vec::with_capacity(minified.len() / 5), Compression::best());
            enc.write_all(minified.as_bytes()).ok().and_then(|()| enc.finish().ok()).map(Bytes::from)
        };
        SharedKitCss { plain: Bytes::from(minified), gz, etag, version, preload }
    })
}

/// The stylesheet link as `@mini/kit`'s Vite plugin and the shell's build write it into a page.
const KIT_LINK: &str = "href=\"/shared/v1/kit.css\"";

/// `html` with its stylesheet link at the versioned address, or `None` for a page without the link. Only for a
/// page a browser cannot keep past this build: one it asks for again each time, or one at an address this process
/// made up. A kept page would go on naming this build's stylesheet, which a browser keeps without asking.
fn stamp_kit_link(html: &[u8]) -> Option<String> {
    let html = std::str::from_utf8(html).ok()?;
    let versioned = format!("href=\"{SHARED_KIT_CSS}?v={}\"", shared_kit_css().version);
    html.contains(KIT_LINK).then(|| html.replace(KIT_LINK, &versioned))
}

/// The shared stylesheet's answer. Like the fonts it is the same public bytes on every Mini and readable by any page,
/// the sandboxed app frames included. Pre-compressed once at startup, so gzip delivery costs zero runtime CPU.
/// Asked for by its versioned address (`?v=` and [`SharedKitCss::version`]) it is kept for good: that address names
/// these bytes. Any other address carries no version or another build's, so a browser asks before every use
/// (`no-cache`) and gets an empty 304 while the bytes are unchanged: a kept copy with a lifetime would style a new
/// Mini's pages with the last Mini's rules.
fn shared_kit_css_response(headers: &HeaderMap, query: Option<&str>) -> Response {
    let kit = shared_kit_css();
    let versioned = query.and_then(|query| query.strip_prefix("v=")) == Some(kit.version.as_str());
    let response = Response::builder()
        .header(header::ETAG, &kit.etag)
        .header(header::CACHE_CONTROL, if versioned { "public, max-age=31536000, immutable" } else { "no-cache" })
        .header(header::VARY, "accept-encoding")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    if etag_matches(headers, &kit.etag) {
        return response.status(StatusCode::NOT_MODIFIED).body(Body::empty()).unwrap();
    }
    let response = response
        .header(header::CONTENT_TYPE, "text/css; charset=utf-8")
        .header("x-content-type-options", "nosniff");
    if accepts_gzip(headers) {
        if let Some(ref gz) = kit.gz {
            return response
                .header(header::CONTENT_ENCODING, "gzip")
                .body(Body::from(gz.clone()))
                .unwrap();
        }
    }
    response.body(Body::from(kit.plain.clone())).unwrap()
}

/// What shows a PDF or an Office file in an app's page, with Mini's one copy of pdf.js (ui/filetext/src/show): a file of
/// the built shell, which loads pdf.js from here too. The same public bytes for every app, asked for again before each
/// use like the stylesheet. `None` in a build without the shell.
fn shared_documents_response(headers: &HeaderMap) -> Option<Response> {
    let file = shell_file_at("shared/documents.js")?;
    let response = Response::builder()
        .header(header::ETAG, file.etag)
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::VARY, "accept-encoding")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    if etag_matches(headers, file.etag) {
        return Some(response.status(StatusCode::NOT_MODIFIED).body(Body::empty()).unwrap());
    }
    let response = response
        .header(header::CONTENT_TYPE, "text/javascript; charset=utf-8")
        .header("x-content-type-options", "nosniff");
    if file.gzip && accepts_gzip(headers) {
        return Some(response.header(header::CONTENT_ENCODING, "gzip").body(Body::from(file.stored)).unwrap());
    }
    file.plain().map(|bytes| response.body(Body::from(bytes)).unwrap())
}

/// `GET /shared/v1/documents.js`.
pub async fn shared_documents(headers: HeaderMap) -> Response {
    shared_documents_response(&headers).unwrap_or_else(not_found)
}

/// The answer for `path` when it is exactly a shared file's: a shared font, [`SHARED_KIT_CSS`] or [`SHARED_DOCUMENTS`]. The Relay
/// gateway and a remote window's endpoint give it to a sandboxed app frame, whose request carries neither a session
/// nor a token.
pub(crate) fn shared_asset_at(path: &str, query: Option<&str>, headers: &HeaderMap) -> Option<Response> {
    if path == SHARED_KIT_CSS {
        return Some(shared_kit_css_response(headers, query));
    }
    if path == SHARED_DOCUMENTS {
        return shared_documents_response(headers);
    }
    path.strip_prefix(SHARED_FONTS).and_then(shared_font_bytes).map(shared_font_response)
}

/// `GET /shared/v1/fonts/{name}`: host-shared kit fonts with CORS (`*`) for sandboxed app iframes and immutable caching.
pub async fn shared_font(Path(name): Path<String>) -> Response {
    shared_font_bytes(&name).map_or_else(not_found, shared_font_response)
}

/// `GET /shared/v1/kit.css`: the kit's base stylesheets, shared by every app instead of copied into each bundle.
pub async fn shared_kit_stylesheet(RawQuery(query): RawQuery, headers: HeaderMap) -> Response {
    shared_kit_css_response(&headers, query.as_deref())
}

/// The second segment of an app file's path, `/apps/{id}/{selector}/...`, that Mini emits for `app`: `version~sha256`,
/// or the bare version (a revalidating alias) for a dev app or one without a digest.
pub(crate) fn app_asset_selector(app: &mini_contract::InstalledApp) -> String {
    if app.source == "dev" || app.sha256.is_empty() {
        app.version.clone()
    } else {
        format!("{}~{}", app.version, app.sha256)
    }
}

/// Stands, in a cached app CSP, for the package path the response is served under: the public path
/// (`/apps/{id}/{selector}/`) or a grant path (`/_grant/{grant}/apps/{id}/{selector}/`). The cache is per package, a
/// grant is per navigation, so the CSP is cached without it. Nothing else in a CSP has braces.
const OWN_PATH: &str = "{own}";

/// The app's CSP, with [`OWN_PATH`] where the package path goes.
fn build_app_csp(app: &mini_contract::InstalledApp, port: u16) -> String {
    let mut connect = format!("http://127.0.0.1:{port} ws://127.0.0.1:{port} http://localhost:{port} ws://localhost:{port}");
    if let Some(net) = app.manifest.declares("net.fetch") {
        if let Some(hosts) = net.constraints.get("hosts").and_then(|h| h.as_array()) {
            for h in hosts.iter().filter_map(|h| h.as_str()) {
                // A policy has no form for an IPv6 address: a browser drops the entry and logs an error.
                if h.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '*' | ':')) && h != "*" && !h.contains("::") {
                    connect.push_str(&format!(" https://{h} wss://{h}"));
                }
            }
        }
    }
    // `'self'` alone is not enough: the content runs in a sandboxed (opaque-origin) document, and
    // WebKit (WKWebView, WebKitGTK) matches `'self'` against that opaque origin, so it would block
    // the app's own scripts and styles. Name the app's own package path explicitly (path-scoped, so
    // an app cannot load another app's code), which under a grant is the grant path. Images may come
    // from the own path and from the icon endpoint, not from other apps' files; styles from the own
    // path and the host's shared kit stylesheet; fonts from the own path and the host's shared fonts; scripts from
    // the own path and the one the host shares, which shows documents.
    let own = OWN_PATH;
    let mut csp = format!(
        "default-src 'self' 'unsafe-inline' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own} http://127.0.0.1:{port}{SHARED_DOCUMENTS} http://localhost:{port}{SHARED_DOCUMENTS}; \
         style-src 'self' 'unsafe-inline' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own} http://127.0.0.1:{port}{SHARED_KIT_CSS} http://localhost:{port}{SHARED_KIT_CSS}; \
         img-src 'self' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own} http://127.0.0.1:{port}/api/v1/apps/ http://localhost:{port}/api/v1/apps/; \
         font-src 'self' data: blob: http://127.0.0.1:{port}{own} http://localhost:{port}{own} http://127.0.0.1:{port}{SHARED_FONTS} http://localhost:{port}{SHARED_FONTS}; \
         connect-src {connect}"
    );
    // The Browser's iframe fallback (mini serve) frames arbitrary sites.
    if app.manifest.declares("host.webview").is_some() {
        csp.push_str("; frame-src http: https:");
    }
    // Even when opened directly (not in the shell's sandboxed iframe), app content gets an opaque
    // origin: never the host's, so it cannot read the shell's storage or call the API as the shell.
    csp.push_str("; sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads");
    csp
}

// About > Licences and `mini --licenses` (docs/LICENSING.md): the repository's own notices, embedded so the
// screen works in the desktop window and in `mini serve` without any file on disk.
pub const LICENSE_TEXT: &str = include_str!("../../../LICENSE");
pub const NOTICE_TEXT: &str = include_str!("../../../NOTICE");
/// third-party-licenses.json, embedded gzipped by mini-assets and decoded on first use.
pub static THIRD_PARTY_JSON: LazyLock<String> = LazyLock::new(|| {
    let gz = bundled().third_party_licenses_gz;
    // A gzip member ends with the decoded length (ISIZE, little-endian).
    let len = gz.len().checked_sub(4).and_then(|at| gz[at..].try_into().ok()).map_or(0, |b| u32::from_le_bytes(b) as usize);
    gunzip(gz, len).and_then(|json| String::from_utf8(json).ok()).unwrap_or_default()
});

/// `GET /licenses/{name}`: the embedded notice files. `None` for any other path.
pub fn notice_file(rel: &str) -> Option<(&'static str, &'static str)> {
    match rel {
        "licenses/LICENSE" => Some(("text/plain; charset=utf-8", LICENSE_TEXT)),
        "licenses/NOTICE" => Some(("text/plain; charset=utf-8", NOTICE_TEXT)),
        "licenses/third-party-licenses.json" => Some(("application/json", THIRD_PARTY_JSON.as_str())),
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

/// A 404 is never cached: a window that asked for a hashed asset an update replaced must be able to get the right
/// file (or a fresh index.html) on its next request, not keep being told the old name is gone.
fn not_found() -> Response {
    (StatusCode::NOT_FOUND, [("content-type", "text/plain; charset=utf-8"), ("cache-control", "no-store")], "Not found").into_response()
}

/// A built response, or a 500 if a header could not be made (a response is never built by panicking on its data).
fn built(response: Result<Response, axum::http::Error>) -> Response {
    response.unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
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

/// The notice file at `rel`, as the shell serves it. Serves `third-party-licenses.json` straight from its
/// pre-gzipped embedded bytes when the client accepts gzip (0 compression CPU, ~86% smaller on the wire).
fn notice_response(rel: &str, headers: &HeaderMap) -> Option<Response> {
    if rel == "licenses/third-party-licenses.json" {
        let etag = bundled().shell_build_id;
        let etag_hdr = format!("\"{etag}-lic\"");
        if etag_matches(headers, &etag_hdr) {
            return Some(
                Response::builder()
                    .status(StatusCode::NOT_MODIFIED)
                    .header("etag", &etag_hdr)
                    .header("cache-control", "max-age=3600")
                    .header("vary", "accept-encoding")
                    .body(Body::empty())
                    .unwrap(),
            );
        }
        let mut b = Response::builder()
            .header("content-type", "application/json")
            .header("etag", &etag_hdr)
            .header("cache-control", "max-age=3600")
            .header("vary", "accept-encoding")
            .header("x-content-type-options", "nosniff")
            .header("content-security-policy", SHELL_CSP);
        if accepts_gzip(headers) && !bundled().third_party_licenses_gz.is_empty() {
            b = b.header("content-encoding", "gzip");
            return Some(b.body(Body::from(bundled().third_party_licenses_gz)).unwrap());
        }
        return Some(b.body(Body::from(THIRD_PARTY_JSON.as_str())).unwrap());
    }
    let (ctype, body) = notice_file(rel)?;
    Some(
        Response::builder()
            .header("content-type", ctype)
            .header("cache-control", "max-age=3600")
            .header("x-content-type-options", "nosniff")
            .header("content-security-policy", SHELL_CSP)
            .body(Body::from(body))
            .unwrap(),
    )
}

/// Lightweight HTTP gzip middleware for fixed-size (`size_hint().exact()`) compressible responses >= 1 KiB
/// (JSON APIs, SVGs, HTML, JS, CSS). Never buffers streams/SSE (`exact() == None`) and never double-compresses.
pub(crate) async fn gzip_middleware(
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let want_gz = req.method() != axum::http::Method::HEAD
        && !req
            .headers()
            .get(header::UPGRADE)
            .is_some_and(|h| h.as_bytes().eq_ignore_ascii_case(b"websocket"))
        && accepts_gzip(req.headers());
    let response = next.run(req).await;
    if !want_gz || response.status() != StatusCode::OK {
        return response;
    }
    if response.headers().contains_key(header::CONTENT_ENCODING) {
        return response;
    }
    let ctype = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if ctype.starts_with("text/event-stream") || !is_compressible(ctype) {
        return response;
    }
    use axum::body::HttpBody as _;
    let Some(exact) = response.body().size_hint().exact() else {
        return response;
    };
    if !(1024..=(16 * 1024 * 1024)).contains(&exact) {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let Ok(raw) = axum::body::to_bytes(body, 16 * 1024 * 1024).await else {
        return Response::from_parts(parts, Body::empty());
    };
    let Some(gz) = gzip_maybe_offload(raw.clone()).await else {
        return Response::from_parts(parts, Body::from(raw));
    };
    if gz.len() >= raw.len() {
        return Response::from_parts(parts, Body::from(raw));
    }
    parts.headers.insert(header::CONTENT_LENGTH, header::HeaderValue::from(gz.len()));
    parts.headers.insert(header::CONTENT_ENCODING, header::HeaderValue::from_static("gzip"));
    if !parts.headers.contains_key(header::VARY) {
        parts.headers.insert(header::VARY, header::HeaderValue::from_static("accept-encoding"));
    }
    Response::from_parts(parts, Body::from(gz))
}

/// How long a shell file may be cached: index.html is revalidated, the build's hashed `assets/` are immutable, every
/// other file is cached for an hour.
fn shell_cache(name: &str) -> &'static str {
    if name == "index.html" {
        "no-cache"
    } else if name.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "max-age=3600"
    }
}

/// The embedded shell file for `rel`, or for a route (see [`is_route`]) index.html. index.html is the one sent
/// ([`stamped_index`]), not the build's own.
fn shell_entry(rel: &str) -> Option<ShellFileRef> {
    let file = shell_file_at(rel).or_else(|| if is_route(rel) { shell_file_at("index.html") } else { None })?;
    Some(if file.path == "index.html" { stamped_index(file) } else { file })
}

/// The embedded index.html (`file`) with its stylesheet link at the versioned address ([`stamp_kit_link`]): it is
/// asked for again each time (see [`shell_cache`]). Built once. Its validator is of the stamped bytes, so a build
/// with the same shell and another stylesheet answers no `304` for the page that names the old one.
fn stamped_index(file: ShellFileRef) -> ShellFileRef {
    struct Stamped {
        etag: String,
        len: usize,
        stored: Bytes,
        plain: OnceLock<Option<Box<[u8]>>>,
    }
    static INDEX: OnceLock<Option<Stamped>> = OnceLock::new();
    let stamped = INDEX.get_or_init(|| {
        let html = stamp_kit_link(file.plain()?)?.into_bytes();
        let etag = format!("\"{}\"", &crate::state::sha256_hex(&html)[..16]);
        let len = html.len();
        Some(if file.gzip {
            Stamped { etag, len, stored: gzip_bytes(&html)?, plain: OnceLock::from(Some(html.into_boxed_slice())) }
        } else {
            Stamped { etag, len, stored: Bytes::from(html), plain: OnceLock::new() }
        })
    });
    match stamped {
        Some(stamped) => ShellFileRef { etag: &stamped.etag, len: stamped.len, stored: &stamped.stored, plain: &stamped.plain, ..file },
        None => file,
    }
}

/// The shell's own pages: only Mini frames them, and what they frame stays on Mini. An app's page can always send its own frame
/// to another address, and `frame-src` is what stops that address from being a website's, with whatever the app put in it.
/// `blob:` is for the files an app saves: the engine holds a `blob:` download from a frame against `frame-src` too, so without it an app
/// says it exported a file and nothing arrives. A `blob:` page is made in the app itself, keeps the app's own policy, and is no way out.
const SHELL_CSP: &str = "frame-ancestors 'self'; frame-src 'self' blob:";

/// The shell file `name` with its headers, uncompressed.
fn shell_file(bytes: &'static [u8], name: &str) -> Response {
    Response::builder()
        .header("content-type", mime(name))
        .header("cache-control", shell_cache(name))
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", SHELL_CSP)
        .body(Body::from(bytes))
        .unwrap()
}

/// The embedded shell's answer to `GET {path}` (SPA fallback to index.html), or `None` where it has no file.
/// Unlike [`shell`] it never reads `MINI_DEV_UI`'s files from disk: it is what [`shell_build_id`] names. The shell's
/// pages load the shared fonts ([`SHARED_FONTS`]) from the same origin, so it answers those too.
pub(crate) fn embedded(path: &str) -> Option<Response> {
    if path.starts_with("/shared/v1/") {
        return shared_asset_at(path, None, &HeaderMap::new());
    }
    let rel = shell_rel(path)?.to_string_lossy().replace('\\', "/");
    let empty_hdrs = HeaderMap::new();
    if let Some(response) = notice_response(&rel, &empty_hdrs) {
        return Some(response);
    }
    let file = shell_entry(&rel)?;
    Some(match file.plain() {
        Some(bytes) => shell_file(bytes, file.path),
        None => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    })
}

/// `GET /` and any non-API path: the shell (SPA fallback to index.html). The same-server rule ([`refused`]) comes
/// before any file is read and before any `304` or compressed answer.
pub async fn shell(State(s): State<S>, uri: Uri, headers: HeaderMap, relayed: Option<Extension<Relayed>>) -> Response {
    if let Some(refused) = refused(&s, &headers, relayed.map(|r| r.0)) {
        return refused;
    }
    let Some(rel_path) = shell_rel(uri.path()) else { return not_found() };
    let rel_str = rel_path.to_string_lossy().replace('\\', "/");
    if let Some(response) = notice_response(&rel_str, &headers) {
        return response;
    }
    let is_route = is_route(&rel_str);
    // Embedded shell files are already stored pre-gzipped in the binary: serving `file.stored` directly for any
    // gzip-capable browser (Relay, LAN, or web) avoids gunzip CPU + RAM allocation AND cuts wire bytes 75-85%.
    let want_gz = accepts_gzip(&headers);

    if let Some(dir) = &s.ui_dir {
        let (bytes, name) = match tokio::fs::read(dir.join(&rel_path)).await {
            Ok(b) => (b, rel_str),
            Err(_) if is_route => match tokio::fs::read(dir.join("index.html")).await {
                Ok(b) => (b, "index.html".into()),
                Err(_) => return not_found(),
            },
            Err(_) => return not_found(),
        };
        let ctype = mime(&name);
        let mut b = Response::builder()
            .header("content-type", &ctype)
            .header("cache-control", shell_cache(&name))
            .header("vary", "accept-encoding")
            .header("x-content-type-options", "nosniff")
            .header("content-security-policy", SHELL_CSP);
        if want_gz && is_compressible(&ctype) && bytes.len() >= 1024 {
            if let Some(gz) = gzip_maybe_offload(Bytes::from(bytes.clone())).await {
                b = b.header("content-encoding", "gzip");
                return b.body(Body::from(gz)).unwrap();
            }
        }
        return b.body(Body::from(bytes)).unwrap();
    }

    let Some(file) = shell_entry(&rel_str) else { return not_found() };
    let ctype = mime(file.path);
    let cache = shell_cache(file.path);
    let etag = file.etag;
    if etag_matches(&headers, etag) {
        return Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header("etag", etag)
            .header("cache-control", cache)
            .header("vary", "accept-encoding")
            .body(Body::empty())
            .unwrap();
    }
    let mut b = Response::builder()
        .header("content-type", &ctype)
        .header("etag", etag)
        .header("cache-control", cache)
        .header("vary", "accept-encoding")
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", SHELL_CSP);
    if file.path == "index.html" {
        if let Some(link) = shell_preload_link(file) {
            b = b.header(header::LINK, link);
        }
    }
    // The stored gzip as it is (never compressed again), to the requests that were always sent gzip.
    if want_gz && is_compressible(&ctype) && file.gzip {
        b = b.header("content-encoding", "gzip");
        return b.body(Body::from(file.stored)).unwrap();
    }
    match file.plain() {
        Some(bytes) => b.body(Body::from(bytes)).unwrap(),
        None => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// Precomputed HTTP `Link` preload header for embedded shell `index.html`: preloads versioned `/shared/v1/kit.css`
/// plus Vite's entry module JS (`rel=modulepreload`) and entry CSS (`rel=preload; as=style`) on the first RTT. Vite links
/// its stylesheet with `crossorigin`, so the preload says so too: without it the browser counts the two as different
/// requests, asks for the file twice and warns about it in the console.
fn shell_preload_link(file: ShellFileRef) -> Option<&'static str> {
    static LINK: OnceLock<Option<String>> = OnceLock::new();
    LINK.get_or_init(|| {
        let html = std::str::from_utf8(file.plain()?).ok()?;
        let mut links = Vec::with_capacity(4);
        links.push(format!("<{SHARED_KIT_CSS}?v={}>; rel=preload; as=style", shared_kit_css().version));
        for marker in ["src=\"/assets/", "href=\"/assets/"] {
            let mut rest = html;
            while let Some(idx) = rest.find(marker) {
                let after = &rest[idx + marker.len()..];
                let Some(end) = after.find('"') else { break };
                let path = &after[..end];
                if path.ends_with(".js") {
                    links.push(format!("</assets/{path}>; rel=modulepreload"));
                } else if path.ends_with(".css") {
                    links.push(format!("</assets/{path}>; rel=preload; as=style; crossorigin"));
                }
                rest = &after[end + 1..];
                if links.len() >= 6 {
                    break;
                }
            }
        }
        Some(links.join(", "))
    })
    .as_deref()
}

fn file_grants(s: &HostState) -> std::sync::MutexGuard<'_, crate::grants::Grants<()>> {
    s.app_file_grants.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The grant path of `app`'s UI entry (`/_grant/{grant}/apps/{id}/{selector}/{entry}`), minted for the shell's
/// `POST /api/v1/apps/{id}/token` so its frame loads the entry directly instead of the public name and its
/// redirect. The same grant the redirect would mint: the shell's token is the asker. `None` for an app without
/// a UI entry, or one whose entry is not a plain relative path inside its package (the shell then falls back to
/// the public name). The frame's own query (`?view=…&instance=…`) is the caller's to add.
pub(crate) fn granted_entry_path(s: &HostState, app: &mini_contract::InstalledApp) -> Option<String> {
    let entry = app.manifest.entry.ui.as_deref()?;
    let safe = !entry.is_empty()
        && !entry.starts_with('/')
        && !entry.contains("..")
        && entry.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b'/'));
    if !safe {
        return None;
    }
    let selector = app_asset_selector(app);
    let public = format!("/apps/{}/{selector}/{entry}", app.id);
    let package = crate::grants::Package::of_path(&public)?;
    let now = mini_contract::now_ms();
    let grant = if selector.contains('~') {
        // Reuse live grants for immutable version~sha256 packages so direct-URL reloads hit browser HTTP & V8 bytecode caches.
        file_grants(s).mint_for_or_reuse((), package, now)
    } else {
        file_grants(s).mint((), package, now)
    };
    Some(format!("{}{grant}{public}", crate::grants::GRANT_PREFIX))
}

/// Like [`granted_entry_path`], for a live Relay session: returns `/_relay/assets/{grant}/apps/{id}/{selector}/{entry}`
/// using a reusable session-owned grant so app reopens and split panes over Relay skip the 307 redirect hop and hit
/// the browser HTTP + bytecode cache directly. Returns `None` if `owner_token_hash` is not a live Relay session.
pub(crate) fn granted_relay_entry_path(s: &HostState, owner_token_hash: &str, app: &mini_contract::InstalledApp) -> Option<String> {
    let entry = app.manifest.entry.ui.as_deref()?;
    let safe = !entry.is_empty()
        && !entry.starts_with('/')
        && !entry.contains("..")
        && entry.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b'/'));
    if !safe {
        return None;
    }
    let public = format!("/apps/{}/{}/{entry}", app.id, app_asset_selector(app));
    let package = crate::grants::Package::of_path(&public)?;
    let grant = s.relay.asset_grant_reusable_for_owner(owner_token_hash, &package.prefix())?;
    Some(format!("/_relay/assets/{grant}{public}"))
}

/// `GET /apps/{id}/{selector}/{*path}`, the public name of an app's file; `selector` is the version or
/// `version~sha256` ([`app_asset_selector`]). The shell's navigation (or the person) gets a redirect to a
/// fresh grant path for exactly that id and selector; an app's own frame (`Sec-Fetch-Site` `cross-site`
/// or `same-site`) is refused, so it cannot read another app's files by name, nor get a grant for its
/// own. Through the Relay tunnel an app file is served only under the gateway's grant path: a
/// relayed request for the public path did not come through a grant and is refused here too, so the
/// gateway is not the only guard. The one exception is a paired Mini's link reading with its own
/// session token, which the gateway marks (`link_read`): the session is its authority.
///
/// Every refusal comes before any file, cache or store read, so a refused request gets no `304`, no
/// compressed answer, and learns nothing about which files exist.
pub async fn app_asset(
    State(s): State<S>,
    uri: Uri,
    Path((id, selector, path)): Path<(String, String, String)>,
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
        let grant = file_grants(&s).mint((), package, mini_contract::now_ms());
        let location = format!("{}{grant}{}", crate::grants::GRANT_PREFIX, uri.path_and_query().map_or(uri.path(), |p| p.as_str()));
        let mut response = axum::response::Redirect::temporary(&location).into_response();
        response.headers_mut().insert("cache-control", axum::http::HeaderValue::from_static("no-store"));
        return response;
    }
    serve_app_file(&s, &headers, &id, &selector, &path, None, relayed).await
}

/// `GET /_grant/{grant}/apps/{id}/{selector}/{*path}`: an app's file under a live grant that covers
/// exactly that app id and selector segment. The grant is the authority, so no `Referer` or fetch
/// metadata is asked of the opaque frame; the request must still arrive under one of this server's
/// own names. Both are checked before any file, cache or store read.
pub async fn granted_app_asset(
    State(s): State<S>,
    uri: Uri,
    Path((grant, id, selector, path)): Path<(String, String, String, String)>,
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
    let live = public.is_some_and(|public| file_grants(&s).open(&grant, &public, mini_contract::now_ms()).is_some());
    if !live {
        return (StatusCode::FORBIDDEN, crate::auth::NOT_OWN_PAGE).into_response();
    }
    serve_app_file(&s, &headers, &id, &selector, &path, Some(&grant), None).await
}

/// What serving a package's files needs: its canonical root, its CSP (with [`OWN_PATH`] for the package path), its
/// digest and whether it is a dev app. Cached per `(id, selector)` and app revision for a `version~sha256` selector.
type PackageFiles = (PathBuf, String, String, bool);

/// The installed package `/apps/{id}/{selector}/` names: a `version~sha256` selector names exactly that build (from
/// the cache when it can); a bare version is a revalidating alias for the one the current context sees.
async fn package_files(s: &S, id: &str, selector: &str) -> Option<PackageFiles> {
    let generation = selector.split_once('~');
    let key = (id.to_owned(), selector.to_owned());
    let rev = s.store.app_revision();
    let cached = generation.and_then(|_| {
        s.caches.app_assets.read().ok().filter(|g| g.0 == rev).and_then(|g| g.1.get(&key).cloned())
    });
    if cached.is_some() {
        return cached;
    }
    let all = s.cached_apps().ok()?;
    let (version, digest) = generation.map_or((selector, None), |(v, sha)| (v, Some(sha)));
    let mut candidates = all.iter().filter(|a| a.id == id && a.version == version);
    let app = if let Some(digest) = digest {
        candidates
            .filter(|a| a.source != "dev" && a.sha256 == digest)
            .max_by_key(|a| a.dir.file_name().is_some_and(|name| name == digest))
            .cloned()
    } else {
        s.current_context()
            .ok()
            .and_then(|ctx| crate::apps::visible_app(s, &ctx, id).ok().flatten())
            .filter(|a| a.version == version)
            .or_else(|| candidates.next().cloned())
    }?;
    if !crate::apps::host_compatible(&app) {
        return None;
    }
    let root = tokio::fs::canonicalize(&app.dir).await.ok()?;
    let is_dev = app.source == "dev";
    if !is_dev && !tokio::fs::read_to_string(root.join(".sha256")).await.is_ok_and(|s| s.trim() == app.sha256) {
        return None;
    }
    let entry = (root, build_app_csp(&app, s.port()), app.sha256, is_dev);
    if let Some(mut g) = digest.and_then(|_| s.caches.app_assets.write().ok()) {
        if g.0 != rev || g.1.len() > 256 {
            g.0 = rev;
            g.1.clear();
        }
        g.1.insert(key, entry.clone());
    }
    Some(entry)
}

/// The `Link` header of an app's page: the shared kit stylesheet, then the kit's primary font, which that stylesheet's
/// `@font-face` asks for only once it has been fetched and parsed. The font is preloaded the way the shell's page does
/// (`as=font`, `crossorigin`, so the preload is the request the `@font-face` makes from the sandboxed frame; the font is
/// served with CORS `*` and the app CSP's `font-src` names [`SHARED_FONTS`]).
const HTML_PRELOAD_LINK: &str =
    "</shared/v1/kit.css>; rel=preload; as=style, </shared/v1/fonts/GoogleSans-Variable-Latin.woff2>; rel=preload; as=font; type=\"font/woff2\"; crossorigin";

pub(crate) async fn gzip_maybe_offload(bytes: Bytes) -> Option<Bytes> {
    if bytes.len() >= 16 * 1024 {
        tokio::task::spawn_blocking(move || gzip_bytes(&bytes)).await.ok().flatten()
    } else {
        gzip_bytes(&bytes)
    }
}

/// An installed app's file with the app CSP, once every refusal has been made. `grant` is the grant path it is served
/// under, if any: the CSP names that path as the package's own. A `304` is answered only for a file that exists and
/// would have been served.
/// An app's page with its stylesheet link at the versioned address ([`stamp_kit_link`]), compressed if `want_gz`.
/// `None` for a page without the link.
async fn stamped_page(bytes: &[u8], want_gz: bool) -> Option<(Bytes, Option<Bytes>)> {
    let html = Bytes::from(stamp_kit_link(bytes)?);
    let gz = if want_gz && html.len() >= 1024 { gzip_maybe_offload(html.clone()).await } else { None };
    Some((html, gz))
}

/// The validator an app's file is sent with. A stamped page ([`stamped_page`]) carries the stylesheet's version in
/// its validator too, since its bytes do.
fn sent_etag(etag: &str, page: bool) -> std::borrow::Cow<'_, str> {
    if page {
        format!("{}-{}\"", etag.trim_end_matches('"'), shared_kit_css().version).into()
    } else {
        etag.into()
    }
}

/// The preload header of an app's page: the stylesheet at the address the page links, versioned for a stamped one.
fn preload_link(page: bool) -> &'static str {
    if page {
        &shared_kit_css().preload
    } else {
        HTML_PRELOAD_LINK
    }
}

async fn serve_app_file(s: &S, headers: &HeaderMap, id: &str, selector: &str, path: &str, grant: Option<&str>, relayed: Option<Relayed>) -> Response {
    // A page is stamped under a grant, an address this process made up, so a kept page never outlives this build's
    // stylesheet. A paired Mini's link keeps the page and serves it itself, whatever build this one is by then.
    let stamp = !relayed.is_some_and(|relayed| relayed.link_read);
    let mut rel = path.to_owned();
    if rel.is_empty() || rel.ends_with('/') {
        rel.push_str("index.html");
    }
    let Some(rel_path) = safe_rel(&rel) else { return not_found() };
    // Only package content: never sibling metadata like .sha256 or editable builder-source.json (shell-only API).
    if rel_path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
        || rel_path == std::path::Path::new(crate::apps::BUILDER_SOURCE_FILE)
    {
        return not_found();
    }
    let Some((root, csp, sha256, is_dev)) = package_files(s, id, selector).await else { return not_found() };
    let hashed = selector.contains('~');
    // Every file under a `version~sha256` selector is content-addressed by the package digest, so root files
    // (`index.html`, `mini-boot.js`) are just as immutable as `assets/*`.
    let cache = if is_dev || !hashed {
        "no-cache"
    } else {
        "public, max-age=31536000, immutable"
    };
    let cacheable = !is_dev && hashed && !sha256.is_empty();
    let rev = s.store.app_revision();
    let file_key = cacheable.then(|| (id.to_owned(), selector.to_owned(), rel.clone()));

    // Fast path: serve immutable version~sha256 package files directly from RAM (zero canonicalize/stat/read syscalls).
    if let Some(ref key) = file_key {
        let hit = s.caches.app_files.read().ok().filter(|g| g.rev == rev).and_then(|g| g.entries.get(key).cloned());
        if let Some(mut entry) = hit {
            let page = stamp && entry.ctype.starts_with("text/html");
            let etag = sent_etag(&entry.etag, page);
            if etag_matches(headers, &etag) {
                return built(
                    Response::builder()
                        .status(StatusCode::NOT_MODIFIED)
                        .header("etag", etag.as_ref())
                        .header("cache-control", cache)
                        .header("vary", "accept-encoding")
                        .header("access-control-allow-origin", "*")
                        .body(Body::empty()),
                );
            }
            let want_gz = accepts_gzip(headers) && is_compressible(&entry.ctype);
            let (body_bytes, body_gz) = if page {
                if let Some(sb) = entry.stamped_bytes {
                    let sgz = if want_gz {
                        if let Some(gz) = entry.stamped_gz {
                            Some(gz)
                        } else if sb.len() >= 1024 {
                            let gz = gzip_maybe_offload(sb.clone()).await;
                            if let (Some(ref g), Ok(mut cache_guard)) = (&gz, s.caches.app_files.write()) {
                                cache_guard.attach_stamped(rev, key, sb.clone(), Some(g.clone()));
                            }
                            gz
                        } else {
                            None
                        }
                    } else {
                        None
                    };
                    (sb, sgz)
                } else if let Some((html, gz)) = stamped_page(&entry.bytes, want_gz).await {
                    if let Ok(mut cache_guard) = s.caches.app_files.write() {
                        cache_guard.attach_stamped(rev, key, html.clone(), gz.clone());
                    }
                    (html, gz)
                } else {
                    if want_gz && entry.gz.is_none() && entry.bytes.len() >= 1024 {
                        if let Some(gz) = gzip_maybe_offload(entry.bytes.clone()).await {
                            entry.gz = Some(gz.clone());
                            if let Ok(mut g) = s.caches.app_files.write() {
                                g.attach_gz(rev, key, gz);
                            }
                        }
                    }
                    (entry.bytes, entry.gz)
                }
            } else {
                if want_gz && entry.gz.is_none() && entry.bytes.len() >= 1024 {
                    if let Some(gz) = gzip_maybe_offload(entry.bytes.clone()).await {
                        entry.gz = Some(gz.clone());
                        if let Ok(mut g) = s.caches.app_files.write() {
                            g.attach_gz(rev, key, gz);
                        }
                    }
                }
                (entry.bytes, entry.gz)
            };
            let own = match grant {
                Some(grant) => format!("{}{grant}/apps/{id}/{selector}/", crate::grants::GRANT_PREFIX),
                None => format!("/apps/{id}/{selector}/"),
            };
            let csp = csp.replace(OWN_PATH, &own);
            let mut b = Response::builder()
                .header("content-type", entry.ctype.as_ref())
                .header("content-security-policy", csp)
                .header("access-control-allow-origin", "*")
                .header("x-content-type-options", "nosniff")
                .header("cache-control", cache)
                .header("vary", "accept-encoding")
                .header("etag", etag.as_ref());
            if entry.ctype.starts_with("text/html") {
                b = b.header(header::LINK, preload_link(page));
            }
            let body = if want_gz {
                if let Some(gz) = body_gz {
                    b = b.header("content-encoding", "gzip");
                    Body::from(gz)
                } else {
                    Body::from(body_bytes)
                }
            } else {
                Body::from(body_bytes)
            };
            let mut response = built(b.body(body));
            crate::auth::send_own_referer(response.headers_mut());
            return response;
        }
    }

    let ctype = mime(&rel);
    let want_gz = accepts_gzip(headers) && is_compressible(&ctype);
    let full = root.join(&rel_path);
    let Ok(canon) = tokio::fs::canonicalize(&full).await else { return not_found() };
    if !canon.starts_with(&root) {
        return not_found();
    }
    let Ok(meta) = tokio::fs::metadata(&canon).await else { return not_found() };
    if !meta.is_file() {
        return not_found();
    }
    let etag = (!is_dev && !sha256.is_empty()).then(|| {
        let package = sha256.get(..12).unwrap_or(&sha256);
        let file = crate::state::sha256_hex(rel.as_bytes());
        format!("\"{package}-{}\"", file.get(..8).unwrap_or(&file))
    });
    let page = stamp && ctype.starts_with("text/html");
    let sent = etag.as_deref().map(|etag| sent_etag(etag, page));
    if let Some(ref e) = sent {
        if etag_matches(headers, e) {
            return built(
                Response::builder()
                    .status(StatusCode::NOT_MODIFIED)
                    .header("etag", e.as_ref())
                    .header("cache-control", cache)
                    .header("vary", "accept-encoding")
                    .header("access-control-allow-origin", "*")
                    .body(Body::empty()),
            );
        }
    }
    let Ok(raw_vec) = tokio::fs::read(&canon).await else { return not_found() };
    let bytes = Bytes::from(raw_vec);
    let stamped = if page { stamped_page(&bytes, want_gz).await } else { None };
    // The file is kept as it is on disk, for either kind of reader; stamped HTML & gzip are cached alongside it.
    let gz = if want_gz && stamped.is_none() && bytes.len() >= 1024 {
        gzip_maybe_offload(bytes.clone()).await
    } else {
        None
    };
    if let (Some(key), Some(ref e)) = (file_key, &etag) {
        if bytes.len() <= crate::state::APP_FILE_CACHE_MAX_ITEM {
            if let Ok(mut g) = s.caches.app_files.write() {
                g.insert_lru(
                    rev,
                    key,
                    crate::state::CachedAppFile {
                        bytes: bytes.clone(),
                        etag: std::sync::Arc::from(e.as_str()),
                        ctype: std::sync::Arc::from(ctype.as_str()),
                        gz: gz.clone(),
                        stamped_bytes: stamped.as_ref().map(|(h, _)| h.clone()),
                        stamped_gz: stamped.as_ref().and_then(|(_, g)| g.clone()),
                        last_used: 0,
                    },
                );
            }
        }
    }
    let (bytes, gz) = stamped.unwrap_or((bytes, gz));
    let own = match grant {
        Some(grant) => format!("{}{grant}/apps/{id}/{selector}/", crate::grants::GRANT_PREFIX),
        None => format!("/apps/{id}/{selector}/"),
    };
    let csp = csp.replace(OWN_PATH, &own);
    let mut b = Response::builder()
        .header("content-type", &ctype)
        .header("content-security-policy", csp)
        .header("access-control-allow-origin", "*")
        .header("x-content-type-options", "nosniff")
        .header("cache-control", cache)
        .header("vary", "accept-encoding");
    if ctype.starts_with("text/html") {
        b = b.header(header::LINK, preload_link(page));
    }
    if let Some(ref e) = sent {
        b = b.header("etag", e.as_ref());
    }
    let body = match gz {
        Some(gz) => {
            b = b.header("content-encoding", "gzip");
            Body::from(gz)
        }
        None => Body::from(bytes),
    };
    let mut response = built(b.body(body));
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

    fn app_with_entry(entry: Option<&str>) -> mini_contract::InstalledApp {
        let mut manifest = crate::dispatch::blank_manifest();
        manifest.entry.ui = entry.map(str::to_owned);
        mini_contract::InstalledApp {
            id: "dev.test.notes".into(),
            version: "1.0.0".into(),
            manifest: manifest.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "file".into(),
            sha256: "ab".repeat(32),
            installed_at: 0,
            dir: Default::default(),
        }
    }

    /// The token response's `entryUrl` is a grant path for exactly the app's selector, and only a plain relative
    /// entry inside the package gets one: anything else falls back to the public name and its checks.
    #[tokio::test]
    async fn granted_entry_paths_belong_to_the_host_that_minted_them() {
        let dir = tempfile::tempdir().unwrap();
        let start = |name| {
            crate::HostBuilder::new(dir.path().join(name))
                .memory_keystore()
                .port(0)
                .build()
                .unwrap()
                .serve()
        };
        let first = start("first").await.unwrap();
        let second = start("second").await.unwrap();
        let app = app_with_entry(Some("ui/index.html"));
        let path = granted_entry_path(&first.state, &app).unwrap();
        let public = format!("/apps/dev.test.notes/1.0.0~{}/ui/index.html", "ab".repeat(32));
        let grant = path.strip_prefix(crate::grants::GRANT_PREFIX).and_then(|rest| rest.strip_suffix(&public)).unwrap();
        assert!(!grant.is_empty() && !grant.contains('/'), "{path}");
        assert_eq!(file_grants(&first.state).len(), 1);
        assert_eq!(file_grants(&second.state).len(), 0);
        assert_ne!(granted_entry_path(&second.state, &app), Some(path));
        for unsafe_entry in [None, Some(""), Some("/ui/index.html"), Some("../x.html"), Some("ui/a b.html"), Some("ui/x?y=1")] {
            assert_eq!(granted_entry_path(&first.state, &app_with_entry(unsafe_entry)), None, "{unsafe_entry:?}");
        }
        assert_eq!(file_grants(&first.state).len(), 1);
        assert_eq!(file_grants(&second.state).len(), 1);
        first.stop().await.unwrap();
        second.stop().await.unwrap();
    }

    /// The build.rs rule, recomputed at run time from the embedded files as the host serves them uncompressed.
    fn digest_of(files: &[ShellFileRef]) -> String {
        let mut h = Sha256::new();
        for f in files {
            h.update(f.path.as_bytes());
            h.update([0u8]);
            h.update(f.plain().unwrap_or_else(|| panic!("{} does not decode", f.path)));
            h.update([0u8]);
        }
        hex::encode(h.finalize())
    }

    fn all_shell_files() -> Vec<ShellFileRef> {
        let b = bundled();
        (0..(b.shell_len)()).filter_map(|i| (b.shell_get)(i)).collect()
    }

    #[test]
    fn shell_build_id_is_sha256_hex_of_the_embedded_shell() {
        let id = shell_build_id();
        assert_eq!(id.len(), 64);
        assert!(id.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
        assert_eq!(id, digest_of(&all_shell_files())); // recomputed at run time from the embedded files
    }

    /// build.rs's deterministic flate2 gzip: every stored file decodes (and so the build id test above, recomputed from the
    /// decoded files, checks them byte for byte), with the ETag the host has always given it; the table is sorted
    /// (lookups are binary searches).
    #[test]
    fn every_embedded_shell_file_decodes_to_the_shell_build() {
        let shell = all_shell_files();
        assert!(shell.windows(2).all(|w| w[0].path < w[1].path));
        assert!(shell.iter().any(|f| f.gzip), "the shell's files are stored gzipped");
        for f in &shell {
            let plain = f.plain().unwrap();
            assert_eq!(plain.len(), f.len, "{}", f.path);
            assert_eq!(f.etag, format!("\"{}\"", &crate::state::sha256_hex(plain)[..16]), "{}", f.path);
            assert!(!f.gzip || f.stored.len() < plain.len(), "{}", f.path);
            assert!(std::ptr::eq(f.plain().unwrap(), plain), "decoded once: {}", f.path);
        }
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

    #[test]
    fn the_embedded_shell_answers_the_shared_fonts_by_exact_name() {
        let response = embedded("/shared/v1/fonts/GoogleSans-Variable-Latin.woff2").unwrap();
        assert_eq!(response.headers()["content-type"], "font/woff2");
        assert_eq!(response.headers()["access-control-allow-origin"], "*");
        for bad in ["/shared/v1/fonts/other.woff2", "/shared/v1/fonts/../index.html", "/shared/v1/fonts/"] {
            assert!(embedded(bad).is_none(), "{bad}");
        }
    }

    /// The shared stylesheet is the kit's five base files joined, with every font URL pointing at the shared fonts
    /// the host serves; the embedded shell and the router answer the same bytes.
    #[tokio::test]
    async fn the_shared_kit_stylesheet_points_its_fonts_at_the_shared_fonts() {
        let kit = shared_kit_css();
        let css = std::str::from_utf8(&kit.plain).unwrap();
        for part in KIT_BASE_CSS {
            assert!(!part.is_empty());
        }
        assert!(!css.contains("url(\"./fonts/"), "a relative font URL is left");
        for name in ["GoogleSans-Variable-Latin.woff2", "GoogleSansCode-Variable-Latin.woff2"] {
            let url = format!("url(\"{SHARED_FONTS}{name}\")");
            if css.contains(&format!("fonts/{name}")) {
                assert!(css.contains(&url), "{name}");
                assert!(shared_font_bytes(name).is_some(), "{name}");
            }
        }
        let response = embedded(SHARED_KIT_CSS).unwrap();
        assert_eq!(response.headers()["content-type"], "text/css; charset=utf-8");
        assert_eq!(response.headers()["access-control-allow-origin"], "*");
        // The address carries no version, so a kept copy is only ever used after asking: a new Mini's stylesheet
        // reaches a window that loaded the last one.
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-cache");
        let etag = response.headers()[header::ETAG].clone();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
        assert_eq!(body.as_ref(), css.as_bytes());
        let mut headers = HeaderMap::new();
        headers.insert(header::IF_NONE_MATCH, header::HeaderValue::from_static("\"old\""));
        let updated = shared_asset_at(SHARED_KIT_CSS, None, &headers).unwrap();
        assert_eq!(updated.status(), StatusCode::OK);
        assert_eq!(updated.headers()[header::ETAG], etag);
        headers.insert(header::IF_NONE_MATCH, etag.clone());
        let routed = shared_kit_stylesheet(RawQuery(None), headers.clone()).await;
        assert_eq!(routed.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(routed.headers()[header::ETAG], etag);
        assert_eq!(routed.headers()[header::CACHE_CONTROL], "no-cache");
        assert_eq!(routed.headers()["access-control-allow-origin"], "*");
        assert!(axum::body::to_bytes(routed.into_body(), usize::MAX).await.unwrap().is_empty());
        for bad in ["/shared/v1/other.css", "/shared/v1/other.js", "/shared/v1/documents.js/", "/shared/v1/kit.css/", "/shared/v1/"] {
            assert!(shared_asset_at(bad, None, &headers).is_none(), "{bad}");
        }
    }

    /// The script that shows documents is a file of the shell, so there is one copy of it, and every app's page may load it.
    #[tokio::test]
    async fn the_script_that_shows_documents_comes_from_the_shell() {
        let Some(built) = shell_file_at("shared/documents.js") else { return };
        let response = shared_asset_at(SHARED_DOCUMENTS, None, &HeaderMap::new()).unwrap();
        assert_eq!(response.headers()["content-type"], "text/javascript; charset=utf-8");
        assert_eq!(response.headers()["access-control-allow-origin"], "*");
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-cache");
        let etag = response.headers()[header::ETAG].clone();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
        assert_eq!(body.as_ref(), built.plain().unwrap());
        let mut headers = HeaderMap::new();
        headers.insert(header::ACCEPT_ENCODING, header::HeaderValue::from_static("gzip"));
        let packed = shared_documents(headers.clone()).await;
        assert_eq!(packed.headers().get(header::CONTENT_ENCODING).is_some(), built.gzip);
        headers.insert(header::IF_NONE_MATCH, etag);
        let kept = shared_documents(headers).await;
        assert_eq!(kept.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(kept.headers()["access-control-allow-origin"], "*");
    }

    /// The versioned address names the stylesheet's bytes, so it alone may be kept without asking. Any other query
    /// is another build's page asking: it gets this build's stylesheet, to be asked for again.
    #[tokio::test]
    async fn only_the_versioned_stylesheet_address_is_kept_without_asking() {
        const KEPT: &str = "public, max-age=31536000, immutable";
        let kit = shared_kit_css();
        let versioned = format!("v={}", kit.version);
        let cache = |query: Option<&str>| shared_kit_css_response(&HeaderMap::new(), query).headers()[header::CACHE_CONTROL].clone();
        assert_eq!(cache(Some(&versioned)), KEPT);
        for other in [None, Some(""), Some("v="), Some("v=0000000000000000"), Some(kit.version.as_str()), Some(&format!("{versioned}&x=1"))] {
            assert_eq!(cache(other), "no-cache", "{other:?}");
        }
        let routed = shared_kit_stylesheet(RawQuery(Some(versioned.clone())), HeaderMap::new()).await;
        assert_eq!(routed.headers()[header::CACHE_CONTROL], KEPT);
        assert_eq!(routed.headers()[header::ETAG], kit.etag);
        assert_eq!(axum::body::to_bytes(routed.into_body(), usize::MAX).await.unwrap(), kit.plain);
        let named = shared_asset_at(SHARED_KIT_CSS, Some(&versioned), &HeaderMap::new()).unwrap();
        assert_eq!(named.headers()[header::CACHE_CONTROL], KEPT);
        let mut headers = HeaderMap::new();
        headers.insert(header::IF_NONE_MATCH, header::HeaderValue::from_str(&kit.etag).unwrap());
        let unchanged = shared_kit_css_response(&headers, Some(&versioned));
        assert_eq!(unchanged.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(unchanged.headers()[header::CACHE_CONTROL], KEPT);
    }

    /// The link is stamped as either build writes it, and the preload header names the same address, so the
    /// stylesheet is fetched once. A page without the link is left as it is.
    #[test]
    fn stamping_points_the_stylesheet_link_at_the_versioned_address() {
        let kit = shared_kit_css();
        let versioned = format!("{SHARED_KIT_CSS}?v={}", kit.version);
        assert_eq!(kit.version.len(), 16);
        for link in ["<link rel=\"stylesheet\" href=\"/shared/v1/kit.css\" />", "<link rel=\"stylesheet\" href=\"/shared/v1/kit.css\">"] {
            assert!(link.contains(KIT_LINK));
            let stamped = stamp_kit_link(format!("<head>{link}</head>").as_bytes()).unwrap();
            assert_eq!(stamped, format!("<head>{}</head>", link.replace(SHARED_KIT_CSS, &versioned)));
        }
        assert!(stamp_kit_link(b"<head><link rel=\"stylesheet\" href=\"./kit.css\"></head>").is_none());
        assert!(stamp_kit_link(&[0xff]).is_none());
        assert!(HTML_PRELOAD_LINK.starts_with(&format!("<{SHARED_KIT_CSS}>;")));
        assert_eq!(kit.preload, HTML_PRELOAD_LINK.replace(&format!("<{SHARED_KIT_CSS}>"), &format!("<{versioned}>")));
        // The preloaded font is one the host serves, at the address the stylesheet's @font-face asks for.
        let font = HTML_PRELOAD_LINK.split(", ").nth(1).and_then(|l| l.strip_prefix('<')).and_then(|l| l.split('>').next()).unwrap();
        assert!(shared_font_bytes(font.strip_prefix(SHARED_FONTS).unwrap()).is_some(), "{font}");
        assert!(std::str::from_utf8(&kit.plain).unwrap().contains(&format!("url(\"{font}\")")), "{font}");
    }

    /// The shell's page names the versioned stylesheet on every route, and its validator is of the bytes sent: a
    /// build with the same shell and another stylesheet answers no `304` for the page that names the old one.
    #[test]
    fn the_shell_page_names_the_versioned_stylesheet() {
        let built = shell_file_at("index.html").unwrap();
        let page = shell_entry("index.html").unwrap();
        let html = std::str::from_utf8(page.plain().unwrap()).unwrap();
        assert!(html.contains(&format!("href=\"{SHARED_KIT_CSS}?v={}\"", shared_kit_css().version)), "{html}");
        assert!(!html.contains(KIT_LINK));
        assert_eq!(page.len, html.len());
        assert_eq!(page.etag, format!("\"{}\"", &crate::state::sha256_hex(html.as_bytes())[..16]));
        assert_ne!(page.etag, built.etag);
        assert_eq!(page.gzip, built.gzip);
        if page.gzip {
            assert_eq!(gunzip(page.stored, page.len).as_deref(), Some(html.as_bytes()));
        }
        let route = shell_entry("settings/look").unwrap();
        assert_eq!((route.path, route.etag), ("index.html", page.etag));
        // Every other file is the build's own.
        let other = all_shell_files().into_iter().find(|file| file.path != "index.html").unwrap();
        assert_eq!(shell_entry(other.path).unwrap().etag, other.etag);
    }

    /// A preload is used only by a request made the same way: each stylesheet the header names says `crossorigin` when,
    /// and only when, the page's own link to it does.
    #[test]
    fn the_shell_preloads_each_stylesheet_the_way_its_page_asks_for_it() {
        let page = shell_entry("index.html").unwrap();
        let html = std::str::from_utf8(page.plain().unwrap()).unwrap();
        let mut seen = 0;
        for link in shell_preload_link(page).unwrap().split(", ").filter(|link| link.contains("as=style")) {
            let path = link.trim_start_matches('<').split('>').next().unwrap();
            let tag = html.split('<').find(|tag| tag.starts_with("link ") && tag.contains(&format!("href=\"{path}\""))).unwrap();
            assert_eq!(link.contains("; crossorigin"), tag.contains(" crossorigin"), "{link} for <{tag}");
            seen += 1;
        }
        assert!(seen >= 2, "the kit's stylesheet and the shell's own");
    }

    /// Minifying drops comments and spare whitespace only: a nested block keeps both of its closing braces, and
    /// the served stylesheet has as many closers as openers, so every rule after an `@media` block still applies.
    #[test]
    fn minifying_keeps_every_brace() {
        let nested = "@media (prefers-contrast: more) {\n  .a {\n    color: red;\n  }\n}\n/* note */\n:root {\n  --x: 1px ;\n}\n";
        assert_eq!(minify_css(nested), "@media (prefers-contrast: more){.a{color: red;}}:root{--x: 1px;}");
        assert_eq!(minify_css("a { content: \" } \" ; }\n\n}"), "a{content: \" } \";}}");
        let css = std::str::from_utf8(&shared_kit_css().plain).unwrap();
        let source: String = KIT_BASE_CSS.concat();
        for brace in ['{', '}'] {
            assert_eq!(css.matches(brace).count(), source.matches(brace).count(), "{brace}");
        }
    }

    /// The local host's table: every refusal of the public path (another name, another page, a
    /// foreign asker, a relayed request without a grant) comes before the mint and adds nothing; the
    /// shell's own navigation adds one. The only test in this binary that mints into the table.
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
        assert_eq!(file_grants(&s).len(), 0);
        let response = ask(&[("host", "127.0.0.1:7410"), ("sec-fetch-site", "same-origin")], None).await;
        assert_eq!(response.status(), StatusCode::TEMPORARY_REDIRECT);
        assert_eq!(file_grants(&s).len(), 1);
    }

    /// Main's per-package cache and `304` sit behind every refusal: with the package already in the cache and a
    /// request that matches any ETag (`If-None-Match: *`), a refused request still gets its refusal (not a `304`, not
    /// the file), a grant that is not live gets its refusal, and only a request the gateway let through on a session's
    /// authority gets the `304`, and that only for a file that exists.
    /// A missing hashed asset must not be cacheable (a webview would keep the failure after an update), index.html is
    /// always revalidated, and `immutable` stays on the hashed assets that exist.
    #[tokio::test]
    async fn a_missing_shell_asset_is_never_cached_and_found_ones_keep_their_policy() {
        let dir = tempfile::tempdir().unwrap();
        let ui = tempfile::tempdir().unwrap();
        std::fs::create_dir(ui.path().join("assets")).unwrap();
        std::fs::write(ui.path().join("index.html"), "<!doctype html>").unwrap();
        std::fs::write(ui.path().join("assets/TopBand-abc123.css"), ".tb{}").unwrap();
        let s = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(Some(ui.path().to_path_buf())).build().unwrap().state;
        s.set_port(7410);
        let ask = |path: &'static str| {
            let mut headers = HeaderMap::new();
            headers.append("host", axum::http::HeaderValue::from_static("127.0.0.1:7410"));
            shell(State(s.clone()), Uri::from_static(path), headers, None)
        };
        for gone in ["/assets/TopBand-OLDHASH.css", "/assets/TopBand-OLDHASH.js", "/assets/nested/x.woff2"] {
            let response = ask(gone).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{gone}");
            assert_eq!(response.headers()["cache-control"], "no-store", "{gone}");
        }
        let index = ask("/").await;
        assert_eq!(index.status(), StatusCode::OK);
        assert_eq!(index.headers()["cache-control"], "no-cache");
        let route = ask("/some/route").await;
        assert_eq!(route.headers()["cache-control"], "no-cache", "an SPA route is index.html");
        let found = ask("/assets/TopBand-abc123.css").await;
        assert_eq!(found.status(), StatusCode::OK);
        assert_eq!(found.headers()["cache-control"], "public, max-age=31536000, immutable");
    }

    #[tokio::test]
    async fn a_refused_request_gets_no_304_and_no_cached_file() {
        let dir = tempfile::tempdir().unwrap();
        let s = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        s.set_port(7410);
        let package = tempfile::tempdir().unwrap();
        std::fs::write(package.path().join("main.js"), "main").unwrap();
        let root = std::fs::canonicalize(package.path()).unwrap();
        let sha = "ab".repeat(32);
        let selector = format!("1.0.0~{sha}");
        {
            let mut cache = s.caches.app_assets.write().unwrap();
            cache.0 = s.store.app_revision();
            cache.1.insert(("dev.test.notes".into(), selector.clone()), (root, format!("default-src {OWN_PATH}"), sha.clone(), false));
        }
        let path: &'static str = Box::leak(format!("/apps/dev.test.notes/{selector}/main.js").into_boxed_str());
        let ask = |file: &'static str, pairs: &[(&'static str, &'static str)], relayed: Option<Relayed>| {
            let mut headers = HeaderMap::new();
            for (name, value) in pairs {
                headers.append(*name, axum::http::HeaderValue::from_static(value));
            }
            headers.append("if-none-match", axum::http::HeaderValue::from_static("*"));
            let parts = ("dev.test.notes".to_owned(), selector.clone(), file.to_owned());
            app_asset(State(s.clone()), Uri::from_static(path), Path(parts), headers, relayed.map(Extension))
        };
        /// Request headers and whether the gateway relayed it.
        type Refused = (&'static [(&'static str, &'static str)], Option<Relayed>);
        let refusals: [Refused; 5] = [
            (&[("host", "evil.example:7410")], None),
            (&[("host", "127.0.0.1:7410"), ("referer", "https://evil.example/")], None),
            (&[("host", "127.0.0.1:7410"), ("origin", "null")], None),
            (&[("host", "127.0.0.1:7410"), ("referer", "http://127.0.0.1:7410/"), ("sec-fetch-site", "cross-site")], None),
            (&[("host", "relay.test")], Some(Relayed { asset_grant: false, link_read: false })),
        ];
        for (headers, relayed) in refusals {
            let response = ask("main.js", headers, relayed).await;
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{headers:?}");
            assert!(response.headers().get("etag").is_none(), "{headers:?}");
        }
        let parts = ("masset_nope".to_owned(), "dev.test.notes".to_owned(), selector.clone(), "main.js".to_owned());
        let mut headers = HeaderMap::new();
        headers.append("host", axum::http::HeaderValue::from_static("127.0.0.1:7410"));
        headers.append("if-none-match", axum::http::HeaderValue::from_static("*"));
        let made_up: &'static str = Box::leak(format!("/_grant/masset_nope{path}").into_boxed_str());
        let response = granted_app_asset(State(s.clone()), Uri::from_static(made_up), Path(parts), headers).await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        let granted = Some(Relayed { asset_grant: true, link_read: false });
        assert_eq!(ask("main.js", &[("host", "relay.test")], granted).await.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(ask("missing.js", &[("host", "relay.test")], granted).await.status(), StatusCode::NOT_FOUND);
    }

    /// An app's page served under a grant, an address this process made up, names the versioned stylesheet in its
    /// link and in its preload header. The same page read by a paired Mini's link keeps the plain link: that Mini
    /// keeps the page and serves it itself, whatever build this one is by then. Neither answer is kept for the other.
    #[tokio::test]
    async fn an_app_page_names_the_versioned_stylesheet_only_under_a_grant() {
        let dir = tempfile::tempdir().unwrap();
        let s = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        s.set_port(7410);
        let package = tempfile::tempdir().unwrap();
        let page = "<!doctype html><head><link rel=\"stylesheet\" href=\"/shared/v1/kit.css\"></head>";
        std::fs::write(package.path().join("index.html"), page).unwrap();
        let root = std::fs::canonicalize(package.path()).unwrap();
        let sha = "ab".repeat(32);
        let selector = format!("1.0.0~{sha}");
        {
            let mut cache = s.caches.app_assets.write().unwrap();
            cache.0 = s.store.app_revision();
            cache.1.insert(("dev.test.notes".into(), selector.clone()), (root, format!("default-src {OWN_PATH}"), sha.clone(), false));
        }
        let path: &'static str = Box::leak(format!("/apps/dev.test.notes/{selector}/index.html").into_boxed_str());
        let ask = |relayed: Relayed| {
            let (s, selector) = (s.clone(), selector.clone());
            async move {
                let mut headers = HeaderMap::new();
                headers.append("host", axum::http::HeaderValue::from_static("relay.test"));
                let parts = ("dev.test.notes".to_owned(), selector, "index.html".to_owned());
                let response = app_asset(State(s), Uri::from_static(path), Path(parts), headers, Some(Extension(relayed))).await;
                assert_eq!(response.status(), StatusCode::OK);
                let link = response.headers()[header::LINK].to_str().unwrap().to_owned();
                let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
                (String::from_utf8(body.to_vec()).unwrap(), link)
            }
        };
        let versioned = format!("{SHARED_KIT_CSS}?v={}", shared_kit_css().version);
        // Twice each, in turn: the second answers come after the first ones could have been kept.
        for round in 0..2 {
            let (body, link) = ask(Relayed { asset_grant: true, link_read: false }).await;
            assert_eq!(body, page.replace(SHARED_KIT_CSS, &versioned), "{round}");
            assert!(link.starts_with(&format!("<{versioned}>;")), "{round}: {link}");
            let (body, link) = ask(Relayed { asset_grant: false, link_read: true }).await;
            assert_eq!(body, page, "{round}");
            assert!(link.starts_with(&format!("<{SHARED_KIT_CSS}>;")), "{round}: {link}");
        }
    }
}
