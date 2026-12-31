//! `web.pdf`: put one PDF into the `PDFs` folder of the workspace (HOST_API "web.pdf").
//!
//! Why a capability of its own: the Reader reads the workspace folder and nothing else, on purpose. Getting a PDF from the web
//! with `net.fetch` and `host.fs` would give it the whole network and write access to every file, and neither carries more than
//! 10 MB, says how far it is, or reaches the Downloads folder. This does the one thing, on this side, and hands back a path:
//!
//! * `get {url}` fetches a public `http(s)` address (no cookies, no saved sign-in, no private network, every redirect checked
//!   again) and streams `{type: "progress", received, total?}`, then `{type: "done", path, name, size, reused, url}` or
//!   `{type: "error", error}`. Dropping the stream stops it and nothing is kept.
//! * `keep {path}` copies a PDF that lies directly in the Downloads folder. Answers the same fields as `done`, without `url`.
//!
//! Both: only what starts as a PDF does, at most [`MAX_PDF`], only ever a new file in `PDFs` (the same bytes there already are
//! reused, a taken name gets a number), never for an agent. The organisation's rules for the Browser hold here too.
use crate::net::{check_host, is_local_host, narrow_public, GuardResolver};
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::mpsc;
use ureq::http;
use ureq::unversioned::transport::DefaultConnector;

/// The biggest PDF that is kept.
pub const MAX_PDF: u64 = 200 * 1024 * 1024;
/// The folder at the top of the workspace, as `Pictures` is for pictures (`files.picture.keep.v1`).
pub const FOLDER: &str = "PDFs";
const MAX_REDIRECTS: usize = 8;
/// A server that sends nothing for this long is given up on.
const STALLED: Duration = Duration::from_secs(45);
const MAX_NAME: usize = 120;
/// The same in bytes: a file system takes 255 for a whole name, and " file", a number and ".pdf" may still follow.
const MAX_NAME_BYTES: usize = 240;
/// How far into a file its `%PDF-` may stand (readers allow this much in front of it).
const HEAD: usize = 1024;

pub struct WebPdfCap;

impl Capability for WebPdfCap {
    fn id(&self) -> &'static str {
        "web.pdf"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["get", "keep"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        if op == "get" { SideEffect::External } else { SideEffect::Local }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            // An agent has its own ways to the web, each with its own question; this one is for a person's press.
            if call.actor.is_agentic() {
                return Err(problem(ErrorCode::Forbidden, "agent", "Only a person can save a PDF from the web with this."));
            }
            match call.op.as_str() {
                "get" => get(call).await,
                "keep" => keep(call).await,
                op => Err(MiniError::invalid(format!("web.pdf has no op {op}"))),
            }
        })
    }
}

fn problem(code: ErrorCode, reason: &str, words: impl Into<String>) -> MiniError {
    MiniError::new(code, words).with_detail(json!({ "reason": reason }))
}
fn not_a_pdf() -> MiniError {
    problem(ErrorCode::InvalidInput, "not_pdf", "This is not a PDF.")
}
fn too_large(max: u64) -> MiniError {
    problem(ErrorCode::InvalidInput, "too_large", format!("This PDF is larger than {} MB, the most Mini gets from the web.", max / (1024 * 1024)))
}

// ------------------------------------------------------------------ the organisation's rules

/// What the organisation decided for the Browser, as `apps/browser/src/orgPolicy.ts` reads it.
#[derive(Default, Clone)]
struct Rules {
    no_downloads: bool,
    https_only: bool,
    blocked: Vec<String>,
}

impl Rules {
    fn of(policy: &Value) -> Rules {
        let b = &policy["browser"];
        Rules {
            no_downloads: b["downloads"] == "block",
            https_only: b["httpsOnly"] == true,
            blocked: b["blockedDomains"].as_array().map(|a| a.iter().filter_map(|v| v.as_str()).map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty()).collect()).unwrap_or_default(),
        }
    }
    fn downloads(&self) -> MiniResult<()> {
        if self.no_downloads {
            return Err(problem(ErrorCode::DeniedByRule, "org_policy", "Your organisation doesn't allow downloads."));
        }
        Ok(())
    }
    fn address(&self, uri: &http::Uri) -> MiniResult<()> {
        let host = uri.host().unwrap_or("").trim_end_matches('.').to_ascii_lowercase();
        let blocked = self.blocked.iter().any(|raw| {
            let e = raw.split('/').next().unwrap_or("");
            let e = e.strip_prefix("*.").unwrap_or(e);
            !e.is_empty() && (host == e || host.strip_suffix(e).is_some_and(|rest| rest.ends_with('.')))
        });
        if blocked {
            return Err(problem(ErrorCode::DeniedByRule, "org_policy", format!("Your organisation doesn't allow {host}.")));
        }
        if self.https_only && uri.scheme_str() != Some("https") {
            return Err(problem(ErrorCode::DeniedByRule, "org_policy", "Your organisation only allows addresses that start with https."));
        }
        Ok(())
    }
}

