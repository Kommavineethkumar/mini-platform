//! On-disk caches of one environment's immutable files: its shell build and its apps' versions.
//!
//! The loopback endpoint serves these to the window without a token ([`LocalFiles`]); a miss is
//! fetched over the link, written and served. Nothing is served before the server's first hello,
//! so a cache never makes an environment usable offline.
//!
//! Under `<profile>/remote/<env id>/`, so nothing is shared between environments:
//! - `shell/<server build>/<path>`: the server's shell files, when its build is not this Mini's
//!   (an equal build is served from the embedded shell and opens no stream).
//! - `apps/<id>/<version>/<sha256>/<path>`: an app version's files, under its package hash, so a
//!   reinstalled version with other content is never served from the old one's files.
//!
//! Each file has a sidecar `.<name>.headers` beside it: the headers the server sent with that file
//! (JSON pairs), renamed into place before the file, so a file never exists without its own
//! headers. No window path names a sidecar: no segment may start with `.`. Each entry (a build's
//! or an app version's directory) has an empty sibling `<entry>.used` whose mtime is when the
//! entry was last used, which [`Cache::prune`] reads.
//!
//! Only a complete `200` is written: its length matches its `Content-Length`, and never one the
//! server marks `no-store` or `no-cache` (index.html, the shell's routes, a dev app's files):
//! those are fetched every time. A file over 32 MiB is not this cache's: it answers `None` and
//! the endpoint forwards the request. The server's API, MCP and relay paths are never answered.
//! Paths are checked segment by segment before they name a file, since the endpoint does not
//! normalise them.

