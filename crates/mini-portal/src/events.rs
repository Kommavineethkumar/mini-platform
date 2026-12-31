//! Real-time team events (`GET /portal/v1/orgs/{org}/events`, docs/design/portal-realtime-and-gateway.md).
//!
//! Every mutating service call already writes an audit row. The [`crate::store::Store`] hands the rows a
//! transaction wrote to the [`EventHub`] *after* the commit, so an event is never announced for a change
//! that was rolled back. The hub turns a row into an [`Event`] (or drops it when no push event is defined
//! for that action), stamps it with a per-org monotonic `seq`, keeps the last [`REPLAY_CAPACITY`] events of
//! each org for resumption and fans it out over a `tokio::sync::broadcast` channel.
//!
//! The hub never decides who may see an event. Each event carries an [`Audience`]; delivery (live, replay
//! and poll) re-resolves the caller's roles through [`crate::perm`] for every event, so a member removed
//! from a private project stops receiving its task events immediately and nobody can read activity of a
//! workspace or project they cannot see.

use crate::model::*;
use crate::people_beats::{self, PeopleBeats};
use crate::perm::{self, Perm, Target};
use crate::service;
use crate::store::{Store, Tx};
use axum::body::Bytes;
use mini_contract::{now_ms, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tokio::sync::{broadcast, watch};

/// Events kept per org for `Last-Event-ID` / `?since=` resumption.
pub const REPLAY_CAPACITY: usize = 1024;
/// Slots of each org's broadcast channel; a slower reader is re-synchronised from the replay buffer.
const CHANNEL_CAPACITY: usize = 1024;
/// Default pause between SSE keepalive comments (also the interval of the token / membership re-check).
pub const DEFAULT_KEEPALIVE: Duration = Duration::from_secs(15);
/// Most events one poll returns.
pub const MAX_POLL_LIMIT: usize = 500;
pub const DEFAULT_POLL_LIMIT: usize = 100;
/// An org's log with no open stream and no new event for this long is dropped ([`EventHub::prune_idle`]).
pub const IDLE_LOG_TTL_MS: i64 = 3600 * 1000;

/// Who may receive an event. Evaluated per recipient and per event.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Audience {
    /// Any active member of the org.
    Org,
    /// Anyone who can see the workspace.
    Workspace(String),
    /// Anyone who can see the project.
    Project(String),
    /// Org owners and admins (device approval queue, invite list).
    OrgAdmin,
    /// The people who may decide the request (by the role it was routed to) and its requester.
    AgentRequest {
        routed_to: String,
        requester: String,
    },
    /// Whoever can read the conversation at delivery time: membership and scope are read again for every reader, so the
    /// event never carries a member list that could go stale.
    Conversation(String),
    /// One message of a conversation: its members who joined before it (`seq`).
    Message(String, i64),
    /// `scope`'s readers, but only the one who owns the bot the event is about (its full event, while bots are not shared).
    Owner { scope: Box<Audience>, owner: String },
    /// `scope`'s readers but that bot's owner (the event with the bot as "A bot", while bots are not shared).
    NotOwner { scope: Box<Audience>, owner: String },
}

/// One real-time event.
#[derive(Debug, Clone)]
pub struct Event {
    /// Monotonic within an org, starting at 1 for each server run (see `epoch`).
    pub seq: u64,
    pub org_id: String,
    pub kind: std::borrow::Cow<'static, str>,
    pub at: i64,
    pub actor_id: Option<String>,
    pub target_kind: std::borrow::Cow<'static, str>,
    pub target_id: String,
    pub workspace_id: Option<String>,
    pub project_id: Option<String>,
    pub data: Value,
    pub audience: Audience,
    /// Broadcast to live streams only: no sequence number of its own (`seq` is the head when it was sent), not kept
    /// for replay and never returned by the poll (`collab.presence`).
    pub ephemeral: bool,
    /// Lazily pre-encoded complete SSE wire frame (`Bytes` is Arc-backed: 0-copy clone across 100k+ streams).
    pub(crate) sse_frame: std::sync::OnceLock<Bytes>,
}

/// Who may read one message, as the database said at one permission version: the conversation's scope, and for each
/// person who answers for one of its members the earliest seq they joined at (`floor`). A person reads message `seq`
/// when they have a floor below it and see the scope — exactly `service::messages::can_read_seq`, but read once per
/// message instead of once per stream. Every membership change bumps the permission version, so a stream that finds a
/// different version than the snapshot's asks the database itself.
#[cfg(test)]
#[derive(Debug)]
pub struct MessageReaders {
    scope: Audience,
    floors: HashMap<String, i64>,
}

/// A collab room event (docs/design/collaborative-sdk-and-accessibility.md § 4.2). Its audience is whoever can see
/// the room's workspace or project.
#[derive(Debug, Clone)]
pub struct CollabDraft {
    pub org_id: String,
    /// Empty: the event does not say who acted.
    pub actor_id: String,
    pub workspace_id: String,
    /// Set for a project room.
    pub project_id: Option<String>,
    /// `<appId>/<room>`.
    pub target_id: String,
    /// A room of one person's own: only their devices are told.
    pub only: Option<String>,
    pub data: Value,
}

impl CollabDraft {
    fn into_draft(self, kind: &'static str) -> Draft {
        Draft {
            org_id: self.org_id,
            kind,
            audience: match (&self.project_id, self.only) {
                (Some(p), _) => Audience::Project(p.clone()),
                (None, Some(owner)) => Audience::Owner { scope: Box::new(Audience::Workspace(self.workspace_id.clone())), owner },
                (None, None) => Audience::Workspace(self.workspace_id.clone()),
            },
            at: now_ms(),
            actor_id: (!self.actor_id.is_empty()).then_some(self.actor_id),
            target_kind: std::borrow::Cow::Borrowed("collab"),
            target_id: self.target_id,
            workspace_id: Some(self.workspace_id),
            project_id: self.project_id,
            data: self.data,
        }
    }
}

/// A new message (docs/design/collaboration-framework.md). Its audience is the conversation's readers.
#[derive(Debug, Clone)]
pub struct MessageDraft {
    pub org_id: String,
    pub actor_id: String,
    pub conversation_id: String,
    /// The message's `seq`: a member added after it does not get it, live or replayed.
    pub seq: i64,
    pub workspace_id: Option<String>,
    pub project_id: Option<String>,
    pub data: Value,
}

#[inline(always)]
fn push_u64_ascii(buf: &mut Vec<u8>, mut n: u64) {
    let mut tmp = [0u8; 20];
    let mut i = 20usize;
    loop {
        i -= 1;
        tmp[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    buf.extend_from_slice(&tmp[i..]);
}

#[inline(always)]
fn push_i64_ascii(buf: &mut Vec<u8>, n: i64) {
    if n < 0 {
        buf.push(b'-');
        push_u64_ascii(buf, n.unsigned_abs());
    } else {
        push_u64_ascii(buf, n as u64);
    }
}

#[inline(always)]
fn push_json_str(buf: &mut Vec<u8>, s: &str) {
    let bytes = s.as_bytes();
    if bytes.iter().all(|&b| b >= 0x20 && b != b'"' && b != b'\\') {
        buf.push(b'"');
        buf.extend_from_slice(bytes);
        buf.push(b'"');
    } else {
        let _ = serde_json::to_writer(buf, s);
    }
}

impl Event {
    pub fn to_json(&self) -> Value {
        let scope = match (&self.project_id, &self.workspace_id) {
            (Some(p), w) => json!({"kind": "project", "projectId": p, "workspaceId": w}),
            (None, Some(w)) => json!({"kind": "workspace", "workspaceId": w}),
            _ => json!({"kind": "org"}),
        };
        json!({
            "seq": self.seq,
            "type": self.kind.as_ref(),
            "orgId": self.org_id,
            "at": self.at,
            "actorId": self.actor_id,
            "scope": scope,
            "target": {"kind": self.target_kind.as_ref(), "id": self.target_id},
            "data": self.data,
        })
    }

    /// A copy whose frame is not encoded yet, so its `data` may be changed.
    pub(crate) fn anew(&self) -> Self {
        Self { sse_frame: std::sync::OnceLock::new(), ..self.clone() }
    }

    /// Zero-DOM single-buffer SSE frame serializer: writes canonical JSON directly into one `Vec<u8>`
    /// (byte-for-byte identical to `to_json().to_string()`, eliminating ~18 heap allocations per event!).
    fn to_sse_bytes(&self) -> Bytes {
        self.sse_frame
            .get_or_init(|| {
                let mut buf = Vec::with_capacity(self.kind.len() + self.org_id.len() + self.target_id.len() + 192);
                buf.extend_from_slice(b"event: ");
                buf.extend_from_slice(self.kind.as_bytes());
                buf.push(b'\n');
                // An ephemeral event has no place in the sequence, so it must not move the reader's `Last-Event-ID`.
                if !self.ephemeral {
                    buf.extend_from_slice(b"id: ");
                    push_u64_ascii(&mut buf, self.seq);
                    buf.push(b'\n');
                }
                buf.extend_from_slice(b"data: {\"actorId\":");
                match &self.actor_id {
                    Some(a) => push_json_str(&mut buf, a),
                    None => buf.extend_from_slice(b"null"),
                }
                buf.extend_from_slice(b",\"at\":");
                push_i64_ascii(&mut buf, self.at);
                buf.extend_from_slice(b",\"data\":");
                push_json_value(&mut buf, &self.data);
                buf.extend_from_slice(b",\"orgId\":");
                push_json_str(&mut buf, &self.org_id);
                buf.extend_from_slice(b",\"scope\":");
                match (&self.project_id, &self.workspace_id) {
                    (Some(p), Some(w)) => {
                        buf.extend_from_slice(b"{\"kind\":\"project\",\"projectId\":");
                        push_json_str(&mut buf, p);
                        buf.extend_from_slice(b",\"workspaceId\":");
                        push_json_str(&mut buf, w);
                        buf.push(b'}');
                    }
                    (Some(p), None) => {
                        buf.extend_from_slice(b"{\"kind\":\"project\",\"projectId\":");
                        push_json_str(&mut buf, p);
                        buf.extend_from_slice(b",\"workspaceId\":null}");
                    }
                    (None, Some(w)) => {
                        buf.extend_from_slice(b"{\"kind\":\"workspace\",\"workspaceId\":");
                        push_json_str(&mut buf, w);
                        buf.push(b'}');
                    }
                    (None, None) => buf.extend_from_slice(b"{\"kind\":\"org\"}"),
                }
                buf.extend_from_slice(b",\"seq\":");
                push_u64_ascii(&mut buf, self.seq);
                buf.extend_from_slice(b",\"target\":{\"id\":");
                push_json_str(&mut buf, &self.target_id);
                buf.extend_from_slice(b",\"kind\":");
                push_json_str(&mut buf, self.target_kind.as_ref());
                buf.extend_from_slice(b"},\"type\":");
                push_json_str(&mut buf, self.kind.as_ref());
                buf.extend_from_slice(b"}\n\n");
                Bytes::from(buf)
            })
            .clone()
    }
}

/// Direct recursive JSON writer for `serde_json::Value` into `Vec<u8>` (zero dynamic dispatch or `io::Write` error wrapping).
#[inline]
fn push_json_value(out: &mut Vec<u8>, v: &Value) {
    match v {
        Value::Null => out.extend_from_slice(b"null"),
        Value::Bool(true) => out.extend_from_slice(b"true"),
        Value::Bool(false) => out.extend_from_slice(b"false"),
        Value::Number(n) => {
            if let Some(u) = n.as_u64() {
                push_u64_ascii(out, u);
            } else if let Some(i) = n.as_i64() {
                push_i64_ascii(out, i);
            } else {
                let _ = serde_json::to_writer(&mut *out, n);
            }
        }
        Value::String(s) => push_json_str(out, s),
        Value::Array(arr) => {
            out.push(b'[');
            for (idx, item) in arr.iter().enumerate() {
                if idx > 0 {
                    out.push(b',');
                }
                push_json_value(out, item);
            }
            out.push(b']');
        }
        Value::Object(map) => {
            out.push(b'{');
            for (idx, (k, val)) in map.iter().enumerate() {
                if idx > 0 {
                    out.push(b',');
                }
                push_json_str(out, k);
                out.push(b':');
                push_json_value(out, val);
            }
            out.push(b'}');
        }
    }
}

/// An event before it has a sequence number.
#[derive(Clone)]
struct Draft {
    org_id: String,
    kind: &'static str,
    audience: Audience,
    at: i64,
    actor_id: Option<String>,
    target_kind: std::borrow::Cow<'static, str>,
    target_id: String,
    workspace_id: Option<String>,
    project_id: Option<String>,
    data: Value,
}

/// One user's accessible scopes in an org at stream-open time, read in one batched DB transaction.
#[derive(Debug, Clone, Default)]
pub struct StreamScopes {
    pub active: bool,
    pub is_admin: bool,
    pub is_approver: bool,
    pub workspaces: Vec<String>,
    /// `(project_id, workspace_id)` pairs so project fan-out also knows the parent workspace.
    pub projects: Vec<(String, String)>,
    /// `(conversation_id, min_from_seq)` pairs for conversations the user answers for.
    pub conversations: Vec<(String, i64)>,
}

/// Granular membership mutation emitted by a committed write transaction so `EventHub` can
/// update live topic indices synchronously in O(1) without invalidating other users.
#[derive(Debug, Clone)]
pub enum MembershipDelta {
    OrgMember {
        org_id: String,
        user_id: String,
        is_admin: bool,
        is_approver: bool,
        active: bool,
    },
    ScopeAdd {
        org_id: Option<String>,
        scope: MemberScope,
        scope_id: String,
        user_id: String,
    },
    ScopeRemove {
        org_id: Option<String>,
        scope: MemberScope,
        scope_id: String,
        user_id: String,
    },
    RemoveUserFromOrgScopes {
        org_id: String,
        user_id: String,
    },
    ConvAdd {
        org_id: Option<String>,
        conv_id: String,
        user_id: String,
        from_seq: i64,
    },
    ConvSetFloor {
        org_id: Option<String>,
        conv_id: String,
        user_id: String,
        floor: Option<i64>,
    },
    ProjectCreated {
        org_id: String,
        project_id: String,
        workspace_id: String,
    },
}

impl MembershipDelta {
    /// Target org for this delta, or `None` only when a scope/conversation row was already gone before lookup.
    pub fn org_id(&self) -> Option<&str> {
        match self {
            Self::OrgMember { org_id, .. }
            | Self::RemoveUserFromOrgScopes { org_id, .. }
            | Self::ProjectCreated { org_id, .. } => Some(org_id.as_str()),
            Self::ScopeAdd { org_id, .. }
            | Self::ScopeRemove { org_id, .. }
            | Self::ConvAdd { org_id, .. }
            | Self::ConvSetFloor { org_id, .. } => org_id.as_deref(),
        }
    }

    /// Whose streams hear something else from now on.
    fn user_id(&self) -> Option<&str> {
        match self {
            Self::OrgMember { user_id, .. }
            | Self::ScopeAdd { user_id, .. }
            | Self::ScopeRemove { user_id, .. }
            | Self::RemoveUserFromOrgScopes { user_id, .. }
            | Self::ConvAdd { user_id, .. }
            | Self::ConvSetFloor { user_id, .. } => Some(user_id),
            Self::ProjectCreated { .. } => None,
        }
    }
}

/// Number of staggered keepalive phase buckets across all live streams (1 shared timer task total).
const KEEPALIVE_PHASES: usize = 64;
/// Bounded per-stream push queue capacity; slower readers mark `lagged` and resume from replay.
pub(crate) const CONN_QUEUE_CAPACITY: usize = 64;
/// Bounded per-stream newest-wins ring for ephemeral presence frames; never overflows or lags durable events.
const EPHEMERAL_QUEUE_CAPACITY: usize = 32;

#[inline]
pub(crate) fn hex_to_digest(hex_str: &str) -> Option<[u8; 32]> {
    let b = hex_str.as_bytes();
    if b.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        let hi = hex_nibble(b[i * 2])?;
        let lo = hex_nibble(b[i * 2 + 1])?;
        out[i] = (hi << 4) | lo;
    }
    Some(out)
}

#[inline]
fn hex_nibble(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

#[inline]
pub(crate) fn sha256_digest(raw: &str) -> [u8; 32] {
    use sha2::Digest;
    sha2::Sha256::digest(raw.as_bytes()).into()
}

/// Compact zero-dependency O(1) slab indexed by `u32` (saves RAM vs `HashMap<u32, _>` at 1M connections).
struct Slab<T> {
    entries: Vec<Option<T>>,
    free: Vec<u32>,
    len: usize,
}

impl<T> Default for Slab<T> {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
            free: Vec::new(),
            len: 0,
        }
    }
}

impl<T> Slab<T> {
    fn insert(&mut self, val: T) -> u32 {
        self.len += 1;
        if let Some(idx) = self.free.pop() {
            self.entries[idx as usize] = Some(val);
            idx
        } else {
            let idx = self.entries.len() as u32;
            self.entries.push(Some(val));
            idx
        }
    }

    #[inline]
    fn get(&self, idx: u32) -> Option<&T> {
        self.entries.get(idx as usize).and_then(Option::as_ref)
    }

    #[inline]
    fn get_mut(&mut self, idx: u32) -> Option<&mut T> {
        self.entries.get_mut(idx as usize).and_then(Option::as_mut)
    }

    fn remove(&mut self, idx: u32) -> Option<T> {
        let slot = self.entries.get_mut(idx as usize)?;
        let prev = slot.take()?;
        self.len -= 1;
        self.free.push(idx);
        Some(prev)
    }

    #[inline]
    fn is_empty(&self) -> bool {
        self.len == 0
    }
}

struct QueuedFrame {
    seq: u64,
    ephemeral: bool,
    bytes: Bytes,
}

#[derive(Default)]
struct ConnBuffers {
    frames: VecDeque<QueuedFrame>,
    ephemeral: VecDeque<Bytes>,
}

/// Lazily allocates frame/ephemeral ring buffers on first delivery so idle connections stay 56 bytes smaller
/// (~560 MiB saved across 10M idle connections).
struct ConnQueue {
    pending: Option<Box<ConnBuffers>>,
    lagged: bool,
    last_pushed_seq: u64,
    last_pushed_ephemeral: u64,
    waker: Option<std::task::Waker>,
}

impl ConnQueue {
    #[inline]
    fn buffers_mut(&mut self) -> &mut ConnBuffers {
        self.pending.get_or_insert_with(|| Box::new(ConnBuffers::default()))
    }

    #[inline]
    fn clear_all(&mut self) {
        self.pending = None;
    }

    #[inline]
    fn clear_frames(&mut self) {
        if let Some(b) = &mut self.pending {
            b.frames.clear();
            if b.ephemeral.is_empty() {
                self.pending = None;
            }
        }
    }

    #[inline]
    fn pop_next(&mut self) -> Option<QueuedFrame> {
        let b = self.pending.as_mut()?;
        if let Some(item) = b.frames.pop_front() {
            if b.frames.is_empty() && b.frames.capacity() > 16 {
                b.frames.shrink_to(8);
            }
            Some(item)
        } else {
            let ev = b.ephemeral.pop_front().map(|bytes| QueuedFrame {
                seq: 0,
                ephemeral: true,
                bytes,
            });
            if b.ephemeral.is_empty() && b.ephemeral.capacity() > 16 {
                b.ephemeral.shrink_to(8);
            }
            ev
        }
    }

    #[cfg(test)]
    #[inline]
    fn frames_len(&self) -> usize {
        self.pending.as_ref().map_or(0, |b| b.frames.len())
    }

    #[cfg(test)]
    #[inline]
    fn ephemeral_len(&self) -> usize {
        self.pending.as_ref().map_or(0, |b| b.ephemeral.len())
    }
}

/// Identity hasher for `u64` keys derived from cryptographic SHA-256 token prefixes (avoids SipHash with zero DoS risk).
#[derive(Default)]
struct IdentityU64Hasher(u64);

impl std::hash::Hasher for IdentityU64Hasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        if bytes.len() >= 8 {
            self.0 = u64::from_ne_bytes(bytes[..8].try_into().unwrap_or([0; 8]));
        }
    }
    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.0 = i;
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}

type BuildIdentityU64 = std::hash::BuildHasherDefault<IdentityU64Hasher>;

const FLAG_REVOKED: u8 = 1 << 0;
const FLAG_SCOPES_DIRTY: u8 = 1 << 1;
const FLAG_ADMIN: u8 = 1 << 2;
const FLAG_APPROVER: u8 = 1 << 3;

#[inline]
fn token_key(digest: &[u8; 32]) -> u64 {
    u64::from_le_bytes([
        digest[0], digest[1], digest[2], digest[3], digest[4], digest[5], digest[6], digest[7],
    ])
}

/// A single connection stays inline in both the user and token indexes.
enum ConnIds {
    One(u32),
    #[expect(
        clippy::box_collection,
        reason = "Keep the common entry small while retaining spare capacity for multi-tab users"
    )]
    Many(Box<Vec<u32>>),
}

const _: () = assert!(std::mem::size_of::<ConnIds>() <= 16);

impl ConnIds {
    #[inline]
    fn as_slice(&self) -> &[u32] {
        match self {
            Self::One(id) => std::slice::from_ref(id),
            Self::Many(v) => v.as_slice(),
        }
    }

    #[inline]
    fn push(&mut self, id: u32) {
        match self {
            Self::One(first) => {
                if *first != id {
                    *self = Self::Many(Box::new(vec![*first, id]));
                }
            }
            Self::Many(v) => {
                if !v.contains(&id) {
                    v.push(id);
                }
            }
        }
    }

    /// Removes `id`; returns `true` if the collection is now empty.
    #[inline]
    fn remove(&mut self, id: u32) -> bool {
        match self {
            Self::One(first) => *first == id,
            Self::Many(v) => {
                vec_remove_u32(v, id);
                if v.is_empty() {
                    true
                } else {
                    if v.len() == 1 {
                        *self = Self::One(v[0]);
                    }
                    false
                }
            }
        }
    }

