//! Real-time Remote Relay Hub (`/portal/v1/relay/*` and `/remote/{session}/*`).
//!
//! Lets a desktop `mini-host` establish an outbound relay session without opening inbound ports,
//! and lets a person open `{portalUrl}/remote/{sessionId}#pair={code}` on mobile to view and
//! control their focused Mini apps in real time over SSE + HTTP commands.

use crate::http::{ApiError, MaybeAuth, PortalState, Q};
use crate::setup_code::ct_eq;
use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use base64::Engine;
use futures_util::StreamExt;
use mini_contract::{now_ms, ErrorCode, MiniError};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::convert::Infallible;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, RwLock, Weak};
use std::time::Duration;
use tokio::sync::{broadcast, oneshot, Notify};

#[path="relay_access.rs"]
mod access;
pub use access::AccessScope;
use access::{allows,restrict_snapshot};
#[path="relay_commands.rs"]
mod commands;
use commands::{client_command,cancel_command,command_event};
#[path="relay_pages.rs"]
mod pages;
pub use pages::landing;
use pages::status_page;

pub const MAX_SESSIONS: usize = 1024;
/// Live sessions one caller may hold: an account when signed in, else a client address. One host holds one session;
/// the room above that is for a person's other machines and for sessions a host that crashed left to expire. It
/// keeps one caller from taking every slot of [`MAX_SESSIONS`] (and 4 MiB of interface files with each).
pub const MAX_SESSIONS_PER_CALLER: usize = 32;
const SWEEP_INTERVAL_MS: i64 = 30_000;

fn env_limit(name: &str, default: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .filter(|&n| n >= 1)
        .unwrap_or(default)
}

fn max_sessions() -> usize {
    env_limit("MINI_PORTAL_MAX_RELAY_SESSIONS", MAX_SESSIONS)
}

fn max_sessions_per_caller() -> usize {
    env_limit("MINI_PORTAL_MAX_RELAY_SESSIONS_PER_CALLER", MAX_SESSIONS_PER_CALLER)
}

/// Whom a new session is counted against: the account when the caller is signed in, else the client address (the
/// peer, or what a trusted proxy reports, as for the sign-in rate limits).
struct SessionOwner(String);

impl axum::extract::FromRequestParts<PortalState> for SessionOwner {
    type Rejection = Infallible;
    async fn from_request_parts(parts: &mut axum::http::request::Parts, state: &PortalState) -> Result<Self, Infallible> {
        let trust_proxy = state.inner.limiter.trust_proxy();
        Ok(Self(format!("addr:{}", crate::http::client_key_of(&parts.headers, &parts.extensions, trust_proxy))))
    }
}
pub const MAX_SESSION_ASSET_BYTES: usize = 4 * 1024 * 1024;
/// The largest request that opens a session: the assets as base64, which is a third larger, and the first snapshot.
pub const MAX_CREATE_SESSION_BODY_BYTES: usize = 8 * 1024 * 1024;
/// The largest snapshot a host may push while the session is open.
pub const MAX_STATE_BODY_BYTES: usize = 4 * 1024 * 1024;
pub const DEFAULT_SESSION_TTL_MS: i64 = 4 * 3600 * 1000;
pub const MAX_SESSION_TTL_MS: i64 = 24 * 3600 * 1000;
pub const MAX_PENDING_COMMANDS: usize = 32;
pub const MAX_FAILED_PAIRS: u32 = 8;
pub const HOST_SECRET_HEADER: &str = "x-relay-host-secret";
pub const REMOTE_BOOTSTRAP_META: &str = "mini-remote-bootstrap";
/// Stands in for the browser storage the phone page does not have; see [`page_policy`].
const STORAGE_JS: &str = include_str!("relay_storage.js");
/// Policy of every file of a session but its page: opened by itself, it is shown and runs nothing.
const ASSET_POLICY: &str = "sandbox; default-src 'none'";

type ApiResult<T = Json<Value>> = Result<T, ApiError>;

fn random_prefixed(prefix: &str) -> String {
    let mut b = [0u8; 24];
    rand::rng().fill_bytes(&mut b);
    format!("{prefix}_{}", hex::encode(b))
}

pub fn sha256_hex(input: &[u8]) -> String {
    hex::encode(Sha256::digest(input))
}

/// Renders `event: snapshot\ndata: <json with hostOnline & snapshotAgeMs>\n\n` in a single buffer
/// without cloning the JSON DOM.
fn render_full_snapshot_sse(snapshot: &Value, host_online: bool, age_ms: i64, hint_cap: usize) -> axum::body::Bytes {
    use std::io::Write;
    let mut buf = Vec::with_capacity(hint_cap.max(512));
    buf.extend_from_slice(b"event: snapshot\ndata: ");
    let json_start = buf.len();
    if serde_json::to_writer(&mut buf, snapshot).is_err() {
        buf.truncate(json_start);
        buf.extend_from_slice(b"{}");
    }
    if buf.len() >= json_start + 2 && buf[json_start] == b'{' && *buf.last().unwrap() == b'}' {
        buf.pop();
        let sep = if buf.len() > json_start + 1 { "," } else { "" };
        let _ = write!(
            buf,
            "{sep}\"hostOnline\":{host_online},\"snapshotAgeMs\":{age_ms}}}\n\n"
        );
    } else {
        buf.extend_from_slice(b"\n\n");
    }
    axum::body::Bytes::from(buf)
}

#[derive(Debug, Clone)]
pub struct AssetFile {
    pub content_type: String,
    pub bytes: axum::body::Bytes,
    pub etag: Arc<str>,
    pub gz: Option<axum::body::Bytes>,
}

fn is_compressible_asset(ct: &str) -> bool {
    ct.starts_with("text/")
        || ct.starts_with("application/javascript")
        || ct.starts_with("application/json")
        || ct.starts_with("image/svg+xml")
        || ct.contains("+xml")
        || ct.contains("+json")
}