// ------------------------------------------------------------------ the address

/// A public web address, or why not. `local_ok` is for the tests, whose server is on this computer.
fn address(url: &str, rules: &Rules, local_ok: bool) -> MiniResult<http::Uri> {
    let bad = || problem(ErrorCode::InvalidInput, "address", "That is not a web address.");
    let uri: http::Uri = url.split('#').next().unwrap_or("").parse().map_err(|_| bad())?;
    if !matches!(uri.scheme_str(), Some("http" | "https")) {
        return Err(bad());
    }
    let auth = uri.authority().ok_or_else(bad)?;
    if auth.as_str().contains('@') {
        return Err(problem(ErrorCode::InvalidInput, "address", "Take the user name and password out of the address."));
    }
    let host = auth.host().trim_matches(|c| c == '[' || c == ']');
    let everywhere = ["*".to_string()];
    if !local_ok && (is_local_host(host) || narrow_public(check_host(&everywhere, host, None)) != crate::net::Verdict::Public) {
        return Err(problem(ErrorCode::Forbidden, "local", "That address is on your own network. Open the PDF in the Browser and download it there."));
    }
    rules.address(&uri)?;
    Ok(uri)
}

fn agent(local_ok: bool) -> &'static ureq::Agent {
    static GUARDED: OnceLock<ureq::Agent> = OnceLock::new();
    #[cfg(test)]
    static OPEN: OnceLock<ureq::Agent> = OnceLock::new();
    let config = || {
        ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_recv_response(Some(STALLED))
            .timeout_recv_body(Some(Duration::from_secs(30 * 60)))
            .user_agent("Mini/0.1")
    };
    #[cfg(test)]
    if local_ok {
        return OPEN.get_or_init(|| config().proxy(None).build().into());
    }
    let _ = local_ok;
    GUARDED.get_or_init(|| ureq::Agent::with_parts(config().build(), DefaultConnector::default(), GuardResolver::default()))
}

fn network_error(e: ureq::Error, host: &str) -> MiniError {
    if e.to_string().contains("private network address blocked") {
        return problem(ErrorCode::Forbidden, "local", "That address is on your own network. Open the PDF in the Browser and download it there.");
    }
    match e {
        ureq::Error::Timeout(_) => problem(ErrorCode::Timeout, "timeout", format!("{host} took too long to answer. Try again.")),
        ureq::Error::HostNotFound => problem(ErrorCode::UpstreamError, "offline", format!("Could not find {host}. Check the address and that you are online.")),
        _ => problem(ErrorCode::UpstreamError, "offline", format!("Could not reach {host}. Check that you are online, then try again.")),
    }
}

/// An address that stands for a sign-in page: where a site sends someone it does not know.
fn signs_in(uri: &http::Uri) -> bool {
    let host = uri.host().unwrap_or("").to_ascii_lowercase();
    let path = uri.path().to_ascii_lowercase();
    let words = host.split('.').chain(path.split(['/', '.', '_', '-']));
    words.clone().any(|w| matches!(w, "login" | "signin" | "logon" | "sso" | "idp" | "saml" | "saml2" | "shibboleth" | "auth" | "oauth" | "oauth2" | "accounts")) || path.contains("sign-in") || path.contains("sign_in") || path.contains("log-in")
}

/// Wants a sign-in, is not there, or something else a site says with its status.
fn status_error(status: u16, host: &str) -> MiniError {
    match status {
        401 | 402 | 403 | 407 | 451 => problem(ErrorCode::Forbidden, "sign_in", format!("{host} only gives this PDF to someone signed in. Open it in the Browser and download it there.")),
        404 | 410 => problem(ErrorCode::NotFound, "gone", format!("{host} has no PDF at this address.")),
        429 | 503 => problem(ErrorCode::UpstreamError, "busy", format!("{host} is busy. Try again in a minute.")),
        _ => problem(ErrorCode::UpstreamError, "refused", format!("{host} could not send this PDF (error {status}). Try again later.")),
    }
}

/// Where a redirect leads. One to another kind of address (`file:`, `data:`) comes back as it is, for [`address`] to refuse.
fn join(base: &http::Uri, to: &str) -> Option<String> {
    let kind = to.split(['/', '?', '#']).next().unwrap_or("");
    if kind.contains(':') {
        return Some(to.to_string());
    }
    crate::net::join_location(base, to)
}

// ------------------------------------------------------------------ names

