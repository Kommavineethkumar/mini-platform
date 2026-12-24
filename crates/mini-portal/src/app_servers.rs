//! One server of an app for a whole workspace (docs/design/advanced-apps-server.md).
//!
//! An app that brings its own server (`host.service` with `confined: true`) runs it on each member's computer, with that
//! member's data. Here the Portal runs it once, so everyone in the workspace works with the same data. PROOF: off unless the
//! Portal is started with `MINI_PORTAL_APP_SERVERS=1`.
//!
//! * **Who may:** an organisation's owner or admin turns an app on, for one workspace, with a version that is approved there.
//! * **Who asks:** the Portal checks the member's own token on every request and tells the server who it is, in headers it
//!   writes itself (`X-Mini-User`, `X-Mini-User-Name`, `X-Mini-Role`, `X-Mini-Workspace`). No header of the request but its
//!   `Content-Type` is passed on, so nobody can pose as someone else. Guests and viewers may only read (`GET`, `HEAD`).
//! * **Where:** `<data>/app-servers/w/<workspace>/<app>/{data,copies}` and `<data>/app-servers/code/<sha256>`. The system holds the
//!   server to its own data and port (mini-caps `confine`).
//! * **When:** it starts on the first request and stops after [`Limits::idle`] without one.
//!
//! What is on is kept in `portal_settings`, one JSON object per workspace.

use crate::http::{ApiError, Auth, JsonIn, PortalState};
use crate::model::{ListingStatus, User};
use crate::perm::{self, Perm, Target};
use crate::service;
use crate::store::Tx;
use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use axum::routing::{any, get, put};
use axum::{Json, Router};
use mini_caps::confine;
use mini_contract::{now_ms, ErrorCode, Manifest, MiniError, MiniResult, ScopeKind};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::{Path as FsPath, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Child;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

/// Requests one app answers at a time; the next ones wait up to [`WAIT`].
const AT_ONCE: u32 = 16;
const WAIT: Duration = Duration::from_secs(10);
const READY: Duration = Duration::from_secs(15);
const ANSWER: Duration = Duration::from_secs(30);
const STOP: Duration = Duration::from_secs(3);
const MAX_BODY: usize = 2 * 1024 * 1024;
const MAX_ANSWER: u64 = 32 * 1024 * 1024;
const COPIES: usize = 3;
const LOG: usize = 16 * 1024;

#[derive(Debug, Clone)]
pub struct Limits {
    pub idle: Duration,
    /// Bytes for each process of a server.
    pub memory: u64,
    /// Bytes of data one app keeps for one workspace; a full one can still be read.
    pub disk: u64,
    /// Servers that run at the same time on this Portal.
    pub running: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self { idle: Duration::from_secs(600), memory: 512 << 20, disk: 1 << 30, running: 20 }
    }
}

struct On {
    root: PathBuf,
    limits: Limits,
    /// One permit per running server.
    room: Arc<Semaphore>,
}

#[derive(Default)]
pub struct AppServers {
    on: OnceLock<On>,
    slots: Mutex<HashMap<(String, String), Arc<Slot>>>,
}

/// One app in one workspace.
struct Slot {
    /// A request holds one; whoever stops or changes the server takes all of them, so no request is cut off.
    requests: Arc<Semaphore>,
    server: tokio::sync::Mutex<Option<Running>>,
    used: AtomicI64,
    log: Arc<Mutex<VecDeque<u8>>>,
}

struct Running {
    child: Child,
    pid: u32,
    port: u16,
    sha256: String,
    started_at: i64,
    _room: OwnedSemaphorePermit,
}

impl Drop for Running {
    fn drop(&mut self) {
        confine::end_group(self.pid, true);
    }
}

/// What an admin turned on for a workspace.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Record {
    version: String,
    sha256: String,
    by: String,
    at: i64,
}

/// A request that may go through.
struct Allowed {
    record: Record,
    role: &'static str,
    command: String,
    args: Vec<String>,
}

fn why(code: ErrorCode, text: impl Into<String>, reason: &str) -> MiniError {
    MiniError::new(code, text).with_detail(json!({ "reason": reason }))
}