    fn to_vec(&self) -> Vec<u32> {
        self.as_slice().to_vec()
    }
}

fn map_insert_conn_id<K: Eq + std::hash::Hash, S: std::hash::BuildHasher>(
    map: &mut HashMap<K, ConnIds, S>,
    key: K,
    id: u32,
) {
    match map.entry(key) {
        std::collections::hash_map::Entry::Vacant(e) => {
            e.insert(ConnIds::One(id));
        }
        std::collections::hash_map::Entry::Occupied(mut e) => {
            e.get_mut().push(id);
        }
    }
}

fn map_remove_conn_id<K, Q, S>(map: &mut HashMap<K, ConnIds, S>, key: &Q, id: u32)
where
    K: Eq + std::hash::Hash + std::borrow::Borrow<Q>,
    Q: Eq + std::hash::Hash + ?Sized,
    S: std::hash::BuildHasher,
{
    let empty = match map.get_mut(key) {
        Some(ids) => ids.remove(id),
        None => false,
    };
    if empty {
        map.remove(key);
    }
}

/// Slim per-connection push mailbox (~104 bytes; zero heap allocation while idle).
struct StreamConn {
    user_id: Arc<str>,
    token_digest: [u8; 32],
    phase: u8,
    flags: std::sync::atomic::AtomicU8,
    /// Index inside `OrgTopics::phases[phase]` for O(1) disconnect (fits in existing 6-byte padding).
    phase_pos: std::sync::atomic::AtomicU32,
    queue: Mutex<ConnQueue>,
}

impl StreamConn {
    fn new(user_id: Arc<str>, token_digest: [u8; 32], phase: u8, head: u64, is_admin: bool, is_approver: bool) -> Self {
        let mut f = 0u8;
        if is_admin {
            f |= FLAG_ADMIN;
        }
        if is_approver {
            f |= FLAG_APPROVER;
        }
        Self {
            user_id,
            token_digest,
            phase,
            flags: std::sync::atomic::AtomicU8::new(f),
            phase_pos: std::sync::atomic::AtomicU32::new(u32::MAX),
            queue: Mutex::new(ConnQueue {
                pending: None,
                lagged: false,
                last_pushed_seq: head,
                last_pushed_ephemeral: 0,
                waker: None,
            }),
        }
    }

    #[inline]
    fn is_revoked(&self) -> bool {
        (self.flags.load(Ordering::Acquire) & FLAG_REVOKED) != 0
    }

    #[inline]
    fn set_revoked(&self) {
        self.flags.fetch_or(FLAG_REVOKED, Ordering::Release);
    }

    #[inline]
    fn set_scopes_dirty(&self) {
        self.flags.fetch_or(FLAG_SCOPES_DIRTY, Ordering::Release);
    }

    #[inline]
    fn take_scopes_dirty(&self) -> bool {
        (self.flags.fetch_and(!FLAG_SCOPES_DIRTY, Ordering::AcqRel) & FLAG_SCOPES_DIRTY) != 0
    }

    #[inline]
    fn is_admin(&self) -> bool {
        (self.flags.load(Ordering::Acquire) & FLAG_ADMIN) != 0
    }

    #[inline]
    fn is_approver(&self) -> bool {
        (self.flags.load(Ordering::Acquire) & FLAG_APPROVER) != 0
    }

    #[inline]
    fn set_roles(&self, admin: bool, approver: bool) {
        let mut cur = self.flags.load(Ordering::Relaxed);
        loop {
            let mut next = cur & !(FLAG_ADMIN | FLAG_APPROVER);
            if admin {
                next |= FLAG_ADMIN;
            }
            if approver {
                next |= FLAG_APPROVER;
            }
            match self.flags.compare_exchange_weak(cur, next, Ordering::Release, Ordering::Relaxed) {
                Ok(_) => break,
                Err(a) => cur = a,
            }
        }
    }

    #[inline]
    fn wake(&self) {
        let w = self.queue.lock().unwrap_or_else(|e| e.into_inner()).waker.take();
        if let Some(w) = w {
            w.wake();
        }
    }

    /// Push a pre-encoded SSE frame; deduplicates in O(1) across overlapping topic sets.
    /// Ephemeral presence frames go into a separate newest-wins ring so bursts can never lag or drop durable events.
    #[inline]
    fn push_frame(&self, seq: u64, ephemeral_id: u64, bytes: &Bytes) {
        let waker = {
            let mut q = self.queue.lock().unwrap_or_else(|e| e.into_inner());
            if q.lagged {
                return;
            }
            if ephemeral_id != 0 {
                if q.last_pushed_ephemeral == ephemeral_id {
                    return;
                }
                q.last_pushed_ephemeral = ephemeral_id;
                let buf = q.buffers_mut();
                if buf.ephemeral.len() >= EPHEMERAL_QUEUE_CAPACITY {
                    buf.ephemeral.pop_front();
                }
                buf.ephemeral.push_back(bytes.clone());
            } else {
                if seq <= q.last_pushed_seq {
                    return;
                }
                q.last_pushed_seq = seq;
                let over_cap = q
                    .pending
                    .as_ref()
                    .is_some_and(|b| b.frames.len() >= CONN_QUEUE_CAPACITY);
                if over_cap {
                    q.lagged = true;
                    q.clear_frames();
                } else {
                    q.buffers_mut().frames.push_back(QueuedFrame {
                        seq,
                        ephemeral: false,
                        bytes: bytes.clone(),
                    });
                }
            }
            q.waker.take()
        };
        if let Some(w) = waker {
            w.wake();
        }
    }
}

type ScopeIds = Vec<Arc<str>>;

#[derive(Default)]
struct ExtraScopes {
    workspaces: ScopeIds,
    projects: ScopeIds,
    conversations: ScopeIds,
}

/// Compact per-connection membership record (32 bytes inline, zero extra heap allocation for single-workspace users).
struct ConnEntry {
    conn: Arc<StreamConn>,
    primary_ws: Option<Arc<str>>,
    extra: Option<Box<ExtraScopes>>,
}

impl ConnEntry {
    #[inline]
    fn has_workspace(&self, w: &str) -> bool {
        if self.primary_ws.as_deref() == Some(w) {
            return true;
        }
        self.extra
            .as_deref()
            .is_some_and(|e| e.workspaces.iter().any(|x| x.as_ref() == w))
    }

    #[inline]
    fn has_project(&self, p: &str) -> bool {
        self.extra
            .as_deref()
            .is_some_and(|e| e.projects.iter().any(|x| x.as_ref() == p))
    }

    fn add_workspace(&mut self, w: Arc<str>) {
        if self.has_workspace(w.as_ref()) {
            return;
        }
        if self.primary_ws.is_none() {
            self.primary_ws = Some(w);
        } else {
            self.extra.get_or_insert_with(Default::default).workspaces.push(w);
        }
    }

    fn remove_workspace(&mut self, w: &str) {
        if self.primary_ws.as_deref() == Some(w) {
            self.primary_ws = self.extra.as_deref_mut().and_then(|e| e.workspaces.pop());
        } else if let Some(e) = self.extra.as_deref_mut() {
            e.workspaces.retain(|x| x.as_ref() != w);
        }
    }

    fn add_project(&mut self, p: Arc<str>) {
        if !self.has_project(p.as_ref()) {
            self.extra.get_or_insert_with(Default::default).projects.push(p);
        }
    }

    fn remove_project(&mut self, p: &str) {
        if let Some(e) = self.extra.as_deref_mut() {
            e.projects.retain(|x| x.as_ref() != p);
        }
    }

    fn add_conversation(&mut self, c: Arc<str>) {
        let e = self.extra.get_or_insert_with(Default::default);
        if !e.conversations.contains(&c) {
            e.conversations.push(c);
        }
    }

    fn remove_conversation(&mut self, c: &str) {
        if let Some(e) = self.extra.as_deref_mut() {
            e.conversations.retain(|x| x.as_ref() != c);
        }
    }

    fn take_ws_and_proj(&mut self) -> (ScopeIds, ScopeIds) {
        let mut ws = Vec::new();
        if let Some(w) = self.primary_ws.take() {
            ws.push(w);
        }
        let mut proj = Vec::new();
        if let Some(e) = self.extra.as_deref_mut() {
            ws.append(&mut e.workspaces);
            proj = std::mem::take(&mut e.projects);
        }
        (ws, proj)
    }

    fn take_all_scopes(&mut self) -> (ScopeIds, ScopeIds, ScopeIds) {
        let mut ws = Vec::new();
        if let Some(w) = self.primary_ws.take() {
            ws.push(w);
        }
        if let Some(e) = self.extra.take() {
            ws.extend(e.workspaces);
            (ws, e.projects, e.conversations)
        } else {
            (ws, Vec::new(), Vec::new())
        }
    }
}

struct OrgTopics {
    conns: Slab<ConnEntry>,
    by_user: HashMap<Arc<str>, ConnIds>,
    /// Keyed by 64-bit token digest prefix (full 256-bit digest verified on `StreamConn`), using an identity hasher.
    by_token: HashMap<u64, ConnIds, BuildIdentityU64>,
    /// All active connections partitioned across the 64 keepalive wheel phases (64x less wake CPU, 0 extra RAM).
    phases: [Vec<u32>; KEEPALIVE_PHASES],
    org_admins: Vec<u32>,
    org_approvers: Vec<u32>,
    workspaces: HashMap<Arc<str>, Vec<u32>>,
    projects: HashMap<Arc<str>, Vec<u32>>,
    conversations: HashMap<Arc<str>, Vec<(u32, i64)>>,
    /// Project -> parent workspace id, so project events reach workspace members even when `ev.workspace_id` is `None`.
    project_parent_ws: HashMap<Arc<str>, Arc<str>>,
    /// Intern pool for workspace/project/conversation IDs inside this org to save RAM across 1M connections.
    intern: HashMap<Arc<str>, ()>,
}

impl Default for OrgTopics {
    fn default() -> Self {
        Self {
            conns: Slab::default(),
            by_user: HashMap::new(),
            by_token: HashMap::with_hasher(BuildIdentityU64::default()),
            phases: std::array::from_fn(|_| Vec::new()),
            org_admins: Vec::new(),
            org_approvers: Vec::new(),
            workspaces: HashMap::new(),
            projects: HashMap::new(),
            conversations: HashMap::new(),
            project_parent_ws: HashMap::new(),
            intern: HashMap::new(),
        }
    }
}

fn vec_remove_u32(v: &mut Vec<u32>, id: u32) {
    if let Some(pos) = v.iter().position(|&x| x == id) {
        v.swap_remove(pos);
    }
}

fn vec_push_unique_u32(v: &mut Vec<u32>, id: u32) {
    if !v.contains(&id) {
        v.push(id);
    }
}

/// Maintains `(conn_id, floor)` sorted ascending by `floor` so `Audience::Message` skips late-joiners via binary search!
#[inline]
fn conv_upsert_sorted(v: &mut Vec<(u32, i64)>, id: u32, floor: i64, take_min: bool) {
    let target_floor = if let Some(pos) = v.iter().position(|(cid, _)| *cid == id) {
        let cur = v[pos].1;
        let next = if take_min { cur.min(floor) } else { floor };
        if next == cur {
            return;
        }
        v.remove(pos);
        next
    } else {
        floor
    };
    let idx = v.partition_point(|&(_, f)| f <= target_floor);
    v.insert(idx, (id, target_floor));
}

#[inline]
fn conv_remove_sorted(v: &mut Vec<(u32, i64)>, id: u32) {
    if let Some(pos) = v.iter().position(|(cid, _)| *cid == id) {
        v.remove(pos);
    }
}

impl OrgTopics {
    fn intern_str(&mut self, s: &str) -> Arc<str> {
        if let Some((existing, _)) = self.intern.get_key_value(s) {
            return existing.clone();
        }
        let arc: Arc<str> = Arc::from(s);
        self.intern.insert(arc.clone(), ());
        arc
    }

    fn register(&mut self, conn: Arc<StreamConn>, scopes: &StreamScopes) -> u32 {
        let mut primary_ws = None;
        let mut extra_ws = Vec::new();
        for (i, w) in scopes.workspaces.iter().enumerate() {
            let arc = self.intern_str(w);
            if i == 0 {
                primary_ws = Some(arc);
            } else {
                extra_ws.push(arc);
            }
        }
        let mut proj_arcs = Vec::with_capacity(scopes.projects.len());
        for (p, parent_w) in &scopes.projects {
            let p_arc = self.intern_str(p);
            let w_arc = self.intern_str(parent_w);
            self.project_parent_ws.entry(p_arc.clone()).or_insert(w_arc);
            proj_arcs.push(p_arc);
        }
        let mut conv_arcs = Vec::with_capacity(scopes.conversations.len());
        for (c, _) in &scopes.conversations {
            conv_arcs.push(self.intern_str(c));
        }
        let user_id = conn.user_id.clone();
        let tkey = token_key(&conn.token_digest);
        let phase = (conn.phase as usize) & (KEEPALIVE_PHASES - 1);
        let is_admin = conn.is_admin();
        let is_approver = conn.is_approver();
        let phase_pos = self.phases[phase].len() as u32;
        conn.phase_pos.store(phase_pos, Ordering::Relaxed);

        // Populate topic indices before moving arcs into ConnEntry (zero redundant Vec clones!).
        let extra = if extra_ws.is_empty() && proj_arcs.is_empty() && conv_arcs.is_empty() {
            None
        } else {
            Some(Box::new(ExtraScopes {
                workspaces: extra_ws.clone(),
                projects: proj_arcs.clone(),
                conversations: conv_arcs.clone(),
            }))
        };
        let primary_ws_clone = primary_ws.clone();
        let id = self.conns.insert(ConnEntry {
            conn,
            primary_ws,
            extra,
        });
        map_insert_conn_id(&mut self.by_user, user_id, id);
        map_insert_conn_id(&mut self.by_token, tkey, id);
        self.phases[phase].push(id);
        if is_admin {
            self.org_admins.push(id);
        }
        if is_approver {
            self.org_approvers.push(id);
        }
        if let Some(w) = primary_ws_clone {
            self.workspaces.entry(w).or_default().push(id);
        }
        for w in extra_ws {
            self.workspaces.entry(w).or_default().push(id);
        }
        for p in proj_arcs {
            self.projects.entry(p).or_default().push(id);
        }
        for (c, &(_, floor)) in conv_arcs.into_iter().zip(&scopes.conversations) {
            conv_upsert_sorted(self.conversations.entry(c).or_default(), id, floor, false);
        }
        id
    }

    fn unregister(&mut self, id: u32) {
        let Some(mut entry) = self.conns.remove(id) else { return };
        map_remove_conn_id(&mut self.by_user, entry.conn.user_id.as_ref(), id);
        map_remove_conn_id(&mut self.by_token, &token_key(&entry.conn.token_digest), id);
        let phase = (entry.conn.phase as usize) & (KEEPALIVE_PHASES - 1);
        let pos = entry.conn.phase_pos.load(Ordering::Relaxed) as usize;
        let bucket = &mut self.phases[phase];
        if pos < bucket.len() && bucket[pos] == id {
            bucket.swap_remove(pos);
            if pos < bucket.len() {
                let swapped_id = bucket[pos];
                if let Some(swapped) = self.conns.get(swapped_id) {
                    swapped.conn.phase_pos.store(pos as u32, Ordering::Relaxed);
                }
            }
        } else {
            vec_remove_u32(bucket, id);
        }
        if entry.conn.is_admin() {
            vec_remove_u32(&mut self.org_admins, id);
        }
        if entry.conn.is_approver() {
            vec_remove_u32(&mut self.org_approvers, id);
        }
        let (ws, projs, convs) = entry.take_all_scopes();
        for w in ws {
            if let Some(v) = self.workspaces.get_mut(&w) {
                vec_remove_u32(v, id);
                if v.is_empty() {
                    self.workspaces.remove(&w);
                }
            }
        }
        for p in projs {
            if let Some(v) = self.projects.get_mut(&p) {
                vec_remove_u32(v, id);
                if v.is_empty() {
                    self.projects.remove(&p);
                }
            }
        }
        for c in convs {
            if let Some(v) = self.conversations.get_mut(&c) {
                conv_remove_sorted(v, id);
                if v.is_empty() {
                    self.conversations.remove(&c);
                }
            }
        }
        if self.conns.is_empty() {
            self.intern.clear();
            self.project_parent_ws.clear();
        }
    }

    fn replace_scopes(&mut self, id: u32, scopes: &StreamScopes) {
        if !scopes.active {
            if let Some(entry) = self.conns.get(id) {
                entry.conn.set_revoked();
                entry.conn.wake();
            }
            return;
        }
        let Some(old) = self.conns.get_mut(id) else { return };
        let was_admin = old.conn.is_admin();
        let was_approver = old.conn.is_approver();
        old.conn.set_roles(scopes.is_admin, scopes.is_approver);
        let (old_ws, old_proj, old_conv) = old.take_all_scopes();

        if scopes.is_admin != was_admin {
            if scopes.is_admin {
                vec_push_unique_u32(&mut self.org_admins, id);
            } else {
                vec_remove_u32(&mut self.org_admins, id);
            }
        }
        if scopes.is_approver != was_approver {
            if scopes.is_approver {
                vec_push_unique_u32(&mut self.org_approvers, id);
            } else {
                vec_remove_u32(&mut self.org_approvers, id);
            }
        }
        for w in old_ws {
            if let Some(v) = self.workspaces.get_mut(&w) {
                vec_remove_u32(v, id);
                if v.is_empty() {
                    self.workspaces.remove(&w);
                }
            }
        }
        for p in old_proj {
            if let Some(v) = self.projects.get_mut(&p) {
                vec_remove_u32(v, id);
                if v.is_empty() {
                    self.projects.remove(&p);
                }
            }
        }
        for c in old_conv {
            if let Some(v) = self.conversations.get_mut(&c) {
                conv_remove_sorted(v, id);
                if v.is_empty() {
                    self.conversations.remove(&c);
                }
            }
        }

        let mut primary_ws = None;
        let mut extra_ws = Vec::new();
        for (i, w) in scopes.workspaces.iter().enumerate() {
            let arc = self.intern_str(w);
            vec_push_unique_u32(self.workspaces.entry(arc.clone()).or_default(), id);
            if i == 0 {
                primary_ws = Some(arc);
            } else {
                extra_ws.push(arc);
            }
        }
        let mut new_proj = Vec::with_capacity(scopes.projects.len());
        for (p, parent_w) in &scopes.projects {
            let p_arc = self.intern_str(p);
            let w_arc = self.intern_str(parent_w);
            self.project_parent_ws.entry(p_arc.clone()).or_insert(w_arc);
            vec_push_unique_u32(self.projects.entry(p_arc.clone()).or_default(), id);
            new_proj.push(p_arc);
        }
        let mut new_conv = Vec::with_capacity(scopes.conversations.len());
        for (c, floor) in &scopes.conversations {
            let c_arc = self.intern_str(c);
            conv_upsert_sorted(self.conversations.entry(c_arc.clone()).or_default(), id, *floor, false);
            new_conv.push(c_arc);
        }
        if let Some(entry) = self.conns.get_mut(id) {
            entry.primary_ws = primary_ws;
            entry.extra = if extra_ws.is_empty() && new_proj.is_empty() && new_conv.is_empty() {
                None
            } else {
                Some(Box::new(ExtraScopes {
                    workspaces: extra_ws,
                    projects: new_proj,
                    conversations: new_conv,
                }))
            };
        }
    }

    #[inline]
    fn conn_sees_scope(&self, entry: &ConnEntry, ws: Option<&str>, proj: Option<&str>) -> bool {
        if entry.conn.is_admin() {
            return true;
        }
        match (proj, ws) {
            (Some(p), w_opt) => {
                if entry.has_project(p) {
                    return true;
                }
                let parent_w = w_opt.or_else(|| self.project_parent_ws.get(p).map(Arc::as_ref));
                parent_w.is_some_and(|w| entry.has_workspace(w))
            }
            (None, Some(w)) => entry.has_workspace(w),
            (None, None) => true,
        }
    }

    #[inline]
    fn conn_sees_audience(&self, id: u32, audience: &Audience, ev: &Event) -> bool {
        let Some(entry) = self.conns.get(id) else { return false };
        match audience {
            Audience::Org => true,
            Audience::OrgAdmin => entry.conn.is_admin(),
            Audience::Workspace(w) => entry.conn.is_admin() || entry.has_workspace(w.as_str()),
            Audience::Project(p) => {
                self.conn_sees_scope(entry, ev.workspace_id.as_deref(), Some(p.as_str()))
            }
            Audience::AgentRequest { routed_to, requester } => {
                if entry.conn.user_id.as_ref() == requester.as_str() {
                    true
                } else if routed_to == "approver" {
                    entry.conn.is_approver()
                } else {
                    entry.conn.is_admin()
                }
            }
            Audience::Conversation(cid) => {
                self.conversations
                    .get(cid.as_str())
                    .is_some_and(|list| list.iter().any(|(c, _)| *c == id))
                    && self.conn_sees_scope(entry, ev.workspace_id.as_deref(), ev.project_id.as_deref())
            }
            Audience::Message(cid, msg_seq) => {
                self.conversations
                    .get(cid.as_str())
                    .is_some_and(|list| list.iter().any(|(c, floor)| *c == id && *msg_seq > *floor))
                    && self.conn_sees_scope(entry, ev.workspace_id.as_deref(), ev.project_id.as_deref())
            }
            Audience::Owner { scope, owner } => {
                entry.conn.user_id.as_ref() == owner.as_str() && self.conn_sees_audience(id, scope, ev)
            }
            Audience::NotOwner { scope, owner } => {
                entry.conn.user_id.as_ref() != owner.as_str() && self.conn_sees_audience(id, scope, ev)
            }
        }
    }

    /// Push `ev` ONLY to the live connections matching `ev.audience`. Zero wakeups for non-members!
    fn dispatch(&self, ev: &Event, ephemeral_id: u64) {
        if self.conns.is_empty() {
            return;
        }
        self.dispatch_audience(ev, &ev.audience, ephemeral_id, None);
    }