fn pre_gzip_asset(ct: &str, bytes: &[u8]) -> Option<axum::body::Bytes> {
    if bytes.len() < 1024 || !is_compressible_asset(ct) {
        return None;
    }
    use std::io::Write as _;
    let mut enc = flate2::write::GzEncoder::new(Vec::with_capacity(bytes.len() / 4), flate2::Compression::fast());
    enc.write_all(bytes).ok()?;
    let gz = enc.finish().ok()?;
    (gz.len() < bytes.len()).then(|| axum::body::Bytes::from(gz))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDeviceInfo {
    pub id: String,
    pub name: String,
    pub paired_at: i64,
    pub last_seen_at: i64,
    pub via: String,
}

#[derive(Debug, Clone)]
struct DeviceEntry {
    info: PairedDeviceInfo,
    token_hash: String,
    scope: AccessScope,
    selected_apps: Vec<String>,
}

fn device_snapshot(inner: &SessionInner, device: &str) -> Value {
    let snapshot = connection_snapshot(inner);
    match inner.devices.iter().find(|d| d.info.id == device) {
        Some(d) => restrict_snapshot(
            snapshot,
            match d.scope {
                AccessScope::Full => "full",
                AccessScope::ReadOnly => "read_only",
                AccessScope::ApprovalsOnly => "approvals_only",
                AccessScope::SelectedApps => "selected_apps",
            },
            &d.selected_apps,
        ),
        None => json!({}),
    }
}

fn connection_snapshot(inner: &SessionInner) -> Value {
    let mut snapshot = inner.snapshot.clone();
    let now = now_ms();
    snapshot["hostOnline"] = json!(!inner.closed && now - inner.host_seen_at < 35_000);
    snapshot["snapshotAgeMs"] = json!((now - inner.snapshot_at).max(0));
    snapshot
}

struct QueuedCommand {
    command_id: String,
    device_id: String,
    command: Value,
    deadline: i64,
}

/// Zero-copy typed relay update broadcast (eliminates per-subscriber JSON re-parsing & re-serialization).
#[derive(Clone)]
enum RelayUpdate {
    Snapshot {
        full_frame: axum::body::Bytes,
        snapshot_gen: u64,
    },
    Command {
        device_id: String,
        frame: axum::body::Bytes,
    },
    Revoke(String),
    Close,
}

struct SessionInner {
    host_secret_hash: String,
    pair_code_hash: String,
    pair_expires_at: i64,
    failed_pairs: u32,
    expires_at: i64,
    assets: HashMap<String, Arc<AssetFile>>,
    cached_index_html: Option<axum::body::Bytes>,
    snapshot: Value,
    snapshot_gen: u64,
    cached_full_frame: Option<axum::body::Bytes>,
    devices: Vec<DeviceEntry>,
    cached_devices: Option<Arc<Vec<PairedDeviceInfo>>>,
    queued: VecDeque<QueuedCommand>,
    waiters: HashMap<String, oneshot::Sender<Value>>,
    closed: bool,
    host_seen_at: i64,
    snapshot_at: i64,
    scope: AccessScope,
    selected_apps: Vec<String>,
    commands: HashMap<String, (String, Value, Option<Value>)>,
}

impl SessionInner {
    fn device_infos(&mut self) -> Arc<Vec<PairedDeviceInfo>> {
        if let Some(cached) = &self.cached_devices {
            return cached.clone();
        }
        let arc = Arc::new(self.devices.iter().map(|d| d.info.clone()).collect::<Vec<_>>());
        self.cached_devices = Some(arc.clone());
        arc
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct MadeBy {
    user_id: String,
    device_id: Option<String>,
}

struct RelaySession {
    id: String,
    /// Whom the session counts against in [`RelayHub::admit`]; set when it is created and never changed.
    owner: String,
    /// The person who started it signed in, and the device they were on; `None` where nobody had to sign in.
    made_by: Option<MadeBy>,
    inner: Mutex<SessionInner>,
    host_notify: Notify,
    updates: broadcast::Sender<RelayUpdate>,
}

impl RelaySession {
    /// Applies a host state update with exact snapshot deduplication and single-pass zero-copy SSE framing.
    /// Returns `(devices, Option<(full_sse_frame, snapshot_gen)>)`; `None` means the snapshot was identical
    /// to the previous heartbeat while host remained online (zero redundant serialization & zero egress bytes).
    fn apply_state_update(&self, snapshot: Value) -> (Arc<Vec<PairedDeviceInfo>>, Option<(axum::body::Bytes, u64)>) {
        let now = now_ms();
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let was_online = !inner.closed && now - inner.host_seen_at < 35_000;
        inner.host_seen_at = now;
        let devices = inner.device_infos();
        if was_online && inner.cached_full_frame.is_some() && inner.snapshot == snapshot {
            return (devices, None);
        }
        let hint = inner.cached_full_frame.as_ref().map_or(512, |b| b.len() + 64);
        let full_frame = render_full_snapshot_sse(&snapshot, !inner.closed, 0, hint);
        inner.snapshot = snapshot;
        inner.snapshot_at = now;
        inner.snapshot_gen += 1;
        let snapshot_gen = inner.snapshot_gen;
        inner.cached_full_frame = Some(full_frame.clone());
        drop(inner);
        let _ = self.updates.send(RelayUpdate::Snapshot {
            full_frame: full_frame.clone(),
            snapshot_gen,
        });
        (devices, Some((full_frame, snapshot_gen)))
    }
}

#[derive(Clone, Default)]
pub struct RelayHub {
    sessions: Arc<RwLock<HashMap<String, Arc<RelaySession>>>>,
    asset_intern: Arc<Mutex<HashMap<[u8; 32], Weak<AssetFile>>>>,
    last_sweep: Arc<AtomicI64>,
}

impl RelayHub {
    fn intern_asset(&self, content_type: String, bytes: Vec<u8>) -> Arc<AssetFile> {
        let mut h = Sha256::new();
        h.update(content_type.as_bytes());
        h.update(b"\0");
        h.update(&bytes);
        let key: [u8; 32] = h.finalize().into();
        let mut intern = self.asset_intern.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(existing) = intern.get(&key).and_then(Weak::upgrade) {
            return existing;
        }
        if intern.len() >= 256 {
            intern.retain(|_, w| w.strong_count() > 0);
        }
        let mut etag_s = String::with_capacity(18);
        etag_s.push('"');
        for b in &key[..8] {
            let _ = std::fmt::Write::write_fmt(&mut etag_s, format_args!("{b:02x}"));
        }
        etag_s.push('"');
        let etag: Arc<str> = Arc::from(etag_s);
        let gz = pre_gzip_asset(&content_type, &bytes);
        let arc = Arc::new(AssetFile {
            content_type,
            bytes: axum::body::Bytes::from(bytes),
            etag,
            gz,
        });
        intern.insert(key, Arc::downgrade(&arc));
        arc
    }

    fn sweep_locked(map: &mut HashMap<String, Arc<RelaySession>>, now: i64) {
        map.retain(|_, s| {
            let mut inner = s.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.closed || inner.expires_at <= now {
                inner.closed = true;
                inner.waiters.clear();
                let _ = s.updates.send(RelayUpdate::Close);
                s.host_notify.notify_waiters();
                false
            } else {
                true
            }
        });
    }

    /// Ends the sessions of whoever is signed in no more: a session lives up to a day on its own secret, so without this
    /// somebody removed from the organisation went on using the portal, and the phones paired with it, until then. A
    /// device ends its session when it is revoked, and a sign-in without a device when the person has none left.
    /// Asked by the sweep; answers how many ended.
    pub(crate) async fn end_signed_out(&self, store: &crate::store::Store, now: i64) -> mini_contract::MiniResult<usize> {
        let made_by: std::collections::HashSet<MadeBy> =
            self.sessions.read().unwrap_or_else(|e| e.into_inner()).values().filter_map(|s| s.made_by.clone()).collect();
        if made_by.is_empty() {
            return Ok(0);
        }
        let gone: std::collections::HashSet<MadeBy> = store
            .read(move |tx| {
                let mut gone = std::collections::HashSet::new();
                for m in made_by {
                    let here = match &m.device_id {
                        Some(id) => tx.device_by_id(id)?.is_some_and(|d| d.status != crate::model::DeviceStatus::Revoked),
                        None => tx.user_has_token(&m.user_id, now)?,
                    };
                    if !here {
                        gone.insert(m);
                    }
                }
                Ok(gone)
            })
            .await?;
        if gone.is_empty() {
            return Ok(0);
        }
        let mut map = self.sessions.write().unwrap_or_else(|e| e.into_inner());
        let before = map.len();
        for s in map.values().filter(|s| s.made_by.as_ref().is_some_and(|m| gone.contains(m))) {
            s.inner.lock().unwrap_or_else(|e| e.into_inner()).closed = true;
        }
        Self::sweep_locked(&mut map, now);
        Ok(before - map.len())
    }

    /// Adds `session`, unless the portal already holds `max_total` live sessions or the session's owner `max_owner`
    /// of them: then `rate_limited` (429), with how long until the first of the counted sessions expires.
    ///
    /// Ended and expired sessions are swept first, so they never count, and the count and the insert happen under
    /// the one lock, so two requests cannot both take the last slot.
    fn admit(&self, session: Arc<RelaySession>, now: i64, max_total: usize, max_owner: usize) -> Result<(), ApiError> {
        let mut map = self.sessions.write().unwrap_or_else(|e| e.into_inner());
        Self::sweep_locked(&mut map, now);
        self.last_sweep.store(now, Ordering::Relaxed);
        let refused = if map.len() >= max_total {
            Some(("Too many active relay sessions on this portal. Try again later.", false))
        } else if map.values().filter(|s| s.owner == session.owner).count() >= max_owner {
            Some(("You have too many active relay sessions. End one, or try again when one expires.", true))
        } else {
            None
        };
        let Some((message, own)) = refused else {
            map.insert(session.id.clone(), session);
            return Ok(());
        };
        let retry_after_ms = map
            .values()
            .filter(|s| !own || s.owner == session.owner)
            .map(|s| s.inner.lock().unwrap_or_else(|e| e.into_inner()).expires_at - now)
            .min()
            .unwrap_or(0)
            .max(1_000);
        Err(ApiError(
            MiniError::new(ErrorCode::RateLimited, message).with_detail(json!({ "retryAfterMs": retry_after_ms })),
        ))
    }

    fn maybe_sweep(&self, now: i64) {
        let prev = self.last_sweep.load(Ordering::Relaxed);
        if now.saturating_sub(prev) >= SWEEP_INTERVAL_MS
            && self
                .last_sweep
                .compare_exchange(prev, now, Ordering::Relaxed, Ordering::Relaxed)
                .is_ok()
        {
            let mut map = self.sessions.write().unwrap_or_else(|e| e.into_inner());
            Self::sweep_locked(&mut map, now);
        }
    }

    fn get_session(&self, id: &str) -> Result<Arc<RelaySession>, ApiError> {
        let now = now_ms();
        self.maybe_sweep(now);
        let session = {
            let map = self.sessions.read().unwrap_or_else(|e| e.into_inner());
            map.get(id).cloned()
        };
        let Some(session) = session else {
            return Err(ApiError(MiniError::not_found(
                "This remote session has ended or does not exist.",
            )));
        };
        let expired = {
            let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.closed || inner.expires_at <= now {
                inner.closed = true;
                inner.waiters.clear();
                true
            } else {
                false
            }
        };
        if expired {
            self.sessions.write().unwrap_or_else(|e| e.into_inner()).remove(id);
            let _ = session.updates.send(RelayUpdate::Close);
            session.host_notify.notify_waiters();
            return Err(ApiError(MiniError::not_found(
                "This remote session has ended or does not exist.",
            )));
        }
        Ok(session)
    }
}

// ------------------------------------------------------------------ Request / Response payloads

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInput {
    /// Sent by every desktop; the portal goes by the file's name instead ([`asset_type`]).
    #[serde(default)]
    pub content_type: String,
    pub base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionBody {
    pub assets: HashMap<String, AssetInput>,
    pub snapshot: Value,
    pub pair_code_hash: String,
    pub pair_expires_at: i64,
    pub ttl_ms: Option<u64>,
    #[serde(default)]
    pub scope: AccessScope,
    #[serde(default)]
    pub selected_apps: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StateUpdateBody {
    pub snapshot: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RotateCodeBody {
    pub pair_code_hash: String,
    pub pair_expires_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairRequest {
    pub code: String,
    pub device_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostResultBody {
    pub command_id: String,
    pub response: Value,
}

fn valid_asset_path(p: &str) -> bool {
    !p.is_empty()
        && p.len() <= 240
        && !p.starts_with('/')
        && !p.contains('\\')
        && !p.split('/').any(|seg| seg.is_empty() || seg == "." || seg == "..")
}

/// The type a session's file is served as, by its name: the kinds an app's interface is built of, and plain bytes for
/// anything else. The one page is `index.html`, which [`serve_session_asset`] serves itself.
fn asset_type(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).as_deref() {
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json" | "map") => "application/json",
        Some("txt") => "text/plain; charset=utf-8",
        Some("wasm") => "application/wasm",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        _ => "application/octet-stream",
    }
}

fn verify_host_secret(session: &RelaySession, headers: &HeaderMap) -> Result<(), ApiError> {
    let raw = headers
        .get(HOST_SECRET_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError(MiniError::new(ErrorCode::Unauthenticated, "Missing relay host secret.")))?;
    let given_hash = sha256_hex(raw.as_bytes());
    let inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
    if inner.closed || !ct_eq(given_hash.as_bytes(), inner.host_secret_hash.as_bytes()) {
        return Err(ApiError(MiniError::forbidden("Invalid relay host secret.")));
    }
    Ok(())
}

fn client_token_from_req(headers: &HeaderMap, query: Option<&HashMap<String, String>>) -> Option<String> {
    if let Some(auth) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(t) = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")) {
            let t = t.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    if let Some(q) = query {
        if let Some(t) = q.get("token").map(|s| s.trim()).filter(|s| !s.is_empty()) {
            return Some(t.to_string());
        }
    }
    None
}

fn verify_client_token(
    session: &RelaySession,
    headers: &HeaderMap,
    query: Option<&HashMap<String, String>>,
) -> Result<(String, String), ApiError> {
    let raw = client_token_from_req(headers, query)
        .ok_or_else(|| ApiError(MiniError::new(ErrorCode::Unauthenticated, "Pair this device to continue.")))?;
    let token_hash = sha256_hex(raw.as_bytes());
    let now = now_ms();
    let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
    if inner.closed || inner.expires_at <= now {
        return Err(ApiError(MiniError::new(ErrorCode::Unauthenticated, "This remote session has ended.")));
    }
    let mut matched = None;
    for dev in &mut inner.devices {
        if ct_eq(dev.token_hash.as_bytes(), token_hash.as_bytes()) {
            dev.info.last_seen_at = now;
            matched = Some(dev.info.id.clone());
            break;
        }
    }
    if let Some(id) = matched {
        inner.cached_devices = None;
        return Ok((id, token_hash));
    }
    Err(ApiError(MiniError::new(
        ErrorCode::Unauthenticated,
        "This paired device was disconnected or expired.",
    )))
}

// ------------------------------------------------------------------ Handlers

async fn create_session(
    State(state): State<PortalState>,
    MaybeAuth(caller): MaybeAuth,
    SessionOwner(address): SessionOwner,
    Json(body): Json<CreateSessionBody>,
) -> ApiResult {
    if !state.self_serve() && caller.is_none() {
        return Err(ApiError(MiniError::new(
            ErrorCode::Unauthenticated,
            "Sign in to a portal account to create a relay session on a closed portal.",
        )));
    }
    if body.pair_code_hash.len() != 64 || !body.pair_code_hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(ApiError(MiniError::invalid("pairCodeHash must be a 64-character hex SHA-256 digest.")));
    }
    if !body.assets.contains_key("index.html") {
        return Err(ApiError(MiniError::invalid("Relay session assets must include index.html.")));
    }
    let mut total_bytes = 0usize;
    let mut assets = HashMap::with_capacity(body.assets.len());
    for (path, file) in body.assets {
        if !valid_asset_path(&path) {
            return Err(ApiError(MiniError::invalid(format!("Invalid asset path: {path}"))));
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(file.base64.as_bytes())
            .map_err(|_| ApiError(MiniError::invalid(format!("Asset {path} is not valid base64."))))?;
        total_bytes = total_bytes.saturating_add(bytes.len());
        if total_bytes > MAX_SESSION_ASSET_BYTES {
            return Err(ApiError(MiniError::invalid("Relay UI assets exceed the 4 MiB limit.")));
        }
        let content_type = asset_type(&path);
        assets.insert(path, state.inner.relay.intern_asset(content_type.into(), bytes));
    }

    let now = now_ms();
    let ttl = body
        .ttl_ms
        .map(|t| t.clamp(60_000, MAX_SESSION_TTL_MS as u64) as i64)
        .unwrap_or(DEFAULT_SESSION_TTL_MS);
    let expires_at = now + ttl;
    let session_id = random_prefixed("rs");
    let host_secret = random_prefixed("rhs");
    let (updates, _) = broadcast::channel(64);

    let made_by = caller.as_ref().map(|c| MadeBy { user_id: c.user.id.clone(), device_id: c.device_id.clone() });
    let owner = caller.as_ref().map_or(address, |c| format!("user:{}", c.user.id));
    let initial_full_frame = render_full_snapshot_sse(&body.snapshot, true, 0, 512);
    let cached_index_html = assets.get("index.html").map(|asset| {
        let html = String::from_utf8_lossy(&asset.bytes);
        let api_base = format!("/portal/v1/relay/sessions/{session_id}");
        axum::body::Bytes::from(inject_bootstrap_html(&html, &session_id, &api_base, "relay"))
    });
    let session = Arc::new(RelaySession {
        id: session_id.clone(),
        owner,
        made_by,
        inner: Mutex::new(SessionInner {
            host_secret_hash: sha256_hex(host_secret.as_bytes()),
            pair_code_hash: body.pair_code_hash.to_ascii_lowercase(),
            pair_expires_at: body.pair_expires_at,
            failed_pairs: 0,
            expires_at,
            assets,
            cached_index_html,
            snapshot: body.snapshot,
            snapshot_gen: 1,
            cached_full_frame: Some(initial_full_frame),
            devices: Vec::new(),
            cached_devices: None,
            queued: VecDeque::new(),
            waiters: HashMap::new(),
            closed: false,
            host_seen_at: now,
            snapshot_at: now,
            scope: body.scope,
            selected_apps: body.selected_apps,
            commands: HashMap::new(),
        }),
        host_notify: Notify::new(),
        updates,
    });

    state.inner.relay.admit(session, now, max_sessions(), max_sessions_per_caller())?;

    Ok(Json(json!({
        "sessionId": session_id,
        "hostSecret": host_secret,
        "expiresAt": expires_at,
    })))
}

async fn put_state(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<StateUpdateBody>,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    verify_host_secret(&session, &headers)?;
    let (devices, _) = session.apply_state_update(body.snapshot);
    Ok(Json(json!({ "ok": true, "devices": *devices })))
}

async fn put_pair_code(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<RotateCodeBody>,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    verify_host_secret(&session, &headers)?;
    if body.pair_code_hash.len() != 64 || !body.pair_code_hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(ApiError(MiniError::invalid("pairCodeHash must be a 64-character hex SHA-256 digest.")));
    }
    let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
    inner.pair_code_hash = body.pair_code_hash.to_ascii_lowercase();
    inner.pair_expires_at = body.pair_expires_at;
    inner.failed_pairs = 0;
    Ok(Json(json!({ "ok": true })))
}

async fn revoke_paired_device(
    State(state): State<PortalState>,
    Path((id, device_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    verify_host_secret(&session, &headers)?;
    let devices = {
        let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.devices.retain(|d| d.info.id != device_id);
        inner.cached_devices = None;
        inner.device_infos()
    };
    let _ = session.updates.send(RelayUpdate::Revoke(device_id));
    Ok(Json(json!({ "devices": *devices })))
}

async fn delete_session(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    verify_host_secret(&session, &headers)?;
    {
        let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.closed = true;
        inner.waiters.clear();
    }
    let _ = session.updates.send(RelayUpdate::Close);
    session.host_notify.notify_waiters();
    state
        .inner
        .relay
        .sessions
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
    Ok(Json(json!({ "ok": true })))
}

async fn host_poll(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Q(query): Q<HashMap<String, String>>,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    verify_host_secret(&session, &headers)?;
    let wait_ms = query
        .get("waitMs")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(15_000)
        .min(25_000);

    // Register notification interest before inspecting the queue to avoid lost wakeups.
    let notified = session.host_notify.notified();
    let has_immediate = {
        let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.host_seen_at = now_ms();
        !inner.queued.is_empty() || inner.closed
    };
    if !has_immediate && wait_ms > 0 {
        let _ = tokio::time::timeout(Duration::from_millis(wait_ms), notified).await;
    }

    let (commands, devices) = {
        let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.host_seen_at = now_ms();
        if inner.closed || inner.expires_at <= now_ms() {
            return Err(ApiError(MiniError::not_found("Relay session closed.")));
        }
        let mut cmds = Vec::new();
        while let Some(c) = inner.queued.pop_front() {
            let valid_device = inner.devices.iter().any(|d| d.info.id == c.device_id && allows(d.scope, &d.selected_apps, &inner.snapshot, &c.command));
            if c.deadline <= now_ms() || !valid_device || inner.waiters.get(&c.command_id).is_none_or(|w| w.is_closed()) {
                inner.waiters.remove(&c.command_id);
                if let Some(entry) = inner.commands.get_mut(&c.command_id) {
                    entry.2 = Some(json!({"ok": false, "lifecycle": "cancelled", "error": {"code": "request_expired", "message": "Command cancelled before execution."}}));
                }
                continue;
            }
            command_event(&session,&c.device_id,&c.command_id,"executing");
            cmds.push(json!({"commandId": c.command_id, "deviceId": c.device_id, "deadline": c.deadline, "command": c.command}));
        }
        let devs = inner.device_infos();
        (cmds, devs)
    };

    Ok(Json(json!({
        "commands": commands,
        "devices": *devices,
    })))
}

async fn host_results(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<HostResultBody>,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    verify_host_secret(&session, &headers)?;
    let waiter = {
        let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = inner.commands.get_mut(&body.command_id) {
            command_event(&session,&entry.0,&body.command_id,"completed");
            entry.2 = Some(body.response.clone());
        }
        inner.waiters.remove(&body.command_id)
    };
    if let Some(tx) = waiter {
        let _ = tx.send(body.response);
    }
    Ok(Json(json!({ "ok": true })))
}

async fn pair_client(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    Json(body): Json<PairRequest>,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    let code = body.code.trim();
    if code.is_empty() || code.len() > 128 {
        return Err(ApiError(MiniError::invalid("Enter a valid pairing code.")));
    }
    let now = now_ms();
    let given_hash = sha256_hex(code.as_bytes());
    let device_name = body
        .device_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Mobile Remote")
        .chars()
        .take(64)
        .collect::<String>();

    let (client_token, device_id, expires_at, snapshot) = {
        let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        if inner.failed_pairs >= MAX_FAILED_PAIRS {
            return Err(ApiError(MiniError::new(
                ErrorCode::Conflict,
                "Too many failed pairing attempts. Rotate the pairing code on your desktop.",
            )));
        }
        if now >= inner.pair_expires_at {
            return Err(ApiError(MiniError::new(
                ErrorCode::RequestExpired,
                "This pairing code has expired. Rotate the code on your desktop.",
            )));
        }
        if !ct_eq(given_hash.as_bytes(), inner.pair_code_hash.as_bytes()) {
            inner.failed_pairs += 1;
            return Err(ApiError(MiniError::forbidden("That pairing code is not right.")));
        }
        if inner.devices.len() >= 16 {
            return Err(ApiError(MiniError::new(ErrorCode::Conflict, "Device limit reached. Disconnect a device on your desktop.")));
        }
        let client_token = random_prefixed("rct");
        let device_id = random_prefixed("rd");
        let scope = inner.scope;
        let selected_apps = inner.selected_apps.clone();
        inner.devices.push(DeviceEntry {
            scope,
            selected_apps,
            info: PairedDeviceInfo {
                id: device_id.clone(),
                name: device_name,
                paired_at: now,
                last_seen_at: now,
                via: "relay".into(),
            },
            token_hash: sha256_hex(client_token.as_bytes()),
        });
        inner.cached_devices = None;
        (
            client_token,
            device_id.clone(),
            inner.expires_at,
            device_snapshot(&inner, &device_id),
        )
    };
    session.host_notify.notify_waiters();

    Ok(Json(json!({
        "clientToken": client_token,
        "deviceId": device_id,
        "sessionId": session.id,
        "expiresAt": expires_at,
        "snapshot": snapshot,
    })))
}

async fn client_state(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    let (device_id, _) = verify_client_token(&session, &headers, None)?;
    let snapshot = {
        let inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        device_snapshot(&inner, &device_id)
    };
    Ok(Json(json!({
        "snapshot": snapshot,
        "deviceId": device_id,
        "sessionId": session.id,
        "connected": true,
    })))
}

async fn client_events(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Q(query): Q<HashMap<String, String>>,
) -> Result<Response, ApiError> {
    let session = state.inner.relay.get_session(&id)?;
    let (device_id, token_hash) = verify_client_token(&session, &headers, Some(&query))?;
    let rx = session.updates.subscribe();
    let (device_scope, initial_frame, initial_gen, initial_online) = {
        let inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        let scope = inner
            .devices
            .iter()
            .find(|d| d.info.id == device_id)
            .map(|d| d.scope)
            .unwrap_or(AccessScope::ReadOnly);
        let host_online = !inner.closed && now_ms() - inner.host_seen_at < 35_000;
        let frame = if scope == AccessScope::Full && host_online {
            if let Some(cached) = &inner.cached_full_frame {
                cached.clone()
            } else {
                render_full_snapshot_sse(&inner.snapshot, host_online, (now_ms() - inner.snapshot_at).max(0), 512)
            }
        } else {
            let txt = serde_json::to_string(&device_snapshot(&inner, &device_id)).unwrap_or_else(|_| "{}".into());
            axum::body::Bytes::from(format!("event: snapshot\ndata: {txt}\n\n"))
        };
        (scope, frame, inner.snapshot_gen, host_online)
    };

    let stream = async_stream(
        session,
        device_id,
        token_hash,
        device_scope,
        initial_frame,
        initial_gen,
        initial_online,
        rx,
        state.events().closed_signal(),
    );
    Ok(Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream")
        .header(header::CACHE_CONTROL, "no-cache")
        .header("x-accel-buffering", "no")
        .body(Body::from_stream(stream))
        .unwrap())
}

#[allow(clippy::too_many_arguments)]
fn async_stream(
    session: Arc<RelaySession>,
    device_id: String,
    token_hash: String,
    device_scope: AccessScope,
    initial_frame: axum::body::Bytes,
    initial_gen: u64,
    initial_online: bool,
    mut rx: broadcast::Receiver<RelayUpdate>,
    mut shutdown: tokio::sync::watch::Receiver<bool>,
) -> futures_util::stream::BoxStream<'static, Result<axum::body::Bytes, Infallible>> {
    const KEEPALIVE_FRAME: &[u8] = b": keepalive\n\n";
    let (tx, out_rx) = tokio::sync::mpsc::channel::<axum::body::Bytes>(32);
    tokio::spawn(async move {
        if tx.send(initial_frame).await.is_err() {
            return;
        }
        let mut last_gen = initial_gen;
        let mut last_online = initial_online;
        let mut keepalive = tokio::time::interval(Duration::from_secs(15));
        keepalive.tick().await;
        loop {
            tokio::select! {
                _ = tx.closed() => break,
                // The server is shutting down: a stream that stayed open would hold the graceful stop
                // until the client hung up, since nothing else ends it.
                _ = async { let _ = shutdown.wait_for(|closed| *closed).await; } => break,
                _ = keepalive.tick() => {
                    let next_frame = {
                        let now = now_ms();
                        let inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
                        let valid = !inner.closed
                            && inner.expires_at > now
                            && inner.devices.iter().any(|d| ct_eq(d.token_hash.as_bytes(), token_hash.as_bytes()));
                        if !valid {
                            None
                        } else {
                            let host_online = now - inner.host_seen_at < 35_000;
                            if host_online == last_online && inner.snapshot_gen == last_gen {
                                // Unchanged state: emit 13-byte SSE comment instead of re-sending full JSON snapshot.
                                Some((axum::body::Bytes::from_static(KEEPALIVE_FRAME), last_gen, host_online))
                            } else {
                                let frame = if device_scope == AccessScope::Full && host_online {
                                    inner.cached_full_frame.clone().unwrap_or_else(|| {
                                        render_full_snapshot_sse(&inner.snapshot, true, (now - inner.snapshot_at).max(0), 512)
                                    })
                                } else {
                                    let snapshot = device_snapshot(&inner, &device_id).to_string();
                                    axum::body::Bytes::from(format!("event: snapshot\ndata: {snapshot}\n\n"))
                                };
                                Some((frame, inner.snapshot_gen, host_online))
                            }
                        }
                    };
                    match next_frame {
                        None => {
                            let _ = tx.send(axum::body::Bytes::from_static(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"expired\"}\n\n")).await;
                            break;
                        }
                        Some((frame, g, online)) => {
                            last_gen = g;
                            last_online = online;
                            if tx.send(frame).await.is_err() {
                                break;
                            }
                        }
                    }
                }
                msg = rx.recv() => {
                    match msg {
                        Ok(RelayUpdate::Close) => {
                            let _ = tx.send(axum::body::Bytes::from_static(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"stopped\"}\n\n")).await;
                            break;
                        }
                        Ok(RelayUpdate::Revoke(revoked_id)) => {
                            if revoked_id == device_id {
                                let _ = tx.send(axum::body::Bytes::from_static(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"revoked\"}\n\n")).await;
                                break;
                            }
                        }
                        Ok(RelayUpdate::Command { device_id: target, frame }) => {
                            if target == device_id && tx.send(frame).await.is_err() {
                                break;
                            }
                        }
                        Ok(RelayUpdate::Snapshot { full_frame, snapshot_gen }) => {
                            let out = {
                                let now = now_ms();
                                let inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
                                let valid = !inner.closed
                                    && inner.expires_at > now
                                    && inner.devices.iter().any(|d| ct_eq(d.token_hash.as_bytes(), token_hash.as_bytes()));
                                if !valid {
                                    None
                                } else if device_scope == AccessScope::Full {
                                    Some(full_frame)
                                } else {
                                    let text = device_snapshot(&inner, &device_id).to_string();
                                    Some(axum::body::Bytes::from(format!("event: snapshot\ndata: {text}\n\n")))
                                }
                            };
                            match out {
                                None => {
                                    let _ = tx.send(axum::body::Bytes::from_static(b"event: revoked\ndata: {\"type\":\"revoked\",\"reason\":\"revoked\"}\n\n")).await;
                                    break;
                                }
                                Some(frame) => {
                                    last_gen = snapshot_gen;
                                    last_online = true;
                                    if tx.send(frame).await.is_err() {
                                        break;
                                    }
                                }
                            }
                        }
                        Err(broadcast::error::RecvError::Lagged(_)) => {
                            let latest = {
                                let now = now_ms();
                                let inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
                                if inner.closed {
                                    break;
                                }
                                let host_online = now - inner.host_seen_at < 35_000;
                                let frame = if device_scope == AccessScope::Full && host_online {
                                    inner.cached_full_frame.clone().unwrap_or_else(|| {
                                        render_full_snapshot_sse(&inner.snapshot, true, (now - inner.snapshot_at).max(0), 512)
                                    })
                                } else {
                                    let txt = serde_json::to_string(&device_snapshot(&inner, &device_id)).unwrap_or_else(|_| "{}".into());
                                    axum::body::Bytes::from(format!("event: snapshot\ndata: {txt}\n\n"))
                                };
                                (frame, inner.snapshot_gen, host_online)
                            };
                            last_gen = latest.1;
                            last_online = latest.2;
                            if tx.send(latest.0).await.is_err() {
                                break;
                            }
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    tokio_mpsc_stream(out_rx)
}

fn tokio_mpsc_stream(
    rx: tokio::sync::mpsc::Receiver<axum::body::Bytes>,
) -> futures_util::stream::BoxStream<'static, Result<axum::body::Bytes, Infallible>> {
    futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|b| (Ok(b), rx))
    })
    .boxed()
}

// ------------------------------------------------------------------ Static UI serving (`/remote/{session}/*`)

pub fn inject_bootstrap_html(raw_html: &str, session_id: &str, api_base: &str, via: &str) -> String {
    let meta_json = json!({
        "sessionId": session_id,
        "apiBase": api_base,
        "via": via,
    })
    .to_string()
    .replace('&', "&amp;")
    .replace('\'', "&#39;")
    .replace('<', "&lt;")
    .replace('>', "&gt;");
    let base_href = format!("/remote/{session_id}/");
    let injected = format!(
        r#"<base href="{base_href}"><meta name="{REMOTE_BOOTSTRAP_META}" content='{meta_json}'><script>{STORAGE_JS}</script>"#
    );
    if let Some(idx) = raw_html.to_ascii_lowercase().find("<head>") {
        let split_at = idx + "<head>".len();
        format!("{}{}{}", &raw_html[..split_at], injected, &raw_html[split_at..])
    } else {
        format!("{injected}{raw_html}")
    }
}

fn client_accepts_gzip(headers: &HeaderMap) -> bool {
    headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|p| p.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("gzip")))
}

/// The phone page's policy. The page is the desktop's own copy of Remote, whatever version that is, so `sandbox` without
/// `allow-same-origin` gives it an origin of its own, as Mini gives every app's page: it shares no storage with the
/// portal's pages or another session's, and reaches only the routes the portal opens to any origin (`/remote/`,
/// `/portal/v1/relay/`). The rest is what Remote uses: forms, a confirm box, and links that open in a normal tab.
fn page_policy(headers: &HeaderMap) -> String {
    // `'self'` in a page without the portal's origin is read differently by some browsers, so the address is named too.
    // `http:` in a policy covers `https:`.
    let here = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .filter(|h| h.len() <= 255 && h.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':')))
        .map(|h| format!(" http://{h}"))
        .unwrap_or_default();
    format!(
        "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox; \
         default-src 'self'{here} 'unsafe-inline' data: blob:; connect-src 'self'{here}"
    )
}

fn serve_session_asset(session: &RelaySession, headers: &HeaderMap, rel_path: &str) -> Response {
    let path = if rel_path.is_empty() || rel_path == "/" {
        "index.html"
    } else {
        rel_path.trim_start_matches('/')
    };
    if path == "index.html" {
        let cached = {
            let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(html_bytes) = &inner.cached_index_html {
                Some(html_bytes.clone())
            } else if let Some(asset) = inner.assets.get("index.html") {
                let html = String::from_utf8_lossy(&asset.bytes);
                let api_base = format!("/portal/v1/relay/sessions/{}", session.id);
                let built = axum::body::Bytes::from(inject_bootstrap_html(&html, &session.id, &api_base, "relay"));
                inner.cached_index_html = Some(built.clone());
                Some(built)
            } else {
                None
            }
        };
        let Some(body) = cached else {
            return ApiError(MiniError::not_found("No such remote asset.")).into_response();
        };
        let mut b = Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::VARY, "accept-encoding")
            .header("x-content-type-options", "nosniff")
            .header("content-security-policy", page_policy(headers));
        if client_accepts_gzip(headers) {
            if let Some(gz) = pre_gzip_asset("text/html", &body) {
                b = b
                    .header(header::CONTENT_ENCODING, "gzip")
                    .header(header::CONTENT_LENGTH, gz.len());
                return b.body(Body::from(gz)).unwrap();
            }
        }
        return b.body(Body::from(body)).unwrap();
    }
    let asset = {
        let inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.assets.get(path).cloned()
    };
    let Some(asset) = asset else {
        return ApiError(MiniError::not_found("No such remote asset.")).into_response();
    };
    let cache = if path.starts_with("assets/") {
        "private, max-age=31536000, immutable"
    } else {
        "private, max-age=300"
    };
    if headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == asset.etag.as_ref() || t.trim() == "*"))
    {
        return Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, asset.etag.as_ref())
            .header(header::CACHE_CONTROL, cache)
            .header(header::VARY, "accept-encoding")
            .body(Body::empty())
            .unwrap();
    }
    let mut b = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, asset.content_type.as_str())
        .header(header::ETAG, asset.etag.as_ref())
        .header(header::CACHE_CONTROL, cache)
        .header(header::VARY, "accept-encoding")
        .header("content-security-policy", ASSET_POLICY)
        .header("x-content-type-options", "nosniff");
    if client_accepts_gzip(headers) {
        if let Some(ref gz) = asset.gz {
            b = b
                .header(header::CONTENT_ENCODING, "gzip")
                .header(header::CONTENT_LENGTH, gz.len());
            return b.body(Body::from(gz.clone())).unwrap();
        }
    }
    b.body(Body::from(asset.bytes.clone())).unwrap()
}

async fn serve_remote_index(
    State(state): State<PortalState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    match state.inner.relay.get_session(&id) {
        Ok(session) => serve_session_asset(&session, &headers, "index.html"),
        Err(_) => status_page(true),
    }
}

async fn serve_remote_path(
    State(state): State<PortalState>,
    headers: HeaderMap,
    Path((id, path)): Path<(String, String)>,
) -> Response {
    match state.inner.relay.get_session(&id) {
        Ok(session) => serve_session_asset(&session, &headers, &path),
        Err(_) => status_page(true),
    }
}

/// API routes mounted inside `/portal/v1`.
pub fn api_routes() -> Router<PortalState> {
    Router::new()
        .route(
            "/relay/sessions",
            post(create_session).layer(DefaultBodyLimit::max(MAX_CREATE_SESSION_BODY_BYTES)),
        )
        .route(
            "/relay/sessions/{id}",
            delete(delete_session),
        )
        .route(
            "/relay/sessions/{id}/state",
            get(client_state)
                .put(put_state)
                .layer(DefaultBodyLimit::max(MAX_STATE_BODY_BYTES)),
        )
        .route("/relay/sessions/{id}/pair-code", put(put_pair_code))
        .route("/relay/sessions/{id}/devices/{device_id}", delete(revoke_paired_device))
        .route("/relay/sessions/{id}/host/poll", get(host_poll))
        .route("/relay/sessions/{id}/host/results", post(host_results))
        .route("/relay/sessions/{id}/pair", post(pair_client))
        .route("/relay/sessions/{id}/events", get(client_events))
        .route("/relay/sessions/{id}/command", post(client_command))
        .route("/relay/sessions/{id}/command/{command}", delete(cancel_command))
}

/// Public UI routes mounted at the portal root (`/remote/{session}*`).
pub fn ui_routes() -> Router<PortalState> {
    Router::new()
        .route("/remote", get(landing))
        .route("/remote/", get(landing))
        .route("/remote/{id}", get(serve_remote_index))
        .route("/remote/{id}/", get(serve_remote_index))
        .route("/remote/{id}/{*path}", get(serve_remote_path))
}

#[cfg(test)]
#[path="relay_tests.rs"]
mod tests;