use super::{LinkClient, LinkState, LocalFiles};
use crate::{
    assets,
    relay::link::{LinkStream, ReqHead},
};
use axum::{
    body::{Body, Bytes},
    http::{HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use futures_util::future::BoxFuture;
use std::{
    collections::HashMap,
    ffi::OsString,
    fs, io,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{watch, OnceCell};

/// Past this many bytes in one environment's cache, `prune` drops its least recently used entries.
const CACHE_MAX: u64 = 512 * 1024 * 1024;
/// A file over this many bytes is not cached, nor buffered: the endpoint forwards its request.
const FILE_MAX: usize = 32 * 1024 * 1024;
/// App records remembered per connection; when full, all are dropped and fetching starts again.
const RECORDS_MAX: usize = 256;
/// An app entry not read for this long is dropped.
const APP_UNUSED: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// Shell builds kept per environment: the most recently used ones.
const SHELL_BUILDS_KEPT: usize = 2;
/// An entry's last use is recorded at most this often, so serving files is not a write per file.
const TOUCH_EVERY: Duration = Duration::from_secs(60 * 60);
/// The extension of a file's sidecar headers file (whose name also starts with `.`).
const SIDECAR_EXTENSION: &str = ".headers";
/// The extension of an entry's sibling last-use marker.
const MARKER_EXTENSION: &str = ".used";
/// First path segments (in any case) that are the server's API, MCP and relay: never files.
const API_SEGMENTS: [&str; 3] = ["api", "mcp", "_relay"];
/// The response headers kept with a file. `Content-Type` is derived from each file's name, as the
/// server derives it.
const KEPT_HEADERS: [&str; 4] = [
    "cache-control",
    "content-security-policy",
    "access-control-allow-origin",
    "x-content-type-options",
];
const LINK_FAILED: &str = "The link to the environment failed.";

/// One (app id, version)'s package hash for this connection, fetched once: `None` where the
/// server's record names another version.
type PackageRecord = Arc<OnceCell<Option<String>>>;

/// [`LocalFiles`] for one environment: its shell build and app files, cached under the profile.
pub struct Cache {
    /// `<profile>/remote/<env id>`; `None` for an id that is no path segment: the cache then
    /// answers nothing and writes nothing.
    dir: Option<PathBuf>,
    link: LinkClient,
    records: Mutex<Records>,
    /// When this cache last recorded an entry's use.
    touched: Mutex<HashMap<PathBuf, Instant>>,
    /// [`FILE_MAX`]; tests lower it.
    file_max: usize,
    /// Notified once a fetch has its response head, so a test can act at that point.
    #[cfg(test)]
    head_received: tokio::sync::Notify,
    /// The background writes started so far, so a test can wait until a file is on disk.
    #[cfg(test)]
    writes: Mutex<Vec<tokio::task::JoinHandle<()>>>,
}

/// The app records of the current connection.
struct Records {
    /// Changes with every link state change: a new connection fetches the records again.
    connection: watch::Receiver<LinkState>,
    /// Counts connection changes, so a fetch can tell its record is from an earlier connection.
    generation: u64,
    /// Per (app id, version), its package hash (nothing is written for an app whose record names
    /// another version, or that the server does not have). At most [`RECORDS_MAX`].
    hashes: HashMap<(String, String), PackageRecord>,
}

impl Cache {
    /// The cache of environment `env_id`, reached over `link`. Prunes the cache before returning.
    pub fn new(profile: &Path, env_id: &str, link: LinkClient) -> Cache {
        let cache = Cache {
            dir: segment(env_id).then(|| profile.join("remote").join(env_id)),
            records: Mutex::new(Records {
                connection: link.state(),
                generation: 0,
                hashes: HashMap::new(),
            }),
            link,
            touched: Mutex::default(),
            file_max: FILE_MAX,
            #[cfg(test)]
            head_received: tokio::sync::Notify::new(),
            #[cfg(test)]
            writes: Mutex::default(),
        };
        cache.prune();
        cache
    }

    /// Drops shell builds other than this environment's two most recently used, app entries not
    /// read for 30 days, then the least recently used entries until this environment's cache is
    /// under 512 MiB. An entry it cannot read or remove is logged and passed over.
    pub fn prune(&self) {
        if let Some(dir) = &self.dir {
            prune(dir, SystemTime::now(), CACHE_MAX);
        }
    }

    async fn shell_file(&self, dir: &Path, path: &str, build: &str) -> Option<Response> {
        if build == assets::shell_build_id() {
            return assets::embedded(path);
        }
        let rel = path.strip_prefix('/')?;
        if rel.is_empty() {
            // index.html.
            return self.serve(path, rel, None, || false).await;
        }
        if !safe(rel) {
            return None;
        }
        let index = rel.rsplit('/').next() == Some("index.html");
        let entry = (!index && is_sha256(build)).then(|| dir.join("shell").join(build));
        // A reconnect to an upgraded server during the fetch makes the response another build's.
        let current = || {
            self.link
                .server()
                .is_some_and(|server| server.shell_build == build)
        };
        self.serve(path, rel, entry, current).await
    }

    /// `/apps/{id}/{selector}/{rest}`, `rest` being what follows `/apps/`. The selector is the version or
    /// `version~sha256` (`assets::app_asset_selector`); a digest that is not the record's package names no file here.
    async fn app_file(&self, dir: &Path, path: &str, rest: &str) -> Option<Response> {
        let mut parts = rest.splitn(3, '/');
        let (id, selector, file) = (parts.next()?, parts.next()?, parts.next()?);
        let (version, digest) = selector.split_once('~').map_or((selector, None), |(version, digest)| (version, Some(digest)));
        if !segment(id) || !segment(version) || !safe(file) {
            return None;
        }
        let (sha256, generation) = self.package_hash(id, version).await;
        let sha256 = sha256.filter(|sha256| digest.is_none_or(|digest| digest == sha256));
        let entry = sha256.map(|sha256| dir.join("apps").join(id).join(version).join(sha256));
        // A new connection since the record was fetched may have another package behind it.
        let current = || self.records().generation == generation;
        self.serve(path, file, entry, current).await
    }

    /// The file `rel` of `entry` if it is there, else `path` fetched over the link (and written
    /// to `entry` if it may be and `current` still says `entry` is what the response belongs to).
    /// `rel` has been checked with [`safe`]; no `entry`, no disk. `None` for a body over the cap.
    async fn serve(
        &self,
        path: &str,
        rel: &str,
        entry: Option<PathBuf>,
        current: impl Fn() -> bool,
    ) -> Option<Response> {
        if let Some(entry) = &entry {
            if let Some(response) = self.read(entry, rel).await {
                return Some(response);
            }
        }
        let fetched = self.fetch(path).await?;
        let body = match fetched.body {
            Ok(body) => body,
            Err(BodyError::TooLarge) => return None,
            Err(BodyError::Failed) => {
                return Some((StatusCode::BAD_GATEWAY, LINK_FAILED).into_response())
            }
        };
        let entry = entry.filter(|_| fetched.status == 200 && storable(&fetched.headers));
        if let Some(entry) = entry.filter(|_| current()) {
            let headers = kept(&fetched.headers);
            let (rel, body, path_owned) = (rel.to_owned(), body.clone(), path.to_owned());
            // The answer does not wait for the disk: a request that arrives before the write lands
            // fetches the file again, and `write` replaces it whole.
            let write = tokio::task::spawn_blocking(move || {
                if let Err(error) = write(&entry, &rel, &headers, &body) {
                    tracing::warn!(%error, path = %path_owned, "could not cache a remote environment's file");
                }
            });
            #[cfg(test)]
            lock(&self.writes).push(write);
            #[cfg(not(test))]
            drop(write);
        }
        Some(response(fetched.status, &fetched.headers, body))
    }

    /// The file `rel` of `entry` with its own headers. A miss if either is missing or unreadable;
    /// a file over the cap is a miss and is removed.
    async fn read(&self, entry: &Path, rel: &str) -> Option<Response> {
        let file = entry.join(rel);
        let size = tokio::fs::metadata(&file).await.ok()?.len();
        if size > self.file_max as u64 {
            // The file first: a file never exists without its headers.
            let _ = tokio::fs::remove_file(&file).await;
            let _ = tokio::fs::remove_file(sidecar(&file)).await;
            return None;
        }
        let headers = tokio::fs::read(sidecar(&file)).await.ok()?;
        let mut headers: Vec<(String, String)> = serde_json::from_slice(&headers).ok()?;
        let body = tokio::fs::read(&file).await.ok()?;
        self.touch(marker(entry));
        headers.push(("content-type".into(), assets::mime(rel)));
        Some(response(200, &headers, body.into()))
    }

    /// Records that the entry of `marker` was used, at most every [`TOUCH_EVERY`].
    fn touch(&self, marker: PathBuf) {
        let now = Instant::now();
        let mut touched = lock(&self.touched);
        if touched
            .get(&marker)
            .is_some_and(|last| now.duration_since(*last) < TOUCH_EVERY)
        {
            return;
        }
        touched.insert(marker.clone(), now);
        tokio::task::spawn_blocking(move || {
            let _ = touch(&marker);
        });
    }

    /// This connection's app records: dropped, and their generation counted, once the connection
    /// has changed since they were last looked at.
    fn records(&self) -> MutexGuard<'_, Records> {
        let mut records = lock(&self.records);
        if records.connection.has_changed().unwrap_or(false) {
            records.connection.mark_unchanged();
            records.generation += 1;
            records.hashes.clear();
        }
        records
    }

    /// The package hash of app `id` at `version`, as this connection's record of it says, with
    /// the generation of the records it was looked up in. The field is `sha256` in
    /// `GET /api/v1/apps/{id}` (`apps::app_json`, `InstalledApp::sha256`).
    async fn package_hash(&self, id: &str, version: &str) -> (Option<String>, u64) {
        let (record, generation) = {
            let mut records = self.records();
            let key = (id.to_owned(), version.to_owned());
            if records.hashes.len() >= RECORDS_MAX && !records.hashes.contains_key(&key) {
                records.hashes.clear();
            }
            let record = records.hashes.entry(key).or_default().clone();
            (record, records.generation)
        };
        let sha256 = record
            .get_or_try_init(|| self.fetch_package_hash(id, version))
            .await
            .ok()
            .cloned()
            .flatten();
        (sha256, generation)
    }

    /// `Err` where the answer says nothing about the app (the link failed, the server erred), so
    /// it is asked again next time.
    async fn fetch_package_hash(&self, id: &str, version: &str) -> Result<Option<String>, ()> {
        let fetched = self.fetch(&format!("/api/v1/apps/{id}")).await.ok_or(())?;
        let body = fetched.body.map_err(|_| ())?;
        match fetched.status {
            200 => {}
            404 => return Ok(None),
            _ => return Err(()),
        }
        let record: serde_json::Value = serde_json::from_slice(&body).map_err(|_| ())?;
        let hash = record["sha256"].as_str().filter(|hash| is_sha256(hash));
        Ok(hash
            .filter(|_| record["version"].as_str() == Some(version))
            .map(str::to_owned))
    }

    /// `GET path` over the link with the session's token; `None` if no response came. A body
    /// declared or found to be over the cap is not read on: the stream is dropped, which resets it.
    async fn fetch(&self, path: &str) -> Option<Fetched> {
        let token = self.link.session_token()?;
        let mut stream = self
            .link
            .open(ReqHead {
                method: "GET".into(),
                path: path.into(),
                headers: vec![("authorization".into(), format!("Bearer {token}"))],
                ws: false,
            })
            .await
            .ok()?;
        stream.end();
        let head = stream.response().await.ok()?;
        #[cfg(test)]
        self.head_received.notify_one();
        let body = match declared_length(&head.headers) {
            Err(()) => Err(BodyError::Failed),
            Ok(Some(length)) if length > self.file_max as u64 => Err(BodyError::TooLarge),
            Ok(declared) => {
                body(&mut stream, self.file_max)
                    .await
                    .and_then(|body| match declared {
                        Some(length) if length != body.len() as u64 => Err(BodyError::Failed),
                        _ => Ok(body),
                    })
            }
        };
        Some(Fetched {
            status: head.status,
            headers: head.headers,
            body,
        })
    }
}

impl LocalFiles for Cache {
    fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Option<Response>> {
        Box::pin(async move {
            // Before the link or the disk: these carry a token and go to the server.
            if api_path(path) {
                return None;
            }
            let dir = self.dir.as_deref()?;
            let server = self.link.server()?;
            match path.strip_prefix("/apps/") {
                Some(rest) => self.app_file(dir, path, rest).await,
                None => self.shell_file(dir, path, &server.shell_build).await,
            }
        })
    }
}

/// A response that came over the link.
struct Fetched {
    status: u16,
    headers: Vec<(String, String)>,
    body: Result<Bytes, BodyError>,
}

enum BodyError {
    /// The stream failed before it ended, or the body's length is not the declared one.
    Failed,
    /// The body is, or is declared, over the cap.
    TooLarge,
}

/// The body length the `Content-Length` headers declare. `Err` if one is not a number or they
/// disagree.
fn declared_length(headers: &[(String, String)]) -> Result<Option<u64>, ()> {
    let mut declared = None;
    for (_, value) in headers
        .iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("content-length"))
    {
        let value = value.trim();
        if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
            return Err(());
        }
        let length: u64 = value.parse().map_err(|_| ())?;
        if declared.is_some_and(|declared| declared != length) {
            return Err(());
        }
        declared = Some(length);
    }
    Ok(declared)
}