    fn dispatch_audience(&self, ev: &Event, audience: &Audience, ephemeral_id: u64, skip_user: Option<&str>) {
        let mut frame: Option<Bytes> = None;
        let mut push_id = |cid: u32| {
            let Some(entry) = self.conns.get(cid) else { return };
            if entry.conn.is_revoked() {
                return;
            }
            if let Some(skip) = skip_user {
                if entry.conn.user_id.as_ref() == skip {
                    return;
                }
            }
            let bytes = frame.get_or_insert_with(|| ev.to_sse_bytes());
            entry.conn.push_frame(ev.seq, ephemeral_id, bytes);
        };
        match audience {
            Audience::Org => {
                for bucket in &self.phases {
                    for &cid in bucket {
                        push_id(cid);
                    }
                }
            }
            Audience::OrgAdmin => {
                for &cid in &self.org_admins {
                    push_id(cid);
                }
            }
            Audience::Workspace(ws) => {
                if let Some(list) = self.workspaces.get(ws.as_str()) {
                    for &cid in list {
                        push_id(cid);
                    }
                }
                for &cid in &self.org_admins {
                    push_id(cid);
                }
            }
            Audience::Project(p) => {
                if let Some(list) = self.projects.get(p.as_str()) {
                    for &cid in list {
                        push_id(cid);
                    }
                }
                let parent_ws = ev
                    .workspace_id
                    .as_deref()
                    .or_else(|| self.project_parent_ws.get(p.as_str()).map(Arc::as_ref));
                if let Some(ws) = parent_ws {
                    if let Some(list) = self.workspaces.get(ws) {
                        for &cid in list {
                            push_id(cid);
                        }
                    }
                }
                for &cid in &self.org_admins {
                    push_id(cid);
                }
            }
            Audience::AgentRequest { routed_to, requester } => {
                let reviewers = if routed_to == "approver" {
                    &self.org_approvers
                } else {
                    &self.org_admins
                };
                for &cid in reviewers {
                    push_id(cid);
                }
                if let Some(list) = self.by_user.get(requester.as_str()) {
                    for &cid in list.as_slice() {
                        push_id(cid);
                    }
                }
            }
            Audience::Conversation(cid) => {
                if let Some(list) = self.conversations.get(cid.as_str()) {
                    for &(conn_id, _) in list {
                        if let Some(entry) = self.conns.get(conn_id) {
                            if self.conn_sees_scope(entry, ev.workspace_id.as_deref(), ev.project_id.as_deref()) {
                                push_id(conn_id);
                            }
                        }
                    }
                }
            }
            Audience::Message(cid, msg_seq) => {
                if let Some(list) = self.conversations.get(cid.as_str()) {
                    // Sorted ascending by floor: binary-search exact cutoff so late-joiners are never scanned!
                    let eligible = list.partition_point(|&(_, floor)| floor < *msg_seq);
                    for &(conn_id, _) in &list[..eligible] {
                        if let Some(entry) = self.conns.get(conn_id) {
                            if self.conn_sees_scope(entry, ev.workspace_id.as_deref(), ev.project_id.as_deref()) {
                                push_id(conn_id);
                            }
                        }
                    }
                }
            }
            Audience::Owner { scope, owner } => {
                if let Some(list) = self.by_user.get(owner.as_str()) {
                    for &cid in list.as_slice() {
                        if self.conn_sees_audience(cid, scope, ev) {
                            push_id(cid);
                        }
                    }
                }
            }
            Audience::NotOwner { scope, owner } => {
                self.dispatch_audience(ev, scope, ephemeral_id, Some(owner.as_str()));
            }
        }
    }

    fn apply_delta(&mut self, org_id: &str, delta: &MembershipDelta) {
        match delta {
            MembershipDelta::OrgMember { org_id: target_org, user_id, is_admin, is_approver, active } => {
                if target_org != org_id {
                    return;
                }
                let Some(cids) = self.by_user.get(user_id.as_str()).map(ConnIds::to_vec) else { return };
                for cid in cids {
                    if !active {
                        if let Some(entry) = self.conns.get(cid) {
                            entry.conn.set_revoked();
                            entry.conn.wake();
                        }
                    } else if let Some(entry) = self.conns.get(cid) {
                        entry.conn.set_roles(*is_admin, *is_approver);
                        if *is_admin {
                            vec_push_unique_u32(&mut self.org_admins, cid);
                        } else {
                            vec_remove_u32(&mut self.org_admins, cid);
                        }
                        if *is_approver {
                            vec_push_unique_u32(&mut self.org_approvers, cid);
                        } else {
                            vec_remove_u32(&mut self.org_approvers, cid);
                        }
                    }
                }
            }
            MembershipDelta::ScopeAdd { org_id: target_org, scope, scope_id, user_id } => {
                if target_org.as_deref().is_some_and(|t| t != org_id) {
                    return;
                }
                let Some(cids) = self.by_user.get(user_id.as_str()).map(ConnIds::to_vec) else { return };
                let s_arc = self.intern_str(scope_id);
                for cid in cids {
                    match scope {
                        MemberScope::Workspace => {
                            vec_push_unique_u32(self.workspaces.entry(s_arc.clone()).or_default(), cid);
                            if let Some(entry) = self.conns.get_mut(cid) {
                                entry.add_workspace(s_arc.clone());
                            }
                        }
                        MemberScope::Project => {
                            vec_push_unique_u32(self.projects.entry(s_arc.clone()).or_default(), cid);
                            if let Some(entry) = self.conns.get_mut(cid) {
                                entry.add_project(s_arc.clone());
                            }
                        }
                    }
                }
            }
            MembershipDelta::ScopeRemove { org_id: target_org, scope, scope_id, user_id } => {
                if target_org.as_deref().is_some_and(|t| t != org_id) {
                    return;
                }
                let Some(cids) = self.by_user.get(user_id.as_str()).map(ConnIds::to_vec) else { return };
                for cid in cids {
                    match scope {
                        MemberScope::Workspace => {
                            if let Some(v) = self.workspaces.get_mut(scope_id.as_str()) {
                                vec_remove_u32(v, cid);
                                if v.is_empty() {
                                    self.workspaces.remove(scope_id.as_str());
                                }
                            }
                            if let Some(entry) = self.conns.get_mut(cid) {
                                entry.remove_workspace(scope_id.as_str());
                            }
                        }
                        MemberScope::Project => {
                            if let Some(v) = self.projects.get_mut(scope_id.as_str()) {
                                vec_remove_u32(v, cid);
                                if v.is_empty() {
                                    self.projects.remove(scope_id.as_str());
                                }
                            }
                            if let Some(entry) = self.conns.get_mut(cid) {
                                entry.remove_project(scope_id.as_str());
                            }
                        }
                    }
                }
            }
            MembershipDelta::RemoveUserFromOrgScopes { org_id: target_org, user_id } => {
                if target_org != org_id {
                    return;
                }
                let Some(cids) = self.by_user.get(user_id.as_str()).map(ConnIds::to_vec) else { return };
                for cid in cids {
                    let (old_ws, old_proj) = match self.conns.get_mut(cid) {
                        Some(entry) => entry.take_ws_and_proj(),
                        None => continue,
                    };
                    for w in old_ws {
                        if let Some(v) = self.workspaces.get_mut(&w) {
                            vec_remove_u32(v, cid);
                            if v.is_empty() {
                                self.workspaces.remove(&w);
                            }
                        }
                    }
                    for p in old_proj {
                        if let Some(v) = self.projects.get_mut(&p) {
                            vec_remove_u32(v, cid);
                            if v.is_empty() {
                                self.projects.remove(&p);
                            }
                        }
                    }
                }
            }
            MembershipDelta::ConvAdd { org_id: target_org, conv_id, user_id, from_seq } => {
                if target_org.as_deref().is_some_and(|t| t != org_id) {
                    return;
                }
                let Some(cids) = self.by_user.get(user_id.as_str()).map(ConnIds::to_vec) else { return };
                let c_arc = self.intern_str(conv_id);
                let list = self.conversations.entry(c_arc.clone()).or_default();
                for cid in cids {
                    conv_upsert_sorted(list, cid, *from_seq, true);
                    if let Some(entry) = self.conns.get_mut(cid) {
                        entry.add_conversation(c_arc.clone());
                    }
                }
            }
            MembershipDelta::ConvSetFloor { org_id: target_org, conv_id, user_id, floor } => {
                if target_org.as_deref().is_some_and(|t| t != org_id) {
                    return;
                }
                let Some(cids) = self.by_user.get(user_id.as_str()).map(ConnIds::to_vec) else { return };
                match floor {
                    Some(f) => {
                        let c_arc = self.intern_str(conv_id);
                        let list = self.conversations.entry(c_arc.clone()).or_default();
                        for cid in cids {
                            conv_upsert_sorted(list, cid, *f, false);
                            if let Some(entry) = self.conns.get_mut(cid) {
                                entry.add_conversation(c_arc.clone());
                            }
                        }
                    }
                    None => {
                        for cid in cids {
                            if let Some(list) = self.conversations.get_mut(conv_id.as_str()) {
                                conv_remove_sorted(list, cid);
                                if list.is_empty() {
                                    self.conversations.remove(conv_id.as_str());
                                }
                            }
                            if let Some(entry) = self.conns.get_mut(cid) {
                                entry.remove_conversation(conv_id.as_str());
                            }
                        }
                    }
                }
            }
            MembershipDelta::ProjectCreated { org_id: target_org, project_id, workspace_id } => {
                if target_org != org_id || self.conns.is_empty() {
                    return;
                }
                let p_arc = self.intern_str(project_id);
                let w_arc = self.intern_str(workspace_id);
                self.project_parent_ws.insert(p_arc, w_arc);
            }
        }
    }

    fn revoke_tokens(&self, digests: &[[u8; 32]]) {
        for d in digests {
            if let Some(cids) = self.by_token.get(&token_key(d)) {
                for &cid in cids.as_slice() {
                    if let Some(entry) = self.conns.get(cid) {
                        if entry.conn.token_digest == *d {
                            entry.conn.set_revoked();
                            entry.conn.wake();
                        }
                    }
                }
            }
        }
    }

    fn mark_all_scopes_dirty(&self) {
        for bucket in &self.phases {
            for &cid in bucket {
                if let Some(entry) = self.conns.get(cid) {
                    entry.conn.set_scopes_dirty();
                    entry.conn.wake();
                }
            }
        }
    }

    fn wake_phase(&self, phase: u8, all: bool) {
        if all {
            self.wake_all();
            return;
        }
        for &cid in &self.phases[(phase as usize) & (KEEPALIVE_PHASES - 1)] {
            if let Some(entry) = self.conns.get(cid) {
                entry.conn.wake();
            }
        }
    }

    fn wake_all(&self) {
        for bucket in &self.phases {
            for &cid in bucket {
                if let Some(entry) = self.conns.get(cid) {
                    entry.conn.wake();
                }
            }
        }
    }
}

/// Per-org event log, legacy broadcast channel, and 1M-scale topic-routed push registry.
struct OrgLog {
    next: u64,
    buf: VecDeque<Arc<Event>>,
    // Legacy broadcast ring: only created when `EventHub::subscribe()` is called directly (unit tests).
    tx: Option<broadcast::Sender<Arc<Event>>>,
    /// When the log was made or last got an event (`now_ms`), for [`EventHub::prune_idle`].
    last_active: i64,
}

impl OrgLog {
    /// A log whose `seq` carries on after `head` (0 for an org with nothing yet).
    fn resuming(head: u64) -> Self {
        Self {
            next: head + 1,
            buf: VecDeque::new(),
            tx: None,
            last_active: now_ms(),
        }
    }

    fn head(&self) -> u64 {
        self.next - 1
    }
}

struct OrgBus {
    log: Mutex<OrgLog>,
    topics: RwLock<OrgTopics>,
    /// Lock-free mirror of `log.head()` so ephemeral presence publishes never lock `log`.
    head: AtomicU64,
    /// Lock-free mirror of `log.tx.is_some()` so presence skips locking `log` when no legacy broadcast listener exists.
    has_legacy: std::sync::atomic::AtomicBool,
    active_conns: std::sync::atomic::AtomicUsize,
    /// Who is here, for the next stream that opens. Goes with the bus, so only while somebody listens.
    people: Mutex<PeopleBeats>,
}

impl OrgBus {
    fn resuming(head: u64) -> Self {
        Self {
            log: Mutex::new(OrgLog::resuming(head)),
            topics: RwLock::new(OrgTopics::default()),
            head: AtomicU64::new(head),
            has_legacy: std::sync::atomic::AtomicBool::new(false),
            active_conns: std::sync::atomic::AtomicUsize::new(0),
            people: Mutex::new(PeopleBeats::default()),
        }
    }
}

/// An org's place in the hub: its live log or, once pruned, only the head that log reached. Keeping the head means
/// `seq` never restarts within a run, so a cursor from before the prune is still told to resync and never mistaken
/// for one in the new log.
#[derive(Clone)]
enum OrgSlot {
    Live(Arc<OrgBus>),
    Pruned(u64),
}

/// What the hub holds at one moment ([`EventHub::stats`]).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HubStats {
    /// Orgs with a live log, including those with no stream subscribers.
    pub live_orgs: usize,
    /// Orgs pruned down to their head.
    pub pruned_orgs: usize,
    /// Events kept in replay buffers, over every live org.
    pub buffered_events: usize,
}

/// What a new subscriber starts with.
pub struct Subscription {
    /// Buffered events after the cursor, oldest first. Not yet filtered by visibility.
    pub replay: Vec<Arc<Event>>,
    pub rx: broadcast::Receiver<Arc<Event>>,
    pub head: u64,
    /// The cursor cannot be honoured (events were dropped, or it is from before a restart): the client
    /// must refetch the state it keeps (board, policies, …).
    pub resync: bool,
}

/// The per-org event bus. Cheap to share: one lives in each [`Store`].
pub struct EventHub {
    logs: RwLock<crate::scale::FxMap<String, OrgSlot>>,
    epoch: i64,
    capacity: usize,
    keepalive_ms: AtomicU64,
    closed: watch::Sender<bool>,
    ephemeral_seq: AtomicU64,
    phase_cursor: AtomicU64,
    keepalive_gens: [AtomicU64; KEEPALIVE_PHASES],
    keepalive_started: std::sync::atomic::AtomicBool,
    keepalive_changed: tokio::sync::Notify,
    scale: std::sync::OnceLock<Arc<crate::scale::AdaptiveScaleHub>>,
    /// Counts the changes to what a person's streams hear, by a hash of the person ([`EventHub::hears_version`]).
    hears: [AtomicU64; HEARS_SHARDS],
}

const HEARS_SHARDS: usize = 256;

impl Default for EventHub {
    fn default() -> Self {
        Self::new()
    }
}

impl EventHub {
    pub fn new() -> Self {
        Self::with_capacity(REPLAY_CAPACITY)
    }

    pub fn with_capacity(capacity: usize) -> Self {
        Self {
            logs: RwLock::new(HashMap::with_hasher(crate::scale::BuildFxHasher)),
            epoch: now_ms(),
            capacity: capacity.max(1),
            keepalive_ms: AtomicU64::new(DEFAULT_KEEPALIVE.as_millis() as u64),
            closed: watch::channel(false).0,
            ephemeral_seq: AtomicU64::new(1),
            phase_cursor: AtomicU64::new(0),
            keepalive_gens: std::array::from_fn(|_| AtomicU64::new(0)),
            keepalive_started: std::sync::atomic::AtomicBool::new(false),
            keepalive_changed: tokio::sync::Notify::new(),
            scale: std::sync::OnceLock::new(),
            hears: std::array::from_fn(|_| AtomicU64::new(0)),
        }
    }

    fn hears(&self, user_id: &str) -> &AtomicU64 {
        use std::hash::BuildHasher;
        &self.hears[crate::scale::BuildFxHasher.hash_one(user_id) as usize % HEARS_SHARDS]
    }

    /// Changes when somebody joins or leaves what this person's streams hear. A stream reads what it hears from the database
    /// and puts it in place a moment later: with another version by then, it reads again, or it would put back what was before
    /// and never hear the conversation that somebody was added to in between.
    fn hears_version(&self, user_id: &str) -> u64 {
        self.hears(user_id).load(Ordering::SeqCst)
    }

    /// Attaches a unified [`crate::scale::AdaptiveScaleHub`] that automatically adapts from
    /// 10 users to 1 Trillion users & 1 Billion scopes. Zero cost when unattached (single pointer check).
    pub fn attach_scale(
        &self,
        hub: Arc<crate::scale::AdaptiveScaleHub>,
    ) -> Result<(), Arc<crate::scale::AdaptiveScaleHub>> {
        self.scale.set(hub)
    }

    /// Returns the attached [`crate::scale::AdaptiveScaleHub`], if federation is active.
    pub fn scale(&self) -> Option<&Arc<crate::scale::AdaptiveScaleHub>> {
        self.scale.get()
    }

    /// Lazily initializes and returns the unified [`crate::scale::AdaptiveScaleHub`] on first edge/federation demand.
    pub fn ensure_scale(&self) -> &Arc<crate::scale::AdaptiveScaleHub> {
        self.scale.get_or_init(|| Arc::new(crate::scale::AdaptiveScaleHub::new()))
    }

