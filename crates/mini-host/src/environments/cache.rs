//! On-disk caches of one environment's immutable files: its shell build and its apps' versions.
//!
//! The loopback endpoint serves these to the window without a token ([`LocalFiles`]); a miss is
//! fetched over the link, written and served. Nothing is served before the server's first hello,
//! so a cache never makes an environment usable offline.
//!
//! Under `<profile>/remote/`:
//! - `<env id>/shell/<server build>/<path>`: the server's shell files, when its build is not this
//!   Mini's (an equal build is served from the embedded shell and opens no stream).
//! - `apps/<id>/<version>/<sha256>/<path>`: an app version's files, under its package hash, so a
//!   reinstalled version with other content is never served from the old one's files. Shared by
//!   every environment: the hash names the content.
//!
//! Each entry (a build's or an app version's directory) has a sibling `<entry>.headers`: the
//! headers the server sent with the entry's files (JSON pairs), written before them. Its mtime is
//! when the entry was last used, which [`Cache::prune`] reads.
//!
//! Only a complete `200` is written, and never one the server marks `no-store` or `no-cache`
//! (index.html, the shell's routes, a dev app's files): those are fetched every time. Paths are
//! checked segment by segment before they name a file, since the endpoint does not normalise them.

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

/// Past this many bytes, `prune` drops the least recently used entries.
const CACHE_MAX: u64 = 512 * 1024 * 1024;
/// An app entry not read for this long is dropped.
const APP_UNUSED: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// Shell builds kept per environment: the most recently used ones.
const SHELL_BUILDS_KEPT: usize = 2;
/// An entry's last use is recorded at most this often, so serving files is not a write per file.
const TOUCH_EVERY: Duration = Duration::from_secs(60 * 60);
/// The extension of an entry's sibling headers file.
const HEADERS_EXTENSION: &str = ".headers";
/// The response headers kept with an entry. `Content-Type` is derived from each file's name, as
/// the server derives it.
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
    /// `<profile>/remote`.
    root: PathBuf,
    /// `<profile>/remote/<env id>/shell`; `None` (nothing written) for an id that is no path segment.
    shell: Option<PathBuf>,
    link: LinkClient,
    /// Changes with every link state change: a new connection fetches the app records again.
    connection: Mutex<watch::Receiver<LinkState>>,
    /// Per (app id, version), this connection's package hash for it (nothing is written for an
    /// app whose record names another version).
    records: Mutex<HashMap<(String, String), PackageRecord>>,
    /// When this cache last recorded an entry's use.
    touched: Mutex<HashMap<PathBuf, Instant>>,
    /// Notified once a fetch has its response head, so a test can act at that point.
    #[cfg(test)]
    head_received: tokio::sync::Notify,
}

impl Cache {
    /// The cache of environment `env_id`, reached over `link`. Prunes the cache before returning.
    pub fn new(profile: &Path, env_id: &str, link: LinkClient) -> Cache {
        let root = profile.join("remote");
        let cache = Cache {
            shell: segment(env_id).then(|| root.join(env_id).join("shell")),
            root,
            connection: Mutex::new(link.state()),
            link,
            records: Mutex::default(),
            touched: Mutex::default(),
            #[cfg(test)]
            head_received: tokio::sync::Notify::new(),
        };
        cache.prune();
        cache
    }

    /// Drops shell builds other than each environment's two most recently used, app entries not
    /// read for 30 days, then the least recently used entries until the cache is under 512 MiB.
    pub fn prune(&self) {
        if let Err(error) = prune(&self.root, SystemTime::now(), CACHE_MAX) {
            tracing::warn!(%error, "could not prune the remote environments' file cache");
        }
    }