/// The rest of `stream`'s body, given up on as soon as it would pass `max` bytes.
async fn body(stream: &mut LinkStream, max: usize) -> Result<Bytes, BodyError> {
    let mut body = Vec::new();
    while let Some(chunk) = stream.recv().await {
        let chunk = chunk.map_err(|_| BodyError::Failed)?;
        if body.len() + chunk.len() > max {
            return Err(BodyError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body.into())
}

fn response(status: u16, headers: &[(String, String)], body: Bytes) -> Response {
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
    for (name, value) in headers {
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_bytes(name.as_bytes()),
            HeaderValue::from_str(value),
        ) {
            response.headers_mut().append(name, value);
        }
    }
    response
}

/// Whether the server lets a response be kept: no `no-store` or `no-cache` directive.
fn storable(headers: &[(String, String)]) -> bool {
    !headers
        .iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("cache-control"))
        .flat_map(|(_, value)| value.split(','))
        .map(|directive| directive.split('=').next().unwrap_or("").trim())
        .any(|directive| {
            directive.eq_ignore_ascii_case("no-store") || directive.eq_ignore_ascii_case("no-cache")
        })
}

fn kept(headers: &[(String, String)]) -> Vec<(String, String)> {
    headers
        .iter()
        .filter(|(name, _)| {
            KEPT_HEADERS
                .iter()
                .any(|kept| kept.eq_ignore_ascii_case(name))
        })
        .map(|(name, value)| (name.to_ascii_lowercase(), value.clone()))
        .collect()
}

/// Whether `s` may name one directory or file of the cache: not empty, not hidden (so not `.` or
/// `..`) and nothing that could mean another path to the server or the file system (`%`, `\`, `:`).
fn segment(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('.')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.~@+,=".contains(&b))
}

/// Whether `rel` may name a file under an entry: every segment of it is a [`segment`].
fn safe(rel: &str) -> bool {
    rel.split('/').all(segment)
}

fn is_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Whether `path` is the server's API, MCP or relay, by its first segment in any case.
fn api_path(path: &str) -> bool {
    let first = path.trim_start_matches('/').split('/').next().unwrap_or("");
    API_SEGMENTS
        .iter()
        .any(|api| api.eq_ignore_ascii_case(first))
}

/// The headers file of `file`: `.<name>.headers` beside it, a name no [`segment`] accepts.
fn sidecar(file: &Path) -> PathBuf {
    let mut name = OsString::from(".");
    name.push(file.file_name().unwrap_or_default());
    name.push(SIDECAR_EXTENSION);
    file.with_file_name(name)
}

/// The last-use marker of `entry`: `<entry>.used` beside it.
fn marker(entry: &Path) -> PathBuf {
    let mut name = OsString::from(entry.as_os_str());
    name.push(MARKER_EXTENSION);
    name.into()
}