    /// Starts the single shared keepalive wheel task for this hub (1 timer task for 1M+ streams).
    fn ensure_keepalive_task(self: &Arc<Self>) {
        if self
            .keepalive_started
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            self.keepalive_started.store(false, Ordering::Release);
            return;
        };
        let weak = Arc::downgrade(self);
        handle.spawn(async move {
            let mut phase: usize = 0;
            loop {
                let Some(hub) = weak.upgrade() else { break };
                if hub.is_closed() {
                    break;
                }
                let ka_ms = hub.keepalive_ms.load(Ordering::Relaxed).max(10);
                // Short test intervals (<1s) tick all phases together promptly; production intervals stagger across 64 phases.
                let all_together = ka_ms < 1_000;
                let step = if all_together {
                    Duration::from_millis(ka_ms)
                } else {
                    Duration::from_millis((ka_ms / KEEPALIVE_PHASES as u64).max(10))
                };
                let mut closed = hub.closed_signal();
                let changed = hub.keepalive_changed.notified();
                tokio::pin!(changed);
                let sleep = tokio::time::sleep(step);
                tokio::pin!(sleep);
                let ticked = tokio::select! {
                    biased;
                    _ = closed.changed() => break,
                    _ = &mut changed => false,
                    _ = &mut sleep => true,
                };
                if !ticked {
                    continue;
                }
                if hub.is_closed() {
                    break;
                }
                let cur_phase = phase as u8;
                if all_together {
                    for g in &hub.keepalive_gens {
                        g.fetch_add(1, Ordering::Release);
                    }
                } else {
                    hub.keepalive_gens[phase].fetch_add(1, Ordering::Release);
                    phase = (phase + 1) % KEEPALIVE_PHASES;
                }
                let buses: Vec<Arc<OrgBus>> = {
                    let logs = hub.logs.read().unwrap_or_else(|e| e.into_inner());
                    logs.values()
                        .filter_map(|s| match s {
                            OrgSlot::Live(b) if b.active_conns.load(Ordering::Relaxed) > 0 => {
                                Some(b.clone())
                            }
                            _ => None,
                        })
                        .collect()
                };
                for bus in buses {
                    if let Ok(topics) = bus.topics.read() {
                        if !topics.conns.is_empty() {
                            topics.wake_phase(cur_phase, all_together);
                        }
                    }
                }
            }
        });
    }

    #[inline]
    fn keepalive_gen(&self, phase: u8) -> u64 {
        self.keepalive_gens[(phase as usize) % KEEPALIVE_PHASES].load(Ordering::Acquire)
    }

    /// The org's live bus, made (or remade after a prune, carrying on from its head) when it has none.
    fn org_log(&self, org_id: &str) -> Arc<OrgBus> {
        if let Ok(logs) = self.logs.read() {
            if let Some(OrgSlot::Live(bus)) = logs.get(org_id) {
                return bus.clone();
            }
        }
        let mut logs = self.logs.write().unwrap_or_else(|e| e.into_inner());
        let slot = logs.entry(org_id.to_string()).or_insert(OrgSlot::Pruned(0));
        match slot {
            OrgSlot::Live(bus) => bus.clone(),
            OrgSlot::Pruned(head) => {
                let bus = Arc::new(OrgBus::resuming(*head));
                *slot = OrgSlot::Live(bus.clone());
                bus
            }
        }
    }

    /// The org's slot without making a log: `Pruned(0)` for an org with nothing yet.
    fn slot(&self, org_id: &str) -> OrgSlot {
        let logs = self.logs.read().unwrap_or_else(|e| e.into_inner());
        logs.get(org_id).cloned().unwrap_or(OrgSlot::Pruned(0))
    }

    /// Drops the log of every org with no open stream and no new event in the [`IDLE_LOG_TTL_MS`] before `now`,
    /// freeing its broadcast channel and replay buffer but keeping its head: the next event continues the sequence, a
    /// cursor at the head misses nothing, and an older one resyncs. Returns how many logs went.
    pub fn prune_idle(&self, now: i64) -> usize {
        // the logs are freed after the map lock is released, so publishers wait only for the scan
        let mut dropped = Vec::new();
        let mut logs = self.logs.write().unwrap_or_else(|e| e.into_inner());
        logs.retain(|_, slot| {
            let OrgSlot::Live(bus) = slot else {
                return true;
            };
            // someone holds it: a publish or subscribe is under way (the map lock keeps new ones from starting)
            if Arc::strong_count(bus) > 1 {
                return true;
            }
            let Ok(topics) = bus.topics.try_read() else {
                return true;
            };
            if !topics.conns.is_empty() {
                return true;
            }
            drop(topics);
            let Ok(l) = bus.log.try_lock() else {
                return true;
            };
            if l.tx.as_ref().is_some_and(|tx| tx.receiver_count() > 0) || now - l.last_active < IDLE_LOG_TTL_MS {
                return true;
            }
            let head = l.head();
            drop(l);
            dropped.push(std::mem::replace(slot, OrgSlot::Pruned(head)));
            // an org that never had an event has no head to keep
            head > 0
        });
        drop(logs);
        dropped.len()
    }

    /// Orgs and events held right now.
    pub fn stats(&self) -> HubStats {
        let logs = self.logs.read().unwrap_or_else(|e| e.into_inner());
        let mut s = HubStats::default();
        for slot in logs.values() {
            match slot {
                OrgSlot::Live(bus) => {
                    s.live_orgs += 1;
                    s.buffered_events += bus.log.lock().unwrap_or_else(|e| e.into_inner()).buf.len();
                }
                OrgSlot::Pruned(_) => s.pruned_orgs += 1,
            }
        }
        s
    }

    /// Identifies this server run: `seq` restarts from 1 with every new epoch.
    pub fn epoch(&self) -> i64 {
        self.epoch
    }

    pub fn keepalive(&self) -> Duration {
        Duration::from_millis(self.keepalive_ms.load(Ordering::Relaxed))
    }

    /// Changes the SSE keepalive / re-check interval (wakes the shared keepalive wheel immediately).
    pub fn set_keepalive(&self, every: Duration) {
        self.keepalive_ms
            .store((every.as_millis() as u64).max(10), Ordering::Relaxed);
        self.keepalive_changed.notify_one();
    }

    /// Ends every open stream and refuses new ones. Called on server shutdown.
    pub fn shutdown(&self) {
        self.closed.send_replace(true);
        self.keepalive_changed.notify_waiters();
        let buses: Vec<Arc<OrgBus>> = {
            let logs = self.logs.read().unwrap_or_else(|e| e.into_inner());
            logs.values()
                .filter_map(|s| match s {
                    OrgSlot::Live(b) => Some(b.clone()),
                    OrgSlot::Pruned(_) => None,
                })
                .collect()
        };
        for bus in buses {
            if let Ok(topics) = bus.topics.read() {
                topics.wake_all();
            }
        }
    }

    pub fn is_closed(&self) -> bool {
        *self.closed.borrow()
    }

    pub fn closed_signal(&self) -> watch::Receiver<bool> {
        self.closed.subscribe()
    }

    /// Immediately revokes and wakes any live streams authenticated with the given token SHA-256 digests.
    pub(crate) fn revoke_tokens(&self, digests: &[[u8; 32]]) {
        if digests.is_empty() {
            return;
        }
        let buses: Vec<Arc<OrgBus>> = {
            let logs = self.logs.read().unwrap_or_else(|e| e.into_inner());
            logs.values()
                .filter_map(|s| match s {
                    OrgSlot::Live(b) => Some(b.clone()),
                    OrgSlot::Pruned(_) => None,
                })
                .collect()
        };
        for bus in buses {
            if let Ok(topics) = bus.topics.read() {
                if !topics.conns.is_empty() {
                    topics.revoke_tokens(digests);
                }
            }
        }
    }

    /// Synchronously updates live topic subscriptions after a committed write transaction.
    /// When `global_perm_dirty` is false and every delta targets a known `org_id`, only those
    /// specific org buses are looked up and write-locked (O(affected orgs), never O(all live orgs)).
    pub(crate) fn apply_membership_deltas(&self, deltas: &[MembershipDelta], global_perm_dirty: bool) {
        if deltas.is_empty() && !global_perm_dirty {
            return;
        }
        // Before the streams are told, so that one which put older scopes in place after that sees the difference.
        for user in deltas.iter().filter_map(MembershipDelta::user_id) {
            self.hears(user).fetch_add(1, Ordering::SeqCst);
        }
        let needs_all_orgs = global_perm_dirty || deltas.iter().any(|d| d.org_id().is_none());
        let buses: Vec<(String, Arc<OrgBus>)> = if needs_all_orgs {
            let logs = self.logs.read().unwrap_or_else(|e| e.into_inner());
            logs.iter()
                .filter_map(|(org_id, s)| match s {
                    OrgSlot::Live(b) => Some((org_id.clone(), b.clone())),
                    OrgSlot::Pruned(_) => None,
                })
                .collect()
        } else {
            let mut target_orgs: Vec<&str> = Vec::with_capacity(deltas.len().min(4));
            for d in deltas {
                if let Some(org_id) = d.org_id() {
                    if !target_orgs.contains(&org_id) {
                        target_orgs.push(org_id);
                    }
                }
            }
            let logs = self.logs.read().unwrap_or_else(|e| e.into_inner());
            target_orgs
                .into_iter()
                .filter_map(|org_id| match logs.get(org_id) {
                    Some(OrgSlot::Live(b)) => Some((org_id.to_owned(), b.clone())),
                    _ => None,
                })
                .collect()
        };
        for (org_id, bus) in buses {
            if global_perm_dirty {
                if let Ok(topics) = bus.topics.read() {
                    if !topics.conns.is_empty() {
                        topics.mark_all_scopes_dirty();
                    }
                }
            }
            if !deltas.is_empty() {
                let mut topics = bus.topics.write().unwrap_or_else(|e| e.into_inner());
                if !topics.conns.is_empty() {
                    for d in deltas {
                        if d.org_id().is_none_or(|t| t == org_id) {
                            topics.apply_delta(&org_id, d);
                        }
                    }
                }
            }
        }
    }

    /// Latest `seq` of the org (0 when nothing happened yet in this run).
    pub fn head(&self, org_id: &str) -> u64 {
        match self.slot(org_id) {
            OrgSlot::Live(bus) => bus.head.load(Ordering::Acquire),
            OrgSlot::Pruned(head) => head,
        }
    }

    /// Turns committed audit rows into events and publishes them (batched per org to amortize lock acquisitions).
    pub fn publish_audit(&self, rows: &[AuditRow]) {
        if rows.is_empty() {
            return;
        }
        if rows.len() == 1 {
            for draft in translate(&rows[0]) {
                self.publish(draft);
            }
            return;
        }
        // Batch consecutive drafts belonging to the same org under ONE org_log + bus.log lock.
        let mut pending: Vec<Draft> = Vec::with_capacity(rows.len());
        for row in rows {
            pending.extend(translate(row));
        }
        // Publish in contiguous same-org batches
        let mut it = pending.into_iter().peekable();
        while let Some(first) = it.next() {
            let org = first.org_id.clone();
            if it.peek().is_none_or(|n| n.org_id != org) {
                self.publish(first);
                continue;
            }
            let mut batch = Vec::with_capacity(8);
            batch.push(first);
            while it.peek().is_some_and(|n| n.org_id == org) {
                if let Some(d) = it.next() {
                    batch.push(d);
                }
            }
            self.publish_batch_same_org(&org, batch);
        }
    }

    fn publish_batch_same_org(&self, org_id: &str, drafts: Vec<Draft>) {
        let bus = self.org_log(org_id);
        let now = now_ms();
        let has_scale = self.scale.get().is_some_and(|s| s.active_uplink_count() > 0);
        let mut scale_evs = if has_scale {
            Vec::with_capacity(drafts.len())
        } else {
            Vec::new()
        };
        let mut evicted: Vec<Arc<Event>> = Vec::new();
        {
            let mut log = bus.log.lock().unwrap_or_else(|e| e.into_inner());
            let has_topics = bus.active_conns.load(Ordering::Relaxed) > 0;
            let topics_guard = if has_topics {
                bus.topics.read().ok()
            } else {
                None
            };
            for d in drafts {
                let ev = Arc::new(Event {
                    ephemeral: false,
                    seq: log.next,
                    org_id: d.org_id,
                    kind: std::borrow::Cow::Borrowed(d.kind),
                    at: d.at,
                    actor_id: d.actor_id,
                    target_kind: d.target_kind,
                    target_id: d.target_id,
                    workspace_id: d.workspace_id,
                    project_id: d.project_id,
                    data: d.data,
                    audience: d.audience,
                    sse_frame: std::sync::OnceLock::new(),
                });
                let seq = ev.seq;
                log.next = seq + 1;
                bus.head.store(seq, Ordering::Release);
                log.last_active = now;
                if log.buf.len() >= self.capacity {
                    if let Some(old) = log.buf.pop_front() {
                        evicted.push(old);
                    }
                }
                log.buf.push_back(ev.clone());
                if let Some(ref topics) = topics_guard {
                    if !topics.conns.is_empty() {
                        topics.dispatch(&ev, 0);
                    }
                }
                if let Some(tx) = &log.tx {
                    if tx.send(ev.clone()).is_err() {
                        log.tx = None;
                        bus.has_legacy.store(false, Ordering::Release);
                    }
                }
                if has_scale {
                    scale_evs.push(ev);
                }
            }
        }
        drop(evicted);
        if has_scale {
            for ev in &scale_evs {
                self.forward_to_scale(ev);
            }
        }
    }

    /// `collab.ops`: a numbered event like any other (replayed, polled), published by the route after its
    /// transaction committed. Room changes are not audited, so they do not come through [`Self::publish_audit`].
    pub fn publish_collab_ops(&self, d: CollabDraft) {
        self.publish(d.into_draft("collab.ops"));
    }

    /// Tell only the two participants to reread their inbox after a committed review change.
    pub(crate) fn publish_assigned_plan_inbox_change(&self, org: &str, project: &str, author: &str, reviewer: &str) {
        let now = now_ms();
        for owner in [author, reviewer] {
            self.publish(Draft {
                org_id: org.to_owned(),
                kind: "inbox.assigned_plan.changed",
                audience: Audience::Owner { scope: Box::new(Audience::Project(project.to_owned())), owner: owner.to_owned() },
                at: now,
                actor_id: None,
                target_kind: std::borrow::Cow::Borrowed("org"),
                target_id: org.to_owned(),
                workspace_id: None,
                project_id: None,
                data: json!({}),
            });
        }
    }

    /// `message.later` and `message.saved`: what one person keeps for themselves about messages changed (and, for the author of
    /// an announcement, `announcement.confirmed`: one more person read it). Only their own
    /// devices are told, and only that they read the list again.
    pub(crate) fn publish_own(&self, kind: &'static str, org: &str, user: &str) {
        self.publish(Draft {
            org_id: org.to_owned(),
            kind,
            audience: Audience::Owner { scope: Box::new(Audience::Org), owner: user.to_owned() },
            at: now_ms(),
            actor_id: None,
            target_kind: std::borrow::Cow::Borrowed("org"),
            target_id: org.to_owned(),
            workspace_id: None,
            project_id: None,
            data: json!({}),
        });
    }

    /// `thanks.changed`: a thanks came, was taken back, or changed on a profile. It says that and nothing else, to whoever may
    /// see it and to the people it thanks.
    pub(crate) fn publish_thanks_changed(&self, n: crate::service::thanks::ThanksNews) {
        // Somebody thanked who is not reached with the others is a guest, told on their own.
        let own = n.people.into_iter().map(|owner| Audience::Owner { scope: Box::new(Audience::Org), owner });
        for audience in std::iter::once(n.audience).chain(own) {
            self.publish(Draft {
                org_id: n.org.clone(),
                kind: "thanks.changed",
                audience,
                at: now_ms(),
                actor_id: None,
                target_kind: std::borrow::Cow::Borrowed("org"),
                target_id: n.org.clone(),
                workspace_id: None,
                project_id: None,
                data: json!({}),
            });
        }
    }

    /// `message.created`: numbered, published by the route after its transaction committed (messages are not audited).
    pub fn publish_message_created(&self, d: MessageDraft) {
        self.publish_about_message("message.created", d);
    }

    /// `message.reacted`: a mark on a message changed. It says which message, not which mark or whose words.
    pub fn publish_message_reacted(&self, d: MessageDraft) {
        self.publish_about_message("message.reacted", d);
    }

    /// `message.pinned`: what a conversation keeps at its top changed. It says which message went up or down.
    pub fn publish_message_pinned(&self, d: MessageDraft) {
        self.publish_about_message("message.pinned", d);
    }

    /// `message.polled`: a poll was voted on or closed. It says which message, never who or what they chose, and names no actor:
    /// beside the totals before and after, a name would say how that person voted in a private poll.
    pub fn publish_message_polled(&self, d: MessageDraft) {
        self.publish_about_message("message.polled", MessageDraft { actor_id: String::new(), ..d });
    }
    /// `message.changed`: its author corrected a message or took it back. It says which message, not what it says now. The
    /// old words also leave the log: whoever replays its `message.created` is told to read the message, as for a long one.
    pub fn publish_message_changed(&self, d: MessageDraft) {
        self.forget_words(&d.org_id, &d.conversation_id, d.seq);
        self.publish_about_message("message.changed", d);
    }

    /// `conversation.renamed`: a channel has another name. It says which one, not what it is called now.
    pub fn publish_conversation_renamed(&self, d: MessageDraft) {
        self.publish_about_message("conversation.renamed", d);
    }

    /// `conversation.members`: somebody was added to a conversation or taken out. It says which one, not who. Whoever is in it
    /// now hears it, also what was said before they came; and whoever was taken out, for whom it leaves the list.
    pub fn publish_conversation_members(&self, n: crate::service::messages::PeopleChanged) {
        let conversation = n.about.conversation_id.clone();
        let own = n.out.into_iter().map(|owner| Audience::Owner { scope: Box::new(Audience::Org), owner });
        for audience in std::iter::once(Audience::Conversation(conversation)).chain(own) {
            // Taken out, they learn nothing more of it: not where it is, nor who did it.
            let theirs = matches!(audience, Audience::Owner { .. });
            let d = n.about.clone();
            self.publish(Draft {
                org_id: d.org_id,
                kind: "conversation.members",
                audience,
                at: now_ms(),
                actor_id: (!theirs && !d.actor_id.is_empty()).then_some(d.actor_id),
                target_kind: std::borrow::Cow::Borrowed("conversation"),
                target_id: d.conversation_id,
                workspace_id: d.workspace_id.filter(|_| !theirs),
                project_id: d.project_id.filter(|_| !theirs),
                data: d.data,
            });
        }
    }

    fn forget_words(&self, org_id: &str, conversation: &str, seq: i64) {
        let bus = self.org_log(org_id);
        let mut log = bus.log.lock().unwrap_or_else(|e| e.into_inner());
        for ev in log.buf.iter_mut().filter(|e| e.kind == "message.created") {
            if !matches!(&ev.audience, Audience::Message(c, s) if c == conversation && *s == seq) {
                continue;
            }
            let mut quiet = Event::clone(ev);
            if let Some(data) = quiet.data.as_object_mut() {
                data.remove("message");
            }
            quiet.sse_frame = std::sync::OnceLock::new();
            *ev = Arc::new(quiet);
        }
    }

    fn publish_about_message(&self, kind: &'static str, d: MessageDraft) {
        self.publish(Draft {
            org_id: d.org_id,
            kind,
            audience: Audience::Message(d.conversation_id.clone(), d.seq),
            at: now_ms(),
            actor_id: (!d.actor_id.is_empty()).then_some(d.actor_id),
            target_kind: std::borrow::Cow::Borrowed("conversation"),
            target_id: d.conversation_id,
            workspace_id: d.workspace_id,
            project_id: d.project_id,
            data: d.data,
        });
    }

    /// Routes an event into the attached [`crate::scale::AdaptiveScaleHub`] (zero cost when unattached or in Direct mode).
    #[inline(always)]
    fn forward_to_scale(&self, ev: &Event) {
        let Some(s) = self.scale.get() else {
            return;
        };
        if s.active_uplink_count() == 0 {
            return;
        }
        Self::forward_audience_to_scale(s, ev, &ev.audience);
    }

    #[inline]
    fn forward_audience_to_scale(s: &crate::scale::AdaptiveScaleHub, ev: &Event, audience: &Audience) {
        match audience {
            Audience::Org => {
                let frame = ev.to_sse_bytes();
                s.broadcast_all(ev.seq, &frame);
            }
            Audience::Workspace(w) => {
                s.dispatch_scoped_parts_lazy(&ev.org_id, "ws", w, ev.seq, || ev.to_sse_bytes());
            }
            Audience::Project(pr) => {
                s.dispatch_scoped_parts_lazy(&ev.org_id, "proj", pr, ev.seq, || ev.to_sse_bytes());
            }
            Audience::Conversation(c) | Audience::Message(c, _) => {
                s.dispatch_scoped_parts_lazy(&ev.org_id, "conv", c, ev.seq, || ev.to_sse_bytes());
            }
            Audience::OrgAdmin => {
                s.dispatch_scoped_parts_lazy(&ev.org_id, "admin", "", ev.seq, || ev.to_sse_bytes());
            }
            Audience::AgentRequest { .. } => {
                s.dispatch_scoped_parts_lazy(&ev.org_id, "requests", "", ev.seq, || ev.to_sse_bytes());
            }
            Audience::Owner { scope, .. } | Audience::NotOwner { scope, .. } => {
                Self::forward_audience_to_scale(s, ev, scope);
            }
        }
    }

    /// `collab.presence`: sent to the open streams only. It gets no sequence number and is not kept, so
    /// heartbeats cannot flush the replay buffer. Uses lock-free `OrgBus` atomics so presence storms never
    /// contend with durable writes on `bus.log`.
    pub fn publish_collab_presence(&self, d: CollabDraft) {
        let has_scale = self.scale.get().is_some_and(|s| s.active_uplink_count() > 0);
        let live_bus = match self.slot(&d.org_id) {
            OrgSlot::Live(bus) => Some(bus),
            OrgSlot::Pruned(_) => None,
        };
        let (head, has_legacy, has_conns) = live_bus
            .as_ref()
            .map(|bus| {
                (
                    bus.head.load(Ordering::Acquire),
                    bus.has_legacy.load(Ordering::Acquire),
                    bus.active_conns.load(Ordering::Relaxed) > 0,
                )
            })
            .unwrap_or((0, false, false));
        // Acquire `bus.topics.read()` only when `active_conns > 0`; short-circuit before allocating `Event` if nobody is listening.
        let topics_guard = if has_conns {
            live_bus
                .as_ref()
                .and_then(|bus| bus.topics.read().ok())
                .filter(|t| !t.conns.is_empty())
        } else {
            None
        };
        if topics_guard.is_none() && !has_legacy && !has_scale {
            return;
        }
        let d = d.into_draft("collab.presence");
        let ev = Arc::new(Event {
            seq: head,
            org_id: d.org_id,
            kind: std::borrow::Cow::Borrowed(d.kind),
            at: d.at,
            actor_id: d.actor_id,
            target_kind: d.target_kind,
            target_id: d.target_id,
            workspace_id: d.workspace_id,
            project_id: d.project_id,
            data: d.data,
            audience: d.audience,
            ephemeral: true,
            sse_frame: std::sync::OnceLock::new(),
        });
        if ev.target_id == people_beats::TARGET {
            if let Some(bus) = &live_bus {
                bus.people.lock().unwrap_or_else(|e| e.into_inner()).hear(&ev);
            }
        }
        if let Some(topics) = topics_guard {
            let eph_id = self.ephemeral_seq.fetch_add(1, Ordering::Relaxed);
            topics.dispatch(&ev, eph_id);
        }
        if has_scale {
            self.forward_to_scale(&ev);
        }
        if has_legacy {
            if let Some(bus) = &live_bus {
                let log = bus.log.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(tx) = &log.tx {
                    let _ = tx.send(ev);
                }
            }
        }
    }

    fn publish(&self, d: Draft) {
        let bus = self.org_log(&d.org_id);
        let last_active = if d.at > 1_000_000_000_000 { d.at } else { now_ms() };
        let has_scale = self.scale.get().is_some_and(|s| s.active_uplink_count() > 0);
        let (ev, evicted) = {
            let mut log = bus.log.lock().unwrap_or_else(|e| e.into_inner());
            let seq = log.next;
            let ev = Arc::new(Event {
                ephemeral: false,
                seq,
                org_id: d.org_id,
                kind: std::borrow::Cow::Borrowed(d.kind),
                at: d.at,
                actor_id: d.actor_id,
                target_kind: d.target_kind,
                target_id: d.target_id,
                workspace_id: d.workspace_id,
                project_id: d.project_id,
                data: d.data,
                audience: d.audience,
                sse_frame: std::sync::OnceLock::new(),
            });
            log.next = seq + 1;
            bus.head.store(seq, Ordering::Release);
            log.last_active = last_active;
            let evicted = if log.buf.len() >= self.capacity {
                log.buf.pop_front()
            } else {
                None
            };
            log.buf.push_back(ev.clone());
            // Push to topic-routed live streams under the per-org log lock so live order strictly matches `seq`
            // and `register_stream` captures an atomic replay/live boundary.
            if bus.active_conns.load(Ordering::Relaxed) > 0 {
                if let Ok(topics) = bus.topics.read() {
                    if !topics.conns.is_empty() {
                        topics.dispatch(&ev, 0);
                    }
                }
            }
            if let Some(tx) = &log.tx {
                if tx.send(ev.clone()).is_err() {
                    log.tx = None;
                    bus.has_legacy.store(false, Ordering::Release);
                }
            }
            (ev, evicted)
        };
        drop(evicted);
        if has_scale {
            self.forward_to_scale(&ev);
        }
    }

    /// Registers a topic-routed live stream atomically with its replay slice and head sequence.
    fn register_stream(
        &self,
        org_id: &str,
        user_id: Arc<str>,
        token_digest: [u8; 32],
        scopes: &StreamScopes,
        since: Option<u64>,
    ) -> (u32, Arc<StreamConn>, Vec<Arc<Event>>, u64, bool) {
        let bus = self.org_log(org_id);
        let log = bus.log.lock().unwrap_or_else(|e| e.into_inner());
        let head = log.head();
        let phase = (self.phase_cursor.fetch_add(1, Ordering::Relaxed) as usize % KEEPALIVE_PHASES) as u8;
        let conn = Arc::new(StreamConn::new(
            user_id,
            token_digest,
            phase,
            head,
            scopes.is_admin,
            scopes.is_approver,
        ));
        let conn_id = {
            let mut topics = bus.topics.write().unwrap_or_else(|e| e.into_inner());
            let cid = topics.register(conn.clone(), scopes);
            bus.active_conns.store(topics.conns.len, Ordering::Release);
            cid
        };
        let Some(since) = since else {
            return (conn_id, conn, Vec::new(), head, false);
        };
        let oldest = log.buf.front().map(|e| e.seq).unwrap_or(head + 1);
        let resync = since > head || since + 1 < oldest;
        let replay = if resync {
            Vec::new()
        } else {
            let start = log.buf.partition_point(|e| e.seq <= since);
            log.buf.range(start..).cloned().collect()
        };
        (conn_id, conn, replay, head, resync)
    }

    /// Who is here now, as frames for a stream just registered: the last heartbeat of each window it would have been sent.
    fn people_for(&self, org_id: &str, conn_id: u32, user_id: &str) -> Vec<Bytes> {
        let OrgSlot::Live(bus) = self.slot(org_id) else { return Vec::new() };
        let heard = bus.people.lock().unwrap_or_else(|e| e.into_inner()).others(user_id, now_ms());
        if heard.is_empty() {
            return Vec::new();
        }
        let topics = bus.topics.read().unwrap_or_else(|e| e.into_inner());
        heard.iter().filter(|ev| topics.conn_sees_audience(conn_id, &ev.audience, ev)).map(Event::to_sse_bytes).collect()
    }

    fn unregister_stream(&self, org_id: &str, conn_id: u32) {
        if let OrgSlot::Live(bus) = self.slot(org_id) {
            let mut topics = bus.topics.write().unwrap_or_else(|e| e.into_inner());
            topics.unregister(conn_id);
            bus.active_conns.store(topics.conns.len, Ordering::Release);
        }
    }

    /// `read_at`: the [`Self::hears_version`] from before `scopes` were read.
    fn update_stream_scopes(&self, org_id: &str, conn_id: u32, conn: &StreamConn, scopes: &StreamScopes, read_at: u64) {
        if let OrgSlot::Live(bus) = self.slot(org_id) {
            let mut topics = bus.topics.write().unwrap_or_else(|e| e.into_inner());
            topics.replace_scopes(conn_id, scopes);
        }
        if self.hears_version(&conn.user_id) != read_at {
            conn.set_scopes_dirty();
        }
    }

    /// Captures replay events after `since` while resetting a lagged connection's push watermark atomically.
    fn catch_up_stream(&self, org_id: &str, conn: &StreamConn, since: u64) -> (Vec<Arc<Event>>, u64, bool) {
        let bus = self.org_log(org_id);
        let log = bus.log.lock().unwrap_or_else(|e| e.into_inner());
        let head = log.head();
        {
            let mut q = conn.queue.lock().unwrap_or_else(|e| e.into_inner());
            q.lagged = false;
            q.clear_frames();
            q.last_pushed_seq = head;
        }
        let oldest = log.buf.front().map(|e| e.seq).unwrap_or(head + 1);
        let resync = since > head || since + 1 < oldest;
        let replay = if resync {
            Vec::new()
        } else {
            let start = log.buf.partition_point(|e| e.seq <= since);
            log.buf.range(start..).cloned().collect()
        };
        (replay, head, resync)
    }

    /// Subscribes to the org. With `since`, also returns the buffered events after that cursor; replay and
    /// receiver are taken under one lock, so nothing is missed or delivered twice.
    pub fn subscribe(&self, org_id: &str, since: Option<u64>) -> Subscription {
        let bus = self.org_log(org_id);
        let mut log = bus.log.lock().unwrap_or_else(|e| e.into_inner());
        let head = log.head();
        let rx = log.tx.get_or_insert_with(|| broadcast::channel(CHANNEL_CAPACITY).0).subscribe();
        bus.has_legacy.store(true, Ordering::Release);
        let Some(since) = since else {
            return Subscription {
                replay: Vec::new(),
                rx,
                head,
                resync: false,
            };
        };
        let oldest = log.buf.front().map(|e| e.seq).unwrap_or(head + 1);
        // A cursor ahead of the head comes from before a restart; one behind the oldest kept event lost some.
        let resync = since > head || since + 1 < oldest;
        let replay = if resync {
            Vec::new()
        } else {
            let start = log.buf.partition_point(|e| e.seq <= since);
            log.buf.range(start..).cloned().collect()
        };
        Subscription {
            replay,
            rx,
            head,
            resync,
        }
    }

    /// Buffered events after `since` for the poll fallback: `(page, head, resync, more)` with at most
    /// `limit` events (visible or not). With `resync` the page is empty.
    pub fn after(
        &self,
        org_id: &str,
        since: u64,
        limit: usize,
    ) -> (Vec<Arc<Event>>, u64, bool, bool) {
        let bus = match self.slot(org_id) {
            OrgSlot::Live(bus) => bus,
            // nothing is kept: only a cursor at the head (0 for an org with nothing yet) is still whole
            OrgSlot::Pruned(head) => return (Vec::new(), head, since != head, false),
        };
        let log = bus.log.lock().unwrap_or_else(|e| e.into_inner());
        let head = log.head();
        let oldest = log.buf.front().map(|e| e.seq).unwrap_or(head + 1);
        let resync = since > head || since + 1 < oldest;
        if resync {
            return (Vec::new(), head, true, false);
        }
        let start = log.buf.partition_point(|e| e.seq <= since);
        let mut it = log.buf.range(start..);
        let page: Vec<Arc<Event>> = it.by_ref().take(limit).cloned().collect();
        let more = it.next().is_some();
        (page, head, resync, more)
    }
}