// ---------------------------------------------------------------- what is on, and who may

fn key(ws: &str) -> String {
    format!("app_servers:{ws}")
}

fn records(tx: &mut Tx<'_>, ws: &str) -> MiniResult<BTreeMap<String, Record>> {
    Ok(tx.portal_setting(&key(ws))?.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or_default())
}

fn save(tx: &mut Tx<'_>, ws: &str, all: &BTreeMap<String, Record>) -> MiniResult<()> {
    tx.put_portal_setting(&key(ws), &serde_json::to_string(all).map_err(|e| MiniError::internal(e.to_string()))?)
}

/// How the package says its server is started for a team: `"team": {"args": [...]}` beside `confined: true`.
fn start_of(m: &Manifest) -> MiniResult<(String, Vec<String>)> {
    let c = m
        .capabilities
        .iter()
        .find(|c| c.id == "host.service" && c.constraints.get("confined") == Some(&Value::Bool(true)))
        .ok_or_else(|| why(ErrorCode::InvalidInput, "This app has no server of its own.", "no_server"))?;
    let words = |v: Option<&Value>| -> Vec<String> { v.and_then(Value::as_array).into_iter().flatten().filter_map(|a| a.as_str().map(String::from)).collect() };
    let args = words(c.constraints.get("team").and_then(|t| t.get("args")));
    match words(c.constraints.get("commands")).into_iter().next() {
        Some(command) if args.iter().any(|a| a.contains("${port}")) => Ok((command, args)),
        _ => Err(why(ErrorCode::InvalidInput, "This app does not say how to start its server for a team. Its maker adds that to the app.", "no_team_start")),
    }
}

/// The version `version` of the app, if it is approved where `user` can use it in this workspace.
fn approved(tx: &mut Tx<'_>, user: &User, ws: &str, org: &str, app: &str, version: &str) -> MiniResult<(String, Manifest)> {
    let gone = || why(ErrorCode::NotFound, "This version of the app is not shared with this workspace.", "not_approved");
    let mut listings = tx.listings_for_package(app)?;
    listings.retain(|l| {
        l.status == ListingStatus::Approved
            && match l.scope_kind {
                ScopeKind::Public => true,
                ScopeKind::Org => l.scope_id.as_deref() == Some(org),
                ScopeKind::Workspace => l.scope_id.as_deref() == Some(ws),
                _ => false,
            }
    });
    service::app_sharing::keep_for(&mut listings, &user.id);
    let mut seen = false;
    for l in listings.iter().filter(|l| l.version == version) {
        seen = seen || service::packages::listing_visible(tx, user, l)?;
    }
    let v = tx.version(app, version)?.filter(|v| seen && v.blocked_at.is_none()).ok_or_else(gone)?;
    let manifest = serde_json::from_value(v.manifest.clone()).map_err(|e| MiniError::internal(format!("stored manifest: {e}")))?;
    Ok((v.sha256, manifest))
}

fn org_of(tx: &mut Tx<'_>, ws: &str) -> MiniResult<String> {
    Ok(tx.workspace_by_id(ws)?.ok_or_else(|| MiniError::not_found("Workspace not found."))?.org_id)
}

fn admin(tx: &mut Tx<'_>, user: &User, ws: &str) -> MiniResult<String> {
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.into()))?;
    let org = org_of(tx, ws)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.clone()))?;
    Ok(org)
}

fn allowed(tx: &mut Tx<'_>, user: &User, ws: &str, app: &str, write: bool) -> MiniResult<Allowed> {
    let target = Target::Workspace(ws.into());
    let roles = perm::require_roles(tx, user, Perm::ViewWorkspace, &target)?;
    if write && !perm::allowed(&roles, Perm::WriteCollab) {
        return Err(why(ErrorCode::Forbidden, "You can look, but not change anything here.", "read_only"));
    }
    let record = records(tx, ws)?.remove(app).ok_or_else(|| why(ErrorCode::NotFound, "This app has no server for this workspace.", "not_on"))?;
    let org = org_of(tx, ws)?;
    let (sha256, manifest) = approved(tx, user, ws, &org, app, &record.version)?;
    if sha256 != record.sha256 {
        return Err(MiniError::internal("the stored package changed"));
    }
    let (command, args) = start_of(&manifest)?;
    Ok(Allowed { record, role: perm::collab_role(&roles), command, args })
}