fn decoded(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        out.push(hex.unwrap_or(bytes[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The file name a `Content-Disposition` header gives, if any.
fn named(disposition: &str) -> Option<String> {
    let mut plain = None;
    // Split at `;` outside quotes.
    let mut quoted = false;
    for part in disposition.split(|c| { if c == '"' { quoted = !quoted; } c == ';' && !quoted }) {
        let Some((key, value)) = part.split_once('=') else { continue };
        let value = value.trim().trim_matches('"');
        match key.trim().to_ascii_lowercase().as_str() {
            "filename*" => return value.splitn(3, '\'').nth(2).map(decoded).filter(|n| !n.is_empty()),
            "filename" if !value.is_empty() => plain = Some(value.to_string()),
            _ => {}
        }
    }
    plain
}

/// A plain file name ending in `.pdf` from whatever a site or a download calls it: no folder, nothing hidden or that turns text
/// around, nothing one of the three systems refuses. "" when nothing usable is left.
fn file_name(raw: &str) -> String {
    let leaf = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let clean: String = leaf
        .chars()
        .map(|c| if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}') { ' ' } else { c })
        .collect();
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut = clean.len().checked_sub(4).filter(|&at| clean.is_char_boundary(at) && clean[at..].eq_ignore_ascii_case(".pdf"));
    let stem = cut.map_or(clean.as_str(), |at| &clean[..at]);
    let stem: String = stem.trim_matches(['.', ' ']).chars().take(MAX_NAME).collect();
    let stem = crate::keep::cut(&stem, MAX_NAME_BYTES).trim_end_matches(['.', ' ']);
    if stem.is_empty() {
        return String::new();
    }
    let first = stem.split('.').next().unwrap_or("").to_ascii_lowercase();
    let device = matches!(first.as_str(), "con" | "prn" | "aux" | "nul") || (first.len() == 4 && (first.starts_with("com") || first.starts_with("lpt")) && first.as_bytes()[3].is_ascii_digit());
    format!("{stem}{}.pdf", if device { " file" } else { "" })
}

fn name_for(uri: &http::Uri, disposition: Option<&str>) -> String {
    let last = uri.path().trim_end_matches('/').rsplit('/').next().unwrap_or("");
    [disposition.and_then(named).unwrap_or_default(), decoded(last), uri.host().unwrap_or("").to_string()]
        .iter()
        .map(|n| file_name(n))
        .find(|n| !n.is_empty())
        .unwrap_or_else(|| "Document.pdf".into())
}

// ------------------------------------------------------------------ the folder

fn cannot_write(e: std::io::Error) -> MiniError {
    use std::io::ErrorKind as K;
    match e.kind() {
        K::PermissionDenied | K::ReadOnlyFilesystem => problem(ErrorCode::Forbidden, "read_only", "Your workspace folder can't be changed here, so the PDF was not saved."),
        K::StorageFull | K::QuotaExceeded => problem(ErrorCode::Conflict, "disk_full", "There is no room left on this computer for the PDF."),
        _ => problem(ErrorCode::Conflict, "write_failed", "The PDF could not be saved in your workspace folder."),
    }
}

/// The workspace's `PDFs` folder (an existing one in any letter case), made when missing. It must really be in the workspace.
fn pdf_folder(call: &CapCall) -> MiniResult<PathBuf> {
    let none = || problem(ErrorCode::Forbidden, "no_folder", "This workspace has no folder to save the PDF in. Choose one in Files first.");
    let root = call.env.workspace_folder(&call.context).and_then(|f| f.canonicalize().ok()).filter(|f| f.is_dir()).ok_or_else(none)?;
    let there = std::fs::read_dir(&root).map_err(cannot_write)?.flatten().find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(FOLDER));
    let dir = there.map_or_else(|| root.join(FOLDER), |e| e.path());
    if let Err(e) = std::fs::create_dir(&dir) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(cannot_write(e));
        }
    }
    let real = dir.canonicalize().map_err(cannot_write)?;
    if !real.is_dir() || !real.starts_with(&root) {
        return Err(problem(ErrorCode::Conflict, "write_failed", "PDFs in your workspace is not a folder there, so the PDF was not saved."));
    }
    Ok(dir)
}

/// A file being written: hidden, new, and gone again unless it was put in place.
struct Part {
    file: File,
    path: PathBuf,
    size: u64,
}

impl Part {
    fn new(dir: &Path) -> MiniResult<Part> {
        // Left behind when Mini was closed in the middle of one.
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = e.file_name();
            let name = name.to_string_lossy();
            let old = || e.metadata().and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|d| d.as_secs() > 86_400);
            if name.starts_with(".mini-") && name.ends_with(".part") && old() {
                let _ = std::fs::remove_file(e.path());
            }
        }
        let path = dir.join(format!(".mini-{:016x}.part", rand::random::<u64>()));
        let file = OpenOptions::new().read(true).write(true).create_new(true).open(&path).map_err(cannot_write)?;
        Ok(Part { file, path, size: 0 })
    }

    fn write(&mut self, bytes: &[u8]) -> MiniResult<()> {
        self.file.write_all(bytes).map_err(cannot_write)?;
        self.size += bytes.len() as u64;
        Ok(())
    }

    /// Give the file its name in `dir`: `(file name, whether a file with these very bytes was there already)`.
    fn put(mut self, dir: &Path, name: &str) -> MiniResult<(String, bool)> {
        self.file.flush().map_err(cannot_write)?;
        for e in std::fs::read_dir(dir).map_err(cannot_write)?.flatten() {
            let is_pdf = e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("pdf"));
            // `DirEntry::metadata` does not follow links: only a real file counts.
            if is_pdf && e.metadata().is_ok_and(|m| m.is_file() && m.len() == self.size) && self.same_as(&e.path()) {
                return Ok((e.file_name().to_string_lossy().into_owned(), true));
            }
        }
        let stem = &name[..name.len() - 4];
        for n in 1..1000 {
            let candidate = if n == 1 { name.to_string() } else { format!("{stem} {n}.pdf") };
            match self.place(&dir.join(&candidate)) {
                Ok(()) => return Ok((candidate, false)),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(cannot_write(e)),
            }
        }
        Err(problem(ErrorCode::Conflict, "write_failed", "There are too many PDFs with this name in your PDFs folder."))
    }

    /// Never replaces: a link and `create_new` both fail when the name is taken.
    fn place(&mut self, to: &Path) -> std::io::Result<()> {
        match std::fs::hard_link(&self.path, to) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err(e),
            // A disk without links (a memory stick): a copy under the same rule.
            Err(_) => {
                let mut out = OpenOptions::new().write(true).create_new(true).open(to)?;
                let copied = self.file.seek(SeekFrom::Start(0)).and_then(|_| std::io::copy(&mut self.file, &mut out));
                copied.map(|_| ()).inspect_err(|_| { let _ = std::fs::remove_file(to); })
            }
        }
    }

    fn same_as(&mut self, other: &Path) -> bool {
        let Ok(mut b) = File::open(other) else { return false };
        if self.file.seek(SeekFrom::Start(0)).is_err() {
            return false;
        }
        let (mut x, mut y) = (vec![0; 64 * 1024], vec![0; 64 * 1024]);
        loop {
            let Ok(n) = self.file.read(&mut x) else { return false };
            if n == 0 {
                return true;
            }
            if b.read_exact(&mut y[..n]).is_err() || x[..n] != y[..n] {
                return false;
            }
        }
    }
}