// ---------------------------------------------------------------- audit row → event

fn str_of<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
}

fn translate(a: &AuditRow) -> Vec<Draft> {
    let detail = &a.detail;
    let ws = str_of(detail, "workspaceId").map(String::from);
    let project = str_of(detail, "projectId").map(String::from);
    let scoped_audience = |ws: &Option<String>, project: &Option<String>| match (project, ws) {
        (Some(p), _) => Some(Audience::Project(p.clone())),
        (None, Some(w)) => Some(Audience::Workspace(w.clone())),
        _ => None,
    };
    let one = |org: &str,
               kind: &'static str,
               audience: Audience,
               ws: Option<String>,
               project: Option<String>,
               data: Value| Draft {
        org_id: org.to_string(),
        kind,
        audience,
        at: a.at,
        actor_id: a.actor_user_id.clone(),
        target_kind: match a.target_kind.as_str() {
            "task" => std::borrow::Cow::Borrowed("task"),
            "board" => std::borrow::Cow::Borrowed("board"),
            "project" => std::borrow::Cow::Borrowed("project"),
            "workspace" => std::borrow::Cow::Borrowed("workspace"),
            "org" => std::borrow::Cow::Borrowed("org"),
            "conversation" => std::borrow::Cow::Borrowed("conversation"),
            "milestone" => std::borrow::Cow::Borrowed("milestone"),
            "project_update" => std::borrow::Cow::Borrowed("project_update"),
            "member" => std::borrow::Cow::Borrowed("member"),
            "invite" => std::borrow::Cow::Borrowed("invite"),
            _ => std::borrow::Cow::Owned(a.target_kind.clone()),
        },
        target_id: a.target_id.clone(),
        workspace_id: ws,
        project_id: project,
        data,
    };
    let Some(org) = a.org_id.as_deref() else {
        // The only org-less row that matters: a device that now waits for approval in some orgs.
        if a.action == "device.register" && str_of(detail, "status") == Some("pending") {
            let orgs: Vec<&str> = detail
                .get("orgIds")
                .and_then(Value::as_array)
                .map(|l| l.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            return orgs
                .into_iter()
                .map(|org| {
                    one(org, "device.pending", Audience::OrgAdmin, None, None, json!({
                        "deviceId": a.target_id, "userId": a.actor_user_id, "name": detail["name"], "os": detail["os"],
                    }))
                })
                .collect();
        }
        return Vec::new();
    };
    let kind: &'static str = match a.action.as_str() {
        // a deleted task brought back: to whoever has the board open, a task is there that was not
        "task.create" | "task.restore" => "task.created",
        "task.update" => "task.updated",
        "task.move" => "task.moved",
        "task.assign" => "task.assigned",
        "task.work" => "task.work",
        "task.delete" => "task.deleted",
        "task.comment" => "task.commented",
        "task.reaction" => "task.reacted",
        "task.dependency.add" => "task.dependency.added",
        "task.dependency.remove" => "task.dependency.removed",
        "task.approval.request" => "task.approval.requested",
        "task.approval.decide" => "task.approval.decided",
        "task.review_link" => "task.review_link",
        "task.review_unlink" => "task.review_unlink",
        "org.update" => "org.updated",
        "workspace.create" => "workspace.created",
        "workspace.update" => "workspace.updated",
        "project.create" => "project.created",
        "project.update" => "project.updated",
        "project.import" => "project.imported",
        "workspace.delete" | "project.delete" => "org.tree_changed",
        // A project offered to, taken up by, or closed for another workspace: the two sides cannot see each other's places,
        // so everyone is told only that their own lists are worth reading again.
        "project.share_offer" | "project.share_accept" | "project.share_decline" | "project.share_withdraw" | "project.share_level"
        | "project.share_end" => "org.tree_changed",
        // Somebody asked to be let into a place, took that back, or was answered: whoever decides and the one who asked read their
        // own lists again. A person who was let in finds the place there; nobody else is told who asked, or for what.
        "workspace.access_request" | "workspace.access_request.withdraw" | "workspace.access_request.decide"
        | "project.access_request" | "project.access_request.withdraw" | "project.access_request.decide" => "org.tree_changed",
        "milestone.create" => "milestone.created",
        "milestone.update" => "milestone.updated",
        "milestone.delete" => "milestone.deleted",
        "project_update.create" => "project_update.created",
        "project_update.delete" => "project_update.deleted",
        "board.columns" => "board.updated",
        "board.template.apply" => "board.template.applied",
        "appconfig.update" => "appconfig.updated",
        "policy.publish" => "policy.published",
        "skill.publish" => "skill.published",
        "skill.retract" => "skill.retracted",
        "gateway.update" => "gateway.updated",
        "bot.publish" => "bot.published",
        "bot.update" => "bot.updated",
        "bot.delete" => "bot.deleted",
        "device.approve" | "device.revoke" => "device.decided",
        "access_review.create" | "access_review.decide" | "access_review.close" => "access_review.changed",
        // An offer made, answered, taken back or run out. What its new owner does with it afterwards is on their own pages.
        "handoff.offer" | "handoff.accept" | "handoff.decline" | "handoff.withdraw" | "handoff.expire" => "handoff.changed",
        "agent_request.create" => "agent_request.created",
        "agent_request.decide" => "agent_request.decided",
        "listing.approve" | "listing.reject" | "listing.block" | "listing.withdraw" => {
            "listing.decided"
        }
        "listing.request" | "listing.vibe" => "listing.requested",
        "package.offer" | "package.offer_end" | "package.pass" | "package.retire" | "package.bring_back" => "package.keeping",
        "snapshot.create" => "snapshot.created",
        "snapshot.update" => "snapshot.updated",
        "snapshot.revoke" => "snapshot.revoked",
        "snapshot.pin" | "snapshot.unpin" => "snapshot.pinned",
        "knowledge.update" => "knowledge.updated",
        // Member and invite events keep their audit names: the host's `effects_of` already reads them that way.
        "member.role" => "member.role",
        "member.remove" => "member.remove",
        "member.offboard" => "member.offboard",
        "member.restore" => "member.restore",
        // No event for a title or reporting-line change (`member.update`, `member.reports`, ruling 21a): a guest reads the
        // people list without them (`people::member_json`), and no audience means "who gets the full view", so the kind
        // and its person would tell a guest what a reload does not. Titles and reporting lines refresh on navigation.
        "member.auto_join" => "member.auto_join",
        "invite.create" => "invite.create",
        "invite.revoke" => "invite.revoke",
        "invite.accept" => "invite.accept",
        "workspace.members" => "workspace.members",
        "project.members" | "project.access_change" => "project.members",
        "escalation.owners_set" => "escalation.owners_set",
        "escalation.primary_away" => "escalation.primary_away",
        "escalation.created" => "escalation.created",
        "escalation.rerouted" => "escalation.rerouted",
        "escalation.acknowledged" => "escalation.acknowledged",
        "decision.registered" => "decision.registered",
        "decision.resolved" => "decision.resolved",
        // Readers have something else to read. What is only planned, held or deleted changes nothing for them.
        "announcement.publish" | "announcement.edit" | "announcement.take_down" | "announcement.put_back" | "announcement.remind"
            if detail["live"] == json!(true) => "announcement.changed",
        "time_away.add" | "time_away.change" | "time_away.cancel" | "time_away.cover_declined" => "time_away.changed",
        "partner_share.create" => "partner_share.created",
        "partner_share.revoke" => "partner_share.revoked",
        "partner_share.open" => "partner_share.opened",
        "partner_share.pilot" => "partner_share.pilot",
        "federation.policy" => "federation.policy",
        _ => return Vec::new(),
    };
    let draft = match kind {
        "workspace.created" | "workspace.updated" => one(
            org, kind, Audience::Workspace(a.target_id.clone()), Some(a.target_id.clone()), None, json!({}),
        ),
        "project.created" | "project.imported" => one(
            org, kind, Audience::Project(a.target_id.clone()), ws, Some(a.target_id.clone()), json!({}),
        ),
        // A new name, colour or logo: every member's Mini draws them, and each re-reads its own copy.
        "org.updated" => one(org, kind, Audience::Org, None, None, json!({})),
        // A former reader cannot pass a scope check after deletion or removal. Ask org members to
        // re-read their own tree without revealing which scope, person, or operation changed it.
        "org.tree_changed" => Draft {
            org_id: org.to_owned(), kind, audience: Audience::Org, at: a.at, actor_id: None,
            target_kind: "org".into(), target_id: org.to_owned(), workspace_id: None, project_id: None,
            data: json!({}),
        },
        // Guests share this stream and may not know who is away: no name, day or id, only that it is worth reading again.
        "time_away.changed" => Draft {
            org_id: org.to_owned(), kind, audience: Audience::Org, at: a.at, actor_id: None,
            target_kind: "org".into(), target_id: org.to_owned(), workspace_id: None, project_id: None,
            data: json!({}),
        },
        // Guests share these streams and may not read every announcement: it says that there is something to read again, and
        // not which one, whose or what was done.
        "announcement.changed" => Draft {
            org_id: org.to_owned(), kind, audience: ws.clone().map_or(Audience::Org, Audience::Workspace), at: a.at, actor_id: None,
            target_kind: "org".into(), target_id: org.to_owned(), workspace_id: ws, project_id: None,
            data: json!({}),
        },
        "task.created"
        | "task.updated"
        | "task.moved"
        | "task.assigned"
        | "task.work"
        | "task.deleted"
        | "task.commented"
        | "task.reacted"
        | "task.dependency.added"
        | "task.dependency.removed"
        | "task.approval.requested"
        | "task.approval.decided"
        | "task.review_link"
        | "task.review_unlink"
        | "project.updated"
        | "milestone.created"
        | "milestone.updated"
        | "milestone.deleted"
        | "project_update.created"
        | "project_update.deleted"
        | "board.updated"
        | "board.template.applied"
        | "appconfig.updated" => {
            let Some(audience) = scoped_audience(&ws, &project) else {
                // A task event without a scope cannot be routed safely; org-level app settings are org-wide.
                if kind == "appconfig.updated" {
                    return vec![one(org, kind, Audience::Org, None, None, detail.clone())];
                }
                return Vec::new();
            };
            one(org, kind, audience, ws, project, detail.clone())
        }
        "skill.published" | "skill.retracted" => {
            let audience = scoped_audience(&ws, &project).unwrap_or(Audience::Org);
            one(org, kind, audience, ws, project, detail.clone())
        }
        "bot.published" | "bot.updated" | "bot.deleted" => {
            // a bot scoped to a workspace is announced to the people who can see that workspace
            let audience = scoped_audience(&ws, &None).unwrap_or(Audience::Org);
            one(org, kind, audience, ws, None, detail.clone())
        }
        "gateway.updated" | "policy.published" => {
            one(org, kind, Audience::Org, None, None, detail.clone())
        }
        // A row written before revocations recorded where the snapshot was shared: everyone re-reads the list, unnamed.
        "snapshot.revoked" if detail.get("workspaceId").is_none() => one(org, kind, Audience::Org, None, None, json!({})),
        // what is shared in one workspace or project is news to the people who can see that place, and to nobody else
        "snapshot.created" | "snapshot.updated" | "snapshot.revoked" => {
            let audience = scoped_audience(&ws, &project).unwrap_or(Audience::Org);
            one(org, kind, audience, ws, project, detail.clone())
        }
        "snapshot.pinned" => {
            // a pin only ever lands on a project-scoped snapshot, so only that project's people hear about it
            let Some(audience) = scoped_audience(&ws, &project) else {
                return Vec::new();
            };
            one(org, kind, audience, ws, project, json!({"pinned": a.action == "snapshot.pin", "title": detail["title"], "kind": detail["kind"]}))
        }
        // members hear that the repository moved, and to which commit; what changed they read from the index
        "knowledge.updated" => one(org, kind, Audience::Org, None, None, json!({"commit": detail["commit"]})),
        "device.decided" => one(
            org,
            kind,
            Audience::OrgAdmin,
            None,
            None,
            json!({"deviceId": a.target_id, "userId": detail["userId"], "decision": if a.action == "device.approve" { "approved" } else { "revoked" }}),
        ),
        // Whoever may work on a review hears that there is something to read again: the admins, and those of its workspace. Not
        // which review, nor what was decided about whom.
        "access_review.changed" => {
            let mut to: Vec<&str> = detail["told"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            to.sort_unstable();
            to.dedup();
            let own = to.into_iter().map(|u| Audience::Owner { scope: Box::new(Audience::Org), owner: u.into() });
            return std::iter::once(Audience::OrgAdmin)
                .chain(own)
                .map(|audience| Draft {
                    org_id: org.to_owned(), kind, audience, at: a.at, actor_id: None,
                    target_kind: "org".into(), target_id: org.to_owned(), workspace_id: None, project_id: None,
                    data: json!({}),
                })
                .collect();
        }
        // Between two people: the others do not hear that there is an offer.
        "handoff.changed" => {
            return ["fromUserId", "toUserId"]
                .into_iter()
                .filter_map(|k| str_of(detail, k))
                .map(|u| one(org, kind, Audience::Owner { scope: Box::new(Audience::Org), owner: u.into() }, None, None, json!({})))
                .collect();
        }
        "agent_request.created" | "agent_request.decided" => {
            let (Some(routed), Some(requester)) =
                (str_of(detail, "routedTo"), str_of(detail, "requesterId"))
            else {
                return Vec::new();
            };
            let mut data = Map::new();
            data.insert("requestId".into(), json!(a.target_id));
            for k in ["risk", "decision", "status", "summary"] {
                if let Some(v) = detail.get(k) {
                    data.insert(k.into(), v.clone());
                }
            }
            one(
                org,
                kind,
                Audience::AgentRequest {
                    routed_to: routed.into(),
                    requester: requester.into(),
                },
                None,
                None,
                Value::Object(data),
            )
        }
        "listing.decided" => {
            let audience = match (str_of(detail, "scopeKind"), str_of(detail, "scopeId")) {
                (Some("org"), _) => Audience::Org,
                (Some("workspace"), Some(id)) => Audience::Workspace(id.into()),
                (Some("project"), Some(id)) => Audience::Project(id.into()),
                // user / public listings are not part of an org's collaboration stream
                _ => return Vec::new(),
            };
            let (w, p) = match &audience {
                Audience::Workspace(id) => (Some(id.clone()), None),
                Audience::Project(id) => (None, Some(id.clone())),
                _ => (None, None),
            };
            let decision = a.action.strip_prefix("listing.").unwrap_or("");
            let data = json!({"listingId": a.target_id, "decision": decision, "packageId": detail["packageId"], "version": detail["version"]});
            // An app for chosen people is announced to them, to who asked and to who decided, and to nobody else in the scope.
            if let Some(people) = detail["people"].as_array() {
                let mut to: Vec<&str> = people.iter().filter_map(Value::as_str).collect();
                to.extend(str_of(detail, "requestedBy"));
                to.extend(a.actor_user_id.as_deref());
                to.sort_unstable();
                to.dedup();
                return to
                    .into_iter()
                    .map(|u| one(org, kind, Audience::Owner { scope: Box::new(audience.clone()), owner: u.into() }, w.clone(), p.clone(), data.clone()))
                    .collect();
            }
            one(org, kind, audience, w, p, data)
        }
        // The people who can let a waiting app through, or the owner of the bot that checks it, hear that there is one; what it is, their own list says.
        "listing.requested" => {
            let (scope, w, p) = match (str_of(detail, "scopeKind"), str_of(detail, "scopeId")) {
                (Some("workspace"), Some(id)) => (Audience::Workspace(id.into()), Some(id.to_string()), None),
                (Some("project"), Some(id)) => (Audience::Project(id.into()), None, Some(id.to_string())),
                (Some("org"), _) => (Audience::Org, None, None),
                _ => return Vec::new(),
            };
            return detail["asked"].as_array().into_iter().flatten().filter_map(Value::as_str)
                .map(|u| one(org, kind, Audience::Owner { scope: Box::new(scope.clone()), owner: u.into() }, w.clone(), p.clone(), json!({"listingId": a.target_id})))
                .collect();
        }
        // A shared app changed hands, or was retired or brought back: whoever has it there reads it again. That somebody was asked to
        // look after it is only for them, for whoever asked and for its owner. It says which app, and the rest is read.
        "package.keeping" => {
            let data = json!({"packageId": a.target_id});
            let mut out = Vec::new();
            let mut to: Vec<&str> = detail["asked"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            to.extend(a.actor_user_id.as_deref());
            if !matches!(a.action.as_str(), "package.offer" | "package.offer_end") {
                for l in detail["places"].as_array().into_iter().flatten() {
                    if let Some(people) = l["people"].as_array() {
                        to.extend(people.iter().filter_map(Value::as_str));
                        to.extend(str_of(l, "requestedBy"));
                        continue;
                    }
                    let (audience, w, p) = match (str_of(l, "kind"), str_of(l, "id")) {
                        (Some("workspace"), Some(id)) => (Audience::Workspace(id.into()), Some(id.to_string()), None),
                        (Some("project"), Some(id)) => (Audience::Project(id.into()), None, Some(id.to_string())),
                        (Some("org"), _) => (Audience::Org, None, None),
                        _ => continue,
                    };
                    out.push(one(org, kind, audience, w, p, data.clone()));
                }
            }
            to.sort_unstable();
            to.dedup();
            out.extend(to.into_iter().map(|u| one(org, kind, Audience::Owner { scope: Box::new(Audience::Org), owner: u.into() }, None, None, data.clone())));
            return out;
        }
        // Membership, invites, blocked decisions and partner shares (ruling 20): each goes to whoever may read the changed
        // list by reloading it, through the same permission its read endpoint checks, and says only what kind of change
        // it was and where (`data` is empty: no names, emails, roles, titles or decision text). A reader refetches.
        "member.role" | "member.remove" | "member.offboard" | "member.restore" | "member.auto_join" => {
            // the org's people list (`GET /orgs/{org}/members`: `ReadOrg`), which shows a guest too each person's role
            // and status. A removed member is no longer in it, so the removal itself does not reach them;
            // their open stream ends at its next re-check.
            one(org, kind, Audience::Org, None, None, json!({}))
        }
        "invite.accept" => {
            // the joiner (the actor) is new in the org's people list; the invite itself is in the invite list, which only
            // `ManageMembers` reads, so its id is left out of an event every member gets (ruling 21b)
            let mut d = one(org, kind, Audience::Org, None, None, json!({}));
            d.target_id = String::new();
            d
        }
        "invite.create" | "invite.revoke" => {
            // the invite list (`GET /orgs/{org}/invites`: `ManageMembers`, which grants exactly the roles `OrgAdmin` names)
            one(org, kind, Audience::OrgAdmin, None, None, json!({}))
        }
        "workspace.members" => {
            let w = a.target_id.clone();
            one(org, kind, Audience::Workspace(w.clone()), Some(w), None, json!({}))
        }
        "project.members" => {
            let p = a.target_id.clone();
            one(org, kind, Audience::Project(p.clone()), ws, Some(p), json!({}))
        }
        "escalation.owners_set"
        | "escalation.primary_away"
        | "escalation.created"
        | "escalation.rerouted"
        | "escalation.acknowledged"
        | "decision.registered"
        | "decision.resolved" => {
            // A blocked decision is read by whoever can see the requesting or the deciding team
            // (`blocked_escalation::can_see`): one event per team, so each reader hears of it through a team they see.
            let mut teams: Vec<&str> =
                [str_of(detail, "requesterWorkspaceId"), str_of(detail, "deciderWorkspaceId")].into_iter().flatten().collect();
            teams.dedup();
            return teams
                .into_iter()
                .map(|w| one(org, kind, Audience::Workspace(w.into()), Some(w.into()), None, json!({})))
                .collect();
        }
        "partner_share.created" | "partner_share.revoked" | "partner_share.opened" => {
            // the sharing org's project only: `federation::share::list` shows a share to who can see its project (and to
            // its sharer and org admins, who may hear nothing live). The recipient's org is never told through this feed.
            let Some(p) = project else {
                return Vec::new();
            };
            one(org, kind, Audience::Project(p.clone()), None, Some(p), json!({}))
        }
        "partner_share.pilot" | "federation.policy" => {
            // the pilot switch and the federation policy are read by every member (`ReadOrg`)
            one(org, kind, Audience::Org, None, None, json!({}))
        }
        _ => return Vec::new(),
    };
    let mut drafts = hide_bot(draft);
    // A staffing change also tells every org member to re-read their own tree, content-free (as a deletion does): the
    // person removed is no longer a reader of the scoped `*.members` event above, yet their tree just changed.
    if matches!(a.action.as_str(), "workspace.members" | "project.members") {
        drafts.push(Draft {
            org_id: org.to_owned(), kind: "org.tree_changed", audience: Audience::Org, at: a.at, actor_id: None,
            target_kind: "org".into(), target_id: org.to_owned(), workspace_id: None, project_id: None,
            data: json!({}),
        });
    }
    drafts
}

/// A task event about someone else's bot while the org does not share bots (`botHidden` in the audit row): its owner gets it in
/// full; every other reader of the board gets it with the bot as an opaque handle, no owner, host or acting person.
fn hide_bot(draft: Draft) -> Vec<Draft> {
    let hidden = draft.data.get("botHidden").and_then(Value::as_bool) == Some(true);
    let owner = draft.data.get("owner").and_then(Value::as_str).map(String::from);
    let (true, Some(owner)) = (hidden, owner) else { return vec![draft] };
    let mut full = draft.clone();
    if let Some(o) = full.data.as_object_mut() {
        o.remove("botHidden");
    }
    let mut public = draft;
    if let Some(o) = public.data.as_object_mut() {
        for k in ["botHidden", "owner", "byHost", "host"] {
            o.remove(k);
        }
        for k in ["assignee", "from"] {
            if let Some(a) = o.get(k).cloned().and_then(|v| serde_json::from_value::<Address>(v).ok()).filter(|a| a.is_bot() && a.owner() == owner) {
                o.insert(k.into(), json!(crate::service::bots::hidden_handle(&public.org_id, &a)));
            }
        }
        if o.contains_key("assigneeLabel") {
            o.insert("assigneeLabel".into(), json!(crate::service::bots::HIDDEN_BOT));
        }
        if o.contains_key("via") {
            o.insert("via".into(), json!(crate::service::bots::HIDDEN_BOT));
        }
    }
    // the person who answers for the bot is not named to the others: its moves and comments are theirs
    if public.actor_id.as_deref() == Some(owner.as_str()) {
        public.actor_id = None;
    }
    full.audience = Audience::Owner { scope: Box::new(full.audience.clone()), owner: owner.clone() };
    public.audience = Audience::NotOwner { scope: Box::new(public.audience.clone()), owner };
    vec![full, public]
}

// ---------------------------------------------------------------- visibility

/// May `user` see `ev` right now? A check the database could not answer counts as "no" for this one call; callers
/// that remember the answer use [`try_visible_to`], so a failed read is never stored as "not visible".
pub fn visible_to(tx: &mut Tx<'_>, user: &User, ev: &Event) -> bool {
    try_visible_to(tx, user, ev).unwrap_or(false)
}

/// [`visible_to`], with a failed read reported as an error instead of as "no".
pub fn try_visible_to(tx: &mut Tx<'_>, user: &User, ev: &Event) -> MiniResult<bool> {
    let org = Target::Org(ev.org_id.clone());
    match &ev.audience {
        Audience::Org => perm::can(tx, user, Perm::ReadOrg, &org),
        Audience::Workspace(w) => {
            perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))
        }
        Audience::Project(p) => perm::can(tx, user, Perm::ViewProject, &Target::Project(p.clone())),
        Audience::OrgAdmin => perm::can(tx, user, Perm::ManageDevices, &org),
        Audience::AgentRequest {
            routed_to,
            requester,
        } => {
            if requester == &user.id {
                perm::can(tx, user, Perm::ReadOrg, &org)
            } else {
                let p = if routed_to == "approver" {
                    Perm::DecideAgentApprover
                } else {
                    Perm::DecideAgentAdmin
                };
                perm::can(tx, user, p, &org)
            }
        }
        Audience::Conversation(id) => service::messages::can_read(tx, user, id),
        Audience::Message(id, seq) => service::messages::can_read_seq(tx, user, id, Some(*seq)),
        Audience::Owner { scope, owner } => {
            if user.id == *owner {
                visible_in(tx, user, ev, scope)
            } else {
                Ok(false)
            }
        }
        Audience::NotOwner { scope, owner } => {
            if user.id != *owner {
                visible_in(tx, user, ev, scope)
            } else {
                Ok(false)
            }
        }
    }
}