// ---------------------------------------------------------------- files

fn size(dir: &FsPath) -> u64 {
    let list = std::fs::read_dir(dir).into_iter().flatten().flatten();
    list.map(|e| match e.metadata() {
        Ok(m) if m.is_dir() => size(&e.path()),
        Ok(m) if m.is_file() => m.len(),
        _ => 0,
    })
    .sum()
}

/// Plain files and folders only: a link could lead out of the folder.
fn copy_tree(from: &FsPath, to: &FsPath) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let kind = e.file_type()?;
        if kind.is_dir() {
            copy_tree(&e.path(), &to.join(e.file_name()))?;
        } else if kind.is_file() {
            std::fs::copy(e.path(), to.join(e.file_name()))?;
        }
    }
    Ok(())
}

/// A whole copy or none: a copy cut short never gets the final name.
fn copy_whole(from: &FsPath, to: &FsPath) -> std::io::Result<()> {
    let part = to.with_extension("part");
    let _ = std::fs::remove_dir_all(&part);
    copy_tree(from, &part)?;
    std::fs::rename(&part, to)
}

/// Newest first.
fn copies(home: &FsPath) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(home.join("copies")).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| !n.ends_with(".part")).collect();
    v.sort_by(|a, b| b.cmp(a));
    v
}

fn keep_copy(home: &FsPath, version: &str) -> std::io::Result<String> {
    let name = format!("{}-{version}", now_ms());
    std::fs::create_dir_all(home.join("copies"))?;
    copy_whole(&home.join("data"), &home.join("copies").join(&name))?;
    for old in copies(home).into_iter().skip(COPIES) {
        let _ = std::fs::remove_dir_all(home.join("copies").join(old));
    }
    Ok(name)
}

/// Puts a copy in the place of the data. The copy stays.
fn put_back(home: &FsPath, copy: &str) -> std::io::Result<()> {
    let fresh = home.join("back");
    let _ = std::fs::remove_dir_all(&fresh);
    copy_whole(&home.join("copies").join(copy), &fresh)?;
    // Nothing is deleted before the copy is in place; [`settle`] finishes what a stop in between left.
    let (data, aside) = (home.join("data"), home.join("aside"));
    let _ = std::fs::remove_dir_all(&aside);
    std::fs::rename(&data, &aside)?;
    if let Err(e) = std::fs::rename(&fresh, &data) {
        let _ = std::fs::rename(&aside, &data);
        return Err(e);
    }
    let _ = std::fs::remove_dir_all(&aside);
    Ok(())
}

/// Data that was set aside while a copy took its place goes back when that never finished.
fn settle(home: &FsPath) {
    if home.join("aside").is_dir() && !home.join("data").exists() {
        let _ = std::fs::rename(home.join("aside"), home.join("data"));
    }
}

/// The package unpacked, once per version. The upload scan already refused links and paths that lead out.
fn unpack(blob: &FsPath, code: &FsPath) -> std::io::Result<()> {
    if code.is_dir() {
        return Ok(());
    }
    let part = code.with_extension(format!("{}.part", now_ms()));
    let mut zip = zip::ZipArchive::new(std::fs::File::open(blob)?).map_err(std::io::Error::other)?;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(std::io::Error::other)?;
        let Some(name) = f.enclosed_name().filter(|_| f.is_file()) else { continue };
        let to = part.join(name);
        std::fs::create_dir_all(to.parent().unwrap_or(&part))?;
        std::io::copy(&mut f, &mut std::fs::File::create(to)?)?;
    }
    std::fs::rename(&part, code).or_else(|e| {
        let _ = std::fs::remove_dir_all(&part);
        if code.is_dir() { Ok(()) } else { Err(e) }
    })
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> std::io::Result<T> + Send + 'static) -> MiniResult<T> {
    crate::http::blocking(f).await?.map_err(|e| MiniError::internal(format!("app server files: {e}")))
}