impl Drop for Part {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

fn starts_as_pdf(head: &[u8]) -> bool {
    head[..head.len().min(HEAD)].windows(5).any(|w| w == b"%PDF-")
}

/// Reads up to `buf.len()` bytes, fewer only at the end.
fn fill(r: &mut impl Read, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut n = 0;
    while n < buf.len() {
        match r.read(&mut buf[n..]) {
            Ok(0) => break,
            Ok(k) => n += k,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    Ok(n)
}

fn kept(dir: &Path, name: &str, size: u64, reused: bool) -> Value {
    let folder = dir.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_else(|| FOLDER.into());
    json!({ "path": format!("{folder}/{name}"), "name": name, "size": size, "reused": reused })
}

// ------------------------------------------------------------------ keep

async fn keep(call: CapCall) -> MiniResult<CapOutput> {
    let rules = Rules::of(&call.env.org_policy(&call.context));
    rules.downloads()?;
    let path = PathBuf::from(arg_str(&call.args, "path")?);
    let downloads = call.env.downloads_dir();
    let v = blocking(move || {
        let elsewhere = || problem(ErrorCode::Forbidden, "elsewhere", "That PDF is not in your Downloads folder.");
        let downloads = downloads.and_then(|d| d.canonicalize().ok()).ok_or_else(elsewhere)?;
        // The file itself, directly in the folder: a link there could lead anywhere.
        let folder = path.is_absolute().then(|| path.parent()).flatten().and_then(|p| p.canonicalize().ok());
        if folder.as_deref() != Some(downloads.as_path()) {
            return Err(elsewhere());
        }
        let gone = |_| problem(ErrorCode::NotFound, "gone", "That PDF is not in your Downloads folder any more.");
        let file = downloads.join(path.file_name().ok_or_else(elsewhere)?);
        let is = std::fs::symlink_metadata(&file).map_err(gone)?;
        if !is.is_file() {
            return Err(elsewhere());
        }
        if is.len() > MAX_PDF {
            return Err(too_large(MAX_PDF));
        }
        let mut from = File::open(&file).map_err(gone)?;
        let mut buf = vec![0; 256 * 1024];
        let mut n = fill(&mut from, &mut buf).map_err(gone)?;
        if !starts_as_pdf(&buf[..n]) {
            return Err(not_a_pdf());
        }
        let name = Some(file_name(&file.file_name().unwrap_or_default().to_string_lossy())).filter(|n| !n.is_empty()).unwrap_or_else(|| "Document.pdf".into());
        let dir = pdf_folder(&call)?;
        let mut part = Part::new(&dir)?;
        while n > 0 {
            part.write(&buf[..n])?;
            if part.size > MAX_PDF {
                return Err(too_large(MAX_PDF));
            }
            n = fill(&mut from, &mut buf).map_err(gone)?;
        }
        let size = part.size;
        let (name, reused) = part.put(&dir, &name)?;
        Ok(kept(&dir, &name, size, reused))
    })
    .await?;
    json(v)
}

// ------------------------------------------------------------------ get

async fn get(call: CapCall) -> MiniResult<CapOutput> {
    get_with(call, false, MAX_PDF).await
}

pub(crate) async fn get_with(call: CapCall, local_ok: bool, max: u64) -> MiniResult<CapOutput> {
    let rules = Rules::of(&call.env.org_policy(&call.context));
    rules.downloads()?;
    // Said before anything is asked of a site: a bad address, or nowhere to put the file.
    let uri = address(arg_str(&call.args, "url")?.trim(), &rules, local_ok)?;
    let call = std::sync::Arc::new(call);
    let dir = {
        let call = call.clone();
        blocking(move || pdf_folder(&call)).await?
    };
    let (tx, rx) = mpsc::channel::<Value>(8);
    tokio::task::spawn_blocking(move || {
        let end = match fetch(uri, &rules, &dir, local_ok, max, &tx) {
            Ok(Some(mut v)) => { v["type"] = json!("done"); v }
            // Nobody is listening any more: they stopped it.
            Ok(None) => return,
            Err(e) => json!({ "type": "error", "error": e }),
        };
        let _ = tx.blocking_send(end);
    });
    let stream = futures_util::stream::unfold(Some(rx), |rx| async move {
        let mut rx = rx?;
        match tokio::time::timeout(STALLED + Duration::from_secs(5), rx.recv()).await {
            Ok(Some(v)) => {
                let more = v["type"] == "progress";
                Some((v, more.then_some(rx)))
            }
            Ok(None) => None,
            Err(_) => Some((json!({ "type": "error", "error": problem(ErrorCode::Timeout, "timeout", "The site stopped sending the PDF. Try again.") }), None)),
        }
    });
    Ok(CapOutput::Stream(Box::pin(stream)))
}

/// `None` when the person stopped it.
fn fetch(mut uri: http::Uri, rules: &Rules, dir: &Path, local_ok: bool, max: u64, tx: &mpsc::Sender<Value>) -> MiniResult<Option<Value>> {
    let mut hops = 0;
    let host_of = |u: &http::Uri| u.host().unwrap_or("The site").to_string();
    let mut resp = loop {
        let req = http::Request::builder().uri(uri.clone()).header("accept", "application/pdf,*/*;q=0.5").header("accept-encoding", "identity").body(())
            .map_err(|_| problem(ErrorCode::InvalidInput, "address", "That is not a web address."))?;
        let resp = agent(local_ok).run(req).map_err(|e| network_error(e, &host_of(&uri)))?;
        if tx.is_closed() {
            return Ok(None);
        }
        let to = resp.headers().get("location").and_then(|v| v.to_str().ok()).and_then(|l| join(&uri, l));
        match (resp.status().as_u16(), to) {
            (301 | 302 | 303 | 307 | 308, Some(to)) if hops < MAX_REDIRECTS => {
                hops += 1;
                uri = address(&to, rules, local_ok)?;
            }
            _ => break resp,
        }
    };
    let (status, host) = (resp.status().as_u16(), host_of(&uri));
    if signs_in(&uri) && hops > 0 && !matches!(status, 404 | 410 | 429 | 500..) {
        return Err(status_error(401, &host));
    }
    if !(200..300).contains(&status) {
        return Err(status_error(status, &host));
    }
    let header = |k: &str| resp.headers().get(k).map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned());
    let total = header("content-length").and_then(|v| v.parse::<u64>().ok()).filter(|_| header("content-encoding").is_none());
    let name = name_for(&uri, header("content-disposition").as_deref());
    if total.is_some_and(|t| t > max) {
        return Err(too_large(max));
    }
    let mut body = resp.body_mut().as_reader();
    let lost = |_| problem(ErrorCode::UpstreamError, "offline", format!("The connection to {host} was lost before the PDF was whole. Try again."));
    let mut buf = vec![0; 64 * 1024];
    // Enough of it to tell, before anything is written.
    let mut n = fill(&mut body, &mut buf[..HEAD]).map_err(lost)?;
    if !starts_as_pdf(&buf[..n]) {
        return Err(not_a_pdf());
    }
    let mut part = Part::new(dir)?;
    let mut told: Option<Instant> = None;
    while n > 0 {
        part.write(&buf[..n])?;
        if part.size > max {
            return Err(too_large(max));
        }
        if told.is_none_or(|t| t.elapsed() >= Duration::from_millis(120)) {
            told = Some(Instant::now());
            let mut v = json!({ "type": "progress", "received": part.size });
            if let Some(t) = total { v["total"] = json!(t); }
            // Full: the reader is behind, and the next one says more anyway. Closed: stopped.
            if let Err(mpsc::error::TrySendError::Closed(_)) = tx.try_send(v) {
                return Ok(None);
            }
        }
        n = body.read(&mut buf).map_err(lost)?;
    }
    if total.is_some_and(|t| part.size < t) {
        return Err(lost(std::io::Error::from(std::io::ErrorKind::UnexpectedEof)));
    }
    if tx.is_closed() {
        return Ok(None);
    }
    let size = part.size;
    let (name, reused) = part.put(dir, &name)?;
    let mut v = kept(dir, &name, size, reused);
    v["url"] = json!(uri.to_string());
    Ok(Some(v))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{ctx, FakeEnv};
    use futures_util::StreamExt;
    use std::net::TcpListener;
    use std::sync::Arc;

    fn call(env: &Arc<FakeEnv>, op: &str, args: Value) -> CapCall {
        CapCall { actor: Actor::App { app_id: "dev.mini.reader".into() }, app_id: Some("dev.mini.reader".into()), context: ctx("personal"), op: op.into(), args, constraints: json!({}), env: env.clone() }
    }
    fn workspace() -> (tempfile::TempDir, Arc<FakeEnv>) {
        let tmp = tempfile::tempdir().unwrap();
        let (ws, dl) = (tmp.path().join("ws"), tmp.path().join("Downloads"));
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::create_dir_all(&dl).unwrap();
        let env = FakeEnv::new(tmp.path().to_path_buf(), Some(ws));
        *env.downloads.lock().unwrap() = Some(dl);
        (tmp, env)
    }
    fn reason(e: &MiniError) -> String {
        e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or("").to_string()
    }
    async fn kept_json(env: &Arc<FakeEnv>, path: &Path) -> MiniResult<Value> {
        match WebPdfCap.call(call(env, "keep", json!({ "path": path }))).await? { CapOutput::Json(v) => Ok(v), _ => panic!("a stream") }
    }
    fn files(tmp: &Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(tmp.join("ws/PDFs")).map(|d| d.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
        v.sort();
        v
    }

    /// Answers each path with a raw response, one connection at a time.
    fn serve(routes: Vec<(&'static str, Vec<u8>)>) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            for s in l.incoming() {
                let Ok(mut s) = s else { continue };
                let mut b = [0; 4096];
                let n = s.read(&mut b).unwrap_or(0);
                let line = String::from_utf8_lossy(&b[..n]).into_owned();
                let path = line.split(' ').nth(1).unwrap_or("").to_string();
                let out = routes.iter().find(|(p, _)| *p == path).map(|(_, r)| r.clone()).unwrap_or_else(|| b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_vec());
                let _ = s.write_all(&out);
            }
        });
        at
    }
    fn ok(headers: &str, body: &[u8]) -> Vec<u8> {
        let mut v = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n{headers}\r\n", body.len()).into_bytes();
        v.extend_from_slice(body);
        v
    }
    async fn got(env: &Arc<FakeEnv>, url: String, max: u64) -> Vec<Value> {
        match get_with(call(env, "get", json!({ "url": url })), true, max).await.unwrap() { CapOutput::Stream(s) => s.collect().await, _ => panic!("not a stream") }
    }
    fn failure(all: &[Value]) -> &str {
        let last = all.last().unwrap();
        assert_eq!(last["type"], "error", "{last}");
        last["error"]["detail"]["reason"].as_str().unwrap()
    }

    #[tokio::test]
    async fn a_pdf_in_downloads_is_kept_once_and_never_over_another() {
        let (tmp, env) = workspace();
        let dl = tmp.path().join("Downloads");
        std::fs::write(dl.join("Report.pdf"), b"%PDF-1.7 one").unwrap();
        let v = kept_json(&env, &dl.join("Report.pdf")).await.unwrap();
        assert_eq!((v["path"].as_str(), v["reused"].as_bool()), (Some("PDFs/Report.pdf"), Some(false)));
        // The same bytes under another name are the same file.
        std::fs::write(dl.join("Report (1).pdf"), b"%PDF-1.7 one").unwrap();
        let v = kept_json(&env, &dl.join("Report (1).pdf")).await.unwrap();
        assert_eq!((v["path"].as_str(), v["reused"].as_bool()), (Some("PDFs/Report.pdf"), Some(true)));
        // Another file of that name gets a number; the first keeps its bytes.
        std::fs::write(dl.join("Report.pdf"), b"%PDF-1.7 two").unwrap();
        assert_eq!(kept_json(&env, &dl.join("Report.pdf")).await.unwrap()["path"], "PDFs/Report 2.pdf");
        assert_eq!(files(tmp.path()), ["Report 2.pdf", "Report.pdf"]);
        assert_eq!(std::fs::read(tmp.path().join("ws/PDFs/Report.pdf")).unwrap(), b"%PDF-1.7 one");
    }

    #[tokio::test]
    async fn only_a_real_pdf_directly_in_downloads_is_kept() {
        let (tmp, env) = workspace();
        let dl = tmp.path().join("Downloads");
        std::fs::write(tmp.path().join("secret.pdf"), b"%PDF-1.7 s").unwrap();
        std::fs::create_dir(dl.join("sub")).unwrap();
        std::fs::write(dl.join("sub/a.pdf"), b"%PDF-1.7 a").unwrap();
        std::fs::write(dl.join("page.pdf"), b"<html>").unwrap();
        for (path, why) in [(tmp.path().join("secret.pdf"), "elsewhere"), (dl.join("../secret.pdf"), "elsewhere"), (dl.join("sub/a.pdf"), "elsewhere"), (PathBuf::from("a.pdf"), "elsewhere"), (dl.join("no.pdf"), "gone"), (dl.join("page.pdf"), "not_pdf")] {
            assert_eq!(reason(&kept_json(&env, &path).await.unwrap_err()), why, "{path:?}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(tmp.path().join("secret.pdf"), dl.join("link.pdf")).unwrap();
            assert_eq!(reason(&kept_json(&env, &dl.join("link.pdf")).await.unwrap_err()), "elsewhere");
            // Nor is anything written through a `PDFs` that leads out of the workspace.
            std::os::unix::fs::symlink(&dl, tmp.path().join("ws/PDFs")).unwrap();
            std::fs::write(dl.join("ok.pdf"), b"%PDF-1.7 k").unwrap();
            assert_eq!(reason(&kept_json(&env, &dl.join("ok.pdf")).await.unwrap_err()), "write_failed");
        }
    }

    #[tokio::test]
    async fn an_agent_a_folderless_workspace_and_the_organisation_are_refused() {
        let (tmp, env) = workspace();
        let file = tmp.path().join("Downloads/a.pdf");
        std::fs::write(&file, b"%PDF-1.7").unwrap();
        let agent = CapCall { actor: serde_json::from_value(json!({ "kind": "agent", "appId": "dev.mini.agent", "runId": "r1" })).unwrap(), ..call(&env, "get", json!({ "url": "https://example.com/a.pdf" })) };
        assert_eq!(reason(&WebPdfCap.call(agent).await.err().unwrap()), "agent");
        env.kv_set("test:org", "policy", &json!({ "browser": { "blockedDomains": ["bad.example"], "httpsOnly": true } })).unwrap();
        for url in ["https://www.bad.example/a.pdf", "http://fine.example/a.pdf"] {
            assert_eq!(reason(&WebPdfCap.call(call(&env, "get", json!({ "url": url }))).await.err().unwrap()), "org_policy", "{url}");
        }
        env.kv_set("test:org", "policy", &json!({ "browser": { "downloads": "block" } })).unwrap();
        assert_eq!(reason(&kept_json(&env, &file).await.unwrap_err()), "org_policy");
        env.kv_set("test:org", "policy", &json!({})).unwrap();
        *env.workspace.lock().unwrap() = None;
        assert_eq!(reason(&kept_json(&env, &file).await.unwrap_err()), "no_folder");
    }

    #[tokio::test]
    async fn only_public_web_addresses_are_asked() {
        let (_tmp, env) = workspace();
        for (url, why) in [
            ("file:///etc/passwd", "address"), ("ftp://a.example/x.pdf", "address"), ("notes.pdf", "address"), ("https://me:pw@a.example/x.pdf", "address"),
            ("http://127.0.0.1/x.pdf", "local"), ("http://localhost:8080/x.pdf", "local"), ("http://192.168.1.4/x.pdf", "local"), ("http://169.254.169.254/latest", "local"), ("http://[::1]/x.pdf", "local"), ("http://nas.local/x.pdf", "local"),
        ] {
            assert_eq!(reason(&WebPdfCap.call(call(&env, "get", json!({ "url": url }))).await.err().unwrap()), why, "{url}");
        }
    }

    #[tokio::test]
    async fn a_pdf_from_the_web_lands_in_pdfs_with_its_name() {
        let (tmp, env) = workspace();
        let mut big = b"%PDF-1.7\n".to_vec();
        big.resize(300_000, b'x');
        let at = serve(vec![
            ("/get", b"HTTP/1.1 302 Found\r\nlocation: /pdf/2301.00001\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_vec()),
            ("/pdf/2301.00001", ok("content-type: application/pdf\r\n", &big)),
            ("/x", ok("content-disposition: attachment; filename=\"a;b.pdf\"; filename*=UTF-8''Jahres%20bericht%2F..%2F2026.pdf\r\n", b"%PDF-1.4 other")),
        ]);
        let all = got(&env, format!("{at}/get#page=2"), MAX_PDF).await;
        assert_eq!(all[0]["type"], "progress");
        assert_eq!(all[0]["total"], 300_000);
        let done = all.last().unwrap();
        assert_eq!((done["type"].as_str(), done["path"].as_str(), done["reused"].as_bool()), (Some("done"), Some("PDFs/2301.00001.pdf"), Some(false)));
        assert_eq!(done["url"], format!("{at}/pdf/2301.00001"));
        assert_eq!(std::fs::read(tmp.path().join("ws/PDFs/2301.00001.pdf")).unwrap(), big);
        assert_eq!(got(&env, format!("{at}/get"), MAX_PDF).await.last().unwrap()["reused"], true);
        assert_eq!(got(&env, format!("{at}/x"), MAX_PDF).await.last().unwrap()["path"], "PDFs/2026.pdf");
        assert_eq!(files(tmp.path()), ["2026.pdf", "2301.00001.pdf"]);
    }

    #[tokio::test]
    async fn what_is_not_whole_or_not_a_pdf_leaves_nothing_behind() {
        let (tmp, env) = workspace();
        let at = serve(vec![
            ("/page", ok("content-type: text/html\r\n", b"<!doctype html><p>%PDF")),
            ("/private", b"HTTP/1.1 302 Found\r\nlocation: /login?next=x\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_vec()),
            ("/login?next=x", ok("content-type: text/html\r\n", b"<form>")),
            ("/403", b"HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_vec()),
            ("/cut", b"HTTP/1.1 200 OK\r\ncontent-length: 3900\r\nconnection: close\r\n\r\n%PDF-1.7 and then nothing".to_vec()),
            ("/out", b"HTTP/1.1 302 Found\r\nlocation: file:///etc/passwd\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_vec()),
            ("/big", ok("", &[b"%PDF-1.7".to_vec(), vec![b'x'; 5000]].concat())),
            ("/endless", [b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n%PDF-1.7".to_vec(), vec![b'x'; 5000]].concat()),
        ]);
        for (path, why) in [("/page", "not_pdf"), ("/private", "sign_in"), ("/403", "sign_in"), ("/cut", "offline"), ("/none", "gone"), ("/out", "address"), ("/big", "too_large"), ("/endless", "too_large")] {
            let all = got(&env, format!("{at}{path}"), 4000).await;
            assert_eq!(failure(&all), why, "{path}");
        }
        assert_eq!(files(tmp.path()), Vec::<String>::new());
    }

    #[tokio::test]
    async fn stopping_it_keeps_nothing() {
        let (tmp, env) = workspace();
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}/a.pdf", l.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut b = [0; 2048];
            let _ = s.read(&mut b);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n%PDF-1.7");
            for _ in 0..400 {
                if s.write_all(&[b'x'; 4096]).is_err() { return; }
                std::thread::sleep(Duration::from_millis(5));
            }
        });
        let CapOutput::Stream(mut s) = get_with(call(&env, "get", json!({ "url": at })), true, MAX_PDF).await.unwrap() else { panic!() };
        assert_eq!(s.next().await.unwrap()["type"], "progress");
        drop(s);
        for _ in 0..100 {
            if files(tmp.path()).is_empty() { break; }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(files(tmp.path()), Vec::<String>::new());
    }

    #[test]
    fn names_are_plain() {
        for (raw, name) in [
            ("report.PDF", "report.pdf"), ("../../etc/a.pdf", "a.pdf"), ("C:\\x\\b.pdf", "b.pdf"), (".hidden.pdf", "hidden.pdf"), ("a\u{202e}fdp.exe", "a fdp.exe.pdf"),
            ("con.pdf", "con file.pdf"), ("a?b*c", "a b c.pdf"), ("...", ""), ("Übersicht.pdf", "Übersicht.pdf"),
        ] {
            assert_eq!(file_name(raw), name, "{raw}");
        }
        assert_eq!(file_name(&"é".repeat(400)).chars().count(), MAX_NAME + 4);
        // Three bytes a letter: 120 of them are more than a Linux disk takes.
        assert_eq!(file_name(&format!("{}.pdf", "न".repeat(400))), format!("{}.pdf", "न".repeat(80)));
        let u = |s: &str| s.parse::<http::Uri>().unwrap();
        assert_eq!(name_for(&u("https://a.example/"), None), "a.example.pdf");
        assert_eq!(name_for(&u("https://a.example/My%20paper.pdf?x=1"), None), "My paper.pdf");
    }
}