/// [`try_visible_to`] for the event as if its audience were `scope`.
fn visible_in(tx: &mut Tx<'_>, user: &User, ev: &Event, scope: &Audience) -> MiniResult<bool> {
    let mut inner = ev.clone();
    inner.audience = scope.clone();
    try_visible_to(tx, user, &inner)
}

/// The answer for `(org_id, user_id, audience)`: from the store's visibility cache when `cacheable` and it holds one
/// for the current permission version, else from `check`.
///
/// Only an answer the database gave is remembered. A read that fails (a busy database, a pool that could not hand out
/// a connection) is returned as the error it is and leaves the cache untouched: stored as `false`, it would hide the
/// audience's events from someone allowed to see them until the next permission change anywhere on the portal.
#[cfg(test)]
async fn cached_visibility<F>(
    store: &Store,
    org_id: &str,
    user_id: &str,
    audience: &Audience,
    cacheable: bool,
    check: F,
) -> MiniResult<bool>
where
    F: FnOnce(&mut Tx<'_>) -> MiniResult<bool> + Send + Clone + 'static,
{
    if cacheable {
        if let Some(vis) = store.get_vis_cached(org_id, user_id, audience) {
            return Ok(vis);
        }
    }
    let ver = store.perm_version();
    let vis = read_patiently(store, check).await?;
    if cacheable {
        store.put_vis_cached(org_id, user_id, audience.clone(), ver, vis);
    }
    Ok(vis)
}

/// [`Store::read`], waiting out a full read queue: a moment of overload delays a live event rather than closing every
/// stream at once (each would reconnect and replay, adding to the load). Other errors return at once.
async fn read_patiently<T, F>(store: &Store, f: F) -> MiniResult<T>
where
    T: Send + 'static,
    F: FnOnce(&mut Tx<'_>) -> MiniResult<T> + Send + Clone + 'static,
{
    retry_busy_read(|| store.read(f.clone())).await
}

// A logout invalidates the shared authentication cache. Spread simultaneous
// session rechecks over the retry window without ever serving unchecked data.
async fn retry_busy_read<T, F: std::future::Future<Output = MiniResult<T>>>(read: impl Fn() -> F) -> MiniResult<T> {
    let mut wait_ms = 50;
    loop {
        match read().await {
            Err(e) if e.code == mini_contract::ErrorCode::RateLimited && wait_ms <= 800 => {
                let delay = wait_ms / 2 + rand::random::<u64>() % (wait_ms / 2);
                tokio::time::sleep(Duration::from_millis(delay)).await;
                wait_ms *= 2;
            }
            other => return other,
        }
    }
}

/// The readers of message `seq` of `conversation`: `None` when the conversation is gone.
#[cfg(test)]
fn message_readers(tx: &mut Tx<'_>, conversation: &str) -> MiniResult<Option<Arc<MessageReaders>>> {
    let Some(c) = tx.conversation_by_id(conversation)? else {
        return Ok(None);
    };
    let mut floors: HashMap<String, i64> = HashMap::new();
    for m in tx.conversation_members(&c.id)? {
        let f = floors.entry(m.address.owner().into_owned()).or_insert(m.from_seq);
        *f = (*f).min(m.from_seq);
    }
    let scope = match c.scope {
        ConversationScope::Org => Audience::Org,
        ConversationScope::Workspace(w) => Audience::Workspace(w),
        ConversationScope::Project { project, .. } => Audience::Project(project),
    };
    Ok(Some(Arc::new(MessageReaders { scope, floors })))
}

/// A `message.created` event for `seq` of `conversation` in org `o` (tests).
#[cfg(test)]
pub(crate) fn message_event_for_test(conversation: &str, seq: i64) -> Event {
    Event {
        seq: 1,
        org_id: "o".into(),
        kind: "message.created".into(),
        at: 0,
        actor_id: None,
        target_kind: "conversation".into(),
        target_id: conversation.into(),
        workspace_id: None,
        project_id: None,
        data: Value::Null,
        audience: Audience::Message(conversation.into(), seq),
        ephemeral: false,
        sse_frame: std::sync::OnceLock::new(),
    }
}

/// What the stream's snapshot path answers for `ev` (a message event), all reads in `tx` (tests).
#[cfg(test)]
pub(crate) fn snapshot_visible_for_test(tx: &mut Tx<'_>, user: &User, ev: &Event) -> MiniResult<bool> {
    let Audience::Message(conversation, seq) = &ev.audience else { unreachable!() };
    let Some(r) = message_readers(tx, conversation)? else {
        return Ok(false);
    };
    Ok(r.floors.get(&user.id).is_some_and(|f| seq > f) && visible_in(tx, user, ev, &r.scope)?)
}

/// Keeps the events `user` may see. A failed check must not advance the caller's cursor.
pub fn filter_visible(tx: &mut Tx<'_>, user: &User, events: &[Arc<Event>]) -> MiniResult<Vec<Arc<Event>>> {
    let mut cache: HashMap<(&str, &Audience), bool> = HashMap::new();
    let mut out = Vec::new();
    for e in events {
        let key = (e.org_id.as_str(), &e.audience);
        let ok = if let Some(&cached) = cache.get(&key) {
            cached
        } else {
            let v = try_visible_to(tx, user, e)?;
            cache.insert(key, v);
            v
        };
        if ok {
            out.push(e.clone());
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------- poll

/// The JSON poll fallback: events after `since` that `user` may see.
///
/// `cursor` is where to continue: past every event examined, including the ones this caller may not see, so
/// a quiet stream is not refetched forever. `resync` means the cursor could not be honoured (events were
/// dropped from the buffer, or it predates a restart): no events are returned, refetch your state and
/// continue from `cursor` (the current head).
pub async fn poll(
    store: &Store,
    user: User,
    org_id: String,
    since: u64,
    limit: usize,
) -> MiniResult<Value> {
    let hub = store.events().clone();
    let limit = limit.clamp(1, MAX_POLL_LIMIT);
    let (page, head, resync, more) = hub.after(&org_id, since, limit);
    let cursor = if resync {
        head
    } else {
        page.last().map(|e| e.seq).unwrap_or(since.min(head))
    };
    let events = store
        .read(move |tx| filter_visible(tx, &user, &page))
        .await?;
    Ok(json!({
        "events": events.iter().map(|e| e.to_json()).collect::<Vec<_>>(),
        "cursor": cursor,
        "head": head,
        "epoch": hub.epoch(),
        "resync": resync,
        "hasMore": more,
    }))
}

// ---------------------------------------------------------------- server-sent events

const KEEPALIVE_FRAME: Bytes = Bytes::from_static(b": keepalive\n\n");

/// Counts one open event stream on the health board for as long as it lives.
struct LiveStream(Arc<crate::health::HealthBoard>);

impl LiveStream {
    fn open(board: Arc<crate::health::HealthBoard>) -> Self {
        board.stream_opened(mini_contract::now_ms());
        Self(board)
    }
}

impl Drop for LiveStream {
    fn drop(&mut self) {
        self.0.stream_closed(mini_contract::now_ms());
    }
}

/// Replay state boxed out of [`EventStream`] so idle live connections pay 0 bytes for replay.
struct ReplayState {
    iter: std::vec::IntoIter<Arc<Event>>,
    perm_ver: u64,
    user_perm_ver: u64,
    conv_vers: HashMap<String, u64>,
}

enum PendingResult {
    /// Stream must close (revoked, removed from org, or unrecoverable read error).
    Close,
    /// Emit an optional frame and continue.
    Frame(Option<Bytes>),
    /// Catch-up finished with optional resync frame or filtered replay events.
    CaughtUp {
        head: u64,
        resync_frame: Option<Bytes>,
        replay: Option<Box<ReplayState>>,
    },
    /// Scopes refreshed (or revoked -> `active == false`).
    ScopesRefreshed(bool),
}

type PendingFut = std::pin::Pin<Box<dyn std::future::Future<Output = PendingResult> + Send>>;

/// Ultra-compact per-connection SSE stream (~160 bytes idle; zero per-stream timers or broadcast rings).
struct EventStream {
    store: Store,
    hub: Arc<EventHub>,
    org_id: Arc<str>,
    user: User,
    conn_id: u32,
    conn: Arc<StreamConn>,
    out: VecDeque<Bytes>,
    replay: Option<Box<ReplayState>>,
    pending: Option<PendingFut>,
    last: u64,
    seen_keepalive_gen: u64,
    auth_ver: u64,
    token_expires_at: i64,
    _live: LiveStream,
}

impl Drop for EventStream {
    fn drop(&mut self) {
        self.hub.unregister_stream(&self.org_id, self.conn_id);
    }
}

impl EventStream {
    fn start_catch_up(&mut self) {
        let store = self.store.clone();
        let hub = self.hub.clone();
        let org_id = self.org_id.clone();
        let user = self.user.clone();
        let conn = self.conn.clone();
        let since = self.last;
        let digest = self.conn.token_digest;
        self.pending = Some(Box::pin(async move {
            let (replay_raw, head, resync) = hub.catch_up_stream(&org_id, &conn, since);
            if conn.is_revoked() {
                return PendingResult::Close;
            }
            if retry_busy_read(|| store.authenticate_digest_cached(&digest))
                .await
                .ok()
                .filter(|(c, _, _)| !c.device_pending() && c.user.id == user.id)
                .is_none()
            {
                return PendingResult::Close;
            }
            if resync {
                return PendingResult::CaughtUp {
                    head,
                    resync_frame: Some(resync_frame(head, "lagged", hub.epoch())),
                    replay: None,
                };
            }
            let perm_ver = store.perm_version();
            let user_perm_ver = store.user_perm_version(&user.id);
            let mut conv_vers = HashMap::new();
            for ev in &replay_raw {
                if let Audience::Message(cid, _) | Audience::Conversation(cid) = &ev.audience {
                    conv_vers
                        .entry(cid.clone())
                        .or_insert_with(|| store.conv_perm_version(cid));
                }
            }
            let replay_arc = Arc::new(replay_raw);
            let u = user.clone();
            let Ok(visible) = read_patiently(&store, move |tx| filter_visible(tx, &u, &replay_arc)).await else {
                return PendingResult::Close;
            };
            let replay = if visible.is_empty() {
                None
            } else {
                Some(Box::new(ReplayState {
                    iter: visible.into_iter(),
                    perm_ver,
                    user_perm_ver,
                    conv_vers,
                }))
            };
            PendingResult::CaughtUp {
                head,
                resync_frame: None,
                replay,
            }
        }));
    }

    fn start_replay_recheck(&mut self, ev: Arc<Event>) {
        let store = self.store.clone();
        let user = self.user.clone();
        let digest = self.conn.token_digest;
        self.pending = Some(Box::pin(async move {
            if retry_busy_read(|| store.authenticate_digest_cached(&digest))
                .await
                .ok()
                .filter(|(c, _, _)| !c.device_pending() && c.user.id == user.id)
                .is_none()
            {
                return PendingResult::Close;
            }
            let ev_check = ev.clone();
            let u = user.clone();
            match read_patiently(&store, move |tx| try_visible_to(tx, &u, &ev_check)).await {
                Ok(true) => PendingResult::Frame(Some(ev.to_sse_bytes())),
                Ok(false) => PendingResult::Frame(None),
                Err(_) => PendingResult::Close,
            }
        }));
    }

    fn start_keepalive_recheck(&mut self) {
        let store = self.store.clone();
        let hub = self.hub.clone();
        let org_id = self.org_id.clone();
        let user = self.user.clone();
        let conn_id = self.conn_id;
        let conn = self.conn.clone();
        let digest = self.conn.token_digest;
        self.pending = Some(Box::pin(async move {
            let Ok((caller, _, _)) = retry_busy_read(|| store.authenticate_digest_cached(&digest)).await else {
                return PendingResult::Close;
            };
            if caller.device_pending() || caller.user.id != user.id {
                return PendingResult::Close;
            }
            let org = org_id.to_string();
            let uid = user.id.clone();
            let is_op = user.is_operator;
            let read_at = hub.hears_version(&user.id);
            let Ok(scopes) = read_patiently(&store, move |tx| tx.user_stream_scopes(&org, &uid, is_op)).await else {
                return PendingResult::Close;
            };
            if !scopes.active {
                return PendingResult::Close;
            }
            hub.update_stream_scopes(&org_id, conn_id, &conn, &scopes, read_at);
            PendingResult::Frame(Some(KEEPALIVE_FRAME.clone()))
        }));
    }

    fn start_scopes_refresh(&mut self) {
        let store = self.store.clone();
        let hub = self.hub.clone();
        let org_id = self.org_id.clone();
        let uid = self.user.id.clone();
        let is_op = self.user.is_operator;
        let conn_id = self.conn_id;
        let conn = self.conn.clone();
        self.pending = Some(Box::pin(async move {
            let org = org_id.to_string();
            let read_at = hub.hears_version(&uid);
            let Ok(scopes) = read_patiently(&store, move |tx| tx.user_stream_scopes(&org, &uid, is_op)).await else {
                return PendingResult::Close;
            };
            hub.update_stream_scopes(&org_id, conn_id, &conn, &scopes, read_at);
            PendingResult::ScopesRefreshed(scopes.active)
        }));
    }
}

impl futures_util::Stream for EventStream {
    type Item = Result<Bytes, std::convert::Infallible>;

    fn poll_next(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        use std::task::Poll;
        let this = self.get_mut();
        loop {
            if let Some(frame) = this.out.pop_front() {
                if this.out.is_empty() && this.out.capacity() > 8 {
                    this.out.shrink_to_fit();
                }
                return Poll::Ready(Some(Ok(frame)));
            }
            if this.hub.is_closed() || this.conn.is_revoked() {
                return Poll::Ready(None);
            }
            if let Some(fut) = this.pending.as_mut() {
                match fut.as_mut().poll(cx) {
                    Poll::Pending => return Poll::Pending,
                    Poll::Ready(res) => {
                        this.pending = None;
                        match res {
                            PendingResult::Close => return Poll::Ready(None),
                            PendingResult::Frame(Some(bytes)) => {
                                this._live.0.stream_alive(now_ms());
                                return Poll::Ready(Some(Ok(bytes)));
                            }
                            PendingResult::Frame(None) => continue,
                            PendingResult::CaughtUp {
                                head,
                                resync_frame,
                                replay,
                            } => {
                                this.last = this.last.max(head);
                                if let Some(f) = resync_frame {
                                    this.out.push_back(f);
                                }
                                this.replay = replay;
                                continue;
                            }
                            PendingResult::ScopesRefreshed(active) => {
                                if !active {
                                    return Poll::Ready(None);
                                }
                                this.start_catch_up();
                                continue;
                            }
                        }
                    }
                }
            }
            if let Some(rep) = this.replay.as_mut() {
                if let Some(ev) = rep.iter.next() {
                    let unchanged = this.store.perm_version() == rep.perm_ver
                        && this.store.user_perm_version(&this.user.id) == rep.user_perm_ver
                        && match &ev.audience {
                            Audience::Message(cid, _) | Audience::Conversation(cid) => {
                                rep.conv_vers.get(cid).copied() == Some(this.store.conv_perm_version(cid))
                            }
                            _ => true,
                        };
                    if rep.iter.len() == 0 {
                        this.replay = None;
                    }
                    if unchanged {
                        if this.conn.is_revoked() {
                            return Poll::Ready(None);
                        }
                        return Poll::Ready(Some(Ok(ev.to_sse_bytes())));
                    }
                    this.start_replay_recheck(ev);
                    continue;
                } else {
                    this.replay = None;
                }
            }
            if this.conn.take_scopes_dirty() {
                {
                    let mut q = this.conn.queue.lock().unwrap_or_else(|e| e.into_inner());
                    q.clear_all();
                    q.lagged = false;
                }
                this.start_scopes_refresh();
                continue;
            }
            // Check live push queue (O(1), zero allocations, zero SQLite queries).
            // Durable numbered frames drain before ephemeral presence so presence bursts never delay or drop ops.
            let live_action = {
                let mut q = this.conn.queue.lock().unwrap_or_else(|e| e.into_inner());
                if q.lagged {
                    q.lagged = false;
                    q.clear_all();
                    Some(Err(()))
                } else if let Some(item) = q.pop_next() {
                    Some(Ok(item))
                } else {
                    // Register waker before checking keepalive/shutdown/revocation to prevent lost wakeups.
                    if !q.waker.as_ref().is_some_and(|w| w.will_wake(cx.waker())) {
                        q.waker = Some(cx.waker().clone());
                    }
                    None
                }
            };
            match live_action {
                Some(Ok(item)) => {
                    if !item.ephemeral {
                        if item.seq <= this.last {
                            continue;
                        }
                        this.last = item.seq;
                    }
                    this._live.0.stream_alive(now_ms());
                    return Poll::Ready(Some(Ok(item.bytes)));
                }
                Some(Err(())) => {
                    this._live.0.stream_lagged(now_ms());
                    this.start_catch_up();
                    continue;
                }
                None => {}
            }
            if this.hub.is_closed() || this.conn.is_revoked() {
                return Poll::Ready(None);
            }
            if this.conn.take_scopes_dirty() {
                {
                    let mut q = this.conn.queue.lock().unwrap_or_else(|e| e.into_inner());
                    q.clear_frames();
                    q.lagged = false;
                }
                this.start_scopes_refresh();
                continue;
            }
            let gen = this.hub.keepalive_gen(this.conn.phase);
            if gen != this.seen_keepalive_gen {
                this.seen_keepalive_gen = gen;
                let now = now_ms();
                let auth_ok = this.store.global_auth_version() == this.auth_ver
                    && now < this.token_expires_at
                    && this.store.is_digest_live_fast(&this.conn.token_digest, now);
                if auth_ok {
                    this._live.0.stream_alive(now);
                    return Poll::Ready(Some(Ok(KEEPALIVE_FRAME.clone())));
                }
                this.auth_ver = this.store.global_auth_version();
                this.start_keepalive_recheck();
                continue;
            }
            return Poll::Pending;
        }
    }
}

/// Carries the epoch so a host that reconnects after a restore sees it changed (and re-sends what the backup lost).
fn resync_frame(head: u64, reason: &str, epoch: i64) -> Bytes {
    let data = json!({"head": head, "reason": reason, "epoch": epoch}).to_string();
    Bytes::from(format!("event: resync\nid: {head}\ndata: {data}\n\n"))
}

/// The SSE body for `GET /orgs/{org}/events`. Ends when the portal shuts down, the token stops working or the
/// user leaves the org; sends a `: keepalive` comment every [`EventHub::keepalive`].
///
/// `since` is the resume cursor (`Last-Event-ID` or `?since=`): the events after it that the caller may see
/// are replayed first; `None` starts at "now".
pub async fn stream(
    store: Store,
    user: User,
    org_id: String,
    token: String,
    since: Option<u64>,
) -> impl futures_util::Stream<Item = Result<Bytes, std::convert::Infallible>> {
    let hub = store.events().clone();
    hub.ensure_keepalive_task();
    let token_digest = sha256_digest(&token);
    let auth_ver = store.global_auth_version();
    let cached_exp = store.peek_digest_expires(&token_digest);
    let hash_for_read = if cached_exp.is_none() {
        Some(hex::encode(token_digest))
    } else {
        None
    };

    // Peek replay events before our single read so auth, scopes, and replay visibility all execute in 1 DB read.
    let (peek_events, peek_head, peek_resync) = match since {
        Some(s) => {
            let (page, head, resync, _) = hub.after(&org_id, s, REPLAY_CAPACITY);
            (page, head, resync)
        }
        None => (Vec::new(), 0, false),
    };
    let perm_ver_before = store.perm_version();
    let user_perm_ver_before = store.user_perm_version(&user.id);
    let hears_before = hub.hears_version(&user.id);
    let mut conv_vers = HashMap::new();
    for ev in &peek_events {
        if let Audience::Message(cid, _) | Audience::Conversation(cid) = &ev.audience {
            conv_vers
                .entry(cid.clone())
                .or_insert_with(|| store.conv_perm_version(cid));
        }
    }

    let (o_read, u_read, u_full, peek_arc) = (
        org_id.clone(),
        user.id.clone(),
        user.clone(),
        Arc::new(peek_events),
    );
    let init_res = read_patiently(&store, move |tx| {
        let exp = match &hash_for_read {
            Some(h) => match crate::service::authenticate_hash(tx, h) {
                Ok((_, _, expires_at, _)) => expires_at,
                Err(_) => 0,
            },
            None => 0,
        };
        let scopes = tx.user_stream_scopes(&o_read, &u_read, u_full.is_operator)?;
        let visible = if peek_arc.is_empty() {
            Vec::new()
        } else {
            filter_visible(tx, &u_full, &peek_arc)?
        };
        Ok((exp, scopes, visible))
    })
    .await;

    let (token_expires_at, scopes, mut visible_res) = match init_res {
        Ok((exp, scopes, vis)) => (cached_exp.unwrap_or(exp), scopes, Ok(vis)),
        Err(e) => (cached_exp.unwrap_or(0), StreamScopes::default(), Err(e)),
    };

    let org_arc: Arc<str> = Arc::from(org_id.as_str());
    let user_arc: Arc<str> = Arc::from(user.id.as_str());
    // Register atomically at `Some(peek_head)` when we already filtered up to `peek_head`, or `since` if resync/None.
    let reg_since = match since {
        Some(_) if !peek_resync => Some(peek_head),
        other => other,
    };
    let (conn_id, conn, delta_raw, head, delta_resync) =
        hub.register_stream(&org_id, user_arc, token_digest, &scopes, reg_since);
    if !scopes.active {
        if visible_res.is_ok() {
            conn.set_revoked();
        } else {
            // Not known is not "none": they are asked for again before anything else is sent, or the stream would stay open
            // with keepalives and nothing in it.
            conn.set_scopes_dirty();
        }
    }

    let replay_perm_ver = store.perm_version();
    let replay_user_perm_ver = store.user_perm_version(&user.id);
    // If a permission/membership change raced with initial registration, refresh scopes once.
    if replay_perm_ver != perm_ver_before || replay_user_perm_ver != user_perm_ver_before {
        let (o2, u2, op2) = (org_id.clone(), user.id.clone(), user.is_operator);
        let read_at = hub.hears_version(&user.id);
        match read_patiently(&store, move |tx| tx.user_stream_scopes(&o2, &u2, op2)).await {
            Ok(fresh) => hub.update_stream_scopes(&org_id, conn_id, &conn, &fresh, read_at),
            Err(_) => conn.set_scopes_dirty(),
        }
    } else if hub.hears_version(&user.id) != hears_before {
        conn.set_scopes_dirty();
    }

    if !delta_raw.is_empty() && visible_res.is_ok() {
        for ev in &delta_raw {
            if let Audience::Message(cid, _) | Audience::Conversation(cid) = &ev.audience {
                conv_vers
                    .entry(cid.clone())
                    .or_insert_with(|| store.conv_perm_version(cid));
            }
        }
        let (u, delta_arc) = (user.clone(), Arc::new(delta_raw));
        match read_patiently(&store, move |tx| filter_visible(tx, &u, &delta_arc)).await {
            Ok(mut extra) => {
                if let Ok(ref mut v) = visible_res {
                    v.append(&mut extra);
                }
            }
            Err(e) => visible_res = Err(e),
        }
    }
    let sub_resync = peek_resync || delta_resync;
    let visible = if since.is_some() {
        visible_res
    } else {
        Ok(Vec::new())
    };
    let resync = sub_resync || visible.is_err();
    let mut out = VecDeque::with_capacity(2);
    let ready_data = json!({"orgId": org_id, "epoch": hub.epoch(), "head": head, "resync": resync}).to_string();
    out.push_back(Bytes::from(format!(
        "event: ready\nretry: 3000\ndata: {ready_data}\n\n"
    )));
    if resync {
        let reason = if sub_resync { "cursor" } else { "replay" };
        out.push_back(resync_frame(head, reason, hub.epoch()));
    }
    // Live from here on; who was heard before is told now, or each would show only at their next heartbeat.
    if scopes.active {
        out.extend(hub.people_for(&org_id, conn_id, &user.id));
    }
    let replay = match visible {
        Ok(list) if !list.is_empty() => Some(Box::new(ReplayState {
            iter: list.into_iter(),
            perm_ver: replay_perm_ver,
            user_perm_ver: replay_user_perm_ver,
            conv_vers,
        })),
        _ => None,
    };
    let seen_keepalive_gen = hub.keepalive_gen(conn.phase);
    let live = LiveStream::open(store.health().clone());
    EventStream {
        store,
        hub,
        org_id: org_arc,
        user,
        conn_id,
        conn,
        out,
        replay,
        pending: None,
        last: head,
        seen_keepalive_gen,
        auth_ver,
        token_expires_at,
        _live: live,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(org: Option<&str>, action: &str, detail: Value) -> AuditRow {
        AuditRow {
            id: "aud_1".into(),
            org_id: org.map(String::from),
            actor_user_id: Some("usr_1".into()),
            actor_kind: "user".into(),
            action: action.into(),
            target_kind: "task".into(),
            target_id: "tsk_1".into(),
            detail,
            at: 1,
        }
    }

    fn task_row(org: &str, n: u32) -> AuditRow {
        row(
            Some(org),
            "task.create",
            json!({"title": format!("t{n}"), "workspaceId": "ws_1", "projectId": null}),
        )
    }

    #[test]
    fn sequences_are_per_org_and_start_at_one() {
        let hub = EventHub::new();
        hub.publish_audit(&[task_row("a", 1), task_row("a", 2), task_row("b", 1)]);
        assert_eq!((hub.head("a"), hub.head("b"), hub.head("c")), (2, 1, 0));
        let sub = hub.subscribe("a", Some(0));
        assert_eq!(sub.replay.iter().map(|e| e.seq).collect::<Vec<_>>(), [1, 2]);
        assert!(!sub.resync);
    }

    #[test]
    fn broadcast_storage_follows_live_readers_without_losing_history() {
        let hub = EventHub::new();
        hub.publish_audit(&[task_row("a", 1)]);
        let bus = hub.org_log("a");
        assert!(bus.log.lock().unwrap().tx.is_none());
        let mut sub = hub.subscribe("a", Some(0));
        assert_eq!(sub.replay[0].seq, 1);
        hub.publish_audit(&[task_row("a", 2)]);
        assert_eq!(sub.rx.try_recv().unwrap().seq, 2);
        drop(sub);
        hub.publish_audit(&[task_row("a", 3)]);
        assert!(bus.log.lock().unwrap().tx.is_none());
        let mut resumed = hub.subscribe("a", Some(2));
        assert_eq!(resumed.replay[0].seq, 3);
        hub.publish_audit(&[task_row("a", 4)]);
        assert_eq!(resumed.rx.try_recv().unwrap().seq, 4);
    }

    #[test]
    fn the_replay_buffer_is_bounded_and_old_cursors_resync() {
        let hub = EventHub::with_capacity(3);
        for n in 1..=5 {
            hub.publish_audit(&[task_row("a", n)]);
        }
        // seq 1 and 2 fell off; a cursor at 2 is still contiguous (3, 4, 5), a cursor at 1 lost event 2
        let ok = hub.subscribe("a", Some(2));
        assert_eq!(
            (
                ok.replay.iter().map(|e| e.seq).collect::<Vec<_>>(),
                ok.resync
            ),
            (vec![3, 4, 5], false)
        );
        let lost = hub.subscribe("a", Some(1));
        assert!(lost.resync && lost.replay.is_empty());
        let (page, head, resync, more) = hub.after("a", 0, 10);
        assert!(resync && page.is_empty() && head == 5 && !more);
        // a cursor from another run (ahead of the head) is a resync as well
        assert!(hub.subscribe("a", Some(77)).resync);
        // an org nobody has touched: any positive cursor is stale, zero is fine
        assert!(hub.after("zzz", 3, 10).2);
        assert!(!hub.after("zzz", 0, 10).2);
    }

    #[test]
    fn live_subscribers_get_events_after_the_head_exactly_once() {
        let hub = EventHub::new();
        hub.publish_audit(&[task_row("a", 1)]);
        let mut sub = hub.subscribe("a", Some(0));
        hub.publish_audit(&[task_row("a", 2)]);
        assert_eq!(sub.replay.len(), 1);
        assert_eq!(sub.rx.try_recv().unwrap().seq, 2);
        assert!(sub.rx.try_recv().is_err());
    }

    #[test]
    fn only_defined_actions_become_events_and_unscoped_task_events_are_dropped() {
        let hub = EventHub::new();
        hub.publish_audit(&[
            row(Some("a"), "auth.logout", json!({})),
            row(Some("a"), "auth.login", json!({})),
            row(None, "task.create", json!({"workspaceId": "ws_1"})),
            row(Some("a"), "task.update", json!({"title": "no scope"})),
            row(Some("a"), "listing.approve", json!({"scopeKind": "public"})),
            row(
                Some("a"),
                "agent_request.create",
                json!({"summary": "no routing"}),
            ),
            row(Some("a"), "task.update", json!({"workspaceId": "ws_1"})),
        ]);
        assert_eq!(hub.head("a"), 1, "only the scoped task.update is announced");
    }

    #[test]
    fn collab_ops_are_numbered_and_presence_is_only_broadcast() {
        let hub = EventHub::new();
        let draft = |project: Option<&str>, data: Value| CollabDraft {
            only: None,
            org_id: "o".into(),
            actor_id: "usr_1".into(),
            workspace_id: "ws_1".into(),
            project_id: project.map(String::from),
            target_id: "dev.app/board".into(),
            data,
        };
        let mut sub = hub.subscribe("o", None);
        hub.publish_collab_ops(draft(Some("prj_1"), json!({"head": 1})));
        hub.publish_collab_presence(draft(None, json!({"peer": {"session": "s_1"}})));
        hub.publish_collab_ops(draft(None, json!({"head": 2})));
        let ops = sub.rx.try_recv().unwrap();
        assert_eq!((ops.seq, ops.kind.as_ref(), ops.ephemeral), (1, "collab.ops", false));
        assert_eq!(ops.audience, Audience::Project("prj_1".into()));
        let j = ops.to_json();
        assert_eq!(j["scope"], json!({"kind": "project", "projectId": "prj_1", "workspaceId": "ws_1"}));
        assert_eq!(j["target"], json!({"kind": "collab", "id": "dev.app/board"}));
        assert_eq!((j["actorId"].as_str(), j["data"]["head"].as_i64()), (Some("usr_1"), Some(1)));
        let presence = sub.rx.try_recv().unwrap();
        assert_eq!((presence.seq, presence.kind.as_ref(), presence.ephemeral), (1, "collab.presence", true));
        assert_eq!(presence.audience, Audience::Workspace("ws_1".into()));
        assert_eq!(presence.to_json()["scope"], json!({"kind": "workspace", "workspaceId": "ws_1"}));
        assert_eq!(sub.rx.try_recv().unwrap().seq, 2);
        // presence took no sequence number and is neither replayed nor polled
        assert_eq!(hub.head("o"), 2);
        let (page, head, resync, more) = hub.after("o", 0, 10);
        assert_eq!(page.iter().map(|e| e.kind.as_ref()).collect::<Vec<_>>(), vec!["collab.ops", "collab.ops"]);
        assert_eq!((head, resync, more), (2, false, false));
        assert_eq!(hub.subscribe("o", Some(0)).replay.len(), 2);
    }

    #[test]
    fn audiences_follow_the_scope_in_the_row() {
        let a = |row: AuditRow| translate(&row).pop().unwrap().audience;
        assert_eq!(
            a(row(
                Some("o"),
                "task.move",
                json!({"workspaceId": "ws_1", "projectId": "prj_1"})
            )),
            Audience::Project("prj_1".into())
        );
        assert_eq!(
            a(row(
                Some("o"),
                "task.move",
                json!({"workspaceId": "ws_1", "projectId": null})
            )),
            Audience::Workspace("ws_1".into())
        );
        assert_eq!(
            a(row(Some("o"), "appconfig.update", json!({"level": "org"}))),
            Audience::Org
        );
        assert_eq!(
            a(row(Some("o"), "policy.publish", json!({}))),
            Audience::Org
        );
        assert_eq!(
            a(row(Some("o"), "device.revoke", json!({"userId": "u"}))),
            Audience::OrgAdmin
        );
        assert_eq!(
            a(row(
                Some("o"),
                "listing.block",
                json!({"scopeKind": "project", "scopeId": "prj_9"})
            )),
            Audience::Project("prj_9".into())
        );
        // a pin on a project home is only announced to that project, and says which way it went
        let pinned = translate(&row(
            Some("o"),
            "snapshot.unpin",
            json!({"workspaceId": "ws_1", "projectId": "prj_1", "title": "Notes", "kind": "report"}),
        ))
        .pop()
        .unwrap();
        assert_eq!((pinned.kind, pinned.audience), ("snapshot.pinned", Audience::Project("prj_1".into())));
        // a page for one workspace is announced there; one for the whole organisation, to everyone
        assert_eq!(a(row(Some("o"), "snapshot.update", json!({"workspaceId": "ws_1", "title": "Handbook"}))), Audience::Workspace("ws_1".into()));
        assert_eq!(a(row(Some("o"), "snapshot.update", json!({"title": "Handbook"}))), Audience::Org);
        // so are a snapshot shared and one taken back
        for action in ["snapshot.create", "snapshot.revoke"] {
            assert_eq!(a(row(Some("o"), action, json!({"workspaceId": "ws_1", "projectId": "prj_1", "title": "Plan"}))), Audience::Project("prj_1".into()));
            assert_eq!(a(row(Some("o"), action, json!({"workspaceId": "ws_1", "projectId": null, "title": "Plan"}))), Audience::Workspace("ws_1".into()));
            assert_eq!(a(row(Some("o"), action, json!({"workspaceId": null, "projectId": null, "title": "Plan"}))), Audience::Org);
        }
        // an older revocation did not say where it was shared: it is announced without a name
        let unplaced = translate(&row(Some("o"), "snapshot.revoke", json!({"title": "Plan", "createdBy": "u"}))).pop().unwrap();
        assert_eq!((unplaced.audience, unplaced.data), (Audience::Org, json!({})));
        assert_eq!(pinned.data["pinned"], false);
        assert!(translate(&row(Some("o"), "snapshot.pin", json!({"title": "No scope"}))).is_empty());
        // an access review: the admins and those of its workspace, without a word on whom it is about
        let review = translate(&row(Some("o"), "access_review.decide", json!({"decision": "remove", "note": "left", "told": ["w"]})));
        let owner = |u: &str| Audience::Owner { scope: Box::new(Audience::Org), owner: u.into() };
        assert_eq!(review.iter().map(|d| d.audience.clone()).collect::<Vec<_>>(), [Audience::OrgAdmin, owner("w")]);
        assert!(review.iter().all(|d| d.kind == "access_review.changed" && d.data == json!({}) && d.actor_id.is_none() && d.target_id == "o"));
        // an offer to take a run over: the two people it is between
        let offer = translate(&row(Some("o"), "handoff.offer", json!({"fromUserId": "a", "toUserId": "b"})));
        assert_eq!(offer.iter().map(|d| (d.kind, d.audience.clone())).collect::<Vec<_>>(), [("handoff.changed", owner("a")), ("handoff.changed", owner("b"))]);
        let pending = translate(&row(
            None,
            "device.register",
            json!({"status": "pending", "orgIds": ["o1", "o2"], "name": "n", "os": "x"}),
        ));
        assert_eq!(
            pending
                .iter()
                .map(|d| d.org_id.as_str())
                .collect::<Vec<_>>(),
            ["o1", "o2"]
        );
        assert!(translate(&row(
            None,
            "device.register",
            json!({"status": "approved", "orgIds": []})
        ))
        .is_empty());
    }

    #[test]
    fn knowledge_update_goes_to_the_whole_org_with_only_the_commit() {
        let drafts = translate(&row(
            Some("o"),
            "knowledge.update",
            json!({"commit": "abc123", "changed": 4, "path": "org/a.md", "paths": ["org/a.md"]}),
        ));
        assert_eq!(drafts.len(), 1);
        let d = &drafts[0];
        assert_eq!((d.kind, &d.audience), ("knowledge.updated", &Audience::Org));
        assert_eq!(d.data, json!({"commit": "abc123"}));
    }

    #[test]
    fn concurrent_publishes_broadcast_in_strict_sequence_order() {
        let hub = Arc::new(EventHub::with_capacity(1024));
        const THREADS: usize = 4;
        const PER_THREAD: u32 = 200;
        const TOTAL: u64 = (THREADS as u64) * (PER_THREAD as u64);

        for round in 0..8 {
            let org = format!("org_order_{round}");
            let mut sub = hub.subscribe(&org, None);
            let barrier = Arc::new(std::sync::Barrier::new(THREADS));
            let mut handles = Vec::with_capacity(THREADS);
            for t in 0..THREADS {
                let hub = hub.clone();
                let org = org.clone();
                let barrier = barrier.clone();
                handles.push(std::thread::spawn(move || {
                    barrier.wait();
                    for n in 0..PER_THREAD {
                        hub.publish_audit(&[task_row(&org, (t as u32) * PER_THREAD + n)]);
                    }
                }));
            }
            for h in handles {
                h.join().unwrap();
            }

            let mut received = Vec::with_capacity(TOTAL as usize);
            while let Ok(ev) = sub.rx.try_recv() {
                received.push(ev.seq);
            }
            let expected: Vec<u64> = (1..=TOTAL).collect();
            assert_eq!(
                received, expected,
                "round {round}: broadcast order diverged from seq order"
            );
        }
    }

    #[test]
    fn concurrent_subscribe_replay_and_live_boundary_is_exact() {
        let hub = Arc::new(EventHub::with_capacity(1024));
        const THREADS: usize = 4;
        const PER_THREAD: u32 = 200;
        const TOTAL: u64 = (THREADS as u64) * (PER_THREAD as u64);

        for round in 0..5 {
            let org = format!("org_boundary_{round}");
            let barrier = Arc::new(std::sync::Barrier::new(THREADS + 1));
            let mut handles = Vec::with_capacity(THREADS);
            for t in 0..THREADS {
                let hub = hub.clone();
                let org = org.clone();
                let barrier = barrier.clone();
                handles.push(std::thread::spawn(move || {
                    barrier.wait();
                    for n in 0..PER_THREAD {
                        hub.publish_audit(&[task_row(&org, (t as u32) * PER_THREAD + n)]);
                    }
                }));
            }
            let mut subs = Vec::with_capacity(64);
            barrier.wait();
            while hub.head(&org) < TOTAL {
                subs.push(hub.subscribe(&org, Some(0)));
                std::thread::yield_now();
            }
            for h in handles {
                h.join().unwrap();
            }
            subs.push(hub.subscribe(&org, Some(0)));

            let expected: Vec<u64> = (1..=TOTAL).collect();
            for (idx, mut sub) in subs.into_iter().enumerate() {
                assert!(!sub.resync, "round {round} sub {idx}: unexpected resync");
                let replay_seqs: Vec<u64> = sub.replay.iter().map(|e| e.seq).collect();
                let expected_replay: Vec<u64> = (1..=sub.head).collect();
                assert_eq!(
                    replay_seqs, expected_replay,
                    "round {round} sub {idx}: replay did not match 1..=head"
                );
                let mut combined = replay_seqs;
                while let Ok(ev) = sub.rx.try_recv() {
                    combined.push(ev.seq);
                }
                assert_eq!(
                    combined, expected,
                    "round {round} sub {idx} (head={}): replay + live boundary had gap, duplicate, or inversion",
                    sub.head
                );
            }
        }
    }

    /// Ruling 20: each member, invite, escalation, decision, share and federation event goes to the readers of the list it
    /// changes, through an existing audience, and carries only its kind and the scope's ids (every other field of the
    /// audit row, names and text included, stays behind).
    #[test]
    fn people_escalation_and_share_events_route_by_scope_and_carry_only_ids() {
        let secret = json!({"email": "carol@acme.test", "title": "Analyst", "summary": "private text", "recipient": "user:bob@b"});
        let with = |extra: Value| {
            let mut d = secret.clone();
            d.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            d
        };
        let routed = |action: &str, target: &str, detail: Value| {
            let mut r = row(Some("o"), action, detail);
            r.target_id = target.into();
            translate(&r).into_iter().map(|d| (d.kind, d.audience, d.workspace_id, d.project_id, d.data)).collect::<Vec<_>>()
        };
        let nothing = json!({});
        for action in ["member.role", "member.remove", "member.offboard", "member.restore", "member.auto_join", "invite.accept"] {
            assert_eq!(routed(action, "usr_2", secret.clone()), [(action, Audience::Org, None, None, nothing.clone())], "{action}");
        }
        // a title or reporting line is no event (ruling 21a); a join keeps the invite's id to itself (ruling 21b)
        for action in ["member.update", "member.reports"] {
            assert_eq!(routed(action, "usr_2", secret.clone()), [], "{action}");
        }
        let mut accept = row(Some("o"), "invite.accept", secret.clone());
        (accept.target_kind, accept.target_id) = ("invite".into(), "inv_1".into());
        let accept = translate(&accept);
        assert_eq!(accept.iter().map(|d| (d.target_kind.as_ref(), d.target_id.as_str())).collect::<Vec<_>>(), [("invite", "")]);
        for action in ["invite.create", "invite.revoke"] {
            assert_eq!(routed(action, "inv_1", secret.clone()), [(action, Audience::OrgAdmin, None, None, nothing.clone())], "{action}");
        }
        assert_eq!(
            routed("workspace.members", "ws_1", with(json!({"workspaceId": "ws_1"}))),
            [
                ("workspace.members", Audience::Workspace("ws_1".into()), Some("ws_1".into()), None, nothing.clone()),
                // a staffing change also asks every org member to re-read their tree, content-free
                ("org.tree_changed", Audience::Org, None, None, nothing.clone()),
            ]
        );
        assert_eq!(
            routed("project.members", "prj_1", with(json!({"workspaceId": "ws_1"}))),
            [
                ("project.members", Audience::Project("prj_1".into()), Some("ws_1".into()), Some("prj_1".into()), nothing.clone()),
                ("org.tree_changed", Audience::Org, None, None, nothing.clone()),
            ]
        );
        // asking to be let in, and the answer: everyone looks at their own lists again, and hears no more than that
        for action in ["workspace.access_request", "workspace.access_request.withdraw", "workspace.access_request.decide",
            "project.access_request", "project.access_request.withdraw", "project.access_request.decide"]
        {
            let r = row(Some("o"), action, with(json!({"workspaceId": "ws_1", "projectId": "prj_1", "userId": "usr_2"})));
            let told = translate(&r);
            assert_eq!(told.len(), 1, "{action}");
            let d = &told[0];
            assert_eq!((d.kind, &d.audience, &d.actor_id, d.target_id.as_str(), &d.workspace_id, &d.project_id, &d.data),
                ("org.tree_changed", &Audience::Org, &None, "o", &None, &None, &nothing), "{action}");
        }
        // an access change is not staffing: only the scoped event
        assert_eq!(
            routed("project.access_change", "prj_1", with(json!({"workspaceId": "ws_1"}))),
            [("project.members", Audience::Project("prj_1".into()), Some("ws_1".into()), Some("prj_1".into()), nothing.clone())]
        );
        let teams = with(json!({"requesterWorkspaceId": "ws_req", "deciderWorkspaceId": "ws_dec"}));
        for action in [
            "escalation.owners_set",
            "escalation.primary_away",
            "escalation.created",
            "escalation.rerouted",
            "escalation.acknowledged",
            "decision.registered",
            "decision.resolved",
        ] {
            let team = |w: &str| (action, Audience::Workspace(w.into()), Some(w.to_string()), None, nothing.clone());
            assert_eq!(routed(action, "bd_1", teams.clone()), [team("ws_req"), team("ws_dec")], "{action}");
            // a row from before the teams were recorded cannot be routed, so it is not announced
            assert!(routed(action, "bd_1", secret.clone()).is_empty(), "{action}");
        }
        for (action, kind) in [
            ("partner_share.create", "partner_share.created"),
            ("partner_share.revoke", "partner_share.revoked"),
            ("partner_share.open", "partner_share.opened"),
        ] {
            assert_eq!(
                routed(action, "psh_1", with(json!({"projectId": "prj_1"}))),
                [(kind, Audience::Project("prj_1".into()), None, Some("prj_1".into()), nothing.clone())],
                "{action}"
            );
            assert!(routed(action, "psh_1", secret.clone()).is_empty(), "no project, no event: {action}");
        }
        for action in ["partner_share.pilot", "federation.policy"] {
            assert_eq!(routed(action, "o", secret.clone()), [(action, Audience::Org, None, None, nothing.clone())], "{action}");
        }
        // a refused open changes nothing anyone reads
        assert!(routed("partner_share.open_refused", "psh_1", with(json!({"projectId": "prj_1"}))).is_empty());
    }
    /// A visibility check the database could not answer used to be stored as "not visible": the member then stopped
    /// receiving the audience's events until some permission changed, long after the database had recovered.
    #[test]
    fn a_visibility_read_that_fails_is_not_remembered_as_not_visible() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("portal.db");
        let store = Store::new(Arc::new(crate::store::sqlite::SqliteBackend::open(&path, 1).unwrap()));
        let user = User { id: "u".into(), email: "u@acme.test".into(), name: "U".into(), is_operator: false, created_at: 1 };
        let hub = EventHub::new();
        hub.publish_audit(&[task_row("o", 1)]);
        let mut ev = (*hub.subscribe("o", Some(0)).replay[0]).clone();
        ev.audience = Audience::Org;
        let ev = Arc::new(ev);
        // What `StreamState::deliverable` and `StreamState::still_authorized` each run.
        let event_check = |user: &User, ev: &Arc<Event>| {
            let (user, ev) = (user.clone(), ev.clone());
            move |tx: &mut Tx<'_>| try_visible_to(tx, &user, &ev)
        };
        let org_check = |user: &User| {
            let user = user.clone();
            move |tx: &mut Tx<'_>| perm::can(tx, &user, Perm::ReadOrg, &Target::Org("o".into()))
        };
        let rename = |from: &str, to: &str| {
            let c = rusqlite::Connection::open(&path).unwrap();
            c.busy_timeout(Duration::from_secs(5)).unwrap();
            c.execute_batch(&format!("ALTER TABLE {from} RENAME TO {to}")).unwrap();
        };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let u = user.clone();
            store
                .write(move |tx| {
                    tx.insert_user(&u, "x")?;
                    tx.insert_org(&Org { id: "o".into(), slug: "acme".into(), name: "Acme".into(), logo_svg: None, color: None, created_at: 1, created_by: "u".into(), shared_bots: None })?;
                    tx.upsert_org_member(&OrgMember {
                        org_id: "o".into(),
                        user_id: "u".into(),
                        role: OrgRole::Member,
                        status: MemberStatus::Active,
                        joined_at: 1,
                        offboard_at: None,
                        transfer_to: None,
                        title: None,
                        manager_user_id: None,
                    })
                })
                .await
                .unwrap();
            // The membership lookup fails while the table is away: an error from inside the read, as a busy or
            // briefly unreadable database gives.
            rename("org_members", "org_members_away");
            assert!(cached_visibility(&store, "o", "u", &Audience::Org, true, event_check(&user, &ev)).await.is_err());
            assert!(cached_visibility(&store, "o", "u", &Audience::Org, true, org_check(&user)).await.is_err());
            assert_eq!(store.get_vis_cached("o", "u", &Audience::Org), None, "a failed read leaves the cache alone");
            // The one-off answer for callers that keep nothing is still "no".
            let (u, e) = (user.clone(), ev.clone());
            assert!(!store.read(move |tx| Ok(visible_to(tx, &u, &e))).await.unwrap());
            // The same permission version, the database readable again: the member sees the event.
            rename("org_members_away", "org_members");
            assert!(cached_visibility(&store, "o", "u", &Audience::Org, true, event_check(&user, &ev)).await.unwrap());
            assert_eq!(store.get_vis_cached("o", "u", &Audience::Org), Some(true), "an answer is remembered");
            assert!(cached_visibility(&store, "o", "u", &Audience::Org, true, org_check(&user)).await.unwrap());
        });
    }

    #[test]
    fn scale_bridge_auto_adapts_and_forwards_events() {
        use crate::scale::ScaleTier;
        let hub = EventHub::new();
        // Default small portal: zero federation hub allocated until needed.
        assert!(hub.scale().is_none());

        // Lazily initialize on first edge subscription; starts Direct and promotes automatically on uplink join.
        let scale = hub.ensure_scale().clone();
        assert_eq!(scale.tier(), ScaleTier::Direct);

        let ws_scope = scale.intern_scope("o:ws:ws_alpha");
        scale.subscribe_scope_uplink(ws_scope, 7);
        scale.subscribe_scope_uplink(ws_scope, 200);
        assert_eq!(scale.tier(), ScaleTier::Edge);
        assert_eq!(scale.active_uplink_count(), 2);

        let conv_scope = scale.intern_scope("o:conv:c_9");
        scale.subscribe_scope_uplink(conv_scope, 19);
        assert_eq!(scale.active_uplink_count(), 3);

        // 1. Ephemeral collab.presence routes strictly to active uplinks 7 & 200.
        hub.publish_collab_presence(CollabDraft {
            only: None,
            org_id: "o".into(),
            actor_id: "u1".into(),
            workspace_id: "ws_alpha".into(),
            project_id: None,
            target_id: "dev.mini.canvas/main".into(),
            data: json!({"x": 42, "y": 99}),
        });
        assert_eq!(scale.uplink(7).unwrap().delivered_count(), 1);
        assert_eq!(scale.uplink(200).unwrap().delivered_count(), 1);
        assert_eq!(scale.uplink(19).unwrap().delivered_count(), 0);
        assert!(scale.uplink(0).is_none(), "unused uplinks allocate zero RAM");

        // 2. Numbered message.created routes strictly to uplink 19.
        hub.publish_message_created(MessageDraft {
            org_id: "o".into(),
            actor_id: "u1".into(),
            conversation_id: "c_9".into(),
            seq: 1,
            workspace_id: None,
            project_id: None,
            data: json!({"body": "hello adaptive"}),
        });
        assert_eq!(scale.uplink(19).unwrap().delivered_count(), 1);
        let msg_frames = scale.uplink(19).unwrap().drain_all();
        assert_eq!(msg_frames.len(), 1);
        assert!(msg_frames[0].bytes.starts_with(b"event: message.created"));

        // 3. Org-wide broadcast delivers ONLY to the 3 active uplinks (never touches the 253 inactive ones!).
        hub.publish(Draft {
            org_id: "o".into(),
            kind: "org.updated",
            audience: Audience::Org,
            at: now_ms(),
            actor_id: Some("u1".into()),
            target_kind: "org".into(),
            target_id: "o".into(),
            workspace_id: None,
            project_id: None,
            data: json!({"name": "Acme Adaptive"}),
        });
        assert_eq!(scale.uplink(7).unwrap().delivered_count(), 2);
        assert_eq!(scale.uplink(200).unwrap().delivered_count(), 2);
        assert_eq!(scale.uplink(19).unwrap().delivered_count(), 2);
        assert!(scale.uplink(0).is_none());
    }

    #[test]
    fn wave7_presence_burst_never_lags_durable_events() {
        let hub = EventHub::new();
        let scopes = StreamScopes {
            active: true,
            is_admin: false,
            is_approver: false,
            workspaces: vec!["ws_canvas".into()],
            projects: Vec::new(),
            conversations: Vec::new(),
        };
        let (_conn_id, conn, _, _, _) = hub.register_stream("o", Arc::from("u1"), [7u8; 32], &scopes, None);

        // Publish 10 durable collab.ops events.
        for i in 1..=10 {
            hub.publish_collab_ops(CollabDraft {
                only: None,
                org_id: "o".into(),
                actor_id: "u1".into(),
                workspace_id: "ws_canvas".into(),
                project_id: None,
                target_id: "dev.mini.canvas/board".into(),
                data: json!({"head": i, "ops": [{"op": "set", "id": format!("s_{i}")}]}),
            });
        }

        // Flood 500 ephemeral presence heartbeats (nearly 8x CONN_QUEUE_CAPACITY=64).
        let t0 = std::time::Instant::now();
        for i in 0..500 {
            hub.publish_collab_presence(CollabDraft {
                only: None,
                org_id: "o".into(),
                actor_id: "u2".into(),
                workspace_id: "ws_canvas".into(),
                project_id: None,
                target_id: "dev.mini.canvas/board".into(),
                data: json!({"session": format!("peer_{}", i % 10), "live": {"x": i, "y": i}}),
            });
        }
        let us_per_presence = (t0.elapsed().as_secs_f64() * 1_000_000.0) / 500.0;

        let q = conn.queue.lock().unwrap();
        println!(
            "[WAVE7 GUARD portal/EventHub 500 presence flood] avg={us_per_presence:.2}us/presence lagged={} durable_kept={} ephemeral_ring={}",
            q.lagged,
            q.frames_len(),
            q.ephemeral_len()
        );
        assert!(!q.lagged, "ephemeral presence bursts must never mark durable stream as lagged");
        assert_eq!(q.frames_len(), 10, "all 10 durable collab.ops frames must remain intact");
        assert_eq!(q.ephemeral_len(), EPHEMERAL_QUEUE_CAPACITY, "ephemeral ring must stay strictly bounded");
    }

    #[test]
    fn to_sse_bytes_matches_to_json_byte_for_byte() {
        let cases = [
            Event {
                seq: 42,
                org_id: "org_1".into(),
                kind: std::borrow::Cow::Borrowed("message.created"),
                at: 1_780_000_000_123,
                actor_id: Some("usr_\"a\\b\n".into()),
                target_kind: std::borrow::Cow::Borrowed("conversation"),
                target_id: "conv_1".into(),
                workspace_id: Some("ws_1".into()),
                project_id: Some("prj_1".into()),
                data: json!({
                    "body": "hello \"world\"\n\t\\u0001\x01",
                    "seq": 99,
                    "neg": -7,
                    "ok": true,
                    "no": false,
                    "nil": null,
                    "arr": [1, "x", {"k": 2.5}]
                }),
                audience: Audience::Message("conv_1".into(), 99),
                ephemeral: false,
                sse_frame: std::sync::OnceLock::new(),
            },
            Event {
                seq: 7,
                org_id: "org_2".into(),
                kind: std::borrow::Cow::Borrowed("task.moved"),
                at: 0,
                actor_id: None,
                target_kind: std::borrow::Cow::Borrowed("task"),
                target_id: "tsk_9".into(),
                workspace_id: None,
                project_id: Some("prj_only".into()),
                data: json!({"column": "done"}),
                audience: Audience::Project("prj_only".into()),
                ephemeral: false,
                sse_frame: std::sync::OnceLock::new(),
            },
            Event {
                seq: 1,
                org_id: "org_3".into(),
                kind: std::borrow::Cow::Borrowed("collab.presence"),
                at: -5,
                actor_id: Some("u1".into()),
                target_kind: std::borrow::Cow::Borrowed("collab"),
                target_id: "board".into(),
                workspace_id: Some("ws_9".into()),
                project_id: None,
                data: json!({}),
                audience: Audience::Workspace("ws_9".into()),
                ephemeral: true,
                sse_frame: std::sync::OnceLock::new(),
            },
            Event {
                seq: 999_999_999_999,
                org_id: "org_4".into(),
                kind: std::borrow::Cow::Borrowed("org.tree_changed"),
                at: 123,
                actor_id: None,
                target_kind: std::borrow::Cow::Borrowed("org"),
                target_id: "org_4".into(),
                workspace_id: None,
                project_id: None,
                data: json!([]),
                audience: Audience::Org,
                ephemeral: false,
                sse_frame: std::sync::OnceLock::new(),
            },
        ];
        for ev in &cases {
            let expected = if ev.ephemeral {
                format!("event: {}\ndata: {}\n\n", ev.kind, ev.to_json())
            } else {
                format!("event: {}\nid: {}\ndata: {}\n\n", ev.kind, ev.seq, ev.to_json())
            };
            let actual = std::str::from_utf8(&ev.to_sse_bytes()).unwrap().to_string();
            assert_eq!(actual, expected, "SSE parity mismatch for {}", ev.kind);
        }
    }

    #[test]
    fn apply_membership_deltas_only_locks_affected_org() {
        let hub = EventHub::new();
        let bus_a = hub.org_log("org_a");
        let bus_b = hub.org_log("org_b");
        let empty = StreamScopes::default();
        let _reg_a = hub.register_stream("org_a", "u1".into(), [1u8; 32], &empty, None);
        let _reg_b = hub.register_stream("org_b", "u1".into(), [2u8; 32], &empty, None);
        // Hold a read lock on org_b's topics: if apply_membership_deltas tried to acquire org_b.topics.write(),
        // this would deadlock immediately. Targeted org routing touches only org_a.
        let _guard_b = bus_b.topics.read().unwrap();
        hub.apply_membership_deltas(
            &[
                MembershipDelta::ScopeAdd {
                    org_id: Some("org_a".into()),
                    scope: MemberScope::Workspace,
                    scope_id: "ws_1".into(),
                    user_id: "u1".into(),
                },
                MembershipDelta::ConvAdd {
                    org_id: Some("org_a".into()),
                    conv_id: "conv_1".into(),
                    user_id: "u1".into(),
                    from_seq: 0,
                },
            ],
            false,
        );
        let topics_a = bus_a.topics.read().unwrap();
        assert!(topics_a.workspaces.contains_key("ws_1"), "org_a updated");
        assert!(topics_a.conversations.contains_key("conv_1"), "org_a conversation updated");
        assert!(!_guard_b.workspaces.contains_key("ws_1"), "org_b untouched");
        assert!(!_guard_b.conversations.contains_key("conv_1"), "org_b untouched");
    }
}