/// Sets `marker`'s mtime to now, creating it if it is missing.
fn touch(marker: &Path) -> io::Result<()> {
    fs::File::options()
        .append(true)
        .create(true)
        .open(marker)?
        .set_modified(SystemTime::now())
}

/// Marks `entry` used, then writes `headers` as `entry/rel`'s sidecar and `body` as `entry/rel`,
/// each to a temporary file renamed into place: a reader sees a whole file or none, and never a
/// file without its headers.
fn write(entry: &Path, rel: &str, headers: &[(String, String)], body: &[u8]) -> io::Result<()> {
    let file = entry.join(rel);
    fs::create_dir_all(file.parent().unwrap_or(entry))?;
    touch(&marker(entry))?;
    replace(&sidecar(&file), &serde_json::to_vec(headers)?)?;
    replace(&file, body)
}

fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = path.parent().unwrap_or(Path::new("."));
    let mut temporary = tempfile::NamedTempFile::new_in(dir)?;
    temporary.write_all(bytes)?;
    temporary.persist(path).map_err(|error| error.error)?;
    Ok(())
}

/// A shell build's or an app version's directory, as `prune` weighs it.
struct Entry {
    dir: PathBuf,
    used: SystemTime,
    size: u64,
}

impl Entry {
    fn at(dir: PathBuf) -> Entry {
        // No marker (unreadable, or lost): used long ago, so pruned first.
        let used = fs::metadata(marker(&dir))
            .and_then(|metadata| metadata.modified())
            .unwrap_or(UNIX_EPOCH);
        let size = size(&dir);
        Entry { dir, used, size }
    }

    /// Removes the entry, then its marker; logs and returns `false` if it could not.
    fn remove(&self) -> bool {
        let removed = match fs::remove_dir_all(&self.dir) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => match fs::remove_file(marker(&self.dir)) {
                Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
                _ => Ok(()),
            },
        };
        if let Err(error) = &removed {
            tracing::warn!(%error, dir = %self.dir.display(), "could not prune a cached entry");
        }
        removed.is_ok()
    }
}

/// [`Cache::prune`] of one environment's cache at `dir`, as of `now`, keeping it under `max`
/// bytes. Never stops early: what it cannot read or remove is logged and passed over.
fn prune(dir: &Path, now: SystemTime, max: u64) {
    let mut entries: Vec<Entry> = dirs(&dir.join("shell"))
        .into_iter()
        .map(Entry::at)
        .collect();
    entries.sort_by_key(|build| std::cmp::Reverse(build.used));
    for build in entries.split_off(entries.len().min(SHELL_BUILDS_KEPT)) {
        build.remove();
    }
    let apps = dir.join("apps");
    for id in dirs(&apps) {
        for version in dirs(&id) {
            for entry in dirs(&version).into_iter().map(Entry::at) {
                if now.duration_since(entry.used).unwrap_or_default() > APP_UNUSED {
                    entry.remove();
                } else {
                    entries.push(entry);
                }
            }
            remove_if_empty(&version);
        }
        remove_if_empty(&id);
    }
    let mut size: u64 = entries.iter().map(|entry| entry.size).sum();
    entries.sort_by_key(|entry| entry.used);
    for entry in entries {
        if size <= max {
            break;
        }
        if !entry.remove() {
            continue;
        }
        size -= entry.size;
        if entry.dir.starts_with(&apps) {
            // Its version's and its app's directories.
            for parent in entry.dir.ancestors().skip(1).take(2) {
                remove_if_empty(parent);
            }
        }
    }
}

/// The directories in `dir`: none if it is missing, or unreadable (logged); an item that cannot
/// be read is skipped. A marker whose entry is gone is removed.
fn dirs(dir: &Path) -> Vec<PathBuf> {
    let read = match fs::read_dir(dir) {
        Ok(read) => read,
        Err(error) => {
            if error.kind() != io::ErrorKind::NotFound {
                tracing::warn!(%error, dir = %dir.display(), "could not read the file cache");
            }
            return Vec::new();
        }
    };
    let mut found = Vec::new();
    for item in read.flatten() {
        let path = item.path();
        match item.file_type() {
            Ok(kind) if kind.is_dir() => found.push(path),
            Ok(kind) if kind.is_file() => {
                let entry = path
                    .to_str()
                    .and_then(|path| path.strip_suffix(MARKER_EXTENSION));
                if entry.is_some_and(|entry| !Path::new(entry).exists()) {
                    let _ = fs::remove_file(&path);
                }
            }
            _ => {}
        }
    }
    found
}

fn remove_if_empty(dir: &Path) {
    // Fails, leaving it, unless it is empty.
    let _ = fs::remove_dir(dir);
}