    async fn shell_file(&self, path: &str, build: &str) -> Option<Response> {
        if build == assets::shell_build_id() {
            return assets::embedded(path);
        }
        let rel = path.strip_prefix('/')?;
        if rel.is_empty() {
            // index.html.
            return self.serve(path, rel, None).await;
        }
        if !safe(rel) {
            return None;
        }
        let index = rel.rsplit('/').next() == Some("index.html");
        let entry = self
            .shell
            .as_ref()
            .filter(|_| !index && is_sha256(build))
            .map(|shell| shell.join(build));
        self.serve(path, rel, entry).await
    }

    /// `/apps/{id}/{version}/{rest}`, `rest` being what follows `/apps/`.
    async fn app_file(&self, path: &str, rest: &str) -> Option<Response> {
        let mut parts = rest.splitn(3, '/');
        let (id, version, file) = (parts.next()?, parts.next()?, parts.next()?);
        if !segment(id) || !segment(version) {
            return None;
        }
        if !safe(file) {
            return None;
        }
        let entry = self
            .package_hash(id, version)
            .await
            .map(|sha256| self.root.join("apps").join(id).join(version).join(sha256));
        self.serve(path, file, entry).await
    }

    /// The file `rel` of `entry` if it is there, else `path` fetched over the link (and written
    /// to `entry` if it may be). `rel` has been checked with [`safe`]; no `entry`, no disk.
    async fn serve(&self, path: &str, rel: &str, entry: Option<PathBuf>) -> Option<Response> {
        if let Some(entry) = &entry {
            if let Some(response) = self.read(entry, rel).await {
                return Some(response);
            }
        }
        let fetched = self.fetch(path).await?;
        let Ok(body) = fetched.body else {
            return Some((StatusCode::BAD_GATEWAY, LINK_FAILED).into_response());
        };
        if let Some(entry) = entry.filter(|_| fetched.status == 200 && storable(&fetched.headers)) {
            let headers = kept(&fetched.headers);
            let (rel, body) = (rel.to_owned(), body.clone());
            let written =
                tokio::task::spawn_blocking(move || write(&entry, &rel, &headers, &body)).await;
            if let Ok(Err(error)) = written {
                tracing::warn!(%error, path, "could not cache a remote environment's file");
            }
        }
        Some(response(fetched.status, &fetched.headers, body))
    }

    async fn read(&self, entry: &Path, rel: &str) -> Option<Response> {
        let headers_file = headers_file(entry);
        let headers = tokio::fs::read(&headers_file).await.ok()?;
        let mut headers: Vec<(String, String)> = serde_json::from_slice(&headers).ok()?;
        let body = tokio::fs::read(entry.join(rel)).await.ok()?;
        self.touch(headers_file);
        headers.push(("content-type".into(), assets::mime(rel)));
        Some(response(200, &headers, body.into()))
    }

    /// Records that the entry of `headers_file` was used, at most every [`TOUCH_EVERY`].
    fn touch(&self, headers_file: PathBuf) {
        let now = Instant::now();
        let mut touched = lock(&self.touched);
        if touched
            .get(&headers_file)
            .is_some_and(|last| now.duration_since(*last) < TOUCH_EVERY)
        {
            return;
        }
        touched.insert(headers_file.clone(), now);
        tokio::task::spawn_blocking(move || {
            let _ = fs::File::options()
                .append(true)
                .open(headers_file)
                .and_then(|file| file.set_modified(SystemTime::now()));
        });
    }

    /// The package hash of app `id` at `version`, as this connection's record of it says. The
    /// field is `sha256` in `GET /api/v1/apps/{id}` (`apps::app_json`, `InstalledApp::sha256`).
    async fn package_hash(&self, id: &str, version: &str) -> Option<String> {
        {
            let mut connection = lock(&self.connection);
            if connection.has_changed().unwrap_or(false) {
                connection.mark_unchanged();
                lock(&self.records).clear();
            }
        }
        let record = lock(&self.records)
            .entry((id.to_owned(), version.to_owned()))
            .or_default()
            .clone();
        record
            .get_or_try_init(|| self.fetch_package_hash(id, version))
            .await
            .ok()?
            .clone()
    }