// ---------------------------------------------------------------- running

impl Slot {
    fn new() -> Arc<Self> {
        Arc::new(Self { requests: Arc::new(Semaphore::new(AT_ONCE as usize)), server: Default::default(), used: AtomicI64::new(now_ms()), log: Default::default() })
    }

    fn log_text(&self) -> String {
        String::from_utf8_lossy(self.log.lock().unwrap_or_else(|e| e.into_inner()).make_contiguous()).into_owned()
    }

    async fn end(&self) {
        let Some(mut r) = self.server.lock().await.take() else { return };
        confine::end_group(r.pid, false);
        let _ = tokio::time::timeout(STOP, r.child.wait()).await;
    }
}

async fn drain(mut from: impl AsyncRead + Unpin, log: Arc<Mutex<VecDeque<u8>>>) {
    let mut buf = [0u8; 4096];
    while let Ok(n @ 1..) = from.read(&mut buf).await {
        let mut l = log.lock().unwrap_or_else(|e| e.into_inner());
        l.extend(&buf[..n]);
        let over = l.len().saturating_sub(LOG);
        l.drain(..over);
    }
}

impl AppServers {
    /// Lets this Portal run apps' servers. Refused where the system cannot hold them.
    pub fn turn_on(self: &Arc<Self>, data_dir: &FsPath, limits: Limits) -> anyhow::Result<()> {
        if !confine::holds_fully() {
            anyhow::bail!("Apps' servers need Linux 6.12 or newer with Landlock turned on, so that each can be held to its own data.");
        }
        if confine::open_to_all(data_dir) {
            anyhow::bail!("Every app's server could read {}. Keep the Portal's data in a folder outside the system's own, such as /srv/mini or /var/lib/mini.", data_dir.display());
        }
        let root = data_dir.join("app-servers");
        std::fs::create_dir_all(root.join("code"))?;
        let root = root.canonicalize()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700))?;
        }
        let every = (limits.idle / 4).clamp(Duration::from_millis(100), Duration::from_secs(30));
        let on = On { root, room: Arc::new(Semaphore::new(limits.running)), limits };
        if self.on.set(on).is_err() {
            return Ok(());
        }
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(every).await;
                let Some(me) = me.upgrade() else { break };
                me.stop_idle(|on| on.limits.idle).await;
            }
        });
        Ok(())
    }

    fn on(&self) -> MiniResult<&On> {
        self.on.get().ok_or_else(|| why(ErrorCode::NotFound, "This Portal does not run apps' servers.", "app_servers_off"))
    }

    fn slot(&self, ws: &str, app: &str) -> Arc<Slot> {
        self.slots.lock().unwrap_or_else(|e| e.into_inner()).entry((ws.into(), app.into())).or_insert_with(Slot::new).clone()
    }

    fn all(&self) -> Vec<Arc<Slot>> {
        self.slots.lock().unwrap_or_else(|e| e.into_inner()).values().cloned().collect()
    }

    /// Stops every server nobody used for as long as `idle` says. One that is answering is never stopped.
    async fn stop_idle(&self, idle: impl Fn(&On) -> Duration) {
        let Some(on) = self.on.get() else { return };
        let before = now_ms() - idle(on).as_millis() as i64;
        for s in self.all() {
            if s.used.load(Ordering::Relaxed) <= before {
                if let Ok(_all) = s.requests.clone().try_acquire_many_owned(AT_ONCE) {
                    s.end().await;
                }
            }
        }
    }

    pub async fn stop_all(&self) {
        for s in self.all() {
            s.end().await;
        }
    }

    /// The port of the running server; starts it when it is not running or is another version. Call it while holding a request.
    async fn port(&self, state: &PortalState, ws: &str, app: &str, slot: &Slot, a: &Allowed) -> MiniResult<u16> {
        let mut server = slot.server.lock().await;
        if let Some(r) = server.as_mut() {
            if r.sha256 == a.record.sha256 && r.child.try_wait().is_ok_and(|e| e.is_none()) {
                return Ok(r.port);
            }
            *server = None;
        }
        let started = self.start(state, ws, app, slot, a).await?;
        Ok(server.insert(started).port)
    }

    async fn start(&self, state: &PortalState, ws: &str, app: &str, slot: &Slot, a: &Allowed) -> MiniResult<Running> {
        let on = self.on()?;
        let room = match on.room.clone().try_acquire_owned() {
            Ok(r) => r,
            Err(_) => {
                // Room is made by the one that has waited longest without work, if any.
                let longest = self.all().into_iter().filter(|s| s.server.try_lock().is_ok_and(|g| g.is_some())).min_by_key(|s| s.used.load(Ordering::Relaxed));
                if let Some(s) = longest {
                    if let Ok(_all) = s.requests.clone().try_acquire_many_owned(AT_ONCE) {
                        s.end().await;
                    }
                }
                on.room.clone().try_acquire_owned().map_err(|_| MiniError::rate_limited("Too many apps are in use on this Portal right now. Try again in a moment.", 5_000))?
            }
        };
        let data = on.root.join("w").join(ws).join(app).join("data");
        let code = on.root.join("code").join(&a.record.sha256);
        let (blob, command) = (state.blobs.join(&a.record.sha256), a.command.clone());
        let (d, c) = (data.clone(), code.clone());
        let program = blocking(move || {
            if let Some(home) = d.parent() {
                settle(home);
            }
            std::fs::create_dir_all(&d)?;
            unpack(&blob, &c)?;
            Ok(mini_caps::runtimes::find(&command))
        })
        .await?
        .ok_or_else(|| why(ErrorCode::UnsupportedRole, format!("`{}` is not installed on the Portal's computer.", a.command), "command_missing"))?;
        let port = std::net::TcpListener::bind(("127.0.0.1", 0)).and_then(|l| l.local_addr()).map_err(|e| MiniError::internal(format!("no free port: {e}")))?.port();
        let read = [code.clone()].into_iter().chain(mini_caps::runtimes::root()).collect();
        let mut cmd = confine::command(&program, &confine::Confine { read, write: vec![data.clone()], ports: vec![port], network: false, alone: true })?;
        confine::hold_down(&mut cmd, on.limits.memory, on.limits.disk);
        confine::last_in_line(&mut cmd);
        cmd.args(a.args.iter().map(|x| x.replace("${appDir}", &code.to_string_lossy()).replace("${dataDir}", &data.to_string_lossy()).replace("${port}", &port.to_string())))
            .current_dir(&data)
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap_or_default())
            .env("LANG", "C.UTF-8")
            .env("HOME", &data)
            .env("TMPDIR", &data)
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let mut child = cmd.spawn().map_err(|e| MiniError::internal(format!("could not start the app's server: {e}")))?;
        let pid = child.id().ok_or_else(|| MiniError::internal("the app's server ended at once"))?;
        if let Some(o) = child.stdout.take() {
            tokio::spawn(drain(o, slot.log.clone()));
        }
        if let Some(e) = child.stderr.take() {
            tokio::spawn(drain(e, slot.log.clone()));
        }
        let mut r = Running { child, pid, port, sha256: a.record.sha256.clone(), started_at: now_ms(), _room: room };
        let until = tokio::time::Instant::now() + READY;
        while tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_err() {
            let ended = !r.child.try_wait().is_ok_and(|e| e.is_none());
            if ended || tokio::time::Instant::now() >= until {
                return Err(why(ErrorCode::UpstreamError, "The app's server did not start. An admin can read why in its log.", if ended { "exited" } else { "not_ready" }));
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        tracing::info!(app, workspace = ws, version = %a.record.version, "app server started");
        Ok(r)
    }
}