/// The bytes of the files under `dir`.
fn size(dir: &Path) -> u64 {
    let Ok(read) = fs::read_dir(dir) else {
        return 0;
    };
    read.flatten()
        .map(|item| match item.file_type() {
            Ok(kind) if kind.is_dir() => size(&item.path()),
            Ok(kind) if kind.is_file() => item.metadata().map_or(0, |metadata| metadata.len()),
            _ => 0,
        })
        .sum()
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::environments::client::tests::{reach, server_with, Server};
    use crate::relay::link::{hello_message, local_hello, mux, Hello, ResHead, Role, PATH};
    use axum::{
        extract::ws::{Message as AxumMessage, WebSocket, WebSocketUpgrade},
        routing::get,
        Router,
    };
    use futures_util::{SinkExt, StreamExt};
    use tokio::sync::Notify;

    const SHA_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const SHA_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const BUILD_1: &str = "1111111111111111111111111111111111111111111111111111111111111111";
    const BUILD_2: &str = "2222222222222222222222222222222222222222222222222222222222222222";
    const APP_FILE: &str = "/apps/notes/1.0.0/main.js";

    /// Another Mini's link: it says `build` in its hello, answers the requests below and records
    /// every path asked for.
    #[derive(Default)]
    struct Fake {
        build: Mutex<String>,
        sha256: Mutex<String>,
        requests: Mutex<Vec<String>>,
        /// Appended to the app file's body, so two servers can differ in it.
        label: Mutex<String>,
        /// Lets `/assets/cut.js` reset its stream, once the client has its head and first bytes.
        cut: Notify,
    }

    impl Fake {
        fn requests(&self) -> Vec<String> {
            lock(&self.requests).clone()
        }

        async fn answer(&self, path: &str, mut stream: LinkStream) {
            lock(&self.requests).push(path.to_owned());
            let build = lock(&self.build).clone();
            let sha256 = lock(&self.sha256).clone();
            let label = lock(&self.label).clone();
            let mut length = None;
            let (status, cache, body) = match path {
                "/api/v1/apps/notes" => (
                    200,
                    "no-store",
                    serde_json::json!({ "id": "notes", "version": "1.0.0", "sha256": sha256 })
                        .to_string(),
                ),
                APP_FILE => (200, "max-age=600", format!("main of {sha256}{label}")),
                hashed if hashed.starts_with("/apps/notes/1.0.0~") && hashed.ends_with("/main.js") => {
                    (200, "max-age=600", format!("main of {sha256}{label}"))
                }
                "/" | "/index.html" | "/settings" => (200, "no-cache", format!("index of {build}")),
                "/assets/missing.js" => (404, "no-store", "Not found".into()),
                "/assets/other.js" => (200, "max-age=60", format!("{path} of {build}")),
                "/assets/short.js" => {
                    length = Some(10);
                    (200, "max-age=3600", "12345".into())
                }
                "/assets/huge.js" => {
                    length = Some(FILE_MAX + 1);
                    (200, "max-age=3600", "abc".into())
                }
                _ => (200, "max-age=3600", format!("{path} of {build}")),
            };
            let mut headers = vec![
                ("cache-control".into(), cache.into()),
                (
                    "content-security-policy".into(),
                    "frame-ancestors https://server.example".into(),
                ),
                ("x-content-type-options".into(), "nosniff".into()),
            ];
            if let Some(length) = length {
                headers.push(("content-length".into(), length.to_string()));
            }
            let _ = stream.respond(ResHead { status, headers }).await;
            let _ = stream.send(Bytes::from(body)).await;
            match path {
                "/assets/cut.js" => {
                    self.cut.notified().await;
                    stream.reset("cut");
                }
                // Never ends: a client that waits for the whole body waits forever.
                "/assets/huge.js" => std::future::pending().await,
                _ => stream.end(),
            }
        }
    }

    fn wrap(fake: Arc<Fake>) -> impl FnOnce(Router) -> Router {
        move |gateway| {
            let handler = move |ws: WebSocketUpgrade| {
                let fake = fake.clone();
                async move { ws.on_upgrade(move |socket| link(fake, socket)) }
            };
            Router::new()
                .route(PATH, get(handler))
                .fallback_service(gateway)
        }
    }

    async fn link(fake: Arc<Fake>, mut socket: WebSocket) {
        let hello = Hello {
            shell_build: lock(&fake.build).clone(),
            ..local_hello()
        };
        if socket
            .send(AxumMessage::Binary(hello_message(hello).into()))
            .await
            .is_err()
        {
            return;
        }
        let _ = socket.recv().await;
        let io = socket
            .filter_map(|message| async move {
                match message {
                    Ok(AxumMessage::Binary(bytes)) => Some(Ok(bytes.to_vec())),
                    Ok(_) => None,
                    Err(error) => Some(Err(error.to_string())),
                }
            })
            .with(|message: Vec<u8>| async move {
                Ok::<_, axum::Error>(AxumMessage::Binary(message.into()))
            })
            .sink_map_err(|error| error.to_string());
        let (_handle, mut incoming) = mux::spawn(Box::pin(io), Role::Server);
        while let Some((head, stream)) = incoming.accept().await {
            let fake = fake.clone();
            tokio::spawn(async move { fake.answer(&head.path, stream).await });
        }
    }

    /// The status and body `cache` answers `path` with, once what it had to write is on disk.
    async fn answer(cache: &Cache, path: &str) -> (u16, String) {
        let response = cache.get(path).await.expect("an answer");
        let status = response.status().as_u16();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        written(cache).await;
        (status, String::from_utf8(body.to_vec()).unwrap())
    }

    /// Waits until every file `cache` has started to write is on disk.
    async fn written(cache: &Cache) {
        let writes = std::mem::take(&mut *lock(&cache.writes));
        for write in writes {
            write.await.unwrap();
        }
    }

    /// A cached entry at `dir`: one file of `size` bytes, last used at `used`.
    fn cached(dir: PathBuf, used: SystemTime, size: u64) -> PathBuf {
        fs::create_dir_all(&dir).unwrap();
        fs::File::create(dir.join("file"))
            .unwrap()
            .set_len(size)
            .unwrap();
        fs::File::create(marker(&dir))
            .unwrap()
            .set_modified(used)
            .unwrap();
        dir
    }

    struct Setup {
        server: Server,
        fake: Arc<Fake>,
        client: LinkClient,
        cache: Cache,
        profile: tempfile::TempDir,
        env_id: String,
    }

    impl Setup {
        async fn new(build: &str) -> Setup {
            let fake = Arc::new(Fake::default());
            *lock(&fake.build) = build.to_owned();
            *lock(&fake.sha256) = SHA_A.to_owned();
            let server = server_with(wrap(fake.clone())).await;
            let client = server.client();
            reach(&client, LinkState::Connected).await;
            let profile = tempfile::tempdir().unwrap();
            let env_id = "env_0123456789ab".to_owned();
            let cache = Cache::new(profile.path(), &env_id, client.clone());
            Setup {
                server,
                fake,
                client,
                cache,
                profile,
                env_id,
            }
        }

        /// The status and body the cache answers `path` with.
        async fn get(&self, path: &str) -> (u16, String) {
            answer(&self.cache, path).await
        }

        /// `/assets/cut.js`, which the fake resets once the cache has its head and first bytes.
        async fn get_cut(&self) -> u16 {
            let head = self.cache.head_received.notified();
            tokio::pin!(head);
            head.as_mut().enable();
            let cut = async {
                head.await;
                self.fake.cut.notify_one();
            };
            tokio::join!(self.get("/assets/cut.js"), cut).0 .0
        }

        fn shell_file(&self, build: &str, rel: &str) -> PathBuf {
            self.profile
                .path()
                .join("remote")
                .join(&self.env_id)
                .join("shell")
                .join(build)
                .join(rel)
        }

        fn app_file(&self, sha256: &str) -> PathBuf {
            self.profile
                .path()
                .join("remote")
                .join(&self.env_id)
                .join("apps/notes/1.0.0")
                .join(sha256)
                .join("main.js")
        }

        /// Drops the link; the client redials and is connected again when this returns.
        async fn reconnect(&mut self) {
            self.server.stop().await;
            reach(&self.client, LinkState::Offline).await;
            self.server.start().await;
            reach(&self.client, LinkState::Connected).await;
        }

        async fn new_build(&mut self, build: &str) {
            *lock(&self.fake.build) = build.to_owned();
            self.reconnect().await;
            assert_eq!(self.client.server().unwrap().shell_build, build);
        }
    }

    #[tokio::test]
    async fn equal_builds_serve_the_embedded_shell_and_open_no_stream() {
        let s = Setup::new(assets::shell_build_id()).await;
        let embedded = axum::body::to_bytes(assets::embedded("/").unwrap().into_body(), usize::MAX)
            .await
            .unwrap();
        assert_eq!(
            s.get("/").await,
            (200, String::from_utf8(embedded.to_vec()).unwrap())
        );
        assert!(s.fake.requests().is_empty());
        assert!(!s.profile.path().join("remote").join(&s.env_id).exists());
    }

    #[tokio::test]
    async fn a_different_build_is_fetched_once_then_served_from_disk() {
        let s = Setup::new(BUILD_1).await;
        let want = (200, format!("/assets/app.js of {BUILD_1}"));
        assert_eq!(s.get("/assets/app.js").await, want);
        assert_eq!(
            std::fs::read_to_string(s.shell_file(BUILD_1, "assets/app.js")).unwrap(),
            want.1
        );
        let response = s.cache.get("/assets/app.js").await.unwrap();
        assert_eq!(
            response.headers()["content-type"],
            assets::mime("app.js").as_str()
        );
        assert_eq!(response.headers()["cache-control"], "max-age=3600");
        // The server's own headers are kept on disk, never ones rewritten for an endpoint's port.
        let stored =
            std::fs::read_to_string(sidecar(&s.shell_file(BUILD_1, "assets/app.js"))).unwrap();
        assert!(
            stored.contains("frame-ancestors https://server.example"),
            "{stored}"
        );
        assert_eq!(
            response.headers()["content-security-policy"],
            "frame-ancestors https://server.example"
        );
        assert_eq!(s.get("/assets/app.js").await, want);
        assert_eq!(s.fake.requests(), ["/assets/app.js"]);
    }

    #[tokio::test]
    async fn a_new_server_build_is_not_served_from_the_old_builds_cache() {
        let mut s = Setup::new(BUILD_1).await;
        assert_eq!(
            s.get("/assets/app.js").await.1,
            format!("/assets/app.js of {BUILD_1}")
        );
        s.new_build(BUILD_2).await;
        assert_eq!(
            s.get("/assets/app.js").await.1,
            format!("/assets/app.js of {BUILD_2}")
        );
        assert_eq!(s.fake.requests(), ["/assets/app.js", "/assets/app.js"]);
        assert!(s.shell_file(BUILD_1, "assets/app.js").exists());
        assert!(s.shell_file(BUILD_2, "assets/app.js").exists());
    }

    #[tokio::test]
    async fn index_html_is_always_fetched() {
        let s = Setup::new(BUILD_1).await;
        for path in ["/", "/index.html", "/index.html", "/settings"] {
            assert_eq!(s.get(path).await.0, 200);
        }
        assert_eq!(
            s.fake.requests(),
            ["/", "/index.html", "/index.html", "/settings"]
        );
        assert!(!s.shell_file(BUILD_1, "index.html").exists());
        assert!(!s.shell_file(BUILD_1, "settings").exists());
    }

    #[tokio::test]
    async fn an_app_file_is_cached_under_id_version_and_sha256() {
        let s = Setup::new(BUILD_1).await;
        let want = (200, format!("main of {SHA_A}"));
        assert_eq!(s.get(APP_FILE).await, want);
        assert_eq!(std::fs::read_to_string(s.app_file(SHA_A)).unwrap(), want.1);
        assert_eq!(s.get(APP_FILE).await, want);
        assert_eq!(s.fake.requests(), ["/api/v1/apps/notes", APP_FILE]);
    }

    /// The path the shell emits, `/apps/{id}/{version}~{sha256}/...`: cached under the record's version and sha256
    /// when the digest is the record's, never cached (nor written under the record's sha256) when it is another.
    #[tokio::test]
    async fn an_app_file_under_a_version_and_sha256_selector_is_cached_only_for_the_records_sha256() {
        let s = Setup::new(BUILD_1).await;
        let current = format!("/apps/notes/1.0.0~{SHA_A}/main.js");
        let want = (200, format!("main of {SHA_A}"));
        assert_eq!(s.get(&current).await, want);
        assert_eq!(std::fs::read_to_string(s.app_file(SHA_A)).unwrap(), want.1);
        assert_eq!(s.get(&current).await, want);
        let other = format!("/apps/notes/1.0.0~{SHA_B}/main.js");
        assert_eq!(s.get(&other).await, want);
        assert_eq!(s.get(&other).await, want);
        assert!(!s.app_file(SHA_B).exists());
        assert_eq!(s.fake.requests(), ["/api/v1/apps/notes", current.as_str(), other.as_str(), other.as_str()]);
    }

    #[tokio::test]
    async fn the_same_id_and_version_with_a_different_sha256_is_fetched_again() {
        let mut s = Setup::new(BUILD_1).await;
        assert_eq!(s.get(APP_FILE).await.1, format!("main of {SHA_A}"));
        *lock(&s.fake.sha256) = SHA_B.to_owned();
        // The record is fetched once per connection: this one still says SHA_A.
        assert_eq!(s.get(APP_FILE).await.1, format!("main of {SHA_A}"));
        s.reconnect().await;
        assert_eq!(s.get(APP_FILE).await.1, format!("main of {SHA_B}"));
        assert_eq!(
            s.fake.requests(),
            [
                "/api/v1/apps/notes",
                APP_FILE,
                "/api/v1/apps/notes",
                APP_FILE
            ]
        );
        assert!(s.app_file(SHA_A).exists());
        assert!(s.app_file(SHA_B).exists());
    }

    #[tokio::test]
    async fn a_404_and_a_truncated_body_are_not_written() {
        let s = Setup::new(BUILD_1).await;
        // The cut first: a fetch's head notification is a stored permit when nobody waits.
        assert_eq!(s.get_cut().await, 502);
        assert_eq!(s.get_cut().await, 502);
        assert_eq!(s.get("/assets/missing.js").await.0, 404);
        assert_eq!(s.get("/assets/missing.js").await.0, 404);
        assert!(!s.shell_file(BUILD_1, "assets/missing.js").exists());
        assert!(!s.shell_file(BUILD_1, "assets/cut.js").exists());
        assert_eq!(
            s.fake.requests(),
            [
                "/assets/cut.js",
                "/assets/cut.js",
                "/assets/missing.js",
                "/assets/missing.js"
            ]
        );
    }

    #[tokio::test]
    async fn nothing_is_served_before_the_first_hello() {
        let fake = Arc::new(Fake::default());
        *lock(&fake.build) = BUILD_1.to_owned();
        let mut server = server_with(wrap(fake.clone())).await;
        server.stop().await;
        let client = server.client();
        let profile = tempfile::tempdir().unwrap();
        let cache = Cache::new(profile.path(), "env_0123456789ab", client.clone());
        for path in ["/", "/assets/app.js", APP_FILE] {
            let answer = tokio::time::timeout(Duration::from_secs(1), cache.get(path)).await;
            assert!(answer.expect("an answer at once").is_none(), "{path}");
        }
        assert!(client.server().is_none());
        assert!(fake.requests().is_empty());
    }

    #[tokio::test]
    async fn a_path_with_dot_dot_is_refused() {
        let s = Setup::new(BUILD_1).await;
        for path in [
            "/assets/../../../../escape.js",
            "/../escape.js",
            "/assets/%2e%2e/%2e%2e/escape.js",
            "/assets/..%2f..%2fescape.js",
            "/assets/.hidden.js",
            "/assets//app.js",
            "/assets/a\\..\\..\\escape.js",
            "/apps/notes/../../escape.js",
            "/apps/../1.0.0/escape.js",
            "/apps/notes/1.0.0/../../../escape.js",
        ] {
            assert!(s.cache.get(path).await.is_none(), "{path}");
        }
        assert!(s.fake.requests().is_empty());
        let mut written = Vec::new();
        for item in std::fs::read_dir(s.profile.path()).unwrap() {
            written.push(item.unwrap().file_name());
        }
        assert!(written.iter().all(|name| name == "remote"), "{written:?}");
    }

    #[test]
    fn prune_keeps_two_shell_builds_and_stays_under_512_mib() {
        let profile = tempfile::tempdir().unwrap();
        let dir = profile.path().join("remote/env_0123456789ab");
        let now = SystemTime::now();
        let hours = |n: u64| now - Duration::from_secs(n * 60 * 60);
        let shell = dir.join("shell");
        let oldest_build = cached(shell.join(BUILD_1), hours(3), 10);
        let builds = [
            cached(shell.join(BUILD_2), hours(2), 10),
            cached(shell.join(SHA_A), hours(1), 10),
        ];
        let unused_app = cached(dir.join("apps/old/1.0.0").join(SHA_A), hours(31 * 24), 10);
        let mib = 1024 * 1024;
        let older_big = cached(dir.join("apps/big/1.0.0").join(SHA_A), hours(10), 300 * mib);
        let newer_big = cached(dir.join("apps/big/2.0.0").join(SHA_B), hours(5), 300 * mib);

        prune(&dir, now, CACHE_MAX);

        assert_eq!(CACHE_MAX, 512 * mib);
        assert!(!oldest_build.exists() && !marker(&oldest_build).exists());
        assert!(builds.iter().all(|build| build.exists()));
        assert!(!unused_app.exists() && !dir.join("apps/old").exists());
        assert!(!older_big.exists() && !dir.join("apps/big/1.0.0").exists());
        assert!(newer_big.exists());
        assert!(size(&dir) <= CACHE_MAX);
    }

    #[tokio::test]
    async fn an_api_path_is_never_answered_or_fetched() {
        let s = Setup::new(BUILD_1).await;
        for path in [
            "/api/v1/status",
            "/API/v1/status",
            "/mcp",
            "/mcp/x",
            "/Mcp",
            "/_relay/rpc",
            "/_relay/link",
        ] {
            assert!(s.cache.get(path).await.is_none(), "{path}");
        }
        assert!(s.fake.requests().is_empty());
        assert!(!s.profile.path().join("remote").exists());
    }

    #[tokio::test]
    async fn a_body_shorter_than_its_content_length_is_not_written() {
        let s = Setup::new(BUILD_1).await;
        assert_eq!(s.get("/assets/short.js").await.0, 502);
        assert!(!s.shell_file(BUILD_1, "assets/short.js").exists());
        assert_eq!(s.get("/assets/short.js").await.0, 502);
        assert_eq!(s.fake.requests(), ["/assets/short.js", "/assets/short.js"]);
    }

    #[tokio::test]
    async fn a_file_over_the_cap_is_not_cached_or_buffered() {
        let s = Setup::new(BUILD_1).await;
        // The fake never ends this body: only a cache that gives up at the head answers.
        let answer = tokio::time::timeout(Duration::from_secs(5), s.cache.get("/assets/huge.js"))
            .await
            .expect("an answer without waiting for the body");
        assert!(answer.is_none());
        assert!(!s.shell_file(BUILD_1, "assets/huge.js").exists());
        assert_eq!(s.fake.requests(), ["/assets/huge.js"]);
    }

    #[tokio::test]
    async fn a_body_over_the_cap_without_content_length_is_not_cached() {
        let mut s = Setup::new(BUILD_1).await;
        let file = s.shell_file(BUILD_1, "assets/app.js");
        assert_eq!(s.get("/assets/app.js").await.0, 200);
        assert!(file.exists());
        s.cache.file_max = 16;
        // On disk over the cap: a miss, removed. Over the link over the cap: not this cache's.
        assert!(s.cache.get("/assets/app.js").await.is_none());
        assert!(!file.exists());
        assert!(s.cache.get("/assets/app.js").await.is_none());
        assert!(!file.exists());
        assert_eq!(
            s.fake.requests(),
            ["/assets/app.js", "/assets/app.js", "/assets/app.js"]
        );
    }

    #[tokio::test]
    async fn each_file_keeps_its_own_headers() {
        let s = Setup::new(BUILD_1).await;
        for _ in 0..2 {
            let app = s.cache.get("/assets/app.js").await.unwrap();
            assert_eq!(app.headers()["cache-control"], "max-age=3600");
            let other = s.cache.get("/assets/other.js").await.unwrap();
            assert_eq!(other.headers()["cache-control"], "max-age=60");
            written(&s.cache).await;
        }
        assert_eq!(s.fake.requests(), ["/assets/app.js", "/assets/other.js"]);
    }

    /// The cache's real fetch, through a real link, the real gateway and guard and the real
    /// host (no fake): the paired server's app file reaches the window, uncached or cached.
    #[tokio::test]
    async fn the_cache_fetches_an_app_file_from_a_real_paired_server() {
        let server = crate::environments::client::tests::server().await;
        let apps = tempfile::tempdir().unwrap();
        let app_dir = apps.path().join("dev.test.real");
        fs::create_dir(&app_dir).unwrap();
        let manifest = serde_json::json!({"schema":"mini.app/v1","id":"dev.test.real","name":"Real fixture",
            "version":"1.0.0","publisher":{"id":"test","name":"Test"},"entry":{"ui":"index.html"},
            "views":[{"id":"main","title":"Test","slots":["pane"],"default":"pane"}]});
        fs::write(app_dir.join("manifest.json"), manifest.to_string()).unwrap();
        fs::write(
            app_dir.join("index.html"),
            "<script type=\"module\" src=\"./main.js\"></script>",
        )
        .unwrap();
        fs::write(app_dir.join("main.js"), "export const real = true;").unwrap();
        crate::apps::dev_link(&server.host().state, &app_dir).unwrap();
        let client = server.client();
        reach(&client, LinkState::Connected).await;
        let profile = tempfile::tempdir().unwrap();
        let cache = Cache::new(profile.path(), "env_0123456789ab", client);
        for _ in 0..2 {
            let (status, body) = answer(&cache, "/apps/dev.test.real/1.0.0/main.js").await;
            assert_eq!((status, body.as_str()), (200, "export const real = true;"));
        }
    }

    #[tokio::test]
    async fn two_environments_never_share_an_app_file() {
        let s = Setup::new(BUILD_1).await;
        let fake = Arc::new(Fake::default());
        *lock(&fake.build) = BUILD_1.to_owned();
        *lock(&fake.sha256) = SHA_A.to_owned();
        *lock(&fake.label) = " elsewhere".to_owned();
        let server = server_with(wrap(fake.clone())).await;
        let client = server.client();
        reach(&client, LinkState::Connected).await;
        let other = Cache::new(s.profile.path(), "env_bbbbbbbbbbbb", client);
        for _ in 0..2 {
            assert_eq!(s.get(APP_FILE).await.1, format!("main of {SHA_A}"));
            assert_eq!(
                answer(&other, APP_FILE).await.1,
                format!("main of {SHA_A} elsewhere")
            );
        }
        assert_eq!(s.fake.requests(), ["/api/v1/apps/notes", APP_FILE]);
        assert_eq!(fake.requests(), ["/api/v1/apps/notes", APP_FILE]);
    }

    #[test]
    fn prune_carries_on_past_an_entry_it_cannot_remove() {
        use std::os::unix::fs::PermissionsExt;
        let profile = tempfile::tempdir().unwrap();
        let dir = profile.path().join("remote/env_0123456789ab");
        let now = SystemTime::now();
        let hours = |n: u64| now - Duration::from_secs(n * 60 * 60);
        let mib = 1024 * 1024;
        fs::create_dir_all(&dir).unwrap();
        // A file where a directory is expected.
        fs::write(dir.join("shell"), b"").unwrap();
        let locked = cached(
            dir.join("apps/locked/1.0.0").join(SHA_A),
            hours(10),
            300 * mib,
        );
        let big = cached(dir.join("apps/big/1.0.0").join(SHA_B), hours(5), 300 * mib);
        let small = cached(dir.join("apps/small/1.0.0").join(SHA_A), hours(1), 10);
        // The oldest entry cannot be removed from its read-only parent.
        let version = locked.parent().unwrap().to_owned();
        fs::set_permissions(&version, fs::Permissions::from_mode(0o555)).unwrap();
        // Root ignores the read-only bit, so there is nothing to lock (a container running tests as root).
        if fs::write(version.join(".probe"), b"").is_ok() {
            fs::set_permissions(&version, fs::Permissions::from_mode(0o755)).unwrap();
            eprintln!("skipped: a read-only folder can still be written here (running as root)");
            return;
        }

        prune(&dir, now, CACHE_MAX);

        fs::set_permissions(&version, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(locked.exists());
        assert!(!big.exists());
        assert!(small.exists());
    }
}