    /// `Err` where the answer says nothing about the app (the link failed, the server erred), so
    /// it is asked again next time.
    async fn fetch_package_hash(&self, id: &str, version: &str) -> Result<Option<String>, ()> {
        let fetched = self.fetch(&format!("/api/v1/apps/{id}")).await.ok_or(())?;
        let body = fetched.body?;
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

    /// `GET path` over the link with the session's token; `None` if no response came.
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
        Some(Fetched {
            status: head.status,
            headers: head.headers,
            body: body(&mut stream).await,
        })
    }
}

impl LocalFiles for Cache {
    fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Option<Response>> {
        Box::pin(async move {
            let server = self.link.server()?;
            match path.strip_prefix("/apps/") {
                Some(rest) => self.app_file(path, rest).await,
                None => self.shell_file(path, &server.shell_build).await,
            }
        })
    }
}

/// A response that came over the link. `body` is `Err` if the stream failed before it ended.
struct Fetched {
    status: u16,
    headers: Vec<(String, String)>,
    body: Result<Bytes, ()>,
}

async fn body(stream: &mut LinkStream) -> Result<Bytes, ()> {
    let mut body = Vec::new();
    while let Some(chunk) = stream.recv().await {
        body.extend_from_slice(&chunk.map_err(|_| ())?);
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

fn headers_file(entry: &Path) -> PathBuf {
    let mut name = OsString::from(entry.as_os_str());
    name.push(HEADERS_EXTENSION);
    name.into()
}

/// Writes `headers` beside `entry`, then `body` as `entry/rel`, each to a temporary file renamed
/// into place, so a reader sees a whole file or none.
fn write(entry: &Path, rel: &str, headers: &[(String, String)], body: &[u8]) -> io::Result<()> {
    let file = entry.join(rel);
    fs::create_dir_all(file.parent().unwrap_or(entry))?;
    replace(&headers_file(entry), &serde_json::to_vec(headers)?)?;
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
        let used = fs::metadata(headers_file(&dir))
            .and_then(|metadata| metadata.modified())
            .unwrap_or(UNIX_EPOCH);
        let size = size(&dir);
        Entry { dir, used, size }
    }

    fn remove(&self) -> io::Result<()> {
        // The headers file last: until it goes, the entry is still found and weighed.
        match fs::remove_dir_all(&self.dir) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
        match fs::remove_file(headers_file(&self.dir)) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }
}

/// [`Cache::prune`] of the cache at `root`, as of `now`, keeping it under `max` bytes.
fn prune(root: &Path, now: SystemTime, max: u64) -> io::Result<()> {
    let mut entries = Vec::new();
    for dir in dirs(root)? {
        if dir.file_name().is_some_and(|name| name == "apps") {
            for id in dirs(&dir)? {
                for version in dirs(&id)? {
                    for entry in dirs(&version)?.into_iter().map(Entry::at) {
                        let unused = now.duration_since(entry.used).unwrap_or_default();
                        if unused > APP_UNUSED {
                            entry.remove()?;
                        } else {
                            entries.push(entry);
                        }
                    }
                    remove_if_empty(&version);
                }
                remove_if_empty(&id);
            }
        } else {
            let mut builds: Vec<Entry> = dirs(&dir.join("shell"))?
                .into_iter()
                .map(Entry::at)
                .collect();
            builds.sort_by_key(|build| std::cmp::Reverse(build.used));
            for build in builds.split_off(builds.len().min(SHELL_BUILDS_KEPT)) {
                build.remove()?;
            }
            entries.extend(builds);
        }
    }
    let mut size: u64 = entries.iter().map(|entry| entry.size).sum();
    entries.sort_by_key(|entry| entry.used);
    for entry in entries {
        if size <= max {
            break;
        }
        entry.remove()?;
        size -= entry.size;
        if let Some(version) = entry.dir.parent() {
            if version
                .parent()
                .and_then(Path::parent)
                .is_some_and(|apps| apps.ends_with("apps"))
            {
                remove_if_empty(version);
                if let Some(id) = version.parent() {
                    remove_if_empty(id);
                }
            }
        }
    }
    Ok(())
}

/// The directories in `dir` (none if it is missing). A headers file whose entry is gone is removed.
fn dirs(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let read = match fs::read_dir(dir) {
        Ok(read) => read,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut found = Vec::new();
    for item in read {
        let item = item?;
        let path = item.path();
        if item.file_type()?.is_dir() {
            found.push(path);
        } else if let Some(entry) = path
            .to_str()
            .and_then(|path| path.strip_suffix(HEADERS_EXTENSION))
        {
            if !Path::new(entry).exists() {
                let _ = fs::remove_file(&path);
            }
        }
    }
    Ok(found)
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
            let (status, cache, body) = match path {
                "/api/v1/apps/notes" => (
                    200,
                    "no-store",
                    serde_json::json!({ "id": "notes", "version": "1.0.0", "sha256": sha256 })
                        .to_string(),
                ),
                APP_FILE => (200, "max-age=600", format!("main of {sha256}")),
                "/" | "/index.html" | "/settings" => (200, "no-cache", format!("index of {build}")),
                "/assets/missing.js" => (404, "no-store", "Not found".into()),
                _ => (200, "max-age=3600", format!("{path} of {build}")),
            };
            let headers = vec![
                ("cache-control".into(), cache.into()),
                (
                    "content-security-policy".into(),
                    "frame-ancestors https://server.example".into(),
                ),
                ("x-content-type-options".into(), "nosniff".into()),
            ];
            let _ = stream.respond(ResHead { status, headers }).await;
            let _ = stream.send(Bytes::from(body)).await;
            if path == "/assets/cut.js" {
                self.cut.notified().await;
                stream.reset("cut");
            } else {
                stream.end();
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
            let response = self.cache.get(path).await.expect("an answer");
            let status = response.status().as_u16();
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            (status, String::from_utf8(body.to_vec()).unwrap())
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
                .join("remote/apps/notes/1.0.0")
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
        let stored = std::fs::read_to_string(headers_file(
            s.shell_file(BUILD_1, "assets").parent().unwrap(),
        ))
        .unwrap();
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
        let root = profile.path().join("remote");
        let now = SystemTime::now();
        let hours = |n: u64| now - Duration::from_secs(n * 60 * 60);
        let entry = |dir: PathBuf, used: SystemTime, size: u64| {
            write(&dir, "file", &[], b"").unwrap();
            fs::File::options()
                .write(true)
                .open(dir.join("file"))
                .unwrap()
                .set_len(size)
                .unwrap();
            fs::File::options()
                .append(true)
                .open(headers_file(&dir))
                .unwrap()
                .set_modified(used)
                .unwrap();
            dir
        };
        let shell = root.join("env_0123456789ab/shell");
        let oldest_build = entry(shell.join(BUILD_1), hours(3), 10);
        let builds = [
            entry(shell.join(BUILD_2), hours(2), 10),
            entry(shell.join(SHA_A), hours(1), 10),
        ];
        let unused_app = entry(root.join("apps/old/1.0.0").join(SHA_A), hours(31 * 24), 10);
        let mib = 1024 * 1024;
        let older_big = entry(
            root.join("apps/big/1.0.0").join(SHA_A),
            hours(10),
            300 * mib,
        );
        let newer_big = entry(root.join("apps/big/2.0.0").join(SHA_B), hours(5), 300 * mib);

        prune(&root, now, CACHE_MAX).unwrap();

        assert_eq!(CACHE_MAX, 512 * mib);
        assert!(!oldest_build.exists() && !headers_file(&oldest_build).exists());
        assert!(builds.iter().all(|build| build.exists()));
        assert!(!unused_app.exists() && !root.join("apps/old").exists());
        assert!(!older_big.exists() && !root.join("apps/big/1.0.0").exists());
        assert!(newer_big.exists());
        assert!(size(&root) <= CACHE_MAX);
    }
}