// ---------------------------------------------------------------- routes

pub(crate) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/workspaces/{ws}/app-servers", get(list))
        .route("/workspaces/{ws}/app-servers/{app}", put(turn_on).delete(turn_off))
        .route("/workspaces/{ws}/app-servers/{app}/log", get(log))
        .route("/workspaces/{ws}/app-servers/{app}/ask/{*path}", any(ask))
        .route("/workspaces/{ws}/app-servers/{app}/ask/", any(ask))
}

/// What runs for this workspace. Everyone in it sees which apps and versions; admins also see use and copies.
async fn list(State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>) -> Result<Json<Value>, ApiError> {
    let on = s.app_servers().on()?;
    let (user, w) = (c.user, ws.clone());
    let (all, is_admin) = s
        .store
        .read(move |tx| {
            perm::require(tx, &user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))?;
            let org = org_of(tx, &w)?;
            Ok((records(tx, &w)?, perm::can(tx, &user, Perm::ManageOrg, &Target::Org(org))?))
        })
        .await?;
    let mut out = Vec::new();
    for (app, r) in all {
        let slot = s.app_servers().slot(&ws, &app);
        let started_at = slot.server.try_lock().ok().and_then(|g| g.as_ref().map(|r| r.started_at));
        let mut v = json!({ "appId": app, "version": r.version, "running": started_at.is_some() });
        if is_admin {
            let home = on.root.join("w").join(&ws).join(&app);
            let (bytes, kept) = blocking(move || Ok((size(&home.join("data")), copies(&home)))).await?;
            v["dataBytes"] = json!(bytes);
            v["dataLimitBytes"] = json!(on.limits.disk);
            v["copies"] = json!(kept);
            v["startedAt"] = json!(started_at);
            v["lastUsedAt"] = json!(slot.used.load(Ordering::Relaxed));
            v["turnedOnBy"] = json!(r.by);
            v["turnedOnAt"] = json!(r.at);
        }
        out.push(v);
    }
    Ok(Json(json!({ "servers": out })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TurnOn {
    version: String,
    /// The name of a copy (`copies` in the list) whose data takes the place of today's, which is itself kept as a copy.
    #[serde(default)]
    data_from: Option<String>,
}

/// Turns an app's server on, or moves it to another version. The data is copied first, and the version it had comes back with
/// its data when the new one does not start.
async fn turn_on(State(s): State<PortalState>, Auth(c): Auth, Path((ws, app)): Path<(String, String)>, JsonIn(b): JsonIn<TurnOn>) -> Result<Json<Value>, ApiError> {
    let on = s.app_servers().on()?;
    if s.self_serve() {
        // Landlock and seccomp are for code from people a team knows, not from anyone who signs up.
        return Err(why(ErrorCode::Conflict, "Anyone can create an account on this Portal. Apps' servers need one that people join by invitation only.", "open_sign_up").into());
    }
    let (user, w, id, version) = (c.user.clone(), ws.clone(), app.clone(), b.version.clone());
    let (next, before) = s
        .store
        .read(move |tx| {
            let org = admin(tx, &user, &w)?;
            let (sha256, manifest) = approved(tx, &user, &w, &org, &id, &version)?;
            let (command, args) = start_of(&manifest)?;
            let record = Record { version, sha256, by: user.id.clone(), at: now_ms() };
            Ok((Allowed { record, role: "admin", command, args }, records(tx, &w)?.remove(&id)))
        })
        .await?;
    let slot = s.app_servers().slot(&ws, &app);
    let _all = tokio::time::timeout(ANSWER + WAIT, slot.requests.clone().acquire_many_owned(AT_ONCE))
        .await
        .map_err(|_| MiniError::rate_limited("The app is busy. Try again in a moment.", 5_000))?
        .map_err(|e| MiniError::internal(e.to_string()))?;
    slot.end().await;
    let home = on.root.join("w").join(&ws).join(&app);
    let (h, was, from) = (home.clone(), before.as_ref().map(|r| r.version.clone()), b.data_from.clone());
    let kept = blocking(move || {
        if from.as_ref().is_some_and(|f| !copies(&h).contains(f)) {
            return Ok(Err(MiniError::not_found("There is no such copy.")));
        }
        let kept = if h.join("data").is_dir() { Some(keep_copy(&h, was.as_deref().unwrap_or("off"))?) } else { None };
        if let Some(from) = from {
            put_back(&h, &from)?;
        }
        Ok(Ok(kept))
    })
    .await??;
    if let Err(e) = s.app_servers().port(&s, &ws, &app, &slot, &next).await {
        slot.end().await;
        // A new version may have changed the data before it failed.
        if let Some(copy) = kept {
            blocking(move || put_back(&home, &copy)).await?;
        }
        return Err(e.into());
    }
    slot.used.store(now_ms(), Ordering::Relaxed);
    let (user, record, copy) = (c.user, next.record.clone(), kept.clone());
    s.store
        .write(move |tx| {
            let org = admin(tx, &user, &ws)?;
            let mut all = records(tx, &ws)?;
            let was = all.insert(app.clone(), record.clone());
            save(tx, &ws, &all)?;
            service::audit(tx, Some(&org), Some(&user), "app_server.on", "app", &app, json!({ "workspaceId": ws, "version": record.version, "was": was.map(|r| r.version), "copy": copy }))
        })
        .await?;
    Ok(Json(json!({ "version": next.record.version, "copy": kept })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TurnOff {
    #[serde(default)]
    delete_data: bool,
}

/// Turns it off for everyone. The data stays until an admin also deletes it, which takes the copies along.
async fn turn_off(State(s): State<PortalState>, Auth(c): Auth, Path((ws, app)): Path<(String, String)>, Query(q): Query<TurnOff>) -> Result<Json<Value>, ApiError> {
    let on = s.app_servers().on()?;
    let (user, w, id) = (c.user, ws.clone(), app.clone());
    s.store
        .write(move |tx| {
            let org = admin(tx, &user, &w)?;
            let mut all = records(tx, &w)?;
            if tx.package_by_id(&id)?.is_none() {
                return Err(MiniError::not_found("There is no such app."));
            }
            all.remove(&id);
            save(tx, &w, &all)?;
            service::audit(tx, Some(&org), Some(&user), "app_server.off", "app", &id, json!({ "workspaceId": w, "deleteData": q.delete_data }))
        })
        .await?;
    let slot = s.app_servers().slot(&ws, &app);
    let _all = slot.requests.clone().acquire_many_owned(AT_ONCE).await.map_err(|e| MiniError::internal(e.to_string()))?;
    slot.end().await;
    if q.delete_data {
        let home = on.root.join("w").join(&ws).join(&app);
        blocking(move || if home.is_dir() { std::fs::remove_dir_all(&home) } else { Ok(()) }).await?;
    }
    Ok(Json(json!({ "ok": true })))
}

/// The last lines the server printed, for admins: what an app prints may hold anything of the team's.
async fn log(State(s): State<PortalState>, Auth(c): Auth, Path((ws, app)): Path<(String, String)>) -> Result<Json<Value>, ApiError> {
    s.app_servers().on()?;
    let (user, w) = (c.user, ws.clone());
    s.store.read(move |tx| admin(tx, &user, &w)).await?;
    Ok(Json(json!({ "log": s.app_servers().slot(&ws, &app).log_text() })))
}

fn encoded(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// One request of a member to the app's server.
async fn ask(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<HashMap<String, String>>, req: Request) -> Result<Response, ApiError> {
    let on = s.app_servers().on()?;
    if s.self_serve() {
        return Err(why(ErrorCode::Conflict, "Apps' servers need a Portal that people join by invitation only.", "open_sign_up").into());
    }
    let (ws, app) = (p.get("ws").cloned().unwrap_or_default(), p.get("app").cloned().unwrap_or_default());
    let (parts, body) = req.into_parts();
    let method = parts.method.as_str().to_string();
    let read = matches!(method.as_str(), "GET" | "HEAD");
    if !read && !matches!(method.as_str(), "POST" | "PUT" | "DELETE") {
        return Err(MiniError::invalid("Only GET, HEAD, PUT, POST and DELETE reach an app's server.").into());
    }
    // As it was sent, still encoded: /workspaces/{ws}/app-servers/{app}/ask/<this>
    let path = parts.uri.path().splitn(7, '/').nth(6).unwrap_or_default().to_string();
    if path.split('/').any(|x| x == "..") {
        return Err(MiniError::invalid("Bad path.").into());
    }
    let check = {
        let (store, user, ws, app) = (s.store.clone(), c.user.clone(), ws.clone(), app.clone());
        move || {
            let (user, ws, app) = (user.clone(), ws.clone(), app.clone());
            let store = store.clone();
            async move { store.read(move |tx| allowed(tx, &user, &ws, &app, !read)).await }
        }
    };
    let mut a = check().await?;
    let body = axum::body::to_bytes(body, MAX_BODY).await.map_err(|_| MiniError::invalid("The request is larger than 2 MB."))?;
    let slot = s.app_servers().slot(&ws, &app);
    let _one = tokio::time::timeout(WAIT, slot.requests.clone().acquire_owned())
        .await
        .map_err(|_| MiniError::rate_limited("The app is busy. Try again in a moment.", 2_000))?
        .map_err(|e| MiniError::internal(e.to_string()))?;
    slot.used.store(now_ms(), Ordering::Relaxed);
    if slot.server.lock().await.as_ref().is_none_or(|r| r.sha256 != a.record.sha256) {
        // An admin may have changed the version or turned it off while this request waited.
        a = check().await?;
    }
    let port = s.app_servers().port(&s, &ws, &app, &slot, &a).await?;
    let query = parts.uri.query().map(|q| format!("?{q}")).unwrap_or_default();
    let mut out = ureq::http::Request::builder()
        .method(method.as_str())
        .uri(format!("http://127.0.0.1:{port}/{path}{query}"))
        .header("X-Mini-User", &c.user.id)
        .header("X-Mini-User-Name", encoded(&c.user.name))
        .header("X-Mini-Role", a.role)
        .header("X-Mini-Workspace", &ws);
    if let Some(t) = parts.headers.get(header::CONTENT_TYPE) {
        out = out.header(header::CONTENT_TYPE.as_str(), t.as_bytes());
    }
    let (data, disk) = (on.root.join("w").join(&ws).join(&app).join("data"), on.limits.disk);
    let answer = crate::http::blocking(move || -> MiniResult<_> {
        if !read && method != "DELETE" && size(&data) >= disk {
            return Err(why(ErrorCode::Conflict, "This app's space on the Portal is full. Delete something, or ask an admin.", "full"));
        }
        let failed = |e: ureq::Error| {
            let code = if matches!(e, ureq::Error::Timeout(_)) { ErrorCode::Timeout } else { ErrorCode::UpstreamError };
            MiniError::new(code, "The app's server did not answer.")
        };
        let bad = |e: ureq::http::Error| MiniError::invalid(e.to_string());
        let mut r = if matches!(method.as_str(), "POST" | "PUT") { agent().run(out.body(body.to_vec()).map_err(bad)?) } else { agent().run(out.body(()).map_err(bad)?) }.map_err(failed)?;
        let kind = r.headers().get(header::CONTENT_TYPE.as_str()).and_then(|v| HeaderValue::from_bytes(v.as_bytes()).ok());
        let bytes = r.body_mut().with_config().limit(MAX_ANSWER).read_to_vec().map_err(failed)?;
        Ok((r.status().as_u16(), kind, bytes))
    })
    .await??;
    slot.used.store(now_ms(), Ordering::Relaxed);
    let (status, kind, bytes) = answer;
    let mut r = Response::new(Body::from(bytes));
    *r.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
    let h = r.headers_mut();
    if let Some(k) = kind {
        h.insert(header::CONTENT_TYPE, k);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("sandbox"));
    // The app's own answer, so its 401 is not read as "sign in to the Portal again".
    h.insert(FROM_APP, HeaderValue::from_static("1"));
    Ok(r)
}

pub const FROM_APP: &str = "x-mini-from-app";

fn agent() -> ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT
        .get_or_init(|| ureq::Agent::config_builder().http_status_as_error(false).max_redirects(0).proxy(None).max_idle_connections(0).timeout_global(Some(ANSWER)).build().into())
        .clone()
}
