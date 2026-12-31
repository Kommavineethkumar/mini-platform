//! Local SQLite store for the Mini host. Owner: host-core agent. See docs/HOST_API.md.
//!
//! One connection behind a mutex (WAL mode). Migrations are versioned with `PRAGMA user_version`.
//! Every repository method returns `MiniResult` so callers can surface typed errors.

pub use mini_contract;

mod activity_stats;
mod damage;
mod docs_index;
#[cfg(test)]
mod durability_tests;
mod history_index;
#[cfg(test)]
mod history_place_tests;
mod kv_cache;
pub mod protect;
mod restore;
mod restore_undo;
mod app_update;
mod wal_shm;
pub use activity_stats::{ActivityTally, LocalClock};
pub use app_update::PROBATION_NS;
mod sealed;
pub use docs_index::{DocsBuild, DocsFallback, DocsPrewarm, DocsSearch, NOTE_PREFIX};
pub use protect::Protection;
pub use restore::{counting_passed_over, RestoreDone, RestoreInput, RestoreOptions, RestoreRow, RestoreSetting, RestoredFile, RestoreTable, RowState, WayBackSize, VAULT_MARK};
pub use restore_undo::{UndoDone, UndoOutside, UndoRecord, UNDO_KEEP_MS, UNDO_MAX_BYTES, UNDO_NS};
pub use sealed::{HistoryActor, HistoryEntry, HistoryQuery, SealColumn, SealSource, UnplacedVisit};

use mini_contract::{
    now_ms, ActivityEvent, Actor, ApprovalRequest, Context, ErrorCode, Grant, InstalledApp,
    Manifest, MiniError, MiniResult, RequestKind, RequestStatus, Rule, RuleDecision, Scope,
    ScopeKind,
};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};

/// The destination and decision authority of a dispatched action.
#[derive(Clone, Copy)]
pub struct ActionApprovalScope<'a> {
    pub context: &'a Context,
    pub app_id: &'a str,
    pub routed_to: &'a str,
    /// What the action does now (`none`, `local`, `external`, `destructive`): a yes covers only what the person was shown.
    pub side_effect: &'a str,
}

/// The place a call reaches, as the host names it for a bound task yes (`detail.bind` on the request it asked).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CallPlace<'a> {
    /// `site`, `path`, `recipient` or `command`.
    pub kind: &'a str,
    pub value: &'a str,
}

/// Does a bound task yes for `bound` cover a call to `call`? A site exactly (case-insensitive; `shop.example` never
/// covers `www.shop.example`), a path equal to the bound one or inside it (never a sibling that only shares the
/// prefix, never one that climbs out with `..`), a recipient exactly, a command (with its arguments and folder) exactly.
pub fn place_covers(bound_kind: &str, bound: &str, call: CallPlace<'_>) -> bool {
    if bound_kind != call.kind || bound.is_empty() || call.value.is_empty() {
        return false;
    }
    match bound_kind {
        "site" | "recipient" => bound.eq_ignore_ascii_case(call.value),
        "path" => path_within(bound, call.value),
        "command" => bound == call.value,
        _ => false,
    }
}

#[inline]
fn has_dotdot_segment(s: &str) -> bool {
    if !s.contains("..") {
        return false;
    }
    let b = s.as_bytes();
    let len = b.len();
    let mut i = 0;
    while i + 1 < len {
        if b[i] == b'.' && b[i + 1] == b'.' {
            let left_ok = i == 0 || b[i - 1] == b'/' || b[i - 1] == b'\\';
            let right_ok = i + 2 == len || b[i + 2] == b'/' || b[i + 2] == b'\\';
            if left_ok && right_ok {
                return true;
            }
        }
        i += 1;
    }
    false
}

/// `path` is `folder` or inside it, by whole segments. A path with a `..` segment is never inside anything.
#[inline]
pub fn path_within(folder: &str, path: &str) -> bool {
    let base = folder.trim_end_matches('/');
    let prefix_ok = path == folder
        || (path.len() > base.len()
            && path.as_bytes()[base.len()] == b'/'
            && path.starts_with(base));
    // Whenever `prefix_ok` holds, every non-empty segment of `folder` appears with identical
    // segment boundaries in `path`, so scanning `path` once rejects `..` in either argument.
    prefix_ok && !has_dotdot_segment(path)
}

fn workspace_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<LocalWorkspace> {
    Ok(LocalWorkspace {
        id: r.get(0)?,
        name: r.get(1)?,
        folder: r.get(2)?,
        created_at: r.get(3)?,
    })
}

fn kv_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<KvRow> {
    Ok(KvRow {
        namespace: r.get(0)?,
        key: r.get(1)?,
        value: r.get(2)?,
        updated_at: r.get(3)?,
    })
}

fn db_err(e: rusqlite::Error) -> MiniError {
    // A full or read-only disk is something a person can fix, so say so in plain words.
    match e.sqlite_error_code() {
        Some(rusqlite::ErrorCode::DiskFull) => MiniError::new(
            ErrorCode::Internal,
            "Mini could not save because the disk is full. Free some space and try again.",
        )
        .with_detail(serde_json::json!({ "reason": "disk_full" })),
        Some(rusqlite::ErrorCode::ReadOnly) => MiniError::new(
            ErrorCode::Internal,
            "Mini could not save because its data folder is read-only.",
        )
        .with_detail(serde_json::json!({ "reason": "read_only" })),
        Some(rusqlite::ErrorCode::NotADatabase | rusqlite::ErrorCode::DatabaseCorrupt) => {
            MiniError::new(ErrorCode::Internal, format!("storage error: {e}")).with_detail(serde_json::json!({ "reason": "database_damaged" }))
        }
        _ => MiniError::new(ErrorCode::Internal, format!("storage error: {e}")),
    }
}
fn json_err(e: serde_json::Error) -> MiniError {
    MiniError::new(ErrorCode::Internal, format!("stored data is corrupt: {e}"))
}

/// Optimistic rounds in [`Store::kv_compare_exchange`] before it compares under the writer lock.
const CAS_ATTEMPTS: usize = 4;

/// Most keys one [`Store::kv_compare_exchange_many`] may name (checks + upserts + deletes). Request limits belong
/// to the caller (mini-caps); this only stops accidental unbounded work in the store.
pub const KV_BATCH_MAX_KEYS: usize = 2048;
/// Most combined key + JSON bytes of the upserts of one [`Store::kv_compare_exchange_many`].
pub const KV_BATCH_MAX_BYTES: usize = 16 << 20;

const MIGRATIONS: &[&str] = &[
    // v1
    r#"
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE local_workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE accounts (
        id TEXT PRIMARY KEY, portal_url TEXT NOT NULL, user_json TEXT NOT NULL, me_json TEXT NOT NULL,
        status TEXT NOT NULL, token_item TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE active_context (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
    CREATE TABLE apps (
        id TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL DEFAULT '',
        version TEXT NOT NULL, manifest_json TEXT NOT NULL, enabled INTEGER NOT NULL, required INTEGER NOT NULL,
        source TEXT NOT NULL, sha256 TEXT NOT NULL, dir TEXT NOT NULL, installed_at INTEGER NOT NULL,
        PRIMARY KEY (id, scope_kind, scope_id)
    );
    CREATE TABLE grants (
        id TEXT PRIMARY KEY, app_id TEXT NOT NULL, capability TEXT NOT NULL, constraints_json TEXT NOT NULL,
        scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL DEFAULT '', decision TEXT NOT NULL, granted_by TEXT NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER
    );
    CREATE INDEX grants_app ON grants (app_id, capability);
    CREATE TABLE rules (
        id TEXT PRIMARY KEY, actor_kind TEXT NOT NULL, action_pattern TEXT NOT NULL, where_ TEXT NOT NULL,
        decision TEXT NOT NULL, scope_json TEXT, source TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE requests (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, actor_json TEXT NOT NULL, action TEXT,
        task TEXT, consumed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
        json TEXT NOT NULL
    );
    CREATE INDEX requests_status ON requests (status, created_at);
    CREATE INDEX requests_task ON requests (task, action);
    CREATE TABLE activity (
        id TEXT PRIMARY KEY, at INTEGER NOT NULL, actor_kind TEXT NOT NULL, app_id TEXT, kind TEXT NOT NULL,
        action TEXT, result TEXT NOT NULL, task TEXT, summary TEXT NOT NULL, json TEXT NOT NULL
    );
    CREATE INDEX activity_at ON activity (at);
    CREATE INDEX activity_actor ON activity (actor_kind, at);
    CREATE INDEX activity_app ON activity (app_id, at);
    CREATE TABLE kv (namespace TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (namespace, key));
    CREATE TABLE layouts (workspace TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE tokens (
        hash TEXT PRIMARY KEY, kind TEXT NOT NULL, app_id TEXT, agent_id TEXT, meta_json TEXT NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER
    );
    CREATE INDEX tokens_kind ON tokens (kind);
    CREATE TABLE external_agents (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
        created_at INTEGER NOT NULL, last_seen_at INTEGER
    );
    "#,
    // v2: an `allow_once` approval is bound to the exact input the person saw (canonical-JSON hash).
    r#"
    ALTER TABLE requests ADD COLUMN input_hash TEXT;
    "#,
    // v3: browsing history owned by the host (url and title are sealed; time and actor stay plain for retention).
    r#"
    CREATE TABLE history (
        id TEXT PRIMARY KEY, visited_at INTEGER NOT NULL, actor_kind TEXT NOT NULL, run_id TEXT, app_id TEXT,
        url TEXT NOT NULL, title TEXT NOT NULL
    );
    CREATE INDEX history_at ON history (visited_at);
    CREATE INDEX history_run ON history (run_id);
    "#,
    // v4: the Browser profile a visit was made in (`project-<key>`; NULL = the personal profile). Plain, like the actor,
    // so one project profile's history can be listed and cleared without opening every row (Prompt 33).
    r#"
    ALTER TABLE history ADD COLUMN profile TEXT;
    CREATE INDEX history_profile ON history (profile);
    "#,
    // v5: performance indexes for request expiry/allowance lookups, token cleanup/revocation, app dir checks, and activity paging.
    r#"
    CREATE INDEX IF NOT EXISTS requests_status_expires ON requests (status, expires_at);
    CREATE INDEX IF NOT EXISTS requests_status_action ON requests (status, action, created_at);
    CREATE INDEX IF NOT EXISTS tokens_expires ON tokens (expires_at);
    CREATE INDEX IF NOT EXISTS tokens_app ON tokens (app_id);
    CREATE INDEX IF NOT EXISTS tokens_agent ON tokens (agent_id);
    CREATE INDEX IF NOT EXISTS apps_dir ON apps (dir);
    CREATE INDEX IF NOT EXISTS activity_at_id ON activity (at DESC, id DESC);
    "#,
    // v6: keyset paging without a temp b-tree (history, and activity filtered by app or actor), newest-first request
    // listing and request retention by age. Each removes a SCAN or TEMP B-TREE in EXPLAIN QUERY PLAN
    // (tests::query_plans_use_v6_indexes).
    r#"
    CREATE INDEX IF NOT EXISTS history_at_id ON history (visited_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS requests_created ON requests (created_at);
    CREATE INDEX IF NOT EXISTS activity_app_at_id ON activity (app_id, at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS activity_actor_at_id ON activity (actor_kind, at DESC, id DESC);
    "#,
    // v7: every lasting yes has an end (Trust, TRUST-HOST.md). A rule's end moves from kv `core:rule-expiry/<ruleId>`
    // into `rules.expires_at` once, and the kv rows go; `meta_json` keeps where the rule came from and its kind. An
    // expiry that is not a whole number was treated as already passed, and still is (0).
    r#"
    ALTER TABLE rules ADD COLUMN expires_at INTEGER;
    ALTER TABLE rules ADD COLUMN meta_json TEXT;
    UPDATE rules SET expires_at = (
        SELECT CASE WHEN json_valid(kv.value) THEN (CASE WHEN json_type(kv.value) = 'integer' THEN CAST(kv.value AS INTEGER) ELSE 0 END) ELSE 0 END
        FROM kv WHERE kv.namespace = 'core:rule-expiry' AND kv.key = rules.id
    )
    WHERE EXISTS (SELECT 1 FROM kv WHERE kv.namespace = 'core:rule-expiry' AND kv.key = rules.id);
    DELETE FROM kv WHERE namespace = 'core:rule-expiry';
    "#,
    // v8: earned leash (TRUST-SPEC.md 6.12, step 9b). `leash_history` is append-only, one row per thing that happened to a
    // line (`rule:<id>` or `req:<id>`): a use, a rewind, a proposal, an answer, a shortening, an expiry, a strike. The
    // counters (uses, rewinds, clean streak) and the line's leash level are derived from it. `detail_json` keeps what an
    // event needs besides its kind: `level` (widened), `endsAt` and `wasEndsAt` (widened, declined), `flaggedRun` (used),
    // `of` (forgiven). Activity rows of one run are found by task, for a rewind (`activity_task`).
    r#"
    CREATE TABLE IF NOT EXISTS leash_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT, line_id TEXT NOT NULL, at INTEGER NOT NULL, event TEXT NOT NULL,
        run_id TEXT, because TEXT, detail_json TEXT
    );
    CREATE INDEX IF NOT EXISTS leash_history_line ON leash_history (line_id, at, id);
    CREATE INDEX IF NOT EXISTS activity_task ON activity (task, kind);
    "#,
    // v9: drop strictly redundant prefix indexes (cutting write amplification on activity & history in half)
    // and add covering indexes for live task lookups, kv retention, profile history, and task activity.
    r#"
    DROP INDEX IF EXISTS activity_at;
    DROP INDEX IF EXISTS activity_actor;
    DROP INDEX IF EXISTS activity_app;
    DROP INDEX IF EXISTS history_at;
    CREATE INDEX IF NOT EXISTS requests_live_task ON requests (task, status) WHERE status IN ('allowed', 'pending') AND task IS NOT NULL;
    CREATE INDEX IF NOT EXISTS kv_updated_at ON kv (updated_at);
    CREATE INDEX IF NOT EXISTS history_profile_at_id ON history (profile, visited_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS activity_task_kind_at ON activity (task, kind, at DESC, id DESC);
    "#,
    // v10: partial index for live unconsumed allowance checks (`request_take_allowance_opts`) so
    // looking up live AllowOnce / AllowTask rows never scans historical consumed rows.
    r#"
    CREATE INDEX IF NOT EXISTS requests_allowed_unconsumed ON requests (action, created_at DESC) WHERE status = 'allowed' AND consumed = 0;
    "#,
];

// ---------------------------------------------------------------- row types

/// One `kv` row exactly as stored: `value` is the stored text (sealed when the profile seals). Putting it back with
/// `Store::kv_restore_namespace_prefix` is byte-exact for plain namespaces and active-key values; a value sealed with an older
/// key that is still held, or legacy plaintext, comes back sealed with the active key, and one that cannot be opened is refused.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KvRow {
    pub namespace: String,
    pub key: String,
    pub value: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalWorkspace {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    pub created_at: i64,
}

pub use mini_contract::PERSONAL_ACCOUNT_ID;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountRow {
    pub id: String,
    pub portal_url: String,
    /// `{id, email, name}` from the portal.
    pub user: Value,
    /// Cached `GET /me` body (orgs → workspaces → projects).
    pub me: Value,
    /// online | offline | signed_out
    pub status: String,
    /// Vault item holding the portal token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_item: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TokenKind {
    Shell,
    App,
    AgentRun,
    External,
    Cli,
}

impl TokenKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TokenKind::Shell => "shell",
            TokenKind::App => "app",
            TokenKind::AgentRun => "agent_run",
            TokenKind::External => "external",
            TokenKind::Cli => "cli",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "shell" => TokenKind::Shell,
            "app" => TokenKind::App,
            "agent_run" => TokenKind::AgentRun,
            "external" => TokenKind::External,
            "cli" => TokenKind::Cli,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct TokenRow {
    /// sha256 hex of the token; the token itself is never stored.
    pub hash: String,
    pub kind: TokenKind,
    pub app_id: Option<String>,
    pub agent_id: Option<String>,
    pub meta: Value,
    pub created_at: i64,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExternalAgent {
    pub id: String,
    pub name: String,
    pub kind: String,
    /// pending | active | revoked | denied
    pub status: String,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_seen_at: Option<i64>,
}

/// One row of `leash_history` (earned leash, TRUST-SPEC.md 6.12): something that happened to a line. Append-only.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LeashRow {
    /// The line: `rule:<id>` or `req:<id>`.
    pub line_id: String,
    pub at: i64,
    /// `used`, `rewound`, `forgiven`, `proposed`, `widened`, `declined`, `shortened`, `expired`, `struck`, `denied`, `reported`.
    pub event: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub because: Option<String>,
    /// What the event needs besides its kind (`level`, `endsAt`, `wasEndsAt`, `flaggedRun`, `of`); `Null` when nothing.
    #[serde(default)]
    pub detail: Value,
}

/// The most rows `leash_history` keeps per line: older ones go when a new row is added (the counters only look back
/// over the current streak, which a rewind, strike or denial ends).
pub const LEASH_HISTORY_MAX_PER_LINE: i64 = 500;

#[derive(Debug, Clone, Default)]
pub struct ActivityQuery {
    /// One kind of actor, or several with commas between them (`agent,external`).
    pub actor_kind: Option<String>,
    /// `ok`, `denied`, `error` or `pending`.
    pub result: Option<String>,
    /// The kind of event, such as `request.decided`.
    pub kind: Option<String>,
    pub app_id: Option<String>,
    pub q: Option<String>,
    pub since: Option<i64>,
    pub before: Option<i64>,
    pub limit: usize,
}

// ---------------------------------------------------------------- scope helpers

pub fn scope_kind_str(k: ScopeKind) -> &'static str {
    match k {
        ScopeKind::User => "user",
        ScopeKind::Project => "project",
        ScopeKind::Workspace => "workspace",
        ScopeKind::Org => "org",
        ScopeKind::Public => "public",
    }
}

pub fn parse_scope_kind(s: &str) -> MiniResult<ScopeKind> {
    Ok(match s {
        "user" => ScopeKind::User,
        "project" => ScopeKind::Project,
        "workspace" => ScopeKind::Workspace,
        "org" => ScopeKind::Org,
        "public" => ScopeKind::Public,
        other => return Err(MiniError::invalid(format!("unknown scope kind {other}"))),
    })
}

fn scope_from(kind: &str, id: String) -> MiniResult<Scope> {
    Ok(Scope {
        kind: parse_scope_kind(kind)?,
        id: if id.is_empty() { None } else { Some(id) },
    })
}

/// `rules.meta_json`: where the rule came from, its kind, its risk and its constraints; `None` when it has none of them.
fn rule_meta_json(r: &Rule) -> MiniResult<Option<String>> {
    let constraints = r.constraints.as_ref().filter(|c| !c.is_empty());
    if r.created_from.is_none() && r.kind.is_none() && r.risk.is_none() && constraints.is_none() {
        return Ok(None);
    }
    let mut m = serde_json::Map::new();
    if let Some(o) = &r.created_from {
        m.insert("createdFrom".into(), serde_json::to_value(o).map_err(json_err)?);
    }
    if let Some(k) = r.kind {
        m.insert("kind".into(), Value::String(k.as_str().into()));
    }
    if let Some(risk) = r.risk {
        m.insert("risk".into(), serde_json::to_value(risk).map_err(json_err)?);
    }
    if let Some(c) = constraints {
        m.insert("constraints".into(), serde_json::to_value(c).map_err(json_err)?);
    }
    Ok(Some(to_json(&Value::Object(m))?))
}

/// When a task yes stops covering calls: [`mini_contract::TASK_YES_MAX_MS`] after its decision, or sooner at its own
/// `limits.expiresInMs`. `None` for a request that is not a task yes.
pub fn task_yes_end(r: &ApprovalRequest) -> Option<i64> {
    use mini_contract::Decision::*;
    if !matches!(r.decision, Some(AllowTask | AllowTaskSite | AllowTaskWhere)) {
        return None;
    }
    let at = r.decided_at.unwrap_or(r.created_at);
    let own = r.limits.get("expiresInMs").and_then(Value::as_i64).filter(|ms| *ms > 0);
    let ms = own.map_or(mini_contract::TASK_YES_MAX_MS, |ms| ms.min(mini_contract::TASK_YES_MAX_MS));
    Some(at.saturating_add(ms))
}

fn decision_str(d: RuleDecision) -> &'static str {
    match d {
        RuleDecision::Allow => "allow",
        RuleDecision::Ask => "ask",
        RuleDecision::Deny => "deny",
    }
}

fn parse_decision(s: &str) -> RuleDecision {
    match s {
        "allow" => RuleDecision::Allow,
        "ask" => RuleDecision::Ask,
        _ => RuleDecision::Deny,
    }
}

fn status_str(s: RequestStatus) -> &'static str {
    match s {
        RequestStatus::Pending => "pending",
        RequestStatus::Allowed => "allowed",
        RequestStatus::Denied => "denied",
        RequestStatus::Expired => "expired",
    }
}

pub(crate) fn kv_aad(namespace: &str, key: &str) -> mini_seal::aad::Aad {
    mini_seal::aad::Aad::new("kv", "kv", "value")
        .key(namespace)
        .key(key)
}
pub(crate) fn req_aad(id: &str) -> mini_seal::aad::Aad {
    mini_seal::aad::Aad::new("requests", "requests", "json").key(id)
}
pub(crate) fn activity_aad(id: &str, column: &str) -> mini_seal::aad::Aad {
    mini_seal::aad::Aad::new("activity", "activity", column).key(id)
}

fn to_json<T: Serialize>(v: &T) -> MiniResult<String> {
    serde_json::to_string(v).map_err(json_err)
}
fn from_json<T: serde::de::DeserializeOwned>(s: &str) -> MiniResult<T> {
    serde_json::from_str(s).map_err(json_err)
}

/// `hay.to_lowercase().contains(needle)` for an already lower-cased `needle`, without copying `hay`
/// (which may be unsealed text that must not be left behind in an unwiped allocation).
pub(crate) fn contains_folded(hay: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return true;
    }
    if hay.is_ascii() && needle.is_ascii() {
        let hb = hay.as_bytes();
        let nb = needle.as_bytes();
        if nb.len() > hb.len() {
            return false;
        }
        let first = nb[0];
        let end = hb.len() - nb.len();
        for i in 0..=end {
            if hb[i].to_ascii_lowercase() == first
                && hb[i..i + nb.len()].eq_ignore_ascii_case(nb)
            {
                return true;
            }
        }
        return false;
    }
    hay.char_indices().any(|(i, _)| {
        let mut h = hay[i..].chars().flat_map(char::to_lowercase);
        needle.chars().all(|c| h.next() == Some(c))
    })
}

/// Exclusive upper bound for UTF-8 prefix range scans (`col >= prefix AND col < upper`), enabling SQLite
/// B-tree primary-key / index seeks instead of full scans with `substr(col, 1, length(?)) = ?`.
pub(crate) fn next_prefix(prefix: &str) -> Option<String> {
    if prefix.is_empty() {
        return None;
    }
    let mut chars: Vec<char> = prefix.chars().collect();
    while let Some(c) = chars.pop() {
        let code = c as u32;
        if let Some(next_char) = (code + 1..=0x10FFFF).find_map(char::from_u32) {
            chars.push(next_char);
            return Some(chars.into_iter().collect());
        }
    }
    None
}

// ---------------------------------------------------------------- store

const READER_POOL_MAX: usize = 8;
/// Tries to open one more reader before `checkout` gives up and reports the error.
const READER_OPEN_ATTEMPTS: u32 = 3;
const READER_OPEN_RETRY_DELAY: std::time::Duration = std::time::Duration::from_millis(25);
/// After `checkout` gives up, later calls fail at once for this long instead of paying the retries again.
const READER_OPEN_COOLDOWN: std::time::Duration = std::time::Duration::from_secs(1);

pub(crate) struct PoolInner {
    conns: Vec<Connection>,
    opened: usize,
    open_failed: Option<(std::time::Instant, MiniError)>,
}

struct ReaderPool {
    path: PathBuf,
    inner: Mutex<PoolInner>,
    cv: Condvar,
    max: usize,
}

struct PooledConn<'a> {
    pool: &'a ReaderPool,
    conn: Option<Connection>,
}

impl Deref for PooledConn<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        self.conn.as_ref().expect("pooled connection present")
    }
}

impl Drop for PooledConn<'_> {
    fn drop(&mut self) {
        if let Some(conn) = self.conn.take() {
            let mut guard = self.pool.inner.lock().unwrap_or_else(|p| p.into_inner());
            guard.conns.push(conn);
            self.pool.cv.notify_one();
        }
    }
}

pub(crate) enum ConnRef<'a> {
    Writer(MutexGuard<'a, Connection>),
    Reader(PooledConn<'a>),
}

impl Deref for ConnRef<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        match self {
            ConnRef::Writer(g) => g,
            ConnRef::Reader(p) => p,
        }
    }
}

impl ReaderPool {
    fn open_one(path: &Path) -> MiniResult<Connection> {
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let c = Connection::open_with_flags(path, flags).map_err(db_err)?;
        c.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(db_err)?;
        let _ = c.pragma_update(None, "query_only", "ON");
        let _ = c.pragma_update(None, "cache_size", -16_000i64);
        let _ = c.pragma_update(None, "temp_store", "MEMORY");
        let _ = c.pragma_update(None, "mmap_size", 134_217_728i64);
        c.set_prepared_statement_cache_capacity(128);
        Ok(c)
    }

    fn open(path: &Path, max: usize) -> MiniResult<Self> {
        // Open 1 reader eagerly so startup pays minimal connection overhead; expand lazily up to `max` under concurrency.
        let max = max.max(1);
        let mut conns = Vec::with_capacity(max);
        conns.push(Self::open_one(path)?);
        Ok(Self {
            path: path.to_path_buf(),
            inner: Mutex::new(PoolInner {
                conns,
                opened: 1,
                open_failed: None,
            }),
            cv: Condvar::new(),
            max,
        })
    }

    /// Hands out a pooled reader. A reader that cannot be opened is retried a few times with a short
    /// sleep, then the open error is returned so callers can fall back instead of spinning.
    fn checkout(&self) -> MiniResult<PooledConn<'_>> {
        let mut failures = 0;
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        loop {
            if let Some(conn) = guard.conns.pop() {
                return Ok(PooledConn {
                    pool: self,
                    conn: Some(conn),
                });
            }
            match &guard.open_failed {
                Some((at, e)) if at.elapsed() < READER_OPEN_COOLDOWN => return Err(e.clone()),
                Some(_) => guard.open_failed = None,
                None => {}
            }
            if guard.opened < self.max {
                // Reserve a slot before releasing the lock so parallel readers can open without blocking other checkouts.
                guard.opened += 1;
                drop(guard);
                match Self::open_one(&self.path) {
                    Ok(conn) => {
                        return Ok(PooledConn {
                            pool: self,
                            conn: Some(conn),
                        })
                    }
                    Err(e) => {
                        guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
                        guard.opened -= 1;
                        self.cv.notify_one();
                        failures += 1;
                        if failures >= READER_OPEN_ATTEMPTS {
                            guard.open_failed = Some((std::time::Instant::now(), e.clone()));
                            return Err(e);
                        }
                        drop(guard);
                        std::thread::sleep(READER_OPEN_RETRY_DELAY);
                        guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
                        continue;
                    }
                }
            }
            guard = self.cv.wait(guard).unwrap_or_else(|p| p.into_inner());
        }
    }

    /// Block new checkouts and wait until every opened reader connection is returned (for WAL checkpoint / VACUUM).
    pub(crate) fn drain(&self) -> MutexGuard<'_, PoolInner> {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        while guard.conns.len() < guard.opened {
            guard = self.cv.wait(guard).unwrap_or_else(|p| p.into_inner());
        }
        guard
    }
}

pub struct Store {
    conn: Mutex<Connection>,
    readers: Option<ReaderPool>,
    path: Option<PathBuf>,
    kept_copy: Option<PathBuf>,
    wal_shm: Option<wal_shm::WalShmProbe>,
    /// The database file as [`Store::keep_if_damaged`] opened it. After the connections, so that it is closed after them.
    held: Mutex<Vec<std::fs::File>>,
    protection: Protection,
    /// Bumped after every token deletion or external agent status change; see [`Store::token_revision`].
    token_revision: AtomicU64,
    app_revision: AtomicU64,
    settings_revision: AtomicU64,
    rules_revision: AtomicU64,
    grants_revision: AtomicU64,
    active_revision: AtomicU64,
    workspace_revision: AtomicU64,
    account_revision: AtomicU64,
    kv_core_revision: AtomicU64,
    kv_org_policy_revision: AtomicU64,
    kv_data_version_revision: AtomicU64,
    kv_app_settings_revision: AtomicU64,
    kv_leash_flagged_revision: AtomicU64,
    kv_mcp_revision: AtomicU64,
    leash_revision: AtomicU64,
    /// `history` has its optional `workspace` column (sealed.rs `history_place_column`).
    history_places: AtomicBool,
    kv_cache: kv_cache::KvCache,
    /// Non-zero `(protection.write_epoch() + 1)` when `count_unsealed()` observed 0 unsealed rows across all 6 columns
    /// while all four protection domains were actively sealing. Cleared on any external commit or lifecycle transition.
    pub(crate) all_sealed_clean_epoch: AtomicU64,
    /// The last [`Store::app_list`] and the `app_revision` it was read at: reading it again parses every app's manifest.
    apps: Mutex<Option<(u64, Vec<InstalledApp>)>>,
}

impl Store {
    /// Open (or create) the database at `path` and apply migrations.
    pub fn open(path: &Path) -> MiniResult<Store> {
        Self::open_inner(path, false)
    }

    /// `secure_delete` is set with the other connection pragmas, before migrations run, so no page freed by a
    /// migration or any later write keeps its old contents on disk.
    fn open_inner(path: &Path, secure_delete: bool) -> MiniResult<Store> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| MiniError::internal(format!("cannot create {parent:?}: {e}")))?;
        }
        damage::journal_without_database(path)?;
        let conn = Connection::open(path).map_err(db_err)?;
        // Set busy_timeout first so concurrent multi-process opens wait cleanly on WAL/migration locks.
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(db_err)?;
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(db_err)?;
        conn.pragma_update(None, "synchronous", "NORMAL")
            .map_err(db_err)?;
        conn.pragma_update(None, "foreign_keys", "ON")
            .map_err(db_err)?;
        let _ = conn.pragma_update(None, "cache_size", -32_000i64);
        let _ = conn.pragma_update(None, "temp_store", "MEMORY");
        let _ = conn.pragma_update(None, "mmap_size", 134_217_728i64);
        let _ = conn.pragma_update(None, "journal_size_limit", 67_108_864i64);
        if secure_delete {
            conn.pragma_update(None, "secure_delete", "ON")
                .map_err(db_err)?;
        }
        conn.set_prepared_statement_cache_capacity(128);
        let mut store = Store::from_conn(conn, Some(path.to_path_buf()));
        store.migrate()?;
        let pool_max = std::thread::available_parallelism()
            .map(|n| n.get().clamp(4, READER_POOL_MAX))
            .unwrap_or(4);
        store.readers = Some(ReaderPool::open(path, pool_max)?);
        store.wal_shm = Some(wal_shm::WalShmProbe::new(path));
        Ok(store)
    }

    fn from_conn(conn: Connection, path: Option<PathBuf>) -> Store {
        Store {
            conn: Mutex::new(conn),
            readers: None,
            path,
            kept_copy: None,
            wal_shm: None,
            held: Mutex::new(Vec::new()),
            protection: Protection::off(),
            token_revision: AtomicU64::new(0),
            app_revision: AtomicU64::new(0),
            settings_revision: AtomicU64::new(0),
            rules_revision: AtomicU64::new(0),
            grants_revision: AtomicU64::new(0),
            active_revision: AtomicU64::new(0),
            workspace_revision: AtomicU64::new(0),
            account_revision: AtomicU64::new(0),
            kv_core_revision: AtomicU64::new(0),
            kv_org_policy_revision: AtomicU64::new(0),
            kv_data_version_revision: AtomicU64::new(0),
            kv_app_settings_revision: AtomicU64::new(0),
            kv_leash_flagged_revision: AtomicU64::new(0),
            kv_mcp_revision: AtomicU64::new(0),
            leash_revision: AtomicU64::new(0),
            history_places: AtomicBool::new(false),
            apps: Mutex::new(None),
            kv_cache: kv_cache::KvCache::default(),
            all_sealed_clean_epoch: AtomicU64::new(0),
        }
    }

    /// Open for the host: sealed columns are locked until a keyring is installed with
    /// `protection().install(..)`; nothing personal is ever written as plaintext in between.
    pub fn open_protected(path: &Path) -> MiniResult<Store> {
        let kept = damage::before_opening(path)?;
        let mut store = Store::open_inner(path, true)?;
        if kept.is_some() {
            // Start the journal again, so that what is left of the damaged one is not found once more.
            let _ = store.checkpoint();
        }
        store.kept_copy = kept;
        store.protection.set_locked("starting");
        Ok(store)
    }

    /// Look at a profile that no Mini has open, and change nothing: no new tables, and a damaged journal stays for the next real
    /// start to find and tell about. What is sealed cannot be read.
    pub fn look(path: &Path) -> MiniResult<Store> {
        let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let conn = Connection::open_with_flags(path, flags).map_err(db_err)?;
        let store = Store::from_conn(conn, None);
        store.protection.set_locked("starting");
        Ok(store)
    }

    /// Where a copy of the database is, as it was before this open, because its journal was damaged: what was saved last may
    /// be missing here, and only that copy still has it.
    pub fn kept_copy(&self) -> Option<&Path> {
        self.kept_copy.as_deref()
    }

    pub fn protection(&self) -> &Protection {
        &self.protection
    }

    pub fn open_in_memory() -> MiniResult<Store> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        conn.set_prepared_statement_cache_capacity(128);
        let store = Store::from_conn(conn, None);
        store.migrate()?;
        Ok(store)
    }

    pub fn app_revision(&self) -> u64 {
        self.app_revision.load(Ordering::SeqCst)
    }

    /// Invalidate runtime app lookups after a temporary development patch.
    pub fn invalidate_app_cache(&self) {
        self.app_revision.fetch_add(1, Ordering::SeqCst);
    }
    pub fn settings_revision(&self) -> u64 {
        self.settings_revision.load(Ordering::SeqCst)
    }
    pub fn rules_revision(&self) -> u64 {
        self.rules_revision.load(Ordering::SeqCst)
    }
    pub fn grants_revision(&self) -> u64 {
        self.grants_revision.load(Ordering::SeqCst)
    }
    pub fn active_revision(&self) -> u64 {
        self.active_revision.load(Ordering::SeqCst)
    }
    /// SQLite `PRAGMA data_version` on the writer connection: changes only when another connection commits a write.
    pub fn external_data_version(&self) -> i64 {
        self.conn()
            .query_row("PRAGMA data_version", [], |r| r.get::<_, i64>(0))
            .unwrap_or(0)
    }
    /// [`Store::external_data_version`] without waiting: `None` while this process's writer is busy (poll again on
    /// the next tick). `data_version` is per connection and reports commits by every *other* connection, so only the
    /// writer gives "changed outside this process": a pooled reader would also count this process's own commits, and
    /// two pooled readers' values are not comparable, so a reader cannot stand in for it.
    pub fn try_external_data_version(&self) -> Option<i64> {
        let conn = match self.conn.try_lock() {
            Ok(c) => c,
            Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => return None,
        };
        conn.prepare_cached("PRAGMA data_version")
            .and_then(|mut st| st.query_row([], |r| r.get::<_, i64>(0)))
            .ok()
    }
    /// Strictly non-blocking freshness check safe to run on async runtime threads (no SQLite calls, no writer lock).
    #[inline]
    fn kv_cache_fresh_nonblocking(&self) -> bool {
        if self.path.is_none() {
            return true;
        }
        if let Some(probe) = &self.wal_shm {
            if let Some(hdr) = probe.read_hdr() {
                return probe.matches_verified(&hdr);
            }
        }
        false
    }
    /// Verify `PRAGMA data_version` on the already-held writer connection and publish the current WAL `-shm`
    /// header into [`wal_shm::WalShmProbe`] if unchanged across the `PRAGMA` check. Called both by
    /// [`Store::kv_cache_fresh`] on misses and right after local commits (after `kv_cache` invalidations) so
    /// local writes never self-invalidate the lock-free SHM fast path while still catching every external commit.
    #[inline]
    fn verify_and_stamp_shm(&self, conn: &Connection) -> bool {
        let shm_before = self.wal_shm.as_ref().and_then(|p| p.read_hdr());
        let Ok(version) = conn
            .prepare_cached("PRAGMA data_version")
            .and_then(|mut st| st.query_row([], |r| r.get::<_, i64>(0)))
        else {
            return false;
        };
        if self.kv_cache.observe_external(version) {
            self.all_sealed_clean_epoch.store(0, Ordering::Release);
        }
        if let (Some(probe), Some(before)) = (&self.wal_shm, shm_before) {
            if probe.read_hdr() == Some(before) {
                probe.store_verified(&before);
            }
        }
        true
    }
    #[inline]
    pub(crate) fn refresh_shm_after_write(&self, conn: &Connection) {
        if self.path.is_some() && !self.kv_cache_fresh_nonblocking() {
            let _ = self.verify_and_stamp_shm(conn);
        }
    }
    /// Whether the kv cache may answer (and be filled by) the read that is about to run: true once it has been
    /// checked against commits by other connections. Uses the lock-free WAL `-shm` header probe when unchanged
    /// (~15 ns, even while a writer holds `self.conn` mid-transaction), falling back to `PRAGMA data_version`
    /// whenever the `-shm` header moves.
    #[inline]
    pub(crate) fn kv_cache_fresh(&self) -> bool {
        if self.kv_cache_fresh_nonblocking() {
            return true;
        }
        let conn = match self.conn.try_lock() {
            Ok(c) => c,
            Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => return false,
        };
        self.verify_and_stamp_shm(&conn)
    }
    pub fn workspace_revision(&self) -> u64 {
        self.workspace_revision.load(Ordering::SeqCst)
    }
    pub fn account_revision(&self) -> u64 {
        self.account_revision.load(Ordering::SeqCst)
    }
    pub fn kv_core_revision(&self) -> u64 {
        self.kv_core_revision.load(Ordering::SeqCst)
    }
    /// Targeted revision bumped only by `core:org-cache` and `core:portal_gateway` mutations so unrelated
    /// `core:*` writes (app settings, sidebar, suggestions, usage) never invalidate org policy / gateway caches.
    #[inline]
    pub fn kv_org_policy_revision(&self) -> u64 {
        self.kv_org_policy_revision.load(Ordering::Acquire)
    }
    #[inline]
    pub fn kv_data_version_revision(&self) -> u64 {
        self.kv_data_version_revision.load(Ordering::SeqCst)
    }
    pub fn kv_app_settings_revision(&self) -> u64 {
        self.kv_app_settings_revision.load(Ordering::SeqCst)
    }
    pub fn kv_leash_flagged_revision(&self) -> u64 {
        self.kv_leash_flagged_revision.load(Ordering::SeqCst)
    }
    pub fn kv_mcp_revision(&self) -> u64 {
        self.kv_mcp_revision.load(Ordering::SeqCst)
    }
    pub fn leash_revision(&self) -> u64 {
        self.leash_revision.load(Ordering::SeqCst)
    }

    fn note_kv_mutation(&self, namespace: &str, skip_portalevents: bool) {
        if namespace == "core:rule-expiry" {
            self.rules_revision.fetch_add(1, Ordering::SeqCst);
        } else if namespace == "core:data-version" {
            self.kv_data_version_revision.fetch_add(1, Ordering::SeqCst);
        } else if namespace == "core:app-settings" {
            self.kv_app_settings_revision.fetch_add(1, Ordering::SeqCst);
        } else if namespace == "core:leash-flagged" {
            self.kv_leash_flagged_revision.fetch_add(1, Ordering::SeqCst);
        } else if namespace == "core:mcp" {
            self.kv_mcp_revision.fetch_add(1, Ordering::SeqCst);
        } else if namespace == "core:org-cache" || namespace == "core:portal_gateway" {
            self.kv_org_policy_revision.fetch_add(1, Ordering::SeqCst);
        }
        if namespace.starts_with("core:") && (!skip_portalevents || namespace != "core:portalevents") {
            self.kv_core_revision.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn note_kv_prefix_mutation(&self, prefix: &str) {
        self.kv_cache.invalidate_namespace_prefix(prefix);
        let overlaps = |target: &str| {
            prefix.is_empty() || target.starts_with(prefix) || prefix.starts_with(target)
        };
        if overlaps("core:rule-expiry") {
            self.rules_revision.fetch_add(1, Ordering::SeqCst);
        }
        if overlaps("core:data-version") {
            self.kv_data_version_revision.fetch_add(1, Ordering::SeqCst);
        }
        if overlaps("core:app-settings") {
            self.kv_app_settings_revision.fetch_add(1, Ordering::SeqCst);
        }
        if overlaps("core:leash-flagged") {
            self.kv_leash_flagged_revision.fetch_add(1, Ordering::SeqCst);
        }
        if overlaps("core:mcp") {
            self.kv_mcp_revision.fetch_add(1, Ordering::SeqCst);
        }
        if overlaps("core:org-cache") || overlaps("core:portal_gateway") {
            self.kv_org_policy_revision.fetch_add(1, Ordering::SeqCst);
        }
        if overlaps("core:") {
            self.kv_core_revision.fetch_add(1, Ordering::SeqCst);
        }
    }

    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Checkout a concurrent read-only WAL connection when file-backed (falls back to the writer for in-memory stores).
    pub(crate) fn reader(&self) -> ConnRef<'_> {
        match &self.readers {
            Some(pool) => match pool.checkout() {
                Ok(reader) => ConnRef::Reader(reader),
                // Reads still work through the writer when no reader can be opened.
                Err(_) => ConnRef::Writer(self.conn()),
            },
            None => ConnRef::Writer(self.conn()),
        }
    }

    fn migrate(&self) -> MiniResult<()> {
        let mut conn = self.conn();
        #[cfg(test)]
        tests::MIGRATE_SAW_SECURE_DELETE.with(|c| {
            c.set(
                conn.query_row("PRAGMA secure_delete", [], |r| r.get(0))
                    .ok(),
            )
        });
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(db_err)?;
        if version > MIGRATIONS.len() as i64 {
            // One-way gate: a build that does not know this schema (and its sealed values) must not touch it.
            return Err(MiniError::new(
                ErrorCode::Conflict,
                "This profile was written by a newer version of Mini. Update Mini to open it.",
            )
            .with_detail(serde_json::json!({ "reason": "profile_too_new", "found": version })));
        }
        if version < MIGRATIONS.len() as i64 {
            // On disk before the key file is made: a power cut never leaves a key file beside a database without tables
            // (`damage::before_opening`).
            conn.pragma_update(None, "synchronous", "FULL").map_err(db_err)?;
            // All steps or none. A Mini that comes back after an update that did not start opens only its own version, so
            // a move that stops halfway (a full disk) must leave the database as that Mini knows it.
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(db_err)?;
            // Read again under the write lock: another process may have done it meanwhile.
            let version: i64 = tx
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .map_err(db_err)?;
            for sql in MIGRATIONS.iter().skip(version.max(0) as usize) {
                tx.execute_batch(sql).map_err(db_err)?;
            }
            tx.pragma_update(None, "user_version", version.max(MIGRATIONS.len() as i64))
                .map_err(db_err)?;
            tx.commit().map_err(db_err)?;
            conn.pragma_update(None, "synchronous", "NORMAL").map_err(db_err)?;
        }
        let places = sealed::has_history_places(&conn)?;
        self.history_places.store(places, Ordering::SeqCst);
        Ok(())
    }

    pub fn schema_version(&self) -> MiniResult<i64> {
        self.reader()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(db_err)
    }

    // ------------------------------------------------------------ settings

    pub fn setting_get(&self, key: &str) -> MiniResult<Option<Value>> {
        let s: Option<String> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached("SELECT value FROM settings WHERE key = ?1")
                .map_err(db_err)?;
            st.query_row([key], |r| r.get(0))
                .optional()
                .map_err(db_err)?
        };
        s.map(|s| from_json(&s)).transpose()
    }

    pub fn setting_set(&self, key: &str, value: &Value) -> MiniResult<()> {
        let val = to_json(value)?;
        {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
                .map_err(db_err)?;
            st.execute(params![key, val]).map_err(db_err)?;
            self.refresh_shm_after_write(&conn);
        }
        self.settings_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    pub fn setting_delete(&self, key: &str) -> MiniResult<()> {
        {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached("DELETE FROM settings WHERE key = ?1")
                .map_err(db_err)?;
            st.execute([key]).map_err(db_err)?;
            self.refresh_shm_after_write(&conn);
        }
        self.settings_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    /// Atomically apply multiple setting upserts/deletes in a single SQLite transaction.
    pub fn settings_apply_many(&self, ops: &[(&str, Option<&Value>)]) -> MiniResult<()> {
        if ops.is_empty() {
            return Ok(());
        }
        let mut encoded: Vec<(&str, Option<String>)> = Vec::with_capacity(ops.len());
        for &(k, v) in ops {
            encoded.push((k, v.map(to_json).transpose()?));
        }
        {
            let mut conn = self.conn();
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(db_err)?;
            {
                let mut set_st = tx
                    .prepare_cached("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
                    .map_err(db_err)?;
                let mut del_st = tx
                    .prepare_cached("DELETE FROM settings WHERE key = ?1")
                    .map_err(db_err)?;
                for (k, v) in &encoded {
                    match v {
                        Some(json) => {
                            set_st.execute(params![k, json]).map_err(db_err)?;
                        }
                        None => {
                            del_st.execute([k]).map_err(db_err)?;
                        }
                    }
                }
            }
            tx.commit().map_err(db_err)?;
            self.refresh_shm_after_write(&conn);
        }
        self.settings_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    pub fn settings_all(&self) -> MiniResult<serde_json::Map<String, Value>> {
        let raw: Vec<(String, String)> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached("SELECT key, value FROM settings ORDER BY key")
                .map_err(db_err)?;
            let rows = st
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut out = serde_json::Map::with_capacity(raw.len());
        for (k, v) in raw {
            out.insert(k, from_json(&v)?);
        }
        Ok(out)
    }

    /// Those of [`Store::settings_all`] that can be read, for a backup: one the disk damaged is passed over.
    pub fn settings_readable(&self) -> MiniResult<serde_json::Map<String, Value>> {
        let conn = self.reader();
        let mut st = conn.prepare_cached("SELECT key, value FROM settings ORDER BY key").map_err(db_err)?;
        let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(db_err)?;
        let mut out = serde_json::Map::new();
        for row in rows {
            let (key, text) = row.map_err(db_err)?;
            if let Some(value) = self.passed_over(from_json(&text))? {
                out.insert(key, value);
            }
        }
        Ok(out)
    }

    // ------------------------------------------------------------ local workspaces

    pub fn workspace_insert(&self, ws: &LocalWorkspace) -> MiniResult<()> {
        self.conn()
            .execute(
                "INSERT INTO local_workspaces (id, name, folder, created_at) VALUES (?1, ?2, ?3, ?4)",
                params![ws.id, ws.name, ws.folder, ws.created_at],
            )
            .map_err(db_err)?;
        self.workspace_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    pub fn workspace_list(&self) -> MiniResult<Vec<LocalWorkspace>> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached(
                "SELECT id, name, folder, created_at FROM local_workspaces ORDER BY created_at, id",
            )
            .map_err(db_err)?;
        let rows = st.query_map([], workspace_row).map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    pub fn workspace_get(&self, id: &str) -> MiniResult<Option<LocalWorkspace>> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached(
                "SELECT id, name, folder, created_at FROM local_workspaces WHERE id = ?1",
            )
            .map_err(db_err)?;
        st.query_row([id], workspace_row).optional().map_err(db_err)
    }

    /// `folder: Some(None)` clears the folder.
    pub fn workspace_update(
        &self,
        id: &str,
        name: Option<&str>,
        folder: Option<Option<&str>>,
    ) -> MiniResult<bool> {
        let changed = {
            let conn = self.conn();
            let mut changed = 0;
            if let Some(n) = name {
                changed += conn
                    .execute(
                        "UPDATE local_workspaces SET name = ?2 WHERE id = ?1",
                        params![id, n],
                    )
                    .map_err(db_err)?;
            }
            if let Some(f) = folder {
                changed += conn
                    .execute(
                        "UPDATE local_workspaces SET folder = ?2 WHERE id = ?1",
                        params![id, f],
                    )
                    .map_err(db_err)?;
            }
            if name.is_none() && folder.is_none() {
                let n: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM local_workspaces WHERE id = ?1",
                        [id],
                        |r| r.get(0),
                    )
                    .map_err(db_err)?;
                return Ok(n > 0);
            }
            changed
        };
        if changed > 0 {
            self.workspace_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(changed > 0)
    }

    pub fn workspace_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute("DELETE FROM local_workspaces WHERE id = ?1", [id])
            .map_err(db_err)?;
        if n > 0 {
            self.workspace_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    // ------------------------------------------------------------ accounts

    fn account_from_row(r: &Row<'_>) -> rusqlite::Result<(AccountRow, String, String)> {
        Ok((
            AccountRow {
                id: r.get(0)?,
                portal_url: r.get(1)?,
                user: Value::Null,
                me: Value::Null,
                status: r.get(4)?,
                token_item: r.get(5)?,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
            },
            r.get(2)?,
            r.get(3)?,
        ))
    }

    fn finish_account((mut a, user, me): (AccountRow, String, String)) -> MiniResult<AccountRow> {
        a.user = from_json(&user)?;
        a.me = from_json(&me)?;
        Ok(a)
    }

    pub fn account_upsert(&self, a: &AccountRow) -> MiniResult<()> {
        self.conn()
            .execute(
                "INSERT INTO accounts (id, portal_url, user_json, me_json, status, token_item, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(id) DO UPDATE SET portal_url = excluded.portal_url, user_json = excluded.user_json,
                   me_json = excluded.me_json, status = excluded.status, token_item = excluded.token_item,
                   updated_at = excluded.updated_at",
                params![a.id, a.portal_url, to_json(&a.user)?, to_json(&a.me)?, a.status, a.token_item, a.created_at, a.updated_at],
            )
            .map_err(db_err)?;
        self.account_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    /// The accounts the person connected. The host's own [`PERSONAL_ACCOUNT_ID`] is left out, so nothing that lists or
    /// counts accounts sees it; [`Self::account_list_with_personal`] includes it.
    pub fn account_list(&self) -> MiniResult<Vec<AccountRow>> {
        Ok(self.account_list_with_personal()?.into_iter().filter(|a| a.id != PERSONAL_ACCOUNT_ID).collect())
    }

    pub fn account_list_with_personal(&self) -> MiniResult<Vec<AccountRow>> {
        let raw = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached("SELECT id, portal_url, user_json, me_json, status, token_item, created_at, updated_at FROM accounts ORDER BY created_at, id")
                .map_err(db_err)?;
            let rows = st.query_map([], Self::account_from_row).map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
        };
        raw.into_iter().map(Self::finish_account).collect()
    }

    pub fn account_get(&self, id: &str) -> MiniResult<Option<AccountRow>> {
        let raw = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached("SELECT id, portal_url, user_json, me_json, status, token_item, created_at, updated_at FROM accounts WHERE id = ?1")
                .map_err(db_err)?;
            st.query_row([id], Self::account_from_row)
                .optional()
                .map_err(db_err)?
        };
        raw.map(Self::finish_account).transpose()
    }

    pub fn account_set_status(&self, id: &str, status: &str) -> MiniResult<()> {
        self.conn()
            .execute(
                "UPDATE accounts SET status = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, status, now_ms()],
            )
            .map_err(db_err)?;
        self.account_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    pub fn account_set_me(&self, id: &str, me: &Value) -> MiniResult<()> {
        self.account_set_me_with_active(id, me, None).map(|_| ())
    }

    /// Save the tree and, if selection is still the one inspected by the caller, its replacement.
    pub fn account_set_me_with_active(
        &self,
        id: &str,
        me: &Value,
        active: Option<(&Context, &Context)>,
    ) -> MiniResult<bool> {
        let (updated, switched) = {
            let mut conn = self.conn();
            let tx = conn.transaction().map_err(db_err)?;
            let updated = tx.execute(
                "UPDATE accounts SET me_json = ?2, status = 'online', updated_at = ?3 WHERE id = ?1",
                params![id, to_json(me)?, now_ms()],
            ).map_err(db_err)?;
            let mut switched = false;
            if let Some((previous, next)) = active.filter(|_| updated != 0) {
                let current: Option<String> = tx
                    .query_row("SELECT json FROM active_context WHERE id = 1", [], |r| {
                        r.get(0)
                    })
                    .optional()
                    .map_err(db_err)?;
                if current
                    .map(|raw| from_json::<Context>(&raw))
                    .transpose()?
                    .as_ref()
                    == Some(previous)
                {
                    tx.execute(
                        "UPDATE active_context SET json = ?1 WHERE id = 1",
                        [to_json(next)?],
                    )
                    .map_err(db_err)?;
                    switched = true;
                }
            }
            tx.commit().map_err(db_err)?;
            (updated, switched)
        };
        if updated != 0 {
            self.account_revision.fetch_add(1, Ordering::SeqCst);
        }
        if switched {
            self.active_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(switched)
    }

    pub fn account_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute("DELETE FROM accounts WHERE id = ?1", [id])
            .map_err(db_err)?;
        if n > 0 {
            self.account_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    // ------------------------------------------------------------ active context

    pub fn active_get(&self) -> MiniResult<Option<Context>> {
        let s: Option<String> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached("SELECT json FROM active_context WHERE id = 1")
                .map_err(db_err)?;
            st.query_row([], |r| r.get(0)).optional().map_err(db_err)?
        };
        s.map(|s| from_json(&s)).transpose()
    }

    pub fn active_set(&self, ctx: &Context) -> MiniResult<()> {
        let json = to_json(ctx)?;
        {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached("INSERT INTO active_context (id, json) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET json = excluded.json")
                .map_err(db_err)?;
            st.execute([json]).map_err(db_err)?;
            self.refresh_shm_after_write(&conn);
        }
        self.active_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    // ------------------------------------------------------------ apps

    fn app_from_row(r: &Row<'_>) -> rusqlite::Result<[String; 9]> {
        // Collected as strings first so JSON/scope parsing errors become MiniErrors.
        Ok([
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            format!("{}|{}", r.get::<_, i64>(5)?, r.get::<_, i64>(6)?),
            r.get(7)?,
            format!("{}\u{0}{}", r.get::<_, String>(8)?, r.get::<_, String>(9)?),
            r.get::<_, i64>(10)?.to_string(),
        ])
    }

    fn finish_app(c: [String; 9]) -> MiniResult<InstalledApp> {
        let [id, sk, sid, version, manifest, flags, source, shadir, at] = c;
        let manifest: Manifest = from_json(&manifest)?;
        let (enabled, required) = flags.split_once('|').unwrap_or(("1", "0"));
        let (sha256, dir) = shadir.split_once('\u{0}').unwrap_or(("", ""));
        Ok(InstalledApp {
            id,
            version,
            manifest: manifest.into(),
            scope: scope_from(&sk, sid)?,
            enabled: enabled == "1",
            required: required == "1",
            source,
            sha256: sha256.into(),
            installed_at: at.parse().unwrap_or(0),
            dir: PathBuf::from(dir),
        })
    }

    /// An installed app whose record cannot be read (a newer Mini wrote it, or the disk damaged it) is left out, so that it does not
    /// take every other app with it. Its files and data stay, and installing it again writes a good record.
    fn readable_app(c: [String; 9]) -> Option<InstalledApp> {
        Self::finish_app(c).ok()
    }

    /// The ids of apps that are installed with a record that cannot be read: they are not listed, but nobody removed them.
    pub fn apps_unreadable(&self) -> MiniResult<Vec<String>> {
        let conn = self.reader();
        let mut st = conn.prepare("SELECT id, scope_kind, scope_id, version, manifest_json, enabled, required, source, sha256, dir, installed_at FROM apps").map_err(db_err)?;
        let rows = st.query_map([], Self::app_from_row).map_err(db_err)?;
        let mut ids = Vec::new();
        for row in rows {
            let row = row.map_err(db_err)?;
            let id = row[0].clone();
            if Self::finish_app(row).is_err() {
                ids.push(id);
            }
        }
        Ok(ids)
    }

    pub fn app_rollback_if_unchanged(&self, expected: &InstalledApp, app: &InstalledApp, expected_grants: &[Grant], grants: &[Grant], probation: Option<(&str, &str, &Value)>) -> MiniResult<bool> {
        let mut conn = self.conn();
        let tx = conn.transaction().map_err(db_err)?;
        let sk = scope_kind_str(expected.scope.kind);
        let sid = expected.scope.id.clone().unwrap_or_default();
        let mut ids: Vec<String> = {
            let mut stmt = tx.prepare("SELECT id FROM grants WHERE app_id = ?1 AND scope_kind = ?2 AND scope_id = ?3 ORDER BY id").map_err(db_err)?;
            let rows = stmt.query_map(params![expected.id, sk, sid], |r| r.get(0)).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut expected_ids: Vec<_> = expected_grants.iter().map(|g| g.id.clone()).collect();
        ids.sort();
        expected_ids.sort();
        if ids != expected_ids { return Ok(false); }
        if let Some((namespace, key, expected_record)) = probation {
            let stored: Option<String> = tx.query_row("SELECT value FROM kv WHERE namespace=?1 AND key=?2", [namespace, key], |r| r.get(0)).optional().map_err(db_err)?;
            let actual: Option<Value> = stored.map(|s| self.kv_value(namespace, key, &s)).transpose()?;
            if actual.as_ref() != Some(expected_record) { return Ok(false); }
        }
        let n = tx.execute("UPDATE apps SET version=?1, manifest_json=?2, source=?3, sha256=?4, dir=?5, installed_at=?6 WHERE id=?7 AND scope_kind=?8 AND scope_id=?9 AND version=?10 AND sha256=?11 AND source=?12 AND installed_at=?13 AND enabled=?14 AND required=?15",
            params![app.version, to_json(&app.manifest)?, app.source, app.sha256, app.dir.to_string_lossy(), app.installed_at, expected.id, sk, sid, expected.version, expected.sha256, expected.source, expected.installed_at, expected.enabled as i64, expected.required as i64]).map_err(db_err)?;
        if n != 1 { return Ok(false); }
        tx.execute("DELETE FROM grants WHERE app_id = ?1 AND scope_kind = ?2 AND scope_id = ?3", params![expected.id, sk, sid]).map_err(db_err)?;
        for g in grants {
            tx.execute("INSERT INTO grants (id, app_id, capability, constraints_json, scope_kind, scope_id, decision, granted_by, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)", params![g.id, g.app_id, g.capability, to_json(&g.constraints)?, scope_kind_str(g.scope.kind), g.scope.id.clone().unwrap_or_default(), decision_str(g.decision), g.granted_by, g.created_at, g.expires_at]).map_err(db_err)?;
        }
        if let Some((namespace, key, _)) = probation {
            tx.execute("DELETE FROM kv WHERE namespace=?1 AND key=?2", [namespace, key]).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        if let Some((namespace, key, _)) = probation {
            self.kv_cache.invalidate_key(namespace, key);
        }
        self.app_revision.fetch_add(1, Ordering::SeqCst);
        self.grants_revision.fetch_add(1, Ordering::SeqCst);
        Ok(true)
    }

    pub fn app_upsert(&self, app: &InstalledApp) -> MiniResult<()> {
        Self::app_upsert_on(&self.conn(), app)?;
        self.app_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    fn app_upsert_on(conn: &Connection, app: &InstalledApp) -> MiniResult<()> {
        let manifest_json = to_json(&app.manifest)?;
        {
            let mut st = conn
                .prepare_cached(
                    "INSERT INTO apps (id, scope_kind, scope_id, version, manifest_json, enabled, required, source, sha256, dir, installed_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                     ON CONFLICT(id, scope_kind, scope_id) DO UPDATE SET version = excluded.version,
                       manifest_json = excluded.manifest_json, enabled = excluded.enabled, required = excluded.required,
                       source = excluded.source, sha256 = excluded.sha256, dir = excluded.dir, installed_at = excluded.installed_at",
                )
                .map_err(db_err)?;
            st.execute(params![
                app.id,
                scope_kind_str(app.scope.kind),
                app.scope.id.as_deref().unwrap_or(""),
                app.version,
                manifest_json,
                app.enabled as i64,
                app.required as i64,
                app.source,
                app.sha256,
                app.dir.to_string_lossy(),
                app.installed_at
            ])
            .map_err(db_err)?;
        }
        Ok(())
    }

    /// Publish an install with its scoped grants and, for an update, its rollback record.
    pub fn app_install(
        &self,
        app: &InstalledApp,
        grants: &[Grant],
        rollback: Option<(&str, &str, &Value)>,
    ) -> MiniResult<()> {
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        Self::app_upsert_on(&tx, app)?;
        tx.execute(
            "DELETE FROM grants WHERE app_id = ?1 AND scope_kind = ?2 AND scope_id = ?3",
            params![
                app.id,
                scope_kind_str(app.scope.kind),
                app.scope.id.as_deref().unwrap_or("")
            ],
        )
        .map_err(db_err)?;
        for grant in grants {
            Self::grant_insert_on(&tx, grant)?;
        }
        if let Some((namespace, key, record)) = rollback {
            let stored = self.kv_seal(namespace, key, &to_json(record)?)?;
            tx.execute(
                "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![namespace, key, stored, now_ms()],
            ).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        drop(conn);
        if let Some((namespace, key, _)) = rollback {
            self.kv_cache.invalidate_key(namespace, key);
            self.docs_touch(namespace, key, false);
        }
        self.app_revision.fetch_add(1, Ordering::SeqCst);
        self.grants_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    /// Restore the scoped app and grants only while both the failed candidate and its rollback record still match.
    pub fn app_restore_previous(
        &self,
        failed: &InstalledApp,
        previous: &InstalledApp,
        grants: &[Grant],
        record: (&str, &str, &Value),
    ) -> MiniResult<Option<InstalledApp>> {
        let (namespace, key, expected) = record;
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        let scope_kind = scope_kind_str(failed.scope.kind);
        let scope_id = failed.scope.id.as_deref().unwrap_or("");
        let current: Option<(String, i64, bool)> = tx.query_row(
            "SELECT sha256, installed_at, enabled FROM apps WHERE id = ?1 AND scope_kind = ?2 AND scope_id = ?3",
            params![failed.id, scope_kind, scope_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ).optional().map_err(db_err)?;
        let Some((sha, at, enabled)) = current else {
            return Ok(None);
        };
        if sha != failed.sha256 || at != failed.installed_at {
            return Ok(None);
        }
        let stored: Option<String> = tx
            .query_row(
                "SELECT value FROM kv WHERE namespace = ?1 AND key = ?2",
                [namespace, key],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        let current: Option<Value> = stored
            .map(|s| self.kv_value(namespace, key, &s))
            .transpose()?;
        if current.as_ref() != Some(expected) {
            return Ok(None);
        }
        let restored = InstalledApp {
            enabled,
            ..previous.clone()
        };
        Self::app_upsert_on(&tx, &restored)?;
        let candidate_grants: Option<Vec<(String, String)>> =
            from_json(&expected["candidateGrants"].to_string())?;
        if let Some(candidate_grants) = candidate_grants {
            // Only reverse the candidate's own grant writes. A missing or additional ID means a later edit.
            let mut live = tx.prepare_cached("SELECT id, capability FROM grants WHERE app_id = ?1 AND scope_kind = ?2 AND scope_id = ?3").map_err(db_err)?;
            let ids: Vec<(String, String)> = live
                .query_map(params![failed.id, scope_kind, scope_id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .map_err(db_err)?
                .collect::<Result<_, _>>()
                .map_err(db_err)?;
            for grant in grants {
                let unchanged = ids
                    .iter()
                    .all(|row| row.1 != grant.capability || candidate_grants.contains(row))
                    && candidate_grants
                        .iter()
                        .all(|row| row.1 != grant.capability || ids.contains(row));
                if unchanged {
                    Self::grant_insert_on(&tx, grant)?;
                }
            }
            for (id, _) in &candidate_grants {
                tx.execute("DELETE FROM grants WHERE id = ?1 AND app_id = ?2 AND scope_kind = ?3 AND scope_id = ?4",
                    params![id, failed.id, scope_kind, scope_id]).map_err(db_err)?;
            }
        } else {
            // Old probation rows have no baseline. Keep live decisions for capabilities still used by the restored app.
            for cap in &failed.manifest.capabilities {
                if previous.manifest.declares(&cap.id).is_none() {
                    tx.execute("DELETE FROM grants WHERE app_id = ?1 AND scope_kind = ?2 AND scope_id = ?3 AND capability = ?4",
                        params![failed.id, scope_kind, scope_id, cap.id]).map_err(db_err)?;
                }
            }
        }
        tx.execute(
            "DELETE FROM kv WHERE namespace = ?1 AND key = ?2",
            [namespace, key],
        )
        .map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        drop(conn);
        self.kv_cache.invalidate_key(namespace, key);
        self.docs_touch(namespace, key, true);
        self.app_revision.fetch_add(1, Ordering::SeqCst);
        self.grants_revision.fetch_add(1, Ordering::SeqCst);
        Ok(Some(restored))
    }

    /// Read installed and rollback references in one SQLite snapshot before pruning a package.
    pub fn app_dir_referenced(&self, dir: &Path, rollback_namespace: &str) -> MiniResult<bool> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached(
                "SELECT NULL, NULL FROM apps WHERE dir = ?1
             UNION ALL SELECT key, value FROM kv WHERE namespace = ?2",
            )
            .map_err(db_err)?;
        let mut rows = st
            .query(params![dir.to_string_lossy(), rollback_namespace])
            .map_err(db_err)?;
        while let Some(row) = rows.next().map_err(db_err)? {
            let Some(key) = row.get::<_, Option<String>>(0).map_err(db_err)? else {
                return Ok(true);
            };
            let stored: String = row.get(1).map_err(db_err)?;
            let record: Value = self.kv_value(rollback_namespace, &key, &stored)?;
            let previous = record["previous"]["dir"]
                .as_str()
                .ok_or_else(|| MiniError::internal("Rollback package path is missing."))?;
            if Path::new(previous) == dir {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Another name or icon for the package an install has: its manifest alone, wherever this very package is installed from this
    /// source. The version, the grants and when it was installed stay. `false` when it is not there any more.
    pub fn app_relabel(&self, id: &str, sha256: &str, source: &str, manifest: &mini_contract::Manifest) -> MiniResult<bool> {
        let manifest_json = to_json(manifest)?;
        let n = self
            .conn()
            .execute("UPDATE apps SET manifest_json = ?4 WHERE id = ?1 AND sha256 = ?2 AND source = ?3", params![id, sha256, source, manifest_json])
            .map_err(db_err)?;
        if n > 0 {
            self.app_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    pub fn app_list(&self) -> MiniResult<Vec<InstalledApp>> {
        // Taken before the read: a write during it moves the revision on, and the next call reads again.
        let rev = self.app_revision();
        if let Some((at, list)) = &*self.apps.lock().unwrap_or_else(|e| e.into_inner()) {
            if *at == rev {
                return Ok(list.clone());
            }
        }
        let raw = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached(
                    "SELECT id, scope_kind, scope_id, version, manifest_json, enabled, required, source, sha256, dir, installed_at FROM apps ORDER BY installed_at, id",
                )
                .map_err(db_err)?;
            let rows = st.query_map([], Self::app_from_row).map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
        };
        let list: Vec<InstalledApp> = raw.into_iter().filter_map(Self::readable_app).collect();
        *self.apps.lock().unwrap_or_else(|e| e.into_inner()) = Some((rev, list.clone()));
        Ok(list)
    }

    pub fn apps_by_id(&self, id: &str) -> MiniResult<Vec<InstalledApp>> {
        let raw = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached(
                    "SELECT id, scope_kind, scope_id, version, manifest_json, enabled, required, source, sha256, dir, installed_at FROM apps WHERE id = ?1 ORDER BY installed_at",
                )
                .map_err(db_err)?;
            let rows = st.query_map([id], Self::app_from_row).map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
        };
        Ok(raw.into_iter().filter_map(Self::readable_app).collect())
    }

    /// Whether the install of `id` in `scope` (None: any install of it) is still there.
    pub fn app_installed(&self, id: &str, scope: Option<&Scope>) -> MiniResult<bool> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached("SELECT 1 FROM apps WHERE id = ?1 AND (?2 IS NULL OR (scope_kind = ?2 AND scope_id = ?3))")
            .map_err(db_err)?;
        st.exists(params![id, scope.map(|s| scope_kind_str(s.kind)), scope.and_then(|s| s.id.as_deref()).unwrap_or("")]).map_err(db_err)
    }

    pub fn app_get(&self, id: &str, scope: &Scope) -> MiniResult<Option<InstalledApp>> {
        let raw = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached(
                    "SELECT id, scope_kind, scope_id, version, manifest_json, enabled, required, source, sha256, dir, installed_at FROM apps WHERE id = ?1 AND scope_kind = ?2 AND scope_id = ?3",
                )
                .map_err(db_err)?;
            st.query_row(
                params![
                    id,
                    scope_kind_str(scope.kind),
                    scope.id.as_deref().unwrap_or("")
                ],
                Self::app_from_row,
            )
            .optional()
            .map_err(db_err)?
        };
        Ok(raw.and_then(Self::readable_app))
    }

    pub fn app_set_enabled(&self, id: &str, scope: &Scope, enabled: bool) -> MiniResult<bool> {
        let n = {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached("UPDATE apps SET enabled = ?4 WHERE id = ?1 AND scope_kind = ?2 AND scope_id = ?3")
                .map_err(db_err)?;
            st.execute(params![
                id,
                scope_kind_str(scope.kind),
                scope.id.as_deref().unwrap_or(""),
                enabled as i64
            ])
            .map_err(db_err)?
        };
        if n > 0 {
            self.app_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    pub fn app_delete(&self, id: &str, scope: &Scope) -> MiniResult<bool> {
        let n = {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached(
                    "DELETE FROM apps WHERE id = ?1 AND scope_kind = ?2 AND scope_id = ?3",
                )
                .map_err(db_err)?;
            st.execute(params![
                id,
                scope_kind_str(scope.kind),
                scope.id.as_deref().unwrap_or("")
            ])
            .map_err(db_err)?
        };
        if n > 0 {
            self.app_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    /// Delete every install whose scope id matches (e.g. leaving a portal account).
    pub fn app_delete_scope_prefix(&self, scope_id_prefix: &str) -> MiniResult<usize> {
        let n = self
            .conn()
            .execute(
                "DELETE FROM apps WHERE scope_id <> '' AND substr(scope_id, 1, length(?1)) = ?1",
                [scope_id_prefix],
            )
            .map_err(db_err)?;
        if n > 0 {
            self.app_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n)
    }

    // ------------------------------------------------------------ grants

    pub fn grant_insert(&self, g: &Grant) -> MiniResult<()> {
        Self::grant_insert_on(&self.conn(), g)?;
        self.grants_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    fn grant_insert_on(conn: &Connection, g: &Grant) -> MiniResult<()> {
        let cons = to_json(&g.constraints)?;
        {
            let mut st = conn
                .prepare_cached(
                    "INSERT INTO grants (id, app_id, capability, constraints_json, scope_kind, scope_id, decision, granted_by, created_at, expires_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                )
                .map_err(db_err)?;
            st.execute(params![
                g.id,
                g.app_id,
                g.capability,
                cons,
                scope_kind_str(g.scope.kind),
                g.scope.id.as_deref().unwrap_or(""),
                decision_str(g.decision),
                g.granted_by,
                g.created_at,
                g.expires_at
            ])
            .map_err(db_err)?;
        }
        Ok(())
    }

    /// Put one decision in place of the earlier ones for the same app, scope and capability, in one transaction. A yes the
    /// person gave on a request (`keep_by`) is a line of its own in the Trust ledger and stays.
    pub fn grant_replace(&self, g: &Grant, keep_by: &str) -> MiniResult<()> {
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_err)?;
        tx.execute(
            "DELETE FROM grants WHERE app_id = ?1 AND capability = ?2 AND scope_kind = ?3 AND scope_id = ?4 AND granted_by <> ?5",
            params![g.app_id, g.capability, scope_kind_str(g.scope.kind), g.scope.id.as_deref().unwrap_or(""), keep_by],
        )
        .map_err(db_err)?;
        Self::grant_insert_on(&tx, g)?;
        tx.commit().map_err(db_err)?;
        drop(conn);
        self.grants_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    fn grants_query(&self, sql: &str, p: &[&dyn rusqlite::ToSql]) -> MiniResult<Vec<Grant>> {
        let raw: Vec<_> = {
            let conn = self.reader();
            let mut st = conn.prepare_cached(sql).map_err(db_err)?;
            let rows = st
                .query_map(p, |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, String>(7)?,
                        r.get::<_, i64>(8)?,
                        r.get::<_, Option<i64>>(9)?,
                    ))
                })
                .map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
        };
        let mut out = Vec::with_capacity(raw.len());
        for (id, app_id, capability, cons, sk, sid, dec, by, at, exp) in raw {
            out.push(Grant {
                id,
                app_id,
                capability,
                constraints: from_json(&cons)?,
                scope: scope_from(&sk, sid)?,
                decision: parse_decision(&dec),
                granted_by: by,
                created_at: at,
                expires_at: exp,
            });
        }
        Ok(out)
    }

    pub fn grant_list(&self, app_id: Option<&str>) -> MiniResult<Vec<Grant>> {
        match app_id {
            Some(a) => self.grants_query(
                "SELECT id, app_id, capability, constraints_json, scope_kind, scope_id, decision, granted_by, created_at, expires_at FROM grants WHERE app_id = ?1 ORDER BY created_at",
                &[&a],
            ),
            None => self.grants_query(
                "SELECT id, app_id, capability, constraints_json, scope_kind, scope_id, decision, granted_by, created_at, expires_at FROM grants ORDER BY created_at",
                &[],
            ),
        }
    }

    /// Live (non-expired) grants for an app × capability, newest first.
    pub fn grants_for(&self, app_id: &str, capability: &str) -> MiniResult<Vec<Grant>> {
        let now = now_ms();
        self.grants_query(
            "SELECT id, app_id, capability, constraints_json, scope_kind, scope_id, decision, granted_by, created_at, expires_at FROM grants WHERE app_id = ?1 AND capability = ?2 AND (expires_at IS NULL OR expires_at > ?3) ORDER BY created_at DESC",
            &[&app_id, &capability, &now],
        )
    }

    pub fn grant_get(&self, id: &str) -> MiniResult<Option<Grant>> {
        Ok(self
            .grants_query(
                "SELECT id, app_id, capability, constraints_json, scope_kind, scope_id, decision, granted_by, created_at, expires_at FROM grants WHERE id = ?1",
                &[&id],
            )?
            .into_iter()
            .next())
    }

    pub fn grant_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute("DELETE FROM grants WHERE id = ?1", [id])
            .map_err(db_err)?;
        if n > 0 {
            self.grants_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    pub fn grants_delete_for_app(&self, app_id: &str, scope: Option<&Scope>) -> MiniResult<usize> {
        let n =
            {
                let conn = self.conn();
                match scope {
                Some(s) => conn.execute(
                    "DELETE FROM grants WHERE app_id = ?1 AND scope_kind = ?2 AND scope_id = ?3",
                    params![app_id, scope_kind_str(s.kind), s.id.as_deref().unwrap_or("")],
                ),
                None => conn.execute("DELETE FROM grants WHERE app_id = ?1", [app_id]),
            }
            .map_err(db_err)?
            };
        if n > 0 {
            self.grants_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n)
    }

    // ------------------------------------------------------------ rules

    pub fn rule_insert(&self, r: &Rule) -> MiniResult<()> {
        let scope_json = r.scope.as_ref().map(to_json).transpose()?;
        let meta_json = rule_meta_json(r)?;
        {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached(
                    "INSERT INTO rules (id, actor_kind, action_pattern, where_, decision, scope_json, source, created_at, expires_at, meta_json)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                )
                .map_err(db_err)?;
            st.execute(params![
                r.id,
                r.actor_kind,
                r.action_pattern,
                r.r#where,
                decision_str(r.decision),
                scope_json,
                r.source,
                r.created_at,
                r.expires_at,
                meta_json
            ])
            .map_err(db_err)?;
        }
        self.rules_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    pub fn rule_update(&self, r: &Rule) -> MiniResult<bool> {
        let scope_json = r.scope.as_ref().map(to_json).transpose()?;
        let meta_json = rule_meta_json(r)?;
        let n = {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached(
                    "UPDATE rules SET actor_kind = ?2, action_pattern = ?3, where_ = ?4, decision = ?5, scope_json = ?6, source = ?7,
                     expires_at = ?8, meta_json = ?9
                     WHERE id = ?1",
                )
                .map_err(db_err)?;
            st.execute(params![
                r.id,
                r.actor_kind,
                r.action_pattern,
                r.r#where,
                decision_str(r.decision),
                scope_json,
                r.source,
                r.expires_at,
                meta_json
            ])
            .map_err(db_err)?
        };
        if n > 0 {
            self.rules_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    fn rules_query(&self, sql: &str, p: &[&dyn rusqlite::ToSql]) -> MiniResult<Vec<Rule>> {
        let raw: Vec<_> = {
            let conn = self.reader();
            let mut st = conn.prepare_cached(sql).map_err(db_err)?;
            let rows = st
                .query_map(p, |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, i64>(7)?,
                        r.get::<_, Option<i64>>(8)?,
                        r.get::<_, Option<String>>(9)?,
                    ))
                })
                .map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
        };
        let mut out = Vec::with_capacity(raw.len());
        for (id, actor_kind, action_pattern, w, dec, scope, source, at, expires_at, meta) in raw {
            // A meta that does not parse is dropped, not an error: it only says where the rule came from.
            let meta: Value = meta.and_then(|m| serde_json::from_str(&m).ok()).unwrap_or(Value::Null);
            out.push(Rule {
                id,
                actor_kind,
                action_pattern,
                r#where: w,
                decision: parse_decision(&dec),
                scope: scope.map(|s| from_json(&s)).transpose()?,
                source,
                created_at: at,
                expires_at,
                created_from: serde_json::from_value(meta["createdFrom"].clone()).ok(),
                kind: serde_json::from_value(meta["kind"].clone()).ok(),
                risk: serde_json::from_value(meta["risk"].clone()).ok(),
                constraints: serde_json::from_value(meta["constraints"].clone()).ok(),
            });
        }
        Ok(out)
    }

    pub fn rule_list(&self) -> MiniResult<Vec<Rule>> {
        self.rules_query(
            "SELECT id, actor_kind, action_pattern, where_, decision, scope_json, source, created_at, expires_at, meta_json FROM rules ORDER BY created_at",
            &[],
        )
    }

    pub fn rule_get(&self, id: &str) -> MiniResult<Option<Rule>> {
        Ok(self
            .rules_query(
                "SELECT id, actor_kind, action_pattern, where_, decision, scope_json, source, created_at, expires_at, meta_json FROM rules WHERE id = ?1",
                &[&id],
            )?
            .into_iter()
            .next())
    }

    pub fn rule_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute("DELETE FROM rules WHERE id = ?1", [id])
            .map_err(db_err)?;
        if n > 0 {
            self.rules_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    // ------------------------------------------------------------ earned leash (TRUST-SPEC.md 6.12)

    fn leash_insert_rows(tx: &Connection, rows: &[LeashRow]) -> MiniResult<()> {
        let mut st = tx
            .prepare_cached("INSERT INTO leash_history (line_id, at, event, run_id, because, detail_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
            .map_err(db_err)?;
        for r in rows {
            let detail = if r.detail.is_null() { None } else { Some(to_json(&r.detail)?) };
            st.execute(params![r.line_id, r.at, r.event, r.run_id, r.because, detail]).map_err(db_err)?;
        }
        drop(st);
        let mut check_over = tx
            .prepare_cached(
                "SELECT 1 FROM leash_history WHERE line_id = ?1 ORDER BY at DESC, id DESC LIMIT 1 OFFSET ?2",
            )
            .map_err(db_err)?;
        let mut prune = tx
            .prepare_cached(
                "DELETE FROM leash_history WHERE line_id = ?1 AND id NOT IN
                 (SELECT id FROM leash_history WHERE line_id = ?1 ORDER BY at DESC, id DESC LIMIT ?2)",
            )
            .map_err(db_err)?;
        let mut seen: Vec<&str> = Vec::new();
        for r in rows {
            if !seen.contains(&r.line_id.as_str()) {
                seen.push(&r.line_id);
                let over = check_over
                    .query_row(params![r.line_id, LEASH_HISTORY_MAX_PER_LINE], |_| Ok(()))
                    .optional()
                    .map_err(db_err)?
                    .is_some();
                if over {
                    prune
                        .execute(params![r.line_id, LEASH_HISTORY_MAX_PER_LINE])
                        .map_err(db_err)?;
                }
            }
        }
        Ok(())
    }

    /// Append rows to `leash_history`.
    pub fn leash_append(&self, rows: &[LeashRow]) -> MiniResult<()> {
        self.leash_apply(None, rows).map(|_| ())
    }

    /// Change a rule and append its `leash_history` rows in one transaction, so a line never changes without the row
    /// that says why (a rewind's `shortened`, an accept's `widened`). `false`, and nothing written, when the rule is gone.
    /// A rule widened to leash 2 or 3 always has an end: a `widened` row for a rule with no `expires_at` is refused.
    pub fn leash_apply(&self, rule: Option<&Rule>, rows: &[LeashRow]) -> MiniResult<bool> {
        if let Some(r) = rule {
            let widens = rows.iter().any(|x| x.event == "widened" && x.detail["level"].as_i64().unwrap_or(1) > 1);
            if widens && r.expires_at.is_none() {
                return Err(MiniError::invalid("A widened line always has an end.").with_detail(serde_json::json!({ "reason": "leash_needs_end" })));
            }
        }
        let mut conn = self.conn();
        let tx = conn.transaction().map_err(db_err)?;
        if let Some(r) = rule {
            let scope_json = r.scope.as_ref().map(to_json).transpose()?;
            let meta_json = rule_meta_json(r)?;
            let n = tx
                .execute(
                    "UPDATE rules SET actor_kind = ?2, action_pattern = ?3, where_ = ?4, decision = ?5, scope_json = ?6, source = ?7,
                     expires_at = ?8, meta_json = ?9 WHERE id = ?1",
                    params![r.id, r.actor_kind, r.action_pattern, r.r#where, decision_str(r.decision), scope_json, r.source, r.expires_at, meta_json],
                )
                .map_err(db_err)?;
            if n == 0 {
                return Ok(false);
            }
        }
        Self::leash_insert_rows(&tx, rows)?;
        tx.commit().map_err(db_err)?;
        drop(conn);
        if rule.is_some() {
            self.rules_revision.fetch_add(1, Ordering::SeqCst);
        }
        if !rows.is_empty() {
            self.leash_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(true)
    }

    /// A line's `leash_history`, oldest first.
    pub fn leash_history(&self, line_id: &str) -> MiniResult<Vec<LeashRow>> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached("SELECT line_id, at, event, run_id, because, detail_json FROM leash_history WHERE line_id = ?1 ORDER BY at, id")
            .map_err(db_err)?;
        let rows = st
            .query_map([line_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?))
            })
            .map_err(db_err)?;
        let mut out = Vec::new();
        for row in rows {
            let (line_id, at, event, run_id, because, detail) = row.map_err(db_err)?;
            let detail = detail.and_then(|d| serde_json::from_str(&d).ok()).unwrap_or(Value::Null);
            out.push(LeashRow { line_id, at, event, run_id, because, detail });
        }
        Ok(out)
    }

    /// The newest activity rows of kind `kind` in task `task` (at most `limit`), newest first: a rewind reads what its run did.
    pub fn activity_for_task(&self, task: &str, kind: &str, limit: usize) -> MiniResult<Vec<ActivityEvent>> {
        let raw: Vec<(String, String)> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached("SELECT id, json FROM activity WHERE task = ?1 AND kind = ?2 ORDER BY at DESC, id DESC LIMIT ?3")
                .map_err(db_err)?;
            let rows = st.query_map(params![task, kind, limit.min(10_000) as i64], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let opener = self.protection.batch_opener("activity");
        raw.into_iter()
            .map(|(id, js)| {
                let keys = [id.as_str()];
                let aad = mini_seal::AadRef::new("activity", "activity", "json", &keys);
                opener.open_with_ref(aad, &js, from_json)
            })
            .collect()
    }

    /// Replace all rules from one source (e.g. `org:<id>` after a policy sync).
    pub fn rules_replace_source(&self, source: &str, rules: &[Rule]) -> MiniResult<()> {
        let mut conn = self.conn();
        let tx = conn.transaction().map_err(db_err)?;
        tx.execute("DELETE FROM rules WHERE source = ?1", [source])
            .map_err(db_err)?;
        {
            let mut st = tx
                .prepare_cached(
                    "INSERT INTO rules (id, actor_kind, action_pattern, where_, decision, scope_json, source, created_at, expires_at, meta_json)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                )
                .map_err(db_err)?;
            for r in rules {
                let scope_json = r.scope.as_ref().map(to_json).transpose()?;
                let meta_json = rule_meta_json(r)?;
                st.execute(params![
                    r.id,
                    r.actor_kind,
                    r.action_pattern,
                    r.r#where,
                    decision_str(r.decision),
                    scope_json,
                    r.source,
                    r.created_at,
                    r.expires_at,
                    meta_json
                ])
                .map_err(db_err)?;
            }
        }
        tx.commit().map_err(db_err)?;
        drop(conn);
        self.rules_revision.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    // ------------------------------------------------------------ requests

    fn with_sealed_request<T>(
        &self,
        r: &ApprovalRequest,
        f: impl FnOnce(&Connection, String) -> MiniResult<T>,
    ) -> MiniResult<T> {
        let epoch = self.protection.write_epoch();
        let sealed = self
            .protection
            .seal("requests", &req_aad(&r.id), &to_json(r)?)?;
        let conn = self.conn();
        let _guard = self.protection.write_guard(epoch)?;
        f(&conn, sealed)
    }

    pub fn request_insert(&self, r: &ApprovalRequest) -> MiniResult<()> {
        self.request_insert_bound(r, None)
    }

    /// Insert a request bound to `input_hash` (a hash of the exact input the person is shown). An
    /// `allow_once` decision on it only covers a later call whose input hashes the same.
    pub fn request_insert_bound(
        &self,
        r: &ApprovalRequest,
        input_hash: Option<&str>,
    ) -> MiniResult<()> {
        let kind = to_json(&r.kind)?;
        let actor = to_json(&r.actor)?;
        self.with_sealed_request(r, |conn, sealed| {
            conn.execute(
                "INSERT INTO requests (id, kind, status, actor_json, action, task, consumed, created_at, expires_at, json, input_hash)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9, ?10)",
                params![
                    r.id,
                    kind.trim_matches('"'),
                    status_str(r.status),
                    actor,
                    r.action.as_ref().or(r.capability.as_ref()),
                    r.task,
                    r.created_at,
                    r.expires_at,
                    sealed,
                    input_hash
                ],
            )
            .map_err(db_err)?;
            Ok(())
        })
    }

    /// Update request metadata while the status observed by the caller is still current.
    pub fn request_update(&self, r: &ApprovalRequest) -> MiniResult<bool> {
        self.request_write(r, r.status)
    }

    /// Update a pending request together with the input hash it is bound to (a call whose input the person changed on its
    /// card while it waits, so an `allow_once` covers only the input now shown). Only while it is still pending and not
    /// past its end; false otherwise, and nothing changes.
    pub fn request_update_bound(&self, r: &ApprovalRequest, input_hash: &str) -> MiniResult<bool> {
        if r.status != RequestStatus::Pending {
            return Ok(false);
        }
        self.with_sealed_request(r, |conn, sealed| {
            let n = conn
                .execute(
                    "UPDATE requests SET json = ?2, input_hash = ?3
                     WHERE id = ?1 AND status = 'pending' AND expires_at > ?4",
                    params![r.id, sealed, input_hash, now_ms()],
                )
                .map_err(db_err)?;
            Ok(n > 0)
        })
    }

    /// Finish a pending request. Only the winner may publish the decision or apply its side effects.
    pub fn request_finish(&self, r: &ApprovalRequest) -> MiniResult<bool> {
        if r.status == RequestStatus::Pending {
            return Ok(false);
        }
        self.request_write(r, RequestStatus::Pending)
    }

    fn request_write(&self, r: &ApprovalRequest, expected: RequestStatus) -> MiniResult<bool> {
        self.with_sealed_request(r, |conn, sealed| {
            let n = conn
                .execute(
                    "UPDATE requests SET status = ?2, expires_at = ?3, json = ?4
                     WHERE id = ?1 AND status = ?5 AND (?2 = ?5 OR ?2 = 'expired' OR expires_at > ?6)",
                    params![
                        r.id,
                        status_str(r.status),
                        r.expires_at,
                        sealed,
                        status_str(expected),
                        now_ms()
                    ],
                )
                .map_err(db_err)?;
            Ok(n > 0)
        })
    }

    pub fn request_get(&self, id: &str) -> MiniResult<Option<ApprovalRequest>> {
        let s: Option<String> = self
            .reader()
            .query_row("SELECT json FROM requests WHERE id = ?1", [id], |r| {
                r.get(0)
            })
            .optional()
            .map_err(db_err)?;
        s.map(|s| self.request_value(id, &s)).transpose()
    }

    pub fn request_count_pending(&self) -> MiniResult<usize> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached("SELECT COUNT(*) FROM requests WHERE status = 'pending'")
            .map_err(db_err)?;
        let n: i64 = st.query_row([], |r| r.get(0)).map_err(db_err)?;
        Ok(n.max(0) as usize)
    }

    pub fn request_list(
        &self,
        status: Option<RequestStatus>,
        limit: usize,
    ) -> MiniResult<Vec<ApprovalRequest>> {
        let conn = self.reader();
        let limit = limit.clamp(1, 1000) as i64;
        let rows: Vec<(String, String)> = match status {
            Some(s) => {
                let mut st = conn
                    .prepare_cached("SELECT id, json FROM requests WHERE status = ?1 ORDER BY created_at DESC LIMIT ?2")
                    .map_err(db_err)?;
                let r = st
                    .query_map(params![status_str(s), limit], |r| {
                        Ok((r.get(0)?, r.get(1)?))
                    })
                    .map_err(db_err)?;
                r.collect::<Result<_, _>>().map_err(db_err)?
            }
            None => {
                let mut st = conn
                    .prepare_cached(
                        "SELECT id, json FROM requests ORDER BY created_at DESC LIMIT ?1",
                    )
                    .map_err(db_err)?;
                let r = st
                    .query_map([limit], |r| Ok((r.get(0)?, r.get(1)?)))
                    .map_err(db_err)?;
                r.collect::<Result<_, _>>().map_err(db_err)?
            }
        };
        drop(conn);
        let opener = self.protection.batch_opener("requests");
        rows.iter()
            .filter_map(|(id, s)| self.passed_over(self.request_value_with(&opener, id, s)).transpose())
            .collect()
    }

    /// Mark pending requests whose expiry passed as expired; returns their ids.
    pub fn requests_expire(&self, now: i64) -> MiniResult<Vec<String>> {
        let raw: Vec<(String, String)> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached(
                    "SELECT id, json FROM requests WHERE status = 'pending' AND expires_at <= ?1",
                )
                .map_err(db_err)?;
            let r = st
                .query_map([now], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(db_err)?;
            r.collect::<Result<_, _>>().map_err(db_err)?
        };
        if raw.is_empty() {
            return Ok(Vec::new());
        }
        let due: Vec<ApprovalRequest> = raw
            .iter()
            .map(|(id, s)| self.request_value(id, s))
            .collect::<MiniResult<_>>()?;
        let mut ids = Vec::with_capacity(due.len());
        for mut r in due {
            r.status = RequestStatus::Expired;
            if self.request_finish(&r)? {
                ids.push(r.id);
            }
        }
        Ok(ids)
    }

    /// An allowed, unconsumed `allow_once` request (or any `allow_task` for `task`) matching actor × action.
    /// `allow_once` requests also need the same `input_hash` the request was created with (both `None`
    /// counts as the same) and are consumed by this call atomically (`UPDATE … WHERE consumed = 0`), so
    /// two concurrent callers cannot both use one approval. `allow_task` ones cover the whole action
    /// within their task and are not consumed.
    pub fn request_take_allowance(
        &self,
        actor: &Actor,
        action: &str,
        task: Option<&str>,
        input_hash: Option<&str>,
    ) -> MiniResult<Option<ApprovalRequest>> {
        self.request_take_allowance_at(actor, action, task, input_hash, None, None)
    }

    /// Like [`Self::request_take_allowance`], and `site` (the call's lower-case host, when its "where" is a
    /// site) also lets an `allow_task_site` request of the same task and host cover the call (H6b).
    /// Dispatched actions supply their destination and approval route. Filter on both before consuming a request.
    pub fn request_take_allowance_at(
        &self,
        actor: &Actor,
        action: &str,
        task: Option<&str>,
        input_hash: Option<&str>,
        site: Option<&str>,
        action_scope: Option<ActionApprovalScope<'_>>,
    ) -> MiniResult<Option<ApprovalRequest>> {
        let place = site.map(|value| CallPlace { kind: "site", value });
        self.request_take_allowance_bound(actor, action, task, input_hash, place, action_scope)
    }

    /// Like [`Self::request_take_allowance_at`] with the call's place of any kind: an `allow_task_site` approval
    /// covers a call to the same site, an `allow_task_where` one a call whose place its `detail.bind` covers
    /// ([`place_covers`]). Every task yes ends [`mini_contract::TASK_YES_MAX_MS`] after its decision (sooner at its
    /// own `limits.expiresInMs`), and one that was struck (`detail.revokedAt`) covers nothing.
    pub fn request_take_allowance_bound(
        &self,
        actor: &Actor,
        action: &str,
        task: Option<&str>,
        input_hash: Option<&str>,
        place: Option<CallPlace<'_>>,
        action_scope: Option<ActionApprovalScope<'_>>,
    ) -> MiniResult<Option<ApprovalRequest>> {
        self.request_take_allowance_opts(actor, action, task, input_hash, place, action_scope, false)
    }

    /// [`Self::request_take_allowance_bound`]; with `once_only`, only an `allow_once` for exactly this input covers the call,
    /// never a task yes (a stained call, TRUST-HOST.md Part 2).
    #[allow(clippy::too_many_arguments)]
    pub fn request_take_allowance_opts(
        &self,
        actor: &Actor,
        action: &str,
        task: Option<&str>,
        input_hash: Option<&str>,
        place: Option<CallPlace<'_>>,
        action_scope: Option<ActionApprovalScope<'_>>,
        once_only: bool,
    ) -> MiniResult<Option<ApprovalRequest>> {
        let site = place.filter(|p| p.kind == "site").map(|p| p.value);
        let actor_json = to_json(actor)?;
        let now = now_ms();
        let candidates: Vec<(String, String, i64, Option<String>)> = {
            let conn = self.reader();
            if once_only {
                let mut st = conn
                    .prepare_cached(
                        "SELECT id, json, consumed, input_hash FROM requests WHERE status = 'allowed' AND consumed = 0 AND action = ?1
                         AND (actor_json = ?2 OR (task IS NOT NULL AND task = ?3)) AND input_hash IS ?4 ORDER BY created_at DESC LIMIT 50",
                    )
                    .map_err(db_err)?;
                let r = st
                    .query_map(params![action, actor_json, task, input_hash], |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                    })
                    .map_err(db_err)?;
                r.collect::<Result<_, _>>().map_err(db_err)?
            } else {
                let mut st = conn
                    .prepare_cached(
                        "SELECT id, json, consumed, input_hash FROM requests WHERE status = 'allowed' AND consumed = 0 AND action = ?1
                         AND (actor_json = ?2 OR (task IS NOT NULL AND task = ?3)) ORDER BY created_at DESC LIMIT 50",
                    )
                    .map_err(db_err)?;
                let r = st
                    .query_map(params![action, actor_json, task], |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                    })
                    .map_err(db_err)?;
                r.collect::<Result<_, _>>().map_err(db_err)?
            }
        };
        for (rid, json, consumed, hash) in candidates {
            let req: ApprovalRequest = self.request_value(&rid, &json)?;
            if let Some(scope) = &action_scope {
                if req.kind != RequestKind::Action
                    || req.app_id.as_deref() != Some(scope.app_id)
                    || req.task.as_deref() != task
                    || req.routed_to != scope.routed_to
                    || req.decided_by.as_deref() != Some(scope.routed_to)
                    // An update can make an action reach further than when the person said yes. A request that does not say
                    // what it was shown as (made before this was kept) is judged by the rest.
                    || req.detail["sideEffect"].as_str().is_some_and(|shown| shown != scope.side_effect)
                    || serde_json::from_value::<Context>(req.detail["context"].clone())
                        .ok()
                        .as_ref()
                        != Some(scope.context)
                {
                    continue;
                }
            }
            let task_match = !once_only
                && task_yes_end(&req).is_some_and(|end| now < end)
                && req.detail.get("revokedAt").is_none_or(Value::is_null)
                && task.is_some()
                && req.task.as_deref() == task
                && req.actor == *actor;
            match req.decision {
                Some(mini_contract::Decision::AllowTask) if task_match => return Ok(Some(req)),
                Some(mini_contract::Decision::AllowTaskSite) if task_match => {
                    if let (Some(a), Some(b)) = (site, req.detail.get("where").and_then(|v| v.as_str())) {
                        if a.eq_ignore_ascii_case(b) {
                            return Ok(Some(req));
                        }
                    }
                }
                Some(mini_contract::Decision::AllowTaskWhere) if task_match => {
                    let bind = &req.detail["bind"];
                    if let (Some(p), Some(kind), Some(value)) = (place, bind["kind"].as_str(), bind["value"].as_str()) {
                        if place_covers(kind, value, p) {
                            return Ok(Some(req));
                        }
                    }
                }
                Some(mini_contract::Decision::AllowOnce) => {
                    // Usable once, within an hour of the decision, for the input the person saw.
                    let fresh = req.decided_at.map(|d| now - d < 3_600_000).unwrap_or(false);
                    let same_input = hash.as_deref() == input_hash;
                    if consumed == 0
                        && fresh
                        && same_input
                        && req.actor == *actor
                        && (task.is_none() || req.task.as_deref() == task)
                        && self.request_consume(&req.id)?
                    {
                        return Ok(Some(req));
                    }
                }
                _ => {}
            }
        }
        Ok(None)
    }

    /// Allowed task yeses (`allow_task`, `allow_task_site`, `allow_task_where`) created at or after `since`, newest
    /// first, at most `limit`: the Trust ledger's task lines. A task that ended expired its rows, so they are not here.
    pub fn request_task_yeses(&self, since: i64, limit: usize) -> MiniResult<Vec<ApprovalRequest>> {
        let rows: Vec<(String, String)> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached(
                    "SELECT id, json FROM requests WHERE status = 'allowed' AND task IS NOT NULL AND created_at >= ?1
                     ORDER BY created_at DESC LIMIT ?2",
                )
                .map_err(db_err)?;
            let r = st
                .query_map(params![since, limit.clamp(1, 5000) as i64], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(db_err)?;
            r.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut out = Vec::new();
        for (id, json) in rows {
            let r: ApprovalRequest = self.request_value(&id, &json)?;
            if task_yes_end(&r).is_some() {
                out.push(r);
            }
        }
        Ok(out)
    }

    /// Expire the pending `question` requests of a task (its run ended, or its app was stopped); returns their ids.
    pub fn questions_expire_for(
        &self,
        task: Option<&str>,
        app_id: Option<&str>,
    ) -> MiniResult<Vec<String>> {
        let raw: Vec<(String, String)> = {
            let conn = self.reader();
            match task {
                Some(t) => {
                    let mut st = conn
                        .prepare_cached("SELECT id, json FROM requests WHERE status = 'pending' AND kind = 'question' AND task = ?1")
                        .map_err(db_err)?;
                    let r = st
                        .query_map([t], |r| Ok((r.get(0)?, r.get(1)?)))
                        .map_err(db_err)?;
                    r.collect::<Result<_, _>>().map_err(db_err)?
                }
                None if app_id.is_some() => {
                    let mut st = conn
                        .prepare_cached("SELECT id, json FROM requests WHERE status = 'pending' AND kind = 'question'")
                        .map_err(db_err)?;
                    let r = st
                        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                        .map_err(db_err)?;
                    r.collect::<Result<_, _>>().map_err(db_err)?
                }
                None => return Ok(Vec::new()),
            }
        };
        if raw.is_empty() {
            return Ok(Vec::new());
        }
        let mut ids = Vec::new();
        for (id, json) in raw {
            let mut r: ApprovalRequest = self.request_value(&id, &json)?;
            let hit = match (task, app_id) {
                (Some(t), _) => r.task.as_deref() == Some(t),
                (None, Some(a)) => r.app_id.as_deref() == Some(a),
                _ => false,
            };
            if hit {
                r.status = RequestStatus::Expired;
                if self.request_finish(&r)? {
                    ids.push(r.id);
                }
            }
        }
        Ok(ids)
    }

    /// Expire the pending capability and credential requests `app_id` itself raised (it was stopped, turned off or
    /// removed, so the call that asked is gone); returns their ids. Install, update, agent and action requests name
    /// the app they are about, not the one asking, so they are left alone, as is Mini's own MCP consent.
    pub fn requests_expire_for_app(&self, app_id: &str) -> MiniResult<Vec<String>> {
        let raw: Vec<(String, String)> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached(
                    "SELECT id, json FROM requests WHERE status = 'pending' AND kind IN ('capability', 'credential')",
                )
                .map_err(db_err)?;
            let r = st
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(db_err)?;
            r.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut ids = Vec::new();
        for (id, json) in raw {
            // The payload is sealed, so the asker is only known once it is opened.
            let mut r: ApprovalRequest = self.request_value(&id, &json)?;
            if r.app_id.as_deref() != Some(app_id) || r.capability.as_deref() == Some("mcp") {
                continue;
            }
            r.status = RequestStatus::Expired;
            if self.request_finish(&r)? {
                ids.push(r.id);
            }
        }
        Ok(ids)
    }

    /// A task ended: every pending request naming it (any kind, questions included) and every allowed
    /// `allow_task` / `allow_task_site` approval for it become `expired`, in one IMMEDIATE transaction that also
    /// does the read, so no row can be decided in between. The store then refuses those approvals by itself,
    /// across restarts and whatever the host remembers. Allowed `allow_once`, `allow_always` and answered rows
    /// keep their decision. Returns the ids that changed, to announce as decided and wake their waiters.
    pub fn requests_expire_for_task(&self, task: &str) -> MiniResult<Vec<String>> {
        let epoch = self.protection.write_epoch();
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        let rows: Vec<(String, String, String)> = {
            let mut st = tx
                .prepare_cached(
                    "SELECT id, status, json FROM requests WHERE task = ?1 AND status IN ('pending', 'allowed')",
                )
                .map_err(db_err)?;
            let r = st
                .query_map([task], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map_err(db_err)?;
            r.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut ids = Vec::new();
        for (id, status, json) in rows {
            let mut r: ApprovalRequest = self.request_value(&id, &json)?;
            let task_scoped = matches!(
                r.decision,
                Some(
                    mini_contract::Decision::AllowTask
                        | mini_contract::Decision::AllowTaskSite
                        | mini_contract::Decision::AllowTaskWhere
                )
            );
            if status != "pending" && !task_scoped {
                continue;
            }
            r.status = RequestStatus::Expired;
            let sealed = self
                .protection
                .seal("requests", &req_aad(&id), &to_json(&r)?)?;
            tx.prepare_cached("UPDATE requests SET status = 'expired', json = ?2 WHERE id = ?1")
                .map_err(db_err)?
                .execute(params![id, sealed])
                .map_err(db_err)?;
            ids.push(id);
        }
        if ids.is_empty() {
            return Ok(ids); // dropping `tx` rolls back the empty transaction
        }
        let _guard = self.protection.write_guard(epoch)?;
        tx.commit().map_err(db_err)?;
        Ok(ids)
    }

    /// The distinct tasks a pending or allowed request still names. Reads the plain `task` column only: no row is
    /// unsealed or parsed, and there is no row cap.
    pub fn request_live_tasks(&self) -> MiniResult<std::collections::HashSet<String>> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached(
                "SELECT DISTINCT task FROM requests WHERE status IN ('allowed', 'pending') AND task IS NOT NULL",
            )
            .map_err(db_err)?;
        let r = st.query_map([], |r| r.get(0)).map_err(db_err)?;
        r.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Mark a request consumed (e.g. after the waiting invocation resumed and ran). Returns false when
    /// it was already consumed (someone else used it first).
    pub fn request_consume(&self, id: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute(
                "UPDATE requests SET consumed = 1 WHERE id = ?1 AND consumed = 0",
                [id],
            )
            .map_err(db_err)?;
        Ok(n == 1)
    }

    /// The input hash a request was created with.
    pub fn request_input_hash(&self, id: &str) -> MiniResult<Option<String>> {
        self.reader()
            .query_row("SELECT input_hash FROM requests WHERE id = ?1", [id], |r| {
                r.get::<_, Option<String>>(0)
            })
            .optional()
            .map_err(db_err)
            .map(Option::flatten)
    }

    // ------------------------------------------------------------ activity

    pub fn activity_insert(&self, e: &ActivityEvent) -> MiniResult<()> {
        let (summary, body) = self.activity_columns(e)?;
        let conn = self.conn();
        let mut st = conn
            .prepare_cached(
                "INSERT INTO activity (id, at, actor_kind, app_id, kind, action, result, task, summary, json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            )
            .map_err(db_err)?;
        st.execute(params![
            e.id,
            e.at,
            e.actor.kind_str(),
            e.app_id,
            e.kind,
            e.action,
            e.result,
            e.task,
            summary,
            body
        ])
        .map_err(db_err)?;
        self.refresh_shm_after_write(&conn);
        Ok(())
    }

    pub fn activity_query(&self, q: &ActivityQuery) -> MiniResult<Vec<ActivityEvent>> {
        self.activity_query_page(q, None)
    }

    /// Continue the descending `(at, id)` order after the last row of a previous page.
    pub fn activity_query_page(
        &self,
        q: &ActivityQuery,
        before_row: Option<(i64, &str)>,
    ) -> MiniResult<Vec<ActivityEvent>> {
        let needle =
            q.q.as_ref()
                .filter(|t| !t.is_empty())
                .map(|t| t.to_lowercase());
        let sql_filtered = needle
            .as_ref()
            .is_some_and(|t| self.protection.is_off() && t.is_ascii());
        // A sealed text search reads only small columns while scanning, then batch-fetches `json` for matching rows.
        // An unsealed ASCII text search pushes the filter directly into SQLite and selects `json` in one pass.
        let mut sql = String::from(if needle.is_some() && !sql_filtered {
            "SELECT id, at, kind, action, summary, NULL FROM activity WHERE 1 = 1"
        } else {
            "SELECT id, at, kind, action, summary, json FROM activity WHERE 1 = 1"
        });
        let mut p: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
        if let Some(a) = &q.actor_kind {
            let kinds: Vec<String> = a.split(',').take(8).map(|k| k.trim().to_string()).collect();
            let from = p.len() + 1;
            let marks: Vec<String> = (from..from + kinds.len()).map(|n| format!("?{n}")).collect();
            sql.push_str(&match marks.as_slice() {
                [one] => format!(" AND actor_kind = {one}"),
                more => format!(" AND actor_kind IN ({})", more.join(", ")),
            });
            p.extend(kinds.into_iter().map(|k| Box::new(k) as Box<dyn rusqlite::ToSql>));
        }
        for (column, wanted) in [("app_id", &q.app_id), ("result", &q.result), ("kind", &q.kind)] {
            if let Some(v) = wanted {
                p.push(Box::new(v.clone()));
                sql.push_str(&format!(" AND {column} = ?{}", p.len()));
            }
        }
        if let Some(s) = q.since {
            p.push(Box::new(s));
            sql.push_str(&format!(" AND at >= ?{}", p.len()));
        }
        if let Some(b) = q.before {
            p.push(Box::new(b));
            sql.push_str(&format!(" AND at < ?{}", p.len()));
        }
        if sql_filtered {
            if let Some(t) = &needle {
                p.push(Box::new(t.clone()));
                let idx = p.len();
                sql.push_str(&format!(
                    " AND (instr(lower(kind), ?{idx}) > 0 OR instr(lower(COALESCE(action, '')), ?{idx}) > 0 OR instr(lower(summary), ?{idx}) > 0)"
                ));
            }
        }
        let limit = if q.limit == 0 { 100 } else { q.limit.min(1000) };
        let page = if needle.is_some() && !sql_filtered {
            500usize
        } else {
            limit
        };
        let mut out: Vec<ActivityEvent> = Vec::with_capacity(limit.min(128));
        let mut cursor = before_row.map(|(at, id)| (at, id.to_owned()));
        let mut scanned = 0usize;
        loop {
            let mut damaged = false;
            let mut pp: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
            let l = page as i64;
            let full = if let Some((c_at, c_id)) = &cursor {
                let p_at = p.len() + 1;
                let p_id = p.len() + 2;
                let p_lim = p.len() + 3;
                pp.push(c_at);
                pp.push(c_id);
                pp.push(&l);
                format!("{sql} AND (at < ?{p_at} OR (at = ?{p_at} AND id < ?{p_id})) ORDER BY at DESC, id DESC LIMIT ?{p_lim}")
            } else {
                pp.push(&l);
                format!("{sql} ORDER BY at DESC, id DESC LIMIT ?{}", p.len() + 1)
            };
            #[allow(clippy::type_complexity)]
            let raw: Vec<(
                String,
                i64,
                String,
                Option<String>,
                String,
                Option<String>,
            )> = {
                let conn = self.reader();
                let mut st = conn.prepare_cached(&full).map_err(db_err)?;
                let rows = st
                    .query_map(pp.as_slice(), |r| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            r.get(2)?,
                            r.get(3)?,
                            r.get(4)?,
                            r.get(5)?,
                        ))
                    })
                    .map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            };
            let n = raw.len();
            if let Some((last_id, last_at, _, _, _, _)) = raw.last() {
                cursor = Some((*last_at, last_id.clone()));
            }
            if needle.is_some() && !sql_filtered {
                let t = needle.as_deref().unwrap_or("");
                let need = limit - out.len();
                let mut hit_ids: Vec<String> = Vec::new();
                for (id, _at, kind, action, summary, _js) in raw {
                    let hit = contains_folded(&kind, t)
                        || contains_folded(action.as_deref().unwrap_or(""), t)
                        || self.protection.open_with(
                            "activity",
                            &activity_aad(&id, "summary"),
                            &summary,
                            |s| Ok(contains_folded(s, t)),
                        )?;
                    if hit {
                        hit_ids.push(id);
                        if hit_ids.len() >= need {
                            break;
                        }
                    }
                }
                if !hit_ids.is_empty() {
                    let ids_json = serde_json::to_string(&hit_ids).map_err(json_err)?;
                    let fetched: std::collections::HashMap<String, String> = {
                        let conn = self.reader();
                        let mut st = conn
                            .prepare_cached(
                                "SELECT a.id, a.json FROM json_each(?1) j CROSS JOIN activity a ON a.id = j.value",
                            )
                            .map_err(db_err)?;
                        let rows = st
                            .query_map([&ids_json], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                            .map_err(db_err)?;
                        rows.collect::<Result<_, _>>().map_err(db_err)?
                    };
                    let opener = self.protection.batch_opener("activity");
                    for id in hit_ids {
                        if let Some(js) = fetched.get(&id) {
                            let keys = [id.as_str()];
                            let aad = mini_seal::AadRef::new("activity", "activity", "json", &keys);
                            let ev: ActivityEvent = opener.open_with_ref(aad, js, from_json)?;
                            out.push(ev);
                            if out.len() >= limit {
                                return Ok(out);
                            }
                        }
                    }
                }
            } else {
                let opener = self.protection.batch_opener("activity");
                for (id, _at, _kind, _action, _summary, js) in raw {
                    let Some(js) = js else { continue };
                    let keys = [id.as_str()];
                    let aad = mini_seal::AadRef::new("activity", "activity", "json", &keys);
                    let Some(ev) = self.passed_over(opener.open_with_ref(aad, &js, from_json))? else {
                        damaged = true;
                        continue;
                    };
                    out.push(ev);
                    if out.len() >= limit {
                        return Ok(out);
                    }
                }
            }
            scanned += n;
            // A page is short only when nothing comes after it: a damaged row in it is made up for from the next one.
            if (needle.is_none() || sql_filtered) && !damaged || n < page || scanned > 50_000 {
                return Ok(out);
            }
        }
    }

    /// `(day_start_ms_utc, actor_kind, count)` for activity since `since`.
    pub fn activity_day_counts(&self, since: i64) -> MiniResult<Vec<(i64, String, i64)>> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached(
                "SELECT (at / 86400000) * 86400000 AS day, actor_kind, COUNT(*) FROM activity WHERE at >= ?1
                 GROUP BY day, actor_kind ORDER BY day",
            )
            .map_err(db_err)?;
        let rows = st
            .query_map([since], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// `(actions, allowed, denied, runs)` since `since`: action invocations, allow decisions,
    /// denied rows (rules, mode or people), distinct agent tasks.
    pub fn activity_totals(&self, since: i64) -> MiniResult<(i64, i64, i64, i64)> {
        self.reader()
            .query_row(
                "SELECT
                   COALESCE(SUM(kind = 'action.invoke'), 0),
                   COALESCE(SUM(kind = 'request.decided' AND result = 'ok'), 0),
                   COALESCE(SUM(result = 'denied'), 0),
                   COUNT(DISTINCT task)
                 FROM activity WHERE at >= ?1",
                [since],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(db_err)
    }

    // ------------------------------------------------------------ kv

    /// Strictly non-blocking cache probe for `kv_get_arc`. Returns `Some(result)` only when the
    /// lock-free WAL `-shm` probe (or in-memory store) proves no external commits occurred and the
    /// key is present (or negatively cached) in memory. Safe to call directly on async runtime threads.
    #[inline]
    pub fn try_kv_get_cached(&self, namespace: &str, key: &str) -> Option<Option<Arc<Value>>> {
        if !self.kv_cache_fresh_nonblocking() {
            return None;
        }
        let prot_epoch = self.protection.lifecycle_epoch();
        self.kv_cache.get(prot_epoch, namespace, key)
    }

    /// Strictly non-blocking cache probe for `kv_get_many`. Returns `Some(map)` only when the
    /// cache is verified fresh without blocking and every requested key is resolved in memory.
    #[inline]
    pub fn try_kv_get_many_cached(
        &self,
        namespace: &str,
        keys: &[&str],
    ) -> Option<serde_json::Map<String, Value>> {
        if keys.is_empty() {
            return Some(serde_json::Map::new());
        }
        if !self.kv_cache_fresh_nonblocking() {
            return None;
        }
        let prot_epoch = self.protection.lifecycle_epoch();
        self.kv_cache.get_many_all_cached(prot_epoch, namespace, keys)
    }

    /// Zero-clone cached KV read: returns an `Arc<Value>` from the sharded in-memory read-through cache when warm,
    /// falling back to SQLite (and populating the cache with a lock-free write-sequence guard) on miss.
    pub fn kv_get_arc(&self, namespace: &str, key: &str) -> MiniResult<Option<Arc<Value>>> {
        let prot_epoch = self.protection.lifecycle_epoch();
        let fresh = self.kv_cache_fresh();
        if fresh {
            if let Some(hit) = self.kv_cache.get(prot_epoch, namespace, key) {
                return Ok(hit);
            }
        }
        let write_seq = self.kv_cache.write_seq();
        let s: Option<String> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached("SELECT value FROM kv WHERE namespace = ?1 AND key = ?2")
                .map_err(db_err)?;
            st.query_row([namespace, key], |r| r.get(0))
                .optional()
                .map_err(db_err)?
        };
        let (val, raw_len) = match s {
            Some(raw) => {
                let len = raw.len();
                (Some(Arc::new(self.kv_value(namespace, key, &raw)?)), len)
            }
            None => (None, 0),
        };
        if fresh && self.protection.lifecycle_epoch() == prot_epoch {
            self.kv_cache
                .put_if_unmodified(prot_epoch, write_seq, namespace, key, val.clone(), raw_len);
        }
        Ok(val)
    }

    pub fn kv_get(&self, namespace: &str, key: &str) -> MiniResult<Option<Value>> {
        Ok(self.kv_get_arc(namespace, key)?.map(|v| (*v).clone()))
    }

    /// Fetch multiple keys from one namespace, serving warm keys from the sharded in-memory KV cache
    /// and querying SQLite in a single pass only for misses. Missing keys are omitted from the returned map.
    pub fn kv_get_many(
        &self,
        namespace: &str,
        keys: &[String],
    ) -> MiniResult<std::collections::HashMap<String, Value>> {
        let mut out = std::collections::HashMap::with_capacity(keys.len());
        if keys.is_empty() {
            return Ok(out);
        }
        // Single-key fast path avoids JSON-encoding the keys list.
        if keys.len() == 1 {
            if let Some(val) = self.kv_get(namespace, &keys[0])? {
                out.insert(keys[0].clone(), val);
            }
            return Ok(out);
        }
        let prot_epoch = self.protection.lifecycle_epoch();
        let fresh = self.kv_cache_fresh();
        let mut misses: Vec<&str> = Vec::new();
        for k in keys {
            let hit = if fresh {
                self.kv_cache.get(prot_epoch, namespace, k)
            } else {
                None
            };
            match hit {
                Some(Some(v)) => {
                    out.insert(k.clone(), (*v).clone());
                }
                Some(None) => {}
                None => misses.push(k.as_str()),
            }
        }
        if misses.is_empty() {
            return Ok(out);
        }
        if misses.len() == 1 {
            let k = misses[0];
            if let Some(val) = self.kv_get(namespace, k)? {
                out.insert(k.to_owned(), val);
            }
            return Ok(out);
        }
        let write_seq = self.kv_cache.write_seq();
        let keys_json = to_json(&misses)?;
        let raw: Vec<(String, String)> = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached(
                    "SELECT k.key, k.value FROM json_each(?2) j CROSS JOIN kv k ON k.namespace = ?1 AND k.key = j.value",
                )
                .map_err(db_err)?;
            let mapped = st
                .query_map([namespace, keys_json.as_str()], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(db_err)?;
            let mut rows = Vec::with_capacity(misses.len());
            for row in mapped {
                rows.push(row.map_err(db_err)?);
            }
            rows
        };
        let opener = self.protection.batch_opener("kv");
        let can_cache = fresh && self.protection.lifecycle_epoch() == prot_epoch;
        for (k, s) in raw {
            let raw_len = s.len();
            let v = self.kv_value_with(&opener, namespace, &k, &s)?;
            if can_cache {
                self.kv_cache.put_if_unmodified(
                    prot_epoch,
                    write_seq,
                    namespace,
                    &k,
                    Some(Arc::new(v.clone())),
                    raw_len,
                );
            }
            out.insert(k, v);
        }
        if can_cache && self.protection.lifecycle_epoch() == prot_epoch {
            for k in misses {
                if !out.contains_key(k) {
                    self.kv_cache
                        .put_if_unmodified(prot_epoch, write_seq, namespace, k, None, 0);
                }
            }
        }
        Ok(out)
    }

    /// Fetch every `(key, value)` pair in a namespace matching an optional key prefix in one SQLite query.
    pub fn kv_get_prefix(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<(String, Value)>> {
        self.kv_get_prefix_inner(namespace, prefix, -1)
    }

    /// [`Store::kv_get_prefix`] returning at most `limit` pairs (the first by key); the limit is applied in SQL, so
    /// rows past it are neither read nor unsealed.
    pub fn kv_get_prefix_limited(
        &self,
        namespace: &str,
        prefix: &str,
        limit: usize,
    ) -> MiniResult<Vec<(String, Value)>> {
        self.kv_get_prefix_inner(namespace, prefix, i64::try_from(limit).unwrap_or(i64::MAX))
    }

    /// `limit < 0` means no limit (SQLite `LIMIT -1`).
    fn kv_get_prefix_inner(
        &self,
        namespace: &str,
        prefix: &str,
        limit: i64,
    ) -> MiniResult<Vec<(String, Value)>> {
        let raw: Vec<(String, String)> = {
            let conn = self.reader();
            if prefix.is_empty() {
                let mut st = conn
                    .prepare_cached(
                        "SELECT key, value FROM kv WHERE namespace = ?1 ORDER BY key LIMIT ?2",
                    )
                    .map_err(db_err)?;
                let rows = st
                    .query_map(params![namespace, limit], |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                    })
                    .map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            } else if let Some(upper) = next_prefix(prefix) {
                let mut st = conn
                    .prepare_cached("SELECT key, value FROM kv WHERE namespace = ?1 AND key >= ?2 AND key < ?3 ORDER BY key LIMIT ?4")
                    .map_err(db_err)?;
                let rows = st
                    .query_map(params![namespace, prefix, upper, limit], |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                    })
                    .map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            } else {
                let mut st = conn
                    .prepare_cached("SELECT key, value FROM kv WHERE namespace = ?1 AND key >= ?2 ORDER BY key LIMIT ?3")
                    .map_err(db_err)?;
                let rows = st
                    .query_map(params![namespace, prefix, limit], |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                    })
                    .map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            }
        };
        let opener = self.protection.batch_opener("kv");
        let mut out = Vec::with_capacity(raw.len());
        for (k, s) in raw {
            let v = self.kv_value_with(&opener, namespace, &k, &s)?;
            out.push((k, v));
        }
        Ok(out)
    }

    pub fn kv_set(&self, namespace: &str, key: &str, value: &Value) -> MiniResult<()> {
        let json = to_json(value)?;
        self.kv_set_raw_json(namespace, key, &json)
    }

    /// Store a pre-serialized JSON string (avoids double serialization when caller already checked byte length).
    pub fn kv_set_raw_json(&self, namespace: &str, key: &str, json: &str) -> MiniResult<()> {
        let epoch = self.kv_write_epoch(namespace);
        let stored = self.kv_seal(namespace, key, json)?;
        {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached(
                    "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                )
                .map_err(db_err)?;
            let _guard = self.kv_write_guard(epoch)?;
            st.execute(params![namespace, key, stored, now_ms()])
                .map_err(db_err)?;
            // Invalidate before releasing `conn` so no reader can observe the committed `-shm`
            // header and advance `verified_hdr` while the old value is still cached.
            self.kv_cache.invalidate_key(namespace, key);
            self.refresh_shm_after_write(&conn);
        }
        self.docs_touch(namespace, key, false);
        self.note_kv_mutation(namespace, true);
        Ok(())
    }

    /// Atomically write multiple `(key, pre_serialized_json)` entries into one namespace in a single transaction.
    pub fn kv_set_many_raw(&self, namespace: &str, entries: &[(String, String)]) -> MiniResult<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let epoch = self.kv_write_epoch(namespace);
        let now = now_ms();
        let mut sealed = Vec::with_capacity(entries.len());
        for (k, json) in entries {
            sealed.push((k.as_str(), self.kv_seal(namespace, k, json)?));
        }
        {
            let mut conn = self.conn();
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(db_err)?;
            {
                let mut st = tx
                    .prepare_cached(
                        "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
                         ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                    )
                    .map_err(db_err)?;
                for (k, stored) in sealed {
                    st.execute(params![namespace, k, stored, now])
                        .map_err(db_err)?;
                }
            }
            self.kv_commit(tx, epoch)?;
            self.kv_cache
                .invalidate_keys(namespace, entries.iter().map(|(k, _)| k.as_str()));
            self.refresh_shm_after_write(&conn);
        }
        for (k, _) in entries {
            self.docs_touch(namespace, k, false);
        }
        self.note_kv_mutation(namespace, true);
        Ok(())
    }

    /// Atomically delete multiple keys from one namespace in a single transaction.
    pub fn kv_delete_many(&self, namespace: &str, keys: &[String]) -> MiniResult<usize> {
        if keys.is_empty() {
            return Ok(0);
        }
        let deleted = {
            let mut conn = self.conn();
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(db_err)?;
            let mut count = 0usize;
            {
                let mut st = tx
                    .prepare_cached("DELETE FROM kv WHERE namespace = ?1 AND key = ?2")
                    .map_err(db_err)?;
                for k in keys {
                    count += st.execute([namespace, k.as_str()]).map_err(db_err)?;
                }
            }
            tx.commit().map_err(db_err)?;
            if count > 0 {
                self.kv_cache
                    .invalidate_keys(namespace, keys.iter().map(String::as_str));
                self.refresh_shm_after_write(&conn);
            }
            count
        };
        if deleted > 0 {
            for k in keys {
                self.docs_touch(namespace, k, true);
            }
            self.note_kv_mutation(namespace, false);
        }
        Ok(deleted)
    }

    /// Replace (or with `value: None`, delete) the value only if it currently equals `expected` (`None` = absent).
    /// Unsealing, parsing and sealing happen outside the writer lock: the comparison is made on a pooled read, and
    /// the IMMEDIATE transaction then only checks that the stored text is still the one that was compared. If another
    /// writer changed it in between, the read is retried; after [`CAS_ATTEMPTS`] the comparison is made under the lock.
    pub fn kv_compare_exchange(
        &self,
        namespace: &str,
        key: &str,
        expected: Option<&Value>,
        value: Option<&Value>,
    ) -> MiniResult<bool> {
        let value_json = value.map(to_json).transpose()?;
        self.kv_compare_exchange_raw(namespace, key, expected, None, value_json.as_deref())
    }

    /// Like [`Store::kv_compare_exchange`], accepting pre-serialized JSON for `value_json` (and optional
    /// `expected_json` for a zero-parse byte-exact match fast path) to avoid redundant serialization of large values.
    pub fn kv_compare_exchange_raw(
        &self,
        namespace: &str,
        key: &str,
        expected: Option<&Value>,
        expected_json: Option<&str>,
        value_json: Option<&str>,
    ) -> MiniResult<bool> {
        const SELECT: &str = "SELECT value FROM kv WHERE namespace = ?1 AND key = ?2";
        // Verify lock state upfront so a locked store fails identically whether the key matches or not,
        // while deferring XChaCha20-Poly1305 encryption until `expected` actually matches.
        if value_json.is_some() && protect::kv_sealed(namespace) {
            let _ = self.protection.sealer("kv")?;
        }
        let mut epoch: Option<u64> = None;
        let mut sealed_new: Option<Option<String>> = None;
        let opener = self.protection.batch_opener("kv");
        let matches = |stored: Option<&str>| -> MiniResult<bool> {
            self.kv_matches_expected(&opener, namespace, key, stored, expected, expected_json)
        };
        let mut attempt = 0;
        loop {
            attempt += 1;
            let seen: Option<String> = {
                let conn = self.reader();
                let mut st = conn.prepare_cached(SELECT).map_err(db_err)?;
                st.query_row([namespace, key], |r| r.get(0))
                    .optional()
                    .map_err(db_err)?
            };
            if !matches(seen.as_deref())? {
                return Ok(false);
            }
            if sealed_new.is_none() {
                epoch = value_json.and_then(|_| self.kv_write_epoch(namespace));
                sealed_new = Some(
                    value_json
                        .map(|json| self.kv_seal(namespace, key, json))
                        .transpose()?,
                );
            }
            let mut conn = self.conn();
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(db_err)?;
            let stored: Option<String> = tx
                .prepare_cached(SELECT)
                .map_err(db_err)?
                .query_row([namespace, key], |r| r.get(0))
                .optional()
                .map_err(db_err)?;
            if stored != seen {
                if attempt < CAS_ATTEMPTS {
                    continue; // dropping `tx` rolls back and releases the writer before the re-read
                }
                // Persistent contention: decide under the lock so the call always terminates.
                if !matches(stored.as_deref())? {
                    return Ok(false);
                }
            }
            match sealed_new.as_ref().and_then(Option::as_ref) {
                Some(stored) => tx
                    .prepare_cached("INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
                    .map_err(db_err)?
                    .execute(params![namespace, key, stored, now_ms()]),
                None => tx.prepare_cached("DELETE FROM kv WHERE namespace = ?1 AND key = ?2").map_err(db_err)?.execute([namespace, key]),
            }
            .map_err(db_err)?;
            self.kv_commit(tx, epoch)?;
            self.kv_cache.invalidate_key(namespace, key);
            self.refresh_shm_after_write(&conn);
            break;
        }
        self.docs_touch(namespace, key, value_json.is_none());
        self.note_kv_mutation(namespace, false);
        Ok(true)
    }

    /// Atomically upsert `entries` (pre-serialized JSON, as in [`Store::kv_set_many_raw`]) and delete
    /// `delete_keys` in one namespace, only if every `checks` key currently holds its expected value. `None` means
    /// absent; a stored JSON `null` is `Some(Value::Null)`, not absent. On a failed check returns `Ok(false)` and
    /// writes nothing.
    ///
    /// Same optimistic design as [`Store::kv_compare_exchange`]: sealing, unsealing and comparing happen outside
    /// the writer lock. The IMMEDIATE transaction re-reads each checked key's stored text and writes only if every
    /// one is identical to the text that was compared, so every check holds at the commit. A failed comparison is
    /// linearized at the pooled read that saw it. After [`CAS_ATTEMPTS`] rounds with changed texts, only the
    /// changed keys are compared under the lock, so the call always terminates. Any error (sealing, a trigger,
    /// the database) rolls everything back. Docs hooks and core revisions run only after a commit.
    ///
    /// A key may be written at most once across `entries` and `delete_keys`; it may also be checked.
    /// [`KV_BATCH_MAX_KEYS`] and [`KV_BATCH_MAX_BYTES`] reject accidental unbounded work before any read.
    pub fn kv_compare_exchange_many(
        &self,
        namespace: &str,
        checks: &[(String, Option<Value>)],
        entries: &[(String, String)],
        delete_keys: &[String],
    ) -> MiniResult<bool> {
        const SELECT: &str = "SELECT value FROM kv WHERE namespace = ?1 AND key = ?2";
        let named = checks.len() + entries.len() + delete_keys.len();
        if named > KV_BATCH_MAX_KEYS {
            return Err(MiniError::new(
                ErrorCode::InvalidInput,
                format!("a conditional batch names {named} keys; the most is {KV_BATCH_MAX_KEYS}"),
            ));
        }
        let bytes = entries.iter().fold(0usize, |n, (k, v)| {
            n.saturating_add(k.len()).saturating_add(v.len())
        });
        if bytes > KV_BATCH_MAX_BYTES {
            return Err(MiniError::new(
                ErrorCode::InvalidInput,
                format!(
                    "a conditional batch writes {bytes} bytes; the most is {KV_BATCH_MAX_BYTES}"
                ),
            ));
        }
        let mut written =
            std::collections::HashSet::with_capacity(entries.len() + delete_keys.len());
        for key in entries.iter().map(|(k, _)| k).chain(delete_keys) {
            if !written.insert(key.as_str()) {
                return Err(MiniError::new(
                    ErrorCode::InvalidInput,
                    format!("key {key:?} is written more than once in a conditional batch"),
                ));
            }
        }
        drop(written);
        if named == 0 {
            return Ok(true);
        }
        let epoch = if entries.is_empty() {
            None
        } else {
            self.kv_write_epoch(namespace)
        };
        let sealed = entries
            .iter()
            .map(|(key, json)| self.kv_seal(namespace, key, json))
            .collect::<MiniResult<Vec<String>>>()?;
        let opener = self.protection.batch_opener("kv");
        let matches = |i: usize, stored: Option<&str>| -> MiniResult<bool> {
            let (key, expected) = &checks[i];
            self.kv_matches_expected(&opener, namespace, key, stored, expected.as_ref(), None)
        };
        // The stored text each check last matched against; one slot per check after the first read.
        let mut seen: Vec<Option<String>> = Vec::with_capacity(checks.len());
        let mut attempt = 0;
        loop {
            attempt += 1;
            if !checks.is_empty() {
                let conn = self.reader();
                let mut st = conn.prepare_cached(SELECT).map_err(db_err)?;
                for (i, (key, _)) in checks.iter().enumerate() {
                    let text: Option<String> = st
                        .query_row([namespace, key.as_str()], |r| r.get(0))
                        .optional()
                        .map_err(db_err)?;
                    // Unchanged text already matched: skip the unseal and parse.
                    if seen.get(i) == Some(&text) {
                        continue;
                    }
                    if !matches(i, text.as_deref())? {
                        return Ok(false);
                    }
                    match seen.get_mut(i) {
                        Some(slot) => *slot = text,
                        None => seen.push(text),
                    }
                }
            }
            let mut conn = self.conn();
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(db_err)?;
            let mut retry = false;
            {
                let mut st = tx.prepare_cached(SELECT).map_err(db_err)?;
                for (i, (key, _)) in checks.iter().enumerate() {
                    let stored: Option<String> = st
                        .query_row([namespace, key.as_str()], |r| r.get(0))
                        .optional()
                        .map_err(db_err)?;
                    if stored == seen[i] {
                        continue;
                    }
                    if attempt < CAS_ATTEMPTS {
                        retry = true;
                        break;
                    }
                    // Persistent contention: decide the changed keys under the lock so the call terminates.
                    if !matches(i, stored.as_deref())? {
                        return Ok(false); // dropping `tx` rolls back
                    }
                }
            }
            if retry {
                continue; // dropping `tx` rolls back and releases the writer before the re-read
            }
            {
                let now = now_ms();
                let mut put = tx
                    .prepare_cached("INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
                    .map_err(db_err)?;
                for ((key, _), stored) in entries.iter().zip(&sealed) {
                    put.execute(params![namespace, key, stored, now])
                        .map_err(db_err)?;
                }
                let mut del = tx
                    .prepare_cached("DELETE FROM kv WHERE namespace = ?1 AND key = ?2")
                    .map_err(db_err)?;
                for key in delete_keys {
                    del.execute([namespace, key.as_str()]).map_err(db_err)?;
                }
            }
            self.kv_commit(tx, epoch)?;
            if !entries.is_empty() || !delete_keys.is_empty() {
                self.kv_cache.invalidate_keys(
                    namespace,
                    entries
                        .iter()
                        .map(|(k, _)| k.as_str())
                        .chain(delete_keys.iter().map(String::as_str)),
                );
                self.refresh_shm_after_write(&conn);
            }
            break;
        }
        if entries.is_empty() && delete_keys.is_empty() {
            return Ok(true);
        }
        for (key, _) in entries {
            self.docs_touch(namespace, key, false);
        }
        for key in delete_keys {
            self.docs_touch(namespace, key, true);
        }
        self.note_kv_mutation(namespace, false);
        Ok(true)
    }

    pub fn kv_delete(&self, namespace: &str, key: &str) -> MiniResult<bool> {
        let n = {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached("DELETE FROM kv WHERE namespace = ?1 AND key = ?2")
                .map_err(db_err)?;
            let n = st.execute([namespace, key]).map_err(db_err)?;
            if n > 0 {
                self.kv_cache.invalidate_key(namespace, key);
                self.refresh_shm_after_write(&conn);
            }
            n
        };
        if n > 0 {
            self.docs_touch(namespace, key, true);
            self.note_kv_mutation(namespace, false);
        }
        Ok(n > 0)
    }

    pub fn kv_list(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<String>> {
        let conn = self.reader();
        if prefix.is_empty() {
            let mut st = conn
                .prepare_cached("SELECT key FROM kv WHERE namespace = ?1 ORDER BY key")
                .map_err(db_err)?;
            let rows = st.query_map([namespace], |r| r.get(0)).map_err(db_err)?;
            return rows.collect::<Result<_, _>>().map_err(db_err);
        }
        if let Some(upper) = next_prefix(prefix) {
            let mut st = conn
                .prepare_cached("SELECT key FROM kv WHERE namespace = ?1 AND key >= ?2 AND key < ?3 ORDER BY key")
                .map_err(db_err)?;
            let rows = st
                .query_map(params![namespace, prefix, upper], |r| r.get(0))
                .map_err(db_err)?;
            return rows.collect::<Result<_, _>>().map_err(db_err);
        }
        let mut st = conn
            .prepare_cached("SELECT key FROM kv WHERE namespace = ?1 AND key >= ?2 ORDER BY key")
            .map_err(db_err)?;
        let rows = st
            .query_map([namespace, prefix], |r| r.get(0))
            .map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// `(keys, bytes)` stored in namespaces starting with `prefix`.
    /// What each namespace under `namespace_prefix` holds: `(namespace, values, bytes)`, in one read. The bytes are the keys and
    /// values as they are kept, without what the database adds around them.
    pub fn kv_usage_each(&self, namespace_prefix: &str) -> MiniResult<Vec<(String, i64, i64)>> {
        let upper = next_prefix(namespace_prefix).unwrap_or_else(|| "\u{10FFFF}".into());
        let conn = self.reader();
        let mut st = conn
            .prepare_cached("SELECT namespace, COUNT(*), COALESCE(SUM(length(CAST(key AS BLOB)) + length(CAST(value AS BLOB))), 0) FROM kv WHERE namespace >= ?1 AND namespace < ?2 GROUP BY namespace")
            .map_err(db_err)?;
        let rows = st.query_map(params![namespace_prefix, upper], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    pub fn kv_usage(&self, namespace_prefix: &str) -> MiniResult<(i64, i64)> {
        let conn = self.reader();
        if namespace_prefix.is_empty() {
            let mut st = conn
                .prepare_cached(
                    "SELECT COUNT(*), COALESCE(SUM(length(key) + length(value)), 0) FROM kv",
                )
                .map_err(db_err)?;
            return st
                .query_row([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(db_err);
        }
        if let Some(upper) = next_prefix(namespace_prefix) {
            let mut st = conn
                .prepare_cached("SELECT COUNT(*), COALESCE(SUM(length(key) + length(value)), 0) FROM kv WHERE namespace >= ?1 AND namespace < ?2")
                .map_err(db_err)?;
            return st
                .query_row(params![namespace_prefix, upper], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .map_err(db_err);
        }
        let mut st = conn
            .prepare_cached("SELECT COUNT(*), COALESCE(SUM(length(key) + length(value)), 0) FROM kv WHERE namespace >= ?1")
            .map_err(db_err)?;
        st.query_row([namespace_prefix], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(db_err)
    }

    /// How much each app keeps here, by its id, in bytes of its stored values.
    pub fn kv_app_sizes(&self) -> MiniResult<Vec<(String, u64)>> {
        let conn = self.reader();
        let mut st = conn
            .prepare("SELECT namespace, SUM(length(key) + length(value)) FROM kv WHERE namespace >= 'app:' AND namespace < 'app;' GROUP BY namespace")
            .map_err(db_err)?;
        let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).map_err(db_err)?;
        let mut sizes = std::collections::BTreeMap::<String, u64>::new();
        for row in rows {
            let (namespace, bytes) = row.map_err(db_err)?;
            if let Some(id) = namespace.split(':').nth(1).filter(|id| !id.is_empty()) {
                *sizes.entry(id.to_string()).or_default() += bytes.max(0) as u64;
            }
        }
        Ok(sizes.into_iter().collect())
    }

    pub fn kv_delete_namespace_prefix(&self, namespace_prefix: &str) -> MiniResult<usize> {
        let n = {
            let conn = self.conn();
            let n = if namespace_prefix.is_empty() {
                conn.execute("DELETE FROM kv", [])
            } else if let Some(upper) = next_prefix(namespace_prefix) {
                conn.execute(
                    "DELETE FROM kv WHERE namespace >= ?1 AND namespace < ?2",
                    params![namespace_prefix, upper],
                )
            } else {
                conn.execute("DELETE FROM kv WHERE namespace >= ?1", [namespace_prefix])
            }
            .map_err(db_err)?;
            if n > 0 {
                self.kv_cache.invalidate_namespace_prefix(namespace_prefix);
                self.refresh_shm_after_write(&conn);
            }
            n
        };
        if n > 0 {
            self.docs_clear_prefix(namespace_prefix);
            self.note_kv_prefix_mutation(namespace_prefix);
        }
        Ok(n)
    }

    /// Every stored `kv` row whose namespace starts with `namespace_prefix`, exactly as stored (sealed values stay sealed), in a
    /// fixed order. With `kv_restore_namespace_prefix` it is the copy an app's data migration is undone from (Task 13).
    pub fn kv_export_namespace_prefix(&self, namespace_prefix: &str) -> MiniResult<Vec<KvRow>> {
        let conn = self.reader();
        let upper = if namespace_prefix.is_empty() {
            None
        } else {
            next_prefix(namespace_prefix)
        };
        let (sql, bound): (&str, Vec<&dyn rusqlite::ToSql>) = match (&upper, namespace_prefix.is_empty()) {
            (_, true) => (
                "SELECT namespace, key, value, updated_at FROM kv ORDER BY namespace, key",
                vec![],
            ),
            (Some(hi), false) => (
                "SELECT namespace, key, value, updated_at FROM kv WHERE namespace >= ?1 AND namespace < ?2 ORDER BY namespace, key",
                vec![&namespace_prefix, hi],
            ),
            (None, false) => (
                "SELECT namespace, key, value, updated_at FROM kv WHERE namespace >= ?1 ORDER BY namespace, key",
                vec![&namespace_prefix],
            ),
        };
        let mut st = conn.prepare_cached(sql).map_err(db_err)?;
        let rows = st
            .query_map(bound.as_slice(), kv_row)
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        Ok(rows)
    }

    /// Replace every `kv` row under `namespace_prefix` with `rows` in one transaction: either all of the old data is back or
    /// nothing changed. Rows outside the prefix are refused. Every protected row is checked against its own namespace and key
    /// first (`kv_restore_value`): one that cannot be opened (a retired key, damaged, copied under another name, or the
    /// store locked) fails the whole restore before anything is deleted. Plain namespaces and active-key values go back
    /// byte-exact; older-key values and legacy plaintext come back sealed with the active key. Order and `updated_at` are kept.
    /// A range that receives or holds protected rows (always one outside `core:`, even with no rows) commits only while the
    /// keys are those held when the restore began: locked or re-keyed meanwhile, nothing changes.
    pub fn kv_restore_namespace_prefix(
        &self,
        namespace_prefix: &str,
        rows: &[KvRow],
    ) -> MiniResult<()> {
        if let Some(r) = rows
            .iter()
            .find(|r| !r.namespace.starts_with(namespace_prefix))
        {
            return Err(MiniError::invalid(format!(
                "kv row {} is outside {namespace_prefix}",
                r.namespace
            )));
        }
        let epoch = self.protection.write_epoch();
        let values = rows
            .iter()
            .map(|r| self.kv_restore_value(&r.namespace, &r.key, &r.value))
            .collect::<MiniResult<Vec<_>>>()?;
        let mut guarded = !namespace_prefix.starts_with("core:")
            || rows.iter().any(|r| protect::kv_sealed(&r.namespace));
        {
            let mut conn = self.conn();
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(db_err)?;
            if !guarded {
                // Plain rows into a `core:` range: still guarded when the range holds a protected namespace now.
                let mut st = tx
                    .prepare_cached("SELECT DISTINCT namespace FROM kv WHERE namespace >= ?1 AND (?2 IS NULL OR namespace < ?2)")
                    .map_err(db_err)?;
                let held = st
                    .query_map(params![namespace_prefix, next_prefix(namespace_prefix)], |r| r.get::<_, String>(0))
                    .map_err(db_err)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(db_err)?;
                guarded = held.iter().any(|ns| protect::kv_sealed(ns));
            }
            if namespace_prefix.is_empty() {
                tx.execute("DELETE FROM kv", []).map_err(db_err)?;
            } else if let Some(upper) = next_prefix(namespace_prefix) {
                tx.execute(
                    "DELETE FROM kv WHERE namespace >= ?1 AND namespace < ?2",
                    params![namespace_prefix, upper],
                )
                .map_err(db_err)?;
            } else {
                tx.execute("DELETE FROM kv WHERE namespace >= ?1", [namespace_prefix])
                    .map_err(db_err)?;
            }
            {
                let mut st = tx
                    .prepare_cached("INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)")
                    .map_err(db_err)?;
                for (r, value) in rows.iter().zip(&values) {
                    st.execute(params![r.namespace, r.key, value.as_ref(), r.updated_at])
                        .map_err(db_err)?;
                }
            }
            self.kv_commit(tx, guarded.then_some(epoch))?;
            self.all_sealed_clean_epoch.store(0, Ordering::Release);
            self.kv_cache.invalidate_namespace_prefix(namespace_prefix);
            self.refresh_shm_after_write(&conn);
        }
        self.docs_clear_prefix(namespace_prefix);
        self.note_kv_prefix_mutation(namespace_prefix);
        Ok(())
    }

    // ------------------------------------------------------------ layouts

    pub fn layout_get(&self, workspace: &str) -> MiniResult<Option<Value>> {
        Self::layout_get_on(&self.reader(), workspace)
    }

    fn layout_get_on(conn: &Connection, workspace: &str) -> MiniResult<Option<Value>> {
        let mut st = conn
            .prepare_cached("SELECT json FROM layouts WHERE workspace = ?1")
            .map_err(db_err)?;
        let s: Option<String> = st
            .query_row([workspace], |r| r.get(0))
            .optional()
            .map_err(db_err)?;
        s.map(|s| from_json(&s)).transpose()
    }

    pub fn layout_set(&self, workspace: &str, layout: &Value) -> MiniResult<()> {
        let conn = self.conn();
        Self::layout_set_on(&conn, workspace, layout)?;
        self.refresh_shm_after_write(&conn);
        Ok(())
    }

    fn layout_set_on(conn: &Connection, workspace: &str, layout: &Value) -> MiniResult<()> {
        let mut st = conn
            .prepare_cached(
                "INSERT INTO layouts (workspace, json, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(workspace) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
            )
            .map_err(db_err)?;
        st.execute(params![workspace, to_json(layout)?, now_ms()])
            .map_err(db_err)?;
        Ok(())
    }

    pub fn layout_compare_exchange(
        &self,
        workspace: &str,
        expected: Option<&Value>,
        next: &Value,
    ) -> MiniResult<bool> {
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        if mini_contract::is_personal_workspace_id(workspace) {
            let exists: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM local_workspaces WHERE id = ?1)",
                    [workspace],
                    |r| r.get(0),
                )
                .map_err(db_err)?;
            if !exists {
                return Err(MiniError::not_found(
                    "The destination workspace no longer exists.",
                ));
            }
        }
        if Self::layout_get_on(&tx, workspace)?.as_ref() != expected {
            return Ok(false);
        }
        Self::layout_set_on(&tx, workspace, next)?;
        tx.commit().map_err(db_err)?;
        self.refresh_shm_after_write(&conn);
        Ok(true)
    }

    pub fn layout_delete(&self, workspace: &str) -> MiniResult<()> {
        let conn = self.conn();
        conn.execute("DELETE FROM layouts WHERE workspace = ?1", [workspace])
            .map_err(db_err)?;
        self.refresh_shm_after_write(&conn);
        Ok(())
    }

    // ------------------------------------------------------------ tokens

    pub fn token_insert(&self, t: &TokenRow) -> MiniResult<()> {
        let conn = self.conn();
        let mut st = conn
            .prepare_cached(
                "INSERT INTO tokens (hash, kind, app_id, agent_id, meta_json, created_at, expires_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .map_err(db_err)?;
        let meta_str = if t.meta.as_object().is_some_and(|m| m.is_empty()) {
            std::borrow::Cow::Borrowed("{}")
        } else {
            std::borrow::Cow::Owned(to_json(&t.meta)?)
        };
        st.execute(params![
            t.hash,
            t.kind.as_str(),
            t.app_id,
            t.agent_id,
            meta_str.as_ref(),
            t.created_at,
            t.expires_at
        ])
        .map_err(db_err)?;
        self.refresh_shm_after_write(&conn);
        Ok(())
    }

    /// Look up a live token by hash (expired ones are deleted and not returned).
    pub fn token_lookup(&self, hash: &str) -> MiniResult<Option<TokenRow>> {
        let row = {
            let conn = self.reader();
            let mut st = conn
                .prepare_cached("SELECT hash, kind, app_id, agent_id, meta_json, created_at, expires_at FROM tokens WHERE hash = ?1")
                .map_err(db_err)?;
            st.query_row([hash], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, Option<i64>>(6)?,
                ))
            })
            .optional()
            .map_err(db_err)?
        };
        let Some((hash, kind, app_id, agent_id, meta, created_at, expires_at)) = row else {
            return Ok(None);
        };
        if expires_at.map(|e| e <= now_ms()).unwrap_or(false) {
            self.token_delete(&hash)?;
            return Ok(None);
        }
        let Some(kind) = TokenKind::parse(&kind) else {
            return Ok(None);
        };
        let meta_val = if meta == "{}" {
            Value::Object(serde_json::Map::new())
        } else {
            from_json(&meta)?
        };
        Ok(Some(TokenRow {
            hash,
            kind,
            app_id,
            agent_id,
            meta: meta_val,
            created_at,
            expires_at,
        }))
    }

    /// Changes after every token deletion. Rows are never updated in place, so a token found live stays live until this
    /// moves or its expiry passes: socket loops cache their check on it instead of querying per frame.
    pub fn token_revision(&self) -> u64 {
        self.token_revision.load(Ordering::SeqCst)
    }

    /// Every token deletion goes through here, so [`Store::token_revision`] cannot miss one. It moves only after the
    /// DELETE: a reader that sees the old revision either looked before the deletion or will look again.
    fn tokens_delete(&self, sql: &str, value: impl rusqlite::ToSql) -> MiniResult<usize> {
        let n = self.conn().execute(sql, [value]).map_err(db_err)?;
        if n > 0 {
            self.token_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n)
    }

    pub fn token_delete(&self, hash: &str) -> MiniResult<bool> {
        Ok(self.tokens_delete("DELETE FROM tokens WHERE hash = ?1", hash)? > 0)
    }

    pub fn tokens_delete_kind(&self, kind: TokenKind) -> MiniResult<usize> {
        self.tokens_delete("DELETE FROM tokens WHERE kind = ?1", kind.as_str())
    }

    pub fn tokens_delete_for_agent(&self, agent_id: &str) -> MiniResult<usize> {
        self.tokens_delete("DELETE FROM tokens WHERE agent_id = ?1", agent_id)
    }

    pub fn tokens_delete_for_app(&self, app_id: &str) -> MiniResult<usize> {
        self.tokens_delete("DELETE FROM tokens WHERE app_id = ?1", app_id)
    }

    pub fn tokens_delete_expired(&self) -> MiniResult<usize> {
        self.tokens_delete(
            "DELETE FROM tokens WHERE expires_at IS NOT NULL AND expires_at <= ?1",
            now_ms(),
        )
    }

    // ------------------------------------------------------------ external agents

    pub fn agent_insert(&self, a: &ExternalAgent) -> MiniResult<()> {
        self.conn()
            .execute(
                "INSERT INTO external_agents (id, name, kind, status, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![a.id, a.name, a.kind, a.status, a.created_at, a.last_seen_at],
            )
            .map_err(db_err)?;
        Ok(())
    }

    fn agent_row(r: &Row<'_>) -> rusqlite::Result<ExternalAgent> {
        Ok(ExternalAgent {
            id: r.get(0)?,
            name: r.get(1)?,
            kind: r.get(2)?,
            status: r.get(3)?,
            created_at: r.get(4)?,
            last_seen_at: r.get(5)?,
        })
    }

    pub fn agent_list(&self) -> MiniResult<Vec<ExternalAgent>> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached("SELECT id, name, kind, status, created_at, last_seen_at FROM external_agents ORDER BY created_at")
            .map_err(db_err)?;
        let rows = st.query_map([], Self::agent_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    pub fn agent_get(&self, id: &str) -> MiniResult<Option<ExternalAgent>> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached("SELECT id, name, kind, status, created_at, last_seen_at FROM external_agents WHERE id = ?1")
            .map_err(db_err)?;
        st.query_row([id], Self::agent_row)
            .optional()
            .map_err(db_err)
    }

    pub fn agent_set_status(&self, id: &str, status: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute(
                "UPDATE external_agents SET status = ?2 WHERE id = ?1",
                [id, status],
            )
            .map_err(db_err)?;
        if n > 0 {
            self.token_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }

    pub fn agent_touch(&self, id: &str) -> MiniResult<()> {
        let conn = self.conn();
        let mut st = conn
            .prepare_cached("UPDATE external_agents SET last_seen_at = ?2 WHERE id = ?1")
            .map_err(db_err)?;
        st.execute(params![id, now_ms()]).map_err(db_err)?;
        Ok(())
    }

    pub fn agent_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute("DELETE FROM external_agents WHERE id = ?1", [id])
            .map_err(db_err)?;
        if n > 0 {
            self.token_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(n > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::{new_id, Decision, RequestKind, Risk};
    use serde_json::json;

    fn sqlite_failure(code: std::os::raw::c_int) -> rusqlite::Error {
        rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(code), None)
    }

    #[test]
    fn disk_full_and_read_only_errors_use_plain_words() {
        let full = db_err(sqlite_failure(rusqlite::ffi::SQLITE_FULL));
        assert_eq!(full.code, ErrorCode::Internal);
        assert_eq!(
            full.message,
            "Mini could not save because the disk is full. Free some space and try again."
        );
        let read_only = db_err(sqlite_failure(rusqlite::ffi::SQLITE_READONLY));
        assert_eq!(read_only.code, ErrorCode::Internal);
        assert_eq!(
            read_only.message,
            "Mini could not save because its data folder is read-only."
        );
    }

    #[test]
    fn other_storage_errors_keep_the_storage_error_text() {
        let corrupt = db_err(sqlite_failure(rusqlite::ffi::SQLITE_CORRUPT));
        assert!(corrupt.message.starts_with("storage error"));
        let busy = db_err(sqlite_failure(rusqlite::ffi::SQLITE_BUSY));
        assert!(busy.message.starts_with("storage error"));
    }

    thread_local! {
        /// `PRAGMA secure_delete` on the writer as `migrate` began, on this thread.
        pub(super) static MIGRATE_SAW_SECURE_DELETE: std::cell::Cell<Option<i64>> = const { std::cell::Cell::new(None) };
    }

    #[test]
    fn secure_delete_is_on_before_migrations_run() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open_protected(&dir.path().join("mini.db")).unwrap();
        assert_eq!(MIGRATE_SAW_SECURE_DELETE.with(|c| c.get()), Some(1));
        let on: i64 = s
            .conn()
            .query_row("PRAGMA secure_delete", [], |r| r.get(0))
            .unwrap();
        assert_eq!(on, 1);
        // The unprotected open keeps its old behaviour.
        let plain = Store::open(&dir.path().join("plain.db")).unwrap();
        assert_eq!(MIGRATE_SAW_SECURE_DELETE.with(|c| c.get()), Some(0));
        let off: i64 = plain
            .conn()
            .query_row("PRAGMA secure_delete", [], |r| r.get(0))
            .unwrap();
        assert_eq!(off, 0);
    }

    #[test]
    fn query_plans_use_v6_indexes() {
        let (_d, s) = store();
        let cases = [
            ("SELECT id FROM history WHERE 1 = 1 ORDER BY visited_at DESC, id DESC LIMIT 5", "history_at_id"),
            ("SELECT id FROM history WHERE 1 = 1 AND (visited_at, id) < (?1, ?2) ORDER BY visited_at DESC, id DESC LIMIT 5", "history_at_id"),
            ("SELECT id, json FROM requests ORDER BY created_at DESC LIMIT 5", "requests_created"),
            ("SELECT id FROM activity WHERE 1 = 1 AND app_id = ?1 ORDER BY at DESC, id DESC LIMIT 5", "activity_app_at_id"),
            ("SELECT id FROM activity WHERE 1 = 1 AND actor_kind = ?1 AND (at < ?2 OR (at = ?2 AND id < ?3)) ORDER BY at DESC, id DESC LIMIT 5", "activity_actor_at_id"),
        ];
        let conn = s.conn();
        for (sql, index) in cases {
            let mut st = conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
            let n = st.parameter_count();
            let args: Vec<i64> = vec![0; n];
            let plan: Vec<String> = st
                .query_map(rusqlite::params_from_iter(args), |r| r.get::<_, String>(3))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            let plan = plan.join(" / ");
            assert!(plan.contains(index), "{sql}: {plan}");
            assert!(!plan.contains("TEMP B-TREE"), "{sql}: {plan}");
        }
    }

    #[test]
    fn task_expiry_queries_search_an_index() {
        let (_d, s) = store();
        let conn = s.conn();
        for sql in [
            "SELECT id, status, json FROM requests WHERE task = ?1 AND status IN ('pending', 'allowed')",
            "SELECT DISTINCT task FROM requests WHERE status IN ('allowed', 'pending') AND task IS NOT NULL",
        ] {
            let mut st = conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
            let args: Vec<i64> = vec![0; st.parameter_count()];
            let plan: Vec<String> = st
                .query_map(rusqlite::params_from_iter(args), |r| r.get::<_, String>(3))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            let plan = plan.join(" / ");
            println!("{sql}\n  -> {plan}");
            assert!(
                plan.contains("SEARCH requests USING INDEX")
                    || plan.contains("SEARCH requests USING COVERING INDEX")
                    || plan.contains("SCAN requests USING COVERING INDEX"),
                "{sql}: {plan}"
            );
        }
    }

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(&dir.path().join("mini.db")).unwrap();
        (dir, s)
    }

    fn manifest() -> Manifest {
        serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": "dev.test.notes", "name": "Notes", "version": "1.0.0",
            "publisher": {"id": "t", "name": "T"}
        }))
        .unwrap()
    }

    #[test]
    fn checkout_of_unopenable_reader_errors_within_bounded_time() {
        let dir = tempfile::tempdir().unwrap();
        let pool = ReaderPool {
            path: dir.path().join("missing.db"),
            inner: Mutex::new(PoolInner {
                conns: Vec::new(),
                opened: 0,
                open_failed: None,
            }),
            cv: Condvar::new(),
            max: 2,
        };
        let started = std::time::Instant::now();
        assert!(pool.checkout().is_err());
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
        assert_eq!(pool.inner.lock().unwrap().opened, 0);
    }

    #[test]
    fn checkout_after_a_failed_open_fails_without_retrying() {
        let dir = tempfile::tempdir().unwrap();
        let pool = ReaderPool {
            path: dir.path().join("missing.db"),
            inner: Mutex::new(PoolInner {
                conns: Vec::new(),
                opened: 0,
                open_failed: None,
            }),
            cv: Condvar::new(),
            max: 2,
        };
        assert!(pool.checkout().is_err());
        let started = std::time::Instant::now();
        assert!(pool.checkout().is_err());
        assert!(started.elapsed() < READER_OPEN_RETRY_DELAY);
    }

    #[test]
    fn migrations_are_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("mini.db");
        {
            let s = Store::open(&p).unwrap();
            assert_eq!(s.schema_version().unwrap(), MIGRATIONS.len() as i64);
            s.setting_set("agent.mode", &json!("full")).unwrap();
        }
        let s = Store::open(&p).unwrap();
        assert_eq!(s.setting_get("agent.mode").unwrap(), Some(json!("full")));
    }

    #[test]
    fn atomic_kv_independent_connections_and_restart() {
        use std::sync::{Arc, Barrier};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("atomic.db");
        Store::open(&path).unwrap();
        let barrier = Arc::new(Barrier::new(8));
        let workers: Vec<_> = (0..8)
            .map(|i| {
                let store = Store::open(&path).unwrap();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    (
                        i,
                        store
                            .kv_compare_exchange("app:agent:ws", "claim", None, Some(&json!(i)))
                            .unwrap(),
                    )
                })
            })
            .collect();
        let wins: Vec<_> = workers
            .into_iter()
            .map(|w| w.join().unwrap())
            .filter(|(_, won)| *won)
            .collect();
        assert_eq!(wins.len(), 1);
        let reopened = Store::open(&path).unwrap();
        let winner = json!(wins[0].0);
        assert_eq!(
            reopened.kv_get("app:agent:ws", "claim").unwrap(),
            Some(winner.clone())
        );
        assert!(!reopened
            .kv_compare_exchange("app:agent:ws", "claim", None, Some(&json!(99)))
            .unwrap());
        assert!(!reopened
            .kv_compare_exchange("app:agent:ws", "claim", Some(&json!(99)), None)
            .unwrap());
        assert!(reopened
            .kv_compare_exchange("app:agent:ws", "claim", Some(&winner), None)
            .unwrap());
        assert!(reopened
            .kv_compare_exchange("app:agent:ws", "claim", None, Some(&Value::Null))
            .unwrap());
        assert!(!reopened
            .kv_compare_exchange("app:agent:ws", "claim", None, None)
            .unwrap());
        assert!(reopened
            .kv_compare_exchange("app:agent:ws", "claim", Some(&Value::Null), None)
            .unwrap());
        assert!(reopened
            .kv_compare_exchange("app:agent:other", "claim", None, Some(&json!(1)))
            .unwrap());
    }

    #[test]
    fn atomic_kv_subprocess_worker() {
        let Ok(path) = std::env::var("MINI_ATOMIC_TEST_DB") else {
            return;
        };
        let owner = std::env::var("MINI_ATOMIC_TEST_OWNER").unwrap();
        let ready = format!("{path}.{owner}.ready");
        let store = Store::open(std::path::Path::new(&path)).unwrap();
        std::fs::write(&ready, "ready").unwrap();
        while !std::path::Path::new(&format!("{path}.start")).exists() {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        if store
            .kv_compare_exchange("app:agent:ws", "claim", None, Some(&json!(owner)))
            .unwrap()
        {
            println!("CLAIM_WON");
        }
    }

    #[test]
    fn atomic_kv_independent_processes() {
        use std::process::{Command, Stdio};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("atomic.db");
        Store::open(&path).unwrap();
        let p = path.to_str().unwrap();
        let mut children: Vec<_> = (0..4)
            .map(|i| {
                Command::new(std::env::current_exe().unwrap())
                    .args([
                        "--exact",
                        "tests::atomic_kv_subprocess_worker",
                        "--nocapture",
                    ])
                    .env("MINI_ATOMIC_TEST_DB", p)
                    .env("MINI_ATOMIC_TEST_OWNER", i.to_string())
                    .stdout(Stdio::piped())
                    .spawn()
                    .unwrap()
            })
            .collect();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        while !(0..4).all(|i| std::path::Path::new(&format!("{p}.{i}.ready")).exists()) {
            if std::time::Instant::now() >= deadline {
                for c in &mut children {
                    let _ = c.kill();
                    let _ = c.wait();
                }
                panic!("child processes did not become ready");
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        std::fs::write(format!("{p}.start"), "start").unwrap();
        let outputs: Vec<_> = children
            .into_iter()
            .map(|c| c.wait_with_output().unwrap())
            .collect();
        assert!(outputs.iter().all(|o| o.status.success()));
        assert_eq!(
            outputs
                .iter()
                .filter(|o| String::from_utf8_lossy(&o.stdout).contains("CLAIM_WON"))
                .count(),
            1
        );
        assert!(Store::open(&path)
            .unwrap()
            .kv_get("app:agent:ws", "claim")
            .unwrap()
            .is_some());
    }

    #[test]
    fn atomic_kv_write_failure_rolls_back() {
        let (_dir, store) = store();
        store
            .kv_set("app:agent:ws", "claim", &json!("owner"))
            .unwrap();
        store.conn().execute_batch("CREATE TRIGGER fail_claim BEFORE UPDATE ON kv BEGIN SELECT RAISE(ABORT, 'injected'); END;").unwrap();
        assert!(store
            .kv_compare_exchange(
                "app:agent:ws",
                "claim",
                Some(&json!("owner")),
                Some(&json!("new"))
            )
            .is_err());
        assert_eq!(
            store.kv_get("app:agent:ws", "claim").unwrap(),
            Some(json!("owner"))
        );
    }

    #[test]
    fn prepared_kv_write_rolls_back_after_key_rotation_or_lock() {
        let (dir, s) = store();
        let os = mini_seal::osstore::MemoryKeyStore::new();
        let created = mini_seal::Keyring::create(
            &dir.path().join("keys"),
            &mini_seal::CreateOptions::new(&protect::STORES),
            &os,
        )
        .unwrap();
        let mut keys = created.unlocked;
        s.protection().install(&keys).unwrap();
        let ns = "app:test:workspace";
        let commit_staged = |epoch, stored: String| {
            let mut conn = s.conn();
            let tx = conn.transaction().unwrap();
            tx.execute(
                "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, 'note:k', ?2, 0)",
                params![ns, stored],
            )
            .unwrap();
            s.kv_commit(tx, epoch).unwrap_err()
        };

        let epoch = s.kv_write_epoch(ns);
        let stored = s.kv_seal(ns, "note:k", "true").unwrap();
        keys.rotate_data_key("kv").unwrap();
        s.protection().install(&keys).unwrap();
        assert_eq!(commit_staged(epoch, stored).detail.unwrap()["reason"], "protection_changed");
        assert_eq!(s.kv_get(ns, "note:k").unwrap(), None);

        let epoch = s.kv_write_epoch(ns);
        let stored = s.kv_seal(ns, "note:k", "true").unwrap();
        s.protection().lock();
        assert_eq!(commit_staged(epoch, stored).detail.unwrap()["reason"], "sealed_locked");
        s.protection().install(&keys).unwrap();
        assert_eq!(s.kv_get(ns, "note:k").unwrap(), None);
        s.kv_set(ns, "note:k", &json!(true)).unwrap();
        assert_eq!(s.kv_get(ns, "note:k").unwrap(), Some(json!(true)));
    }

    /// Request and history writers seal first and write later: a key rotation or a lock landing in between
    /// (injected deterministically right after the first seal) is refused with the usual retry signal, nothing
    /// is written, and the retry lands under the new key.
    #[test]
    fn request_and_history_writes_refuse_a_key_change_after_sealing() {
        use std::{cell::RefCell, rc::Rc};
        let (dir, s) = store();
        let os = mini_seal::osstore::MemoryKeyStore::new();
        let created = mini_seal::Keyring::create(
            &dir.path().join("keys"),
            &mini_seal::CreateOptions::new(&protect::STORES),
            &os,
        )
        .unwrap();
        let keys = Rc::new(RefCell::new(created.unlocked));
        s.protection().install(&keys.borrow()).unwrap();
        let rotate_after_seal = |store: &'static str| {
            let keys = keys.clone();
            protect::AFTER_SEAL.with(|h| {
                *h.borrow_mut() = Some(Box::new(move |p: &protect::Protection| {
                    let mut keys = keys.borrow_mut();
                    keys.rotate_data_key(store).unwrap();
                    p.install(&keys).unwrap();
                }))
            });
        };
        let lock_after_seal = || {
            protect::AFTER_SEAL
                .with(|h| *h.borrow_mut() = Some(Box::new(|p: &protect::Protection| p.lock())));
        };
        let reason = |e: MiniError| e.detail.unwrap()["reason"].as_str().unwrap().to_string();
        let request = |status| ApprovalRequest {
            id: new_id("req"),
            kind: RequestKind::Action,
            actor: Actor::User,
            app_id: Some("dev.test.notes".into()),
            action: Some("notes.create.v1".into()),
            capability: None,
            summary: "Create a note".into(),
            detail: json!({}),
            risk: Risk::Low,
            status,
            decision: None,
            limits: Value::Null,
            task: None,
            created_at: now_ms(),
            expires_at: now_ms() + 60_000,
            decided_by: None,
            decided_at: None,
            routed_to: "user".into(),
            answer: None,
            via: None,
        };
        let visit = |title: &str| HistoryEntry {
            id: new_id("hv"),
            url: "https://example.com/a".into(),
            title: title.into(),
            visited_at: now_ms(),
            actor: HistoryActor {
                kind: "user".into(),
                run: None,
                app: None,
                profile: None,
            },
            workspace: None,
        };
        let titles = || -> Vec<(String, String)> {
            let q = HistoryQuery {
                q: None,
                actor_kind: None,
                run: None,
                profile: None,
                since: None,
                before: None,
                limit: 10,
            };
            s.history_query(&q)
                .unwrap()
                .into_iter()
                .map(|e| (e.id, e.title))
                .collect()
        };

        // request_insert_bound
        let mut r = request(RequestStatus::Pending);
        rotate_after_seal("requests");
        assert_eq!(
            reason(s.request_insert(&r).unwrap_err()),
            "protection_changed"
        );
        assert!(s.request_get(&r.id).unwrap().is_none());
        s.request_insert(&r).unwrap();
        assert_eq!(
            s.request_get(&r.id).unwrap().unwrap().status,
            RequestStatus::Pending
        );

        // request_write through request_finish: refused, then exactly one winner of Pending -> Allowed.
        r.status = RequestStatus::Allowed;
        rotate_after_seal("requests");
        assert_eq!(
            reason(s.request_finish(&r).unwrap_err()),
            "protection_changed"
        );
        assert_eq!(
            s.request_get(&r.id).unwrap().unwrap().status,
            RequestStatus::Pending
        );
        assert!(s.request_finish(&r).unwrap());
        assert_eq!(
            s.request_get(&r.id).unwrap().unwrap().status,
            RequestStatus::Allowed
        );
        let mut late = r.clone();
        late.status = RequestStatus::Denied;
        assert!(!s.request_finish(&late).unwrap());
        assert_eq!(
            s.request_get(&r.id).unwrap().unwrap().status,
            RequestStatus::Allowed
        );

        // request_import
        let imported = request(RequestStatus::Denied);
        rotate_after_seal("requests");
        assert_eq!(
            reason(s.request_import(&imported).unwrap_err()),
            "protection_changed"
        );
        assert!(s.request_get(&imported.id).unwrap().is_none());
        assert!(s.request_import(&imported).unwrap());
        assert!(!s.request_import(&imported).unwrap());
        assert_eq!(
            s.request_get(&imported.id).unwrap().unwrap().status,
            RequestStatus::Denied
        );

        // history_insert: the rotation lands between the url and title seals (the straddle).
        let v = visit("first");
        rotate_after_seal("history");
        assert_eq!(
            reason(s.history_insert(&v).unwrap_err()),
            "protection_changed"
        );
        assert!(titles().is_empty());
        s.history_insert(&v).unwrap();
        assert_eq!(titles(), vec![(v.id.clone(), "first".to_string())]);

        // history_update_title
        rotate_after_seal("history");
        assert_eq!(
            reason(s.history_update_title(&v.id, "second").unwrap_err()),
            "protection_changed"
        );
        assert_eq!(titles(), vec![(v.id.clone(), "first".to_string())]);
        assert!(s.history_update_title(&v.id, "second").unwrap());
        assert_eq!(titles(), vec![(v.id.clone(), "second".to_string())]);

        // history_import
        let w = visit("imported");
        rotate_after_seal("history");
        assert_eq!(
            reason(s.history_import(&w).unwrap_err()),
            "protection_changed"
        );
        assert_eq!(titles().len(), 1);
        assert!(s.history_import(&w).unwrap());
        assert_eq!(titles().len(), 2);

        // A lock between seal and write: the locked refusal, nothing written.
        let locked = request(RequestStatus::Pending);
        lock_after_seal();
        assert_eq!(
            reason(s.request_insert(&locked).unwrap_err()),
            "sealed_locked"
        );
        s.protection().install(&keys.borrow()).unwrap();
        assert!(s.request_get(&locked.id).unwrap().is_none());
        let mut deny = r.clone();
        deny.status = RequestStatus::Expired;
        lock_after_seal();
        assert_eq!(
            reason(s.request_update(&deny).unwrap_err()),
            "sealed_locked"
        );
        s.protection().install(&keys.borrow()).unwrap();
        assert_eq!(
            s.request_get(&r.id).unwrap().unwrap().status,
            RequestStatus::Allowed
        );
        lock_after_seal();
        assert_eq!(
            reason(s.history_update_title(&v.id, "third").unwrap_err()),
            "sealed_locked"
        );
        s.protection().install(&keys.borrow()).unwrap();
        assert_eq!(
            titles().iter().find(|(id, _)| *id == v.id).unwrap().1,
            "second"
        );

        // Already locked: refused at the seal, before any write is attempted.
        s.protection().lock();
        assert_eq!(
            reason(s.history_insert(&visit("x")).unwrap_err()),
            "sealed_locked"
        );
        assert_eq!(
            reason(
                s.request_import(&request(RequestStatus::Denied))
                    .unwrap_err()
            ),
            "sealed_locked"
        );
        s.protection().install(&keys.borrow()).unwrap();
        assert_eq!(titles().len(), 2);
        protect::AFTER_SEAL.with(|h| assert!(h.borrow().is_none()));
    }

    #[test]
    fn settings_and_kv() {
        let (_d, s) = store();
        s.setting_set("a", &json!(1)).unwrap();
        s.setting_set("a", &json!(2)).unwrap();
        assert_eq!(s.settings_all().unwrap()["a"], 2);
        s.kv_set("app:x:user", "notes", &json!([1, 2])).unwrap();
        s.kv_set("app:x:user", "notes2", &json!({})).unwrap();
        s.kv_set("app:y:user", "notes", &json!(true)).unwrap();
        assert_eq!(
            s.kv_get("app:x:user", "notes").unwrap(),
            Some(json!([1, 2]))
        );
        assert_eq!(
            s.kv_list("app:x:user", "notes").unwrap(),
            vec!["notes", "notes2"]
        );
        assert_eq!(s.kv_usage("app:x:").unwrap().0, 2);
        let each = s.kv_usage_each("app:x:").unwrap();
        assert_eq!(each.iter().map(|(_, items, _)| items).sum::<i64>(), 2);
        assert!(each.iter().all(|(namespace, _, bytes)| namespace.starts_with("app:x:") && *bytes > 0));
        assert!(s.kv_delete("app:x:user", "notes").unwrap());
        assert_eq!(s.kv_get("app:x:user", "notes").unwrap(), None);
        assert_eq!(s.kv_delete_namespace_prefix("app:x:").unwrap(), 1);
        assert_eq!(s.kv_get("app:y:user", "notes").unwrap(), Some(json!(true)));
    }

    #[test]
    fn workspaces_and_context() {
        let (_d, s) = store();
        let ws = LocalWorkspace {
            id: "local:ws_1".into(),
            name: "Personal".into(),
            folder: None,
            created_at: 1,
        };
        s.workspace_insert(&ws).unwrap();
        assert!(s
            .workspace_update("local:ws_1", Some("Home"), Some(Some("/tmp")))
            .unwrap());
        let got = s.workspace_get("local:ws_1").unwrap().unwrap();
        assert_eq!(got.name, "Home");
        assert_eq!(got.folder.as_deref(), Some("/tmp"));
        assert!(s.workspace_update("local:ws_1", None, Some(None)).unwrap());
        assert_eq!(s.workspace_get("local:ws_1").unwrap().unwrap().folder, None);
        assert_eq!(s.active_get().unwrap(), None);
        let ctx = Context {
            workspace: "local:ws_1".into(),
            ..Default::default()
        };
        s.active_set(&ctx).unwrap();
        assert_eq!(s.active_get().unwrap(), Some(ctx));
        assert!(s.workspace_delete("local:ws_1").unwrap());
        assert!(s.workspace_list().unwrap().is_empty());
    }

    #[test]
    fn one_damaged_app_record_does_not_take_the_other_apps_with_it() {
        let (_d, s) = store();
        let scope = Scope { kind: ScopeKind::User, id: None };
        for id in ["dev.test.good", "dev.test.bad"] {
            s.app_upsert(&InstalledApp {
                id: id.into(),
                version: "1.0.0".into(),
                manifest: manifest().into(),
                scope: scope.clone(),
                enabled: true,
                required: false,
                source: "file".into(),
                sha256: "abc".into(),
                installed_at: 5,
                dir: PathBuf::from("/x"),
            })
            .unwrap();
        }
        s.conn().execute("UPDATE apps SET manifest_json = '{\"id\":7}' WHERE id = 'dev.test.bad'", []).unwrap();
        s.invalidate_app_cache();
        let ids: Vec<_> = s.app_list().unwrap().into_iter().map(|a| a.id).collect();
        assert_eq!(ids, ["dev.test.good"]);
        assert_eq!(s.app_get("dev.test.bad", &scope).unwrap().map(|a| a.id), None);
        assert_eq!(s.apps_unreadable().unwrap(), ["dev.test.bad"], "still known to be there");
    }

    #[test]
    fn a_damaged_value_is_counted_and_the_rest_is_still_backed_up() {
        let (_d, s) = store();
        for key in ["a", "b", "c"] {
            s.kv_set("app:dev.test.notes:local:ws_1", key, &serde_json::json!(key)).unwrap();
        }
        s.conn().execute("UPDATE kv SET value = '\"cut o' WHERE key = 'b'", []).unwrap();
        let mut kept = Vec::new();
        let unreadable = s.kv_dump_each(|_, key, _, _| { kept.push(key.to_string()); Ok(()) }).unwrap();
        assert_eq!((kept, unreadable), (vec!["a".to_string(), "c".to_string()], 1));
    }

    #[test]
    fn apps_by_scope() {
        let (_d, s) = store();
        let mut app = InstalledApp {
            id: "dev.test.notes".into(),
            version: "1.0.0".into(),
            manifest: manifest().into(),
            scope: Scope {
                kind: ScopeKind::User,
                id: None,
            },
            enabled: true,
            required: false,
            source: "file".into(),
            sha256: "abc".into(),
            installed_at: 5,
            dir: PathBuf::from("/x"),
        };
        s.app_upsert(&app).unwrap();
        app.scope = Scope {
            kind: ScopeKind::Workspace,
            id: Some("local:ws_1".into()),
        };
        s.app_upsert(&app).unwrap();
        assert_eq!(s.app_list().unwrap().len(), 2);
        assert_eq!(s.apps_by_id("dev.test.notes").unwrap().len(), 2);
        assert!(s
            .app_set_enabled("dev.test.notes", &app.scope, false)
            .unwrap());
        // The list is kept between two writes, and read again after one.
        let list = s.app_list().unwrap();
        assert_eq!(list.iter().filter(|a| a.enabled).count(), 1);
        assert!(Arc::ptr_eq(&list[0].manifest, &s.app_list().unwrap()[0].manifest));
        assert!(
            !s.app_get("dev.test.notes", &app.scope)
                .unwrap()
                .unwrap()
                .enabled
        );
        assert_eq!(
            s.app_get("dev.test.notes", &app.scope)
                .unwrap()
                .unwrap()
                .manifest,
            manifest().into()
        );
        assert!(s.app_delete("dev.test.notes", &app.scope).unwrap());
        assert_eq!(s.app_list().unwrap().len(), 1);
    }

    #[test]
    fn app_rollback_is_atomic_and_previous_packages_can_be_shared() {
        let (_dir, s) = store();
        let previous = InstalledApp {
            id: "dev.test.notes".into(),
            version: "1.0.0".into(),
            manifest: manifest().into(),
            scope: Scope {
                kind: ScopeKind::User,
                id: None,
            },
            enabled: true,
            required: false,
            source: "file".into(),
            sha256: "old".into(),
            installed_at: 1,
            dir: "/old".into(),
        };
        let failed = InstalledApp {
            sha256: "new".into(),
            installed_at: 2,
            dir: "/new".into(),
            ..previous.clone()
        };
        let namespace = "core:update-probation";
        let rec = json!({"previous": previous, "candidateGrants": []});
        s.app_install(&failed, &[], Some((namespace, "one", &rec)))
            .unwrap();
        s.kv_set(namespace, "two", &rec).unwrap();
        assert!(s.app_dir_referenced(&previous.dir, namespace).unwrap());
        assert!(s
            .kv_compare_exchange(namespace, "two", Some(&rec), None)
            .unwrap());
        assert!(s.app_dir_referenced(&previous.dir, namespace).unwrap());

        let grant = Grant {
            id: new_id("gr"),
            app_id: previous.id.clone(),
            capability: "host.fs".into(),
            constraints: json!({}),
            scope: previous.scope.clone(),
            decision: RuleDecision::Allow,
            granted_by: "user".into(),
            created_at: 1,
            expires_at: None,
        };
        let mut outside_scope = grant.clone();
        outside_scope.scope = Scope {
            kind: ScopeKind::Workspace,
            id: Some("local:ws_other".into()),
        };
        s.grant_insert(&outside_scope).unwrap();
        assert!(s
            .app_restore_previous(&failed, &previous, &[grant], (namespace, "one", &rec))
            .is_err());
        assert_eq!(
            s.app_get(&failed.id, &failed.scope)
                .unwrap()
                .unwrap()
                .sha256,
            "new"
        );
        assert_eq!(s.kv_get(namespace, "one").unwrap(), Some(rec.clone()));
        assert!(s
            .app_restore_previous(&failed, &previous, &[], (namespace, "one", &rec))
            .unwrap()
            .is_some());
        assert_eq!(
            s.app_get(&failed.id, &failed.scope)
                .unwrap()
                .unwrap()
                .sha256,
            "old"
        );
        assert!(s.app_dir_referenced(&previous.dir, namespace).unwrap());
        assert!(s.kv_get(namespace, "one").unwrap().is_none());
    }

    #[test]
    fn rollback_compare_and_swap_consumes_probation_and_invalidates_caches() {
        let (_dir, s) = store();
        let previous = InstalledApp { id: "dev.test.notes".into(), version: "1".into(), manifest: manifest().into(), scope: Scope { kind: ScopeKind::User, id: None }, enabled: true, required: false, source: "file".into(), sha256: "old".into(), installed_at: 1, dir: "/old".into() };
        let failed = InstalledApp { version: "2".into(), sha256: "new".into(), installed_at: 2, ..previous.clone() };
        let record = json!({"previous": previous});
        s.app_install(&failed, &[], Some(("core:update-probation", "key", &record))).unwrap();
        let (apps, grants) = (s.app_revision(), s.grants_revision());
        let wrong = json!({});
        assert!(!s.app_rollback_if_unchanged(&failed, &previous, &[], &[], Some(("core:update-probation", "key", &wrong))).unwrap());
        assert_eq!(s.kv_get("core:update-probation", "key").unwrap(), Some(record.clone()));
        assert!(s.app_rollback_if_unchanged(&failed, &previous, &[], &[], Some(("core:update-probation", "key", &record))).unwrap());
        assert!(s.kv_get("core:update-probation", "key").unwrap().is_none());
        assert_eq!(s.app_get(&failed.id, &failed.scope).unwrap().unwrap().sha256, "old");
        assert!(s.app_revision() > apps && s.grants_revision() > grants);
    }

    #[test]
    fn app_rollback_preserves_edits_made_during_probation() {
        let (_dir, s) = store();
        let previous = InstalledApp {
            id: "dev.test.notes".into(),
            version: "1.0.0".into(),
            manifest: manifest().into(),
            scope: Scope {
                kind: ScopeKind::User,
                id: None,
            },
            enabled: true,
            required: false,
            source: "file".into(),
            sha256: "old".into(),
            installed_at: 1,
            dir: "/old".into(),
        };
        let failed = InstalledApp {
            sha256: "new".into(),
            installed_at: 2,
            dir: "/new".into(),
            ..previous.clone()
        };
        let grant = |id: &str, cap: &str| Grant {
            id: id.into(),
            app_id: previous.id.clone(),
            capability: cap.into(),
            constraints: json!({}),
            scope: previous.scope.clone(),
            decision: RuleDecision::Allow,
            granted_by: "user".into(),
            created_at: 1,
            expires_at: None,
        };
        let old = [grant("old-fs", "host.fs"), grant("old-net", "net.fetch")];
        let candidate = [
            grant("new-fs", "host.fs"),
            grant("new-net", "net.fetch"),
            grant("new-net-2", "net.fetch"),
            grant("new-pty", "host.pty"),
        ];
        let ids = candidate
            .iter()
            .map(|g| (&g.id, &g.capability))
            .collect::<Vec<_>>();
        let record = json!({"candidateGrants": ids});
        let key = ("core:update-probation", "fixture", &record);
        s.app_install(&previous, &old, None).unwrap();
        s.app_install(&failed, &candidate, Some(key)).unwrap();
        assert!(s.grant_delete("new-fs").unwrap());
        assert!(s.app_set_enabled(&failed.id, &failed.scope, false).unwrap());

        let restored = s
            .app_restore_previous(&failed, &previous, &old, key)
            .unwrap()
            .unwrap();
        assert_eq!(restored.sha256, "old");
        assert!(!restored.enabled);
        let grants = s.grant_list(Some(&failed.id)).unwrap();
        assert_eq!(
            grants.iter().map(|g| g.id.as_str()).collect::<Vec<_>>(),
            ["old-net"]
        );
    }

    #[test]
    fn grants_rules() {
        let (_d, s) = store();
        let g = Grant {
            id: new_id("gr"),
            app_id: "a.b.c".into(),
            capability: "host.fs".into(),
            constraints: json!({"roots": ["/tmp"]}),
            scope: Scope {
                kind: ScopeKind::User,
                id: None,
            },
            decision: RuleDecision::Allow,
            granted_by: "user".into(),
            created_at: now_ms(),
            expires_at: None,
        };
        s.grant_insert(&g).unwrap();
        let mut expired = g.clone();
        expired.id = new_id("gr");
        expired.expires_at = Some(1);
        s.grant_insert(&expired).unwrap();
        assert_eq!(s.grants_for("a.b.c", "host.fs").unwrap().len(), 1);
        assert_eq!(s.grant_list(Some("a.b.c")).unwrap().len(), 2);
        assert_eq!(s.grants_delete_for_app("a.b.c", None).unwrap(), 2);

        let mut r = Rule {
            id: new_id("rule"),
            actor_kind: "agent".into(),
            action_pattern: "terminal.*".into(),
            r#where: "*".into(),
            decision: RuleDecision::Ask,
            scope: None,
            source: "local".into(),
            created_at: 1,
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        };
        s.rule_insert(&r).unwrap();
        r.decision = RuleDecision::Deny;
        assert!(s.rule_update(&r).unwrap());
        assert_eq!(
            s.rule_get(&r.id).unwrap().unwrap().decision,
            RuleDecision::Deny
        );
        assert_eq!(s.rule_list().unwrap().len(), 1);
        // the end, where it came from and its kind round-trip, and an update keeps them
        r.expires_at = Some(42);
        r.created_from = Some(mini_contract::RuleOrigin { request_id: Some("req_1".into()), via: Some("island".into()) });
        r.kind = Some(mini_contract::ActionKind::Edit);
        assert!(s.rule_update(&r).unwrap());
        let back = s.rule_get(&r.id).unwrap().unwrap();
        assert_eq!((back.expires_at, back.created_from.clone(), back.kind), (r.expires_at, r.created_from.clone(), r.kind));
        assert_eq!(serde_json::to_value(&back).unwrap()["createdFrom"], json!({"requestId": "req_1", "via": "island"}));
        // a ledger-made line's risk and constraints round-trip too
        r.risk = Some(mini_contract::Risk::High);
        r.constraints = Some(mini_contract::RuleConstraints { amount_max: Some(mini_contract::AmountMax { value: 50.0, currency: "GBP".into() }), agent: None });
        assert!(s.rule_update(&r).unwrap());
        let v = serde_json::to_value(s.rule_get(&r.id).unwrap().unwrap()).unwrap();
        assert_eq!((v["risk"].clone(), v["constraints"].clone()), (json!("high"), json!({"amountMax": {"value": 50.0, "currency": "GBP"}})));
        (r.risk, r.constraints) = (None, None);
        assert!(s.rule_delete(&r.id).unwrap());
        // an old rule (no end, no meta) serialises without the new fields
        let mut old = r.clone();
        old.id = new_id("rule");
        (old.expires_at, old.created_from, old.kind) = (None, None, None);
        s.rule_insert(&old).unwrap();
        let v = serde_json::to_value(s.rule_get(&old.id).unwrap().unwrap()).unwrap();
        assert!(v.get("expiresAt").is_none() && v.get("createdFrom").is_none() && v.get("kind").is_none(), "{v}");
    }

    #[test]
    fn leash_history_changes_a_rule_and_its_row_together_and_keeps_order() {
        let (_d, s) = store();
        let mut r = Rule {
            id: new_id("rule"),
            actor_kind: "agent".into(),
            action_pattern: "notes.edit.v1".into(),
            r#where: "*".into(),
            decision: RuleDecision::Ask,
            scope: None,
            source: "local".into(),
            created_at: 1,
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        };
        s.rule_insert(&r).unwrap();
        let line = format!("rule:{}", r.id);
        let row = |at: i64, event: &str, detail: Value| LeashRow { line_id: line.clone(), at, event: event.into(), run_id: Some("run_1".into()), because: None, detail };
        s.leash_append(&[row(10, "used", Value::Null), row(10, "used", json!({ "flaggedRun": true })), row(5, "used", Value::Null)]).unwrap();
        let h = s.leash_history(&line).unwrap();
        assert_eq!(h.iter().map(|x| x.at).collect::<Vec<_>>(), vec![5, 10, 10], "oldest first, then in the order written");
        assert_eq!(h[2].detail["flaggedRun"], true);
        assert_eq!(h[0].run_id.as_deref(), Some("run_1"));
        // a widened line with no end is refused, and nothing is written
        r.decision = RuleDecision::Allow;
        let rev = s.rules_revision();
        let err = s.leash_apply(Some(&r), &[row(20, "widened", json!({ "level": 3 }))]).unwrap_err();
        assert_eq!(err.detail.unwrap()["reason"], "leash_needs_end");
        assert_eq!(s.rule_get(&r.id).unwrap().unwrap().decision, RuleDecision::Ask);
        assert_eq!(s.leash_history(&line).unwrap().len(), 3);
        // with an end, the rule and the row change together
        r.expires_at = Some(1_000);
        assert!(s.leash_apply(Some(&r), &[LeashRow { because: Some("You widened this.".into()), ..row(20, "widened", json!({ "level": 3, "endsAt": 1_000 })) }]).unwrap());
        assert!(s.rules_revision() > rev);
        assert_eq!(s.rule_get(&r.id).unwrap().unwrap().decision, RuleDecision::Allow);
        assert_eq!(s.leash_history(&line).unwrap().last().unwrap().because.as_deref(), Some("You widened this."));
        // a rule that is gone: nothing changes and no row is added
        let mut gone = r.clone();
        gone.id = "rule_gone".into();
        assert!(!s.leash_apply(Some(&gone), &[LeashRow { line_id: "rule:rule_gone".into(), ..row(30, "shortened", Value::Null) }]).unwrap());
        assert!(s.leash_history("rule:rule_gone").unwrap().is_empty());
        // at most LEASH_HISTORY_MAX_PER_LINE rows per line are kept, the newest
        let many: Vec<LeashRow> = (0..LEASH_HISTORY_MAX_PER_LINE + 5).map(|i| row(100 + i, "used", Value::Null)).collect();
        s.leash_append(&many).unwrap();
        let h = s.leash_history(&line).unwrap();
        assert_eq!(h.len() as i64, LEASH_HISTORY_MAX_PER_LINE);
        assert_eq!(h.last().unwrap().at, 100 + LEASH_HISTORY_MAX_PER_LINE + 4);
    }

    #[test]
    fn activity_for_task_reads_one_runs_rows_of_one_kind() {
        let (_d, s) = store();
        for (i, (task, kind)) in [("run_1", "action.invoke"), ("run_1", "request.created"), ("run_2", "action.invoke"), ("run_1", "action.invoke")].iter().enumerate() {
            s.activity_insert(&ActivityEvent {
                id: format!("act_{i}"),
                at: i as i64,
                actor: mini_contract::Actor::User,
                app_id: None,
                kind: (*kind).into(),
                action: Some("notes.edit.v1".into()),
                summary: "x".into(),
                result: "ok".into(),
                detail: json!({ "approvedBy": format!("rule:r{i}") }),
                task: Some((*task).into()),
                context: None,
            })
            .unwrap();
        }
        let rows = s.activity_for_task("run_1", "action.invoke", 10).unwrap();
        assert_eq!(rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), vec!["act_3", "act_0"]);
        assert_eq!(rows[0].detail["approvedBy"], "rule:r3");
    }

    #[test]
    fn v7_moves_rule_expiries_out_of_kv_into_the_rules_table() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("mini.db");
        {
            // a profile at v6, with three rules and their kv expiries (one not a number)
            let conn = Connection::open(&p).unwrap();
            for sql in &MIGRATIONS[..6] {
                conn.execute_batch(sql).unwrap();
            }
            conn.pragma_update(None, "user_version", 6).unwrap();
            for id in ["r_live", "r_bad", "r_forever"] {
                conn.execute(
                    "INSERT INTO rules (id, actor_kind, action_pattern, where_, decision, scope_json, source, created_at) VALUES (?1, 'agent', 'notes.*', '*', 'allow', NULL, 'local', 1)",
                    [id],
                )
                .unwrap();
            }
            let kv = |k: &str, v: &str| conn.execute("INSERT INTO kv (namespace, key, value, updated_at) VALUES ('core:rule-expiry', ?1, ?2, 0)", [k, v]).unwrap();
            kv("r_live", "1900000000000");
            kv("r_bad", "\"soon\"");
            kv("r_gone", "5");
        }
        let s = Store::open(&p).unwrap();
        assert_eq!(s.schema_version().unwrap(), MIGRATIONS.len() as i64);
        let get = |id: &str| s.rule_get(id).unwrap().unwrap().expires_at;
        assert_eq!(get("r_live"), Some(1_900_000_000_000));
        assert_eq!(get("r_bad"), Some(0), "an expiry that is not a number counts as passed, as before");
        assert_eq!(get("r_forever"), None);
        assert!(s.kv_get_prefix("core:rule-expiry", "").unwrap().is_empty(), "the kv rows are gone");
    }

    #[test]
    fn a_bound_place_covers_only_itself_and_what_is_inside_it() {
        let site = |v| CallPlace { kind: "site", value: v };
        let path = |v| CallPlace { kind: "path", value: v };
        let to = |v| CallPlace { kind: "recipient", value: v };
        assert!(place_covers("site", "northwind.example", site("NorthWind.example")));
        assert!(!place_covers("site", "northwind.example", site("other.example")));
        assert!(!place_covers("site", "northwind.example", site("www.northwind.example")));
        assert!(!place_covers("site", "northwind.example", path("northwind.example")), "kinds must match");
        assert!(place_covers("path", "/a/b", path("/a/b")));
        assert!(place_covers("path", "/a/b", path("/a/b/c.txt")));
        assert!(place_covers("path", "/a/b/", path("/a/b/c")));
        assert!(!place_covers("path", "/a/b", path("/a/bc")));
        assert!(!place_covers("path", "/a/b", path("/a")));
        assert!(!place_covers("path", "/a/b", path("/a/b/../../etc/passwd")));
        assert!(place_covers("recipient", "ada@acme.test", to("ada@acme.test")));
        assert!(!place_covers("recipient", "ada@acme.test", to("bob@acme.test")));
        assert!(!place_covers("recipient", "", to("")));
        let run = |v| CallPlace { kind: "command", value: v };
        assert!(place_covers("command", "npm test in /w", run("npm test in /w")));
        for other in ["npm test in /w/a", "npm test -- --fix in /w", "NPM test in /w", "npm", "rm -rf . in /w"] {
            assert!(!place_covers("command", "npm test in /w", run(other)), "{other}");
        }
        assert!(!place_covers("path", "/w", run("/w")), "a yes for a folder never covers a command in it");
    }

    #[test]
    fn task_yeses_end_at_eight_hours_when_struck_and_at_their_place() {
        let (_d, s) = store();
        let actor = Actor::External { agent_id: "ag".into(), name: "Agent".into() };
        let now = now_ms();
        let mk = |decision, detail: Value, decided_at: i64, limits: Value| {
            let r = ApprovalRequest {
                id: new_id("req"),
                kind: RequestKind::Action,
                actor: actor.clone(),
                app_id: None,
                action: Some("mail.send.v1".into()),
                capability: None,
                summary: "x".into(),
                detail,
                risk: mini_contract::Risk::Medium,
                status: RequestStatus::Allowed,
                decision: Some(decision),
                limits,
                task: Some("run_1".into()),
                created_at: decided_at,
                expires_at: decided_at + 60_000,
                decided_by: Some("user".into()),
                decided_at: Some(decided_at),
                routed_to: "user".into(),
                answer: None,
                via: None,
            };
            s.request_insert(&r).unwrap();
            r
        };
        let take = |place: Option<CallPlace<'_>>| s.request_take_allowance_bound(&actor, "mail.send.v1", Some("run_1"), None, place, None).unwrap().map(|r| r.id);
        let ada = CallPlace { kind: "recipient", value: "ada@acme.test" };
        let bob = CallPlace { kind: "recipient", value: "bob@acme.test" };
        let bound = json!({ "bind": { "kind": "recipient", "value": "ada@acme.test" } });
        // past the 8 hour cap it covers nothing, even with a longer limit of its own
        let old = mk(mini_contract::Decision::AllowTaskWhere, bound.clone(), now - mini_contract::TASK_YES_MAX_MS - 1, json!({ "expiresInMs": 86_400_000 }));
        assert_eq!(take(Some(ada)), None);
        assert_eq!(task_yes_end(&old), Some(old.decided_at.unwrap() + mini_contract::TASK_YES_MAX_MS));
        // a fresh one covers its recipient only
        let fresh = mk(mini_contract::Decision::AllowTaskWhere, bound.clone(), now, json!({}));
        assert_eq!(take(Some(ada)), Some(fresh.id.clone()));
        assert_eq!(take(Some(bob)), None);
        assert_eq!(take(None), None);
        // struck, it covers nothing
        let mut struck = fresh.clone();
        struck.detail["revokedAt"] = json!(now);
        assert!(s.request_update(&struck).unwrap());
        assert_eq!(take(Some(ada)), None);
        // its own shorter limit ends it sooner
        let short = mk(mini_contract::Decision::AllowTask, json!({}), now - 2_000, json!({ "expiresInMs": 1_000 }));
        assert_eq!(take(None), None);
        assert_eq!(task_yes_end(&short), Some(now - 1_000));
        // the ledger's listing sees task yeses only
        let ids: Vec<String> = s.request_task_yeses(now - 10 * mini_contract::TASK_YES_MAX_MS, 100).unwrap().into_iter().map(|r| r.id).collect();
        assert_eq!(ids.len(), 3, "{ids:?}");
    }

    #[test]
    fn requests_and_allowances() {
        let (_d, s) = store();
        let actor = Actor::Agent {
            run_id: "run_1".into(),
            app_id: "dev.mini.agent".into(),
        };
        let mut r = ApprovalRequest {
            id: new_id("req"),
            kind: RequestKind::Action,
            actor: actor.clone(),
            app_id: Some("dev.test.notes".into()),
            action: Some("notes.create.v1".into()),
            capability: None,
            summary: "Create a note".into(),
            detail: json!({}),
            risk: Risk::Low,
            status: RequestStatus::Pending,
            decision: None,
            limits: Value::Null,
            task: Some("run_1".into()),
            created_at: now_ms(),
            expires_at: now_ms() + 60_000,
            decided_by: None,
            decided_at: None,
            routed_to: "user".into(),
            answer: None,
            via: None,
        };
        s.request_insert(&r).unwrap();
        assert_eq!(
            s.request_list(Some(RequestStatus::Pending), 10)
                .unwrap()
                .len(),
            1
        );
        assert!(s
            .request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None)
            .unwrap()
            .is_none());
        let mut stale = r.clone();
        r.status = RequestStatus::Allowed;
        r.decision = Some(Decision::AllowOnce);
        r.decided_at = Some(now_ms());
        assert!(s.request_finish(&r).unwrap());
        assert!(!s.request_update(&stale).unwrap());
        stale.status = RequestStatus::Expired;
        assert!(!s.request_finish(&stale).unwrap());
        assert!(s
            .request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None)
            .unwrap()
            .is_some());
        // consumed
        assert!(s
            .request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None)
            .unwrap()
            .is_none());
        r.id = new_id("req");
        r.decision = Some(Decision::AllowTask);
        s.request_insert(&r).unwrap();
        assert!(s
            .request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None)
            .unwrap()
            .is_some());
        assert!(s
            .request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None)
            .unwrap()
            .is_some());
        assert!(s
            .request_take_allowance(&actor, "notes.create.v1", Some("run_2"), None)
            .unwrap()
            .is_none());

        let mut p = r.clone();
        p.id = new_id("req");
        p.status = RequestStatus::Pending;
        p.expires_at = 1;
        s.request_insert(&p).unwrap();
        let mut late = p.clone();
        late.status = RequestStatus::Allowed;
        assert!(!s.request_finish(&late).unwrap());
        assert_eq!(s.requests_expire(now_ms()).unwrap(), vec![p.id.clone()]);
        assert_eq!(
            s.request_get(&p.id).unwrap().unwrap().status,
            RequestStatus::Expired
        );
    }

    #[test]
    fn allow_once_is_bound_to_its_input_and_used_once() {
        let (_d, s) = store();
        let s = std::sync::Arc::new(s);
        let actor = Actor::External {
            agent_id: "ag_1".into(),
            name: "X".into(),
        };
        let context = Context {
            workspace: "local:ws_original".into(),
            ..Default::default()
        };
        let r = ApprovalRequest {
            id: new_id("req"),
            kind: RequestKind::Action,
            actor: actor.clone(),
            app_id: Some("dev.test.notes".into()),
            action: Some("notes.purge.v1".into()),
            capability: None,
            summary: "Purge".into(),
            detail: json!({ "context": context, "sideEffect": "local" }),
            risk: Risk::High,
            status: RequestStatus::Allowed,
            decision: Some(Decision::AllowOnce),
            limits: Value::Null,
            task: None,
            created_at: now_ms(),
            expires_at: now_ms() + 60_000,
            decided_by: Some("user".into()),
            decided_at: Some(now_ms()),
            routed_to: "user".into(),
            answer: None,
            via: None,
        };
        s.request_insert_bound(&r, Some("hash-seen")).unwrap();
        assert_eq!(
            s.request_input_hash(&r.id).unwrap().as_deref(),
            Some("hash-seen")
        );
        // Another input (or none) does not match the approval.
        assert!(s
            .request_take_allowance(&actor, "notes.purge.v1", None, Some("hash-other"))
            .unwrap()
            .is_none());
        assert!(s
            .request_take_allowance(&actor, "notes.purge.v1", None, None)
            .unwrap()
            .is_none());
        let other = Context {
            workspace: "local:ws_other".into(),
            ..Default::default()
        };
        for (context, app_id, routed_to, side_effect) in [
            (&other, "dev.test.notes", "user", "local"),
            (&context, "dev.test.other", "user", "local"),
            (&context, "dev.test.notes", "org:org_1", "local"),
            // An update made the action reach outside since the yes.
            (&context, "dev.test.notes", "user", "external"),
        ] {
            let scope = ActionApprovalScope {
                context,
                app_id,
                routed_to,
                side_effect,
            };
            assert!(s
                .request_take_allowance_at(
                    &actor,
                    "notes.purge.v1",
                    None,
                    Some("hash-seen"),
                    None,
                    Some(scope)
                )
                .unwrap()
                .is_none());
        }
        // Many concurrent callers with the right input: exactly one wins.
        let wins: usize = (0..8)
            .map(|_| {
                let s = s.clone();
                let a = actor.clone();
                let context = context.clone();
                std::thread::spawn(move || {
                    let scope = ActionApprovalScope {
                        context: &context,
                        app_id: "dev.test.notes",
                        routed_to: "user",
                        side_effect: "local",
                    };
                    s.request_take_allowance_at(
                        &a,
                        "notes.purge.v1",
                        None,
                        Some("hash-seen"),
                        None,
                        Some(scope),
                    )
                    .unwrap()
                    .is_some() as usize
                })
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|h| h.join().unwrap())
            .sum();
        assert_eq!(wins, 1);
        // The waiting invocation's consume is compare-and-set too.
        assert!(!s.request_consume(&r.id).unwrap());
        let mut r2 = r.clone();
        r2.id = new_id("req");
        s.request_insert_bound(&r2, Some("h")).unwrap();
        assert!(s.request_consume(&r2.id).unwrap());
        assert!(!s.request_consume(&r2.id).unwrap());
        assert!(s
            .request_take_allowance(&actor, "notes.purge.v1", None, Some("h"))
            .unwrap()
            .is_none());
    }

    #[test]
    fn a_pending_request_can_be_rebound_to_a_new_input_and_only_while_it_waits() {
        let (_d, s) = store();
        let actor = Actor::External {
            agent_id: "ag_1".into(),
            name: "X".into(),
        };
        let mut r = ApprovalRequest {
            id: new_id("req"),
            kind: RequestKind::Action,
            actor: actor.clone(),
            app_id: Some("dev.test.notes".into()),
            action: Some("notes.purge.v1".into()),
            capability: None,
            summary: "Purge".into(),
            detail: json!({ "input": { "to": "a@old.example" } }),
            risk: Risk::High,
            status: RequestStatus::Pending,
            decision: None,
            limits: Value::Null,
            task: None,
            created_at: now_ms(),
            expires_at: now_ms() + 60_000,
            decided_by: None,
            decided_at: None,
            routed_to: "user".into(),
            answer: None,
            via: None,
        };
        s.request_insert_bound(&r, Some("hash-old")).unwrap();
        r.detail = json!({ "input": { "to": "b@new.example" } });
        assert!(s.request_update_bound(&r, "hash-new").unwrap());
        assert_eq!(s.request_input_hash(&r.id).unwrap().as_deref(), Some("hash-new"));
        assert_eq!(s.request_get(&r.id).unwrap().unwrap().detail["input"]["to"], "b@new.example");
        // Allowed once, it covers the new input only.
        let mut allowed = r.clone();
        allowed.status = RequestStatus::Allowed;
        allowed.decision = Some(Decision::AllowOnce);
        allowed.decided_by = Some("user".into());
        allowed.decided_at = Some(now_ms());
        assert!(s.request_finish(&allowed).unwrap());
        assert!(s.request_take_allowance(&actor, "notes.purge.v1", None, Some("hash-old")).unwrap().is_none());
        // Decided: it can no longer be rebound (nor as a pending copy).
        assert!(!s.request_update_bound(&allowed, "hash-other").unwrap());
        assert!(!s.request_update_bound(&r, "hash-other").unwrap());
        assert_eq!(s.request_input_hash(&r.id).unwrap().as_deref(), Some("hash-new"));
        assert!(s.request_take_allowance(&actor, "notes.purge.v1", None, Some("hash-new")).unwrap().is_some());
    }

    #[test]
    fn activity_and_tokens_and_agents() {
        let (_d, s) = store();
        for i in 0..5 {
            s.activity_insert(&ActivityEvent {
                id: new_id("act"),
                at: 1_000 + i,
                actor: if i % 2 == 0 {
                    Actor::User
                } else {
                    Actor::External {
                        agent_id: "ag".into(),
                        name: "X".into(),
                    }
                },
                app_id: Some("dev.test.notes".into()),
                kind: "action.invoke".into(),
                action: Some("notes.create.v1".into()),
                summary: format!("Created note {i}"),
                result: "ok".into(),
                detail: json!({}),
                task: None,
                context: None,
            })
            .unwrap();
        }
        let all = s
            .activity_query(&ActivityQuery {
                limit: 10,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(all.len(), 5);
        assert!(all[0].at > all[1].at);
        let ext = s
            .activity_query(&ActivityQuery {
                actor_kind: Some("external".into()),
                limit: 10,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(ext.len(), 2);
        let several = |kinds: &str| {
            s.activity_query(&ActivityQuery { actor_kind: Some(kinds.into()), ..Default::default() }).unwrap().len()
        };
        assert_eq!((several("external,user"), several("agent,external"), several("agent")), (5, 2, 0));
        let told = |result: Option<&str>, kind: Option<&str>| {
            s.activity_query(&ActivityQuery { result: result.map(Into::into), kind: kind.map(Into::into), ..Default::default() }).unwrap().len()
        };
        assert_eq!((told(Some("ok"), None), told(Some("denied"), None), told(None, Some("action.invoke")), told(None, Some("request.decided"))), (5, 0, 5, 0));
        let q = s
            .activity_query(&ActivityQuery {
                q: Some("note 3".into()),
                limit: 10,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(q.len(), 1);
        let (actions, _allowed, _denied, runs) = s.activity_totals(0).unwrap();
        assert_eq!((actions, runs), (5, 0));
        let days = s.activity_day_counts(0).unwrap();
        assert_eq!(days.iter().map(|d| d.2).sum::<i64>(), 5);

        let t = TokenRow {
            hash: "h1".into(),
            kind: TokenKind::App,
            app_id: Some("a.b.c".into()),
            agent_id: None,
            meta: json!({}),
            created_at: 1,
            expires_at: None,
        };
        s.token_insert(&t).unwrap();
        assert_eq!(s.token_lookup("h1").unwrap(), Some(t));
        s.token_insert(&TokenRow {
            hash: "h2".into(),
            kind: TokenKind::Shell,
            app_id: None,
            agent_id: None,
            meta: json!({}),
            created_at: 1,
            expires_at: Some(2),
        })
        .unwrap();
        assert_eq!(s.token_lookup("h2").unwrap(), None);

        let a = ExternalAgent {
            id: "ag_1".into(),
            name: "Claude Code".into(),
            kind: "mcp".into(),
            status: "pending".into(),
            created_at: 1,
            last_seen_at: None,
        };
        s.agent_insert(&a).unwrap();
        s.agent_set_status("ag_1", "active").unwrap();
        s.agent_touch("ag_1").unwrap();
        let got = s.agent_get("ag_1").unwrap().unwrap();
        assert_eq!(got.status, "active");
        assert!(got.last_seen_at.is_some());
        assert_eq!(s.agent_list().unwrap().len(), 1);
    }

    #[test]
    fn accounts_and_layouts() {
        let (_d, s) = store();
        let a = AccountRow {
            id: "acct_1".into(),
            portal_url: "http://p".into(),
            user: json!({"id": "u1", "email": "a@b", "name": "A"}),
            me: json!({"orgs": []}),
            status: "online".into(),
            token_item: Some("vi_1".into()),
            created_at: 1,
            updated_at: 1,
        };
        s.account_upsert(&a).unwrap();
        s.account_set_status("acct_1", "offline").unwrap();
        assert_eq!(s.account_get("acct_1").unwrap().unwrap().status, "offline");
        s.account_set_me("acct_1", &json!({"orgs": [{"id": "o"}]}))
            .unwrap();
        let got = s.account_list().unwrap();
        assert_eq!(got[0].me["orgs"][0]["id"], "o");
        assert_eq!(got[0].status, "online");

        // The host's own personal account is in the full listing only.
        s.account_upsert(&AccountRow {
            id: PERSONAL_ACCOUNT_ID.into(),
            portal_url: "http://127.0.0.1:7421".into(),
            ..a.clone()
        })
        .unwrap();
        assert_eq!(
            s.account_list().unwrap().iter().map(|a| a.id.as_str()).collect::<Vec<_>>(),
            ["acct_1"]
        );
        assert_eq!(s.account_list_with_personal().unwrap().len(), 2);
        assert!(s.account_get(PERSONAL_ACCOUNT_ID).unwrap().is_some());
        assert!(s.account_delete(PERSONAL_ACCOUNT_ID).unwrap());

        let previous = Context {
            account: Some(a.id.clone()),
            workspace: "acct_1/ws_old".into(),
            ..Default::default()
        };
        let selected = Context {
            workspace: "local:chosen".into(),
            ..Default::default()
        };
        let fallback = Context {
            workspace: "local:default".into(),
            ..Default::default()
        };
        s.active_set(&selected).unwrap();
        let revision = s.active_revision();
        assert!(!s
            .account_set_me_with_active(&a.id, &a.me, Some((&previous, &fallback)))
            .unwrap());
        assert_eq!(s.active_get().unwrap(), Some(selected));
        assert_eq!(s.active_revision(), revision);
        assert_eq!(s.account_get(&a.id).unwrap().unwrap().me, a.me);
        assert!(s.account_delete("acct_1").unwrap());

        s.layout_set("local:ws_1", &json!({"mode": "2"})).unwrap();
        assert_eq!(s.layout_get("local:ws_1").unwrap().unwrap()["mode"], "2");
    }

    #[test]
    fn layout_compare_exchange_rolls_back_failed_writes_and_preserves_unreadable_rows() {
        let (_d, s) = store();
        let workspace = "local:destination";
        s.workspace_insert(&LocalWorkspace {
            id: workspace.into(),
            name: "Destination".into(),
            folder: None,
            created_at: 1,
        })
        .unwrap();
        let original = json!({"mode": "1", "panes": []});
        let next = json!({"mode": "2", "panes": []});
        s.layout_set(workspace, &original).unwrap();
        s.conn().execute_batch("CREATE TRIGGER fail_layout AFTER UPDATE ON layouts BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END;").unwrap();
        assert!(s
            .layout_compare_exchange(workspace, Some(&original), &next)
            .is_err());
        assert_eq!(s.layout_get(workspace).unwrap(), Some(original));

        s.conn()
            .execute_batch("DROP TRIGGER fail_layout; UPDATE layouts SET json = '{';")
            .unwrap();
        assert!(s.layout_get(workspace).is_err());
        assert!(s.layout_compare_exchange(workspace, None, &next).is_err());
        let stored: String = s
            .conn()
            .query_row(
                "SELECT json FROM layouts WHERE workspace = ?1",
                [workspace],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored, "{");
    }

    #[test]
    fn wal_shm_probe_coherence_across_external_writes_checkpoint_vacuum_and_write_lock() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("mini.db");
        let s = Store::open(&db).unwrap();
        let ns = "app:dev.mini.notes:local:home";
        s.kv_set(ns, "k1", &json!({"v": 1})).unwrap();
        s.kv_set(ns, "k2", &json!({"v": 2})).unwrap();
        // Prime cache + verify WAL -shm header
        assert_eq!(s.kv_get(ns, "k1").unwrap(), Some(json!({"v": 1})));
        assert_eq!(s.kv_get(ns, "k2").unwrap(), Some(json!({"v": 2})));
        // Non-blocking probes must hit immediately on warm file-backed DB.
        assert_eq!(
            s.try_kv_get_cached(ns, "k1").and_then(|o| o.map(|a| (*a).clone())),
            Some(json!({"v": 1}))
        );
        let many = s.try_kv_get_many_cached(ns, &["k1", "k2"]).unwrap();
        assert_eq!(many.get("k1"), Some(&json!({"v": 1})));
        assert_eq!(many.get("k2"), Some(&json!({"v": 2})));
        // Non-blocking probe still hits while writer holds `self.conn` before commit.
        {
            let _writer_guard = s.conn();
            assert_eq!(
                s.try_kv_get_cached(ns, "k1").and_then(|o| o.map(|a| (*a).clone())),
                Some(json!({"v": 1}))
            );
        }
        // External connection commits a write: cache must invalidate immediately without stale reads!
        let ext = Connection::open(&db).unwrap();
        ext.execute(
            "UPDATE kv SET value = ?1 WHERE namespace = ?2 AND key = ?3",
            params![r#"{"v":99}"#, ns, "k1"],
        )
        .unwrap();
        assert!(s.try_kv_get_cached(ns, "k1").is_none());
        assert_eq!(s.kv_get(ns, "k1").unwrap(), Some(json!({"v": 99})));
        assert_eq!(
            s.try_kv_get_cached(ns, "k1").and_then(|o| o.map(|a| (*a).clone())),
            Some(json!({"v": 99}))
        );
        // External write interleaved right before our own unrelated write must still invalidate `k1`.
        ext.execute(
            "UPDATE kv SET value = ?1 WHERE namespace = ?2 AND key = ?3",
            params![r#"{"v":100}"#, ns, "k1"],
        )
        .unwrap();
        s.kv_set(ns, "k2", &json!({"v": 3})).unwrap();
        assert_eq!(s.kv_get(ns, "k1").unwrap(), Some(json!({"v": 100})));
        assert_eq!(s.kv_get(ns, "k2").unwrap(), Some(json!({"v": 3})));
        drop(ext);
        // Checkpoint and VACUUM must keep subsequent cached reads and external writes coherent.
        s.checkpoint().unwrap();
        assert_eq!(s.kv_get(ns, "k1").unwrap(), Some(json!({"v": 100})));
        s.vacuum().unwrap();
        assert_eq!(s.kv_get(ns, "k1").unwrap(), Some(json!({"v": 100})));
        assert_eq!(
            s.try_kv_get_cached(ns, "k1").and_then(|o| o.map(|a| (*a).clone())),
            Some(json!({"v": 100}))
        );
    }

    #[test]
    #[ignore]
    fn bench_store_kv_and_path() {
        use std::hint::black_box;
        use std::time::Instant;

        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(&dir.path().join("mini.db")).unwrap();
        let val = json!({ "id": "k_0", "title": "Bench item", "tags": ["a", "b"], "n": 42 });
        let keys: Vec<String> = (0..50).map(|i| format!("k_{i:03}")).collect();
        let key_refs: Vec<&str> = keys.iter().map(String::as_str).collect();
        for k in &keys {
            s.kv_set("app:dev.mini.notes:local:home", k, &val).unwrap();
        }
        // Prime cache
        let _ = s.kv_get_arc("app:dev.mini.notes:local:home", "k_000").unwrap();
        let _ = s.kv_get_many("app:dev.mini.notes:local:home", &keys).unwrap();

        let bench = |name: &str, iters: u64, mut f: Box<dyn FnMut()>| {
            for _ in 0..iters.min(200) {
                f();
            }
            let t0 = Instant::now();
            for _ in 0..iters {
                f();
            }
            let ns = t0.elapsed().as_nanos() as f64 / iters as f64;
            println!("BENCH {name:<36} {ns:>10.1} ns/op ({iters} iters)");
        };

        bench("store::kv_get_arc_hot_file", 200_000, Box::new(|| {
            black_box(s.kv_get_arc("app:dev.mini.notes:local:home", "k_000").unwrap());
        }));
        bench("store::try_kv_get_cached_hot_file", 200_000, Box::new(|| {
            black_box(s.try_kv_get_cached("app:dev.mini.notes:local:home", "k_000"));
        }));
        bench("store::kv_get_hot_file", 100_000, Box::new(|| {
            black_box(s.kv_get("app:dev.mini.notes:local:home", "k_000").unwrap());
        }));
        bench("store::kv_get_many_50_hot_file", 10_000, Box::new(|| {
            black_box(s.kv_get_many("app:dev.mini.notes:local:home", &keys).unwrap());
        }));
        bench("store::try_kv_get_many_50_cached", 10_000, Box::new(|| {
            black_box(s.try_kv_get_many_cached("app:dev.mini.notes:local:home", &key_refs));
        }));
        // Simulate active writer holding `self.conn` while a reader calls `kv_get_arc`:
        // With lock-free WAL -shm probe, this stays in the ~50 ns cache fast path!
        {
            let _writer_guard = s.conn();
            bench("store::kv_get_arc_under_write_lock", 100_000, Box::new(|| {
                black_box(s.kv_get_arc("app:dev.mini.notes:local:home", "k_000").unwrap());
            }));
        }
        bench("store::path_within_hit", 500_000, Box::new(|| {
            black_box(path_within(
                black_box("/home/user/workspace/project"),
                black_box("/home/user/workspace/project/src/deep/file.rs"),
            ));
        }));
        bench("store::path_within_miss", 500_000, Box::new(|| {
            black_box(path_within(
                black_box("/home/user/workspace/project"),
                black_box("/home/user/workspace/project_other/src/file.rs"),
            ));
        }));
    }

    #[test]
    fn local_writes_keep_shm_fresh_and_count_unsealed_caches_clean_epoch() {
        let (dir, s) = store();
        let db_path = dir.path().join("mini.db");
        // Prime SHM freshness with an initial read.
        s.kv_set("core:app-settings", "app.a", &json!({"x": 1})).unwrap();
        assert_eq!(s.kv_get("core:app-settings", "app.a").unwrap(), Some(json!({"x": 1})));
        assert!(s.kv_cache_fresh_nonblocking(), "initial read should arm SHM freshness");

        // Local writes must keep SHM freshness stamped (no self-invalidation on every setting/lab/workspace write).
        let org_rev0 = s.kv_org_policy_revision();
        s.setting_set("labs.tape", &json!(true)).unwrap();
        assert!(s.kv_cache_fresh_nonblocking(), "setting_set must not self-invalidate SHM");
        s.settings_apply_many(&[("labs.paper", Some(&json!(true))), ("labs.tape", None)]).unwrap();
        assert!(s.kv_cache_fresh_nonblocking(), "settings_apply_many must not self-invalidate SHM");
        s.kv_set("core:app-settings", "app.a", &json!({"x": 2})).unwrap();
        assert!(s.kv_cache_fresh_nonblocking(), "kv_set must not self-invalidate SHM");
        assert_eq!(s.kv_get("core:app-settings", "app.a").unwrap(), Some(json!({"x": 2})));
        assert!(s.kv_compare_exchange("core:app-settings", "app.a", Some(&json!({"x": 2})), Some(&json!({"x": 3}))).unwrap());
        assert!(s.kv_cache_fresh_nonblocking(), "kv_compare_exchange must not self-invalidate SHM");
        assert_eq!(s.kv_get("core:app-settings", "app.a").unwrap(), Some(json!({"x": 3})));
        assert!(s.kv_delete("core:app-settings", "app.a").unwrap());
        assert!(s.kv_cache_fresh_nonblocking(), "kv_delete must not self-invalidate SHM");
        assert_eq!(s.kv_get("core:app-settings", "app.a").unwrap(), None);
        s.kv_set("core:suggestions", "local:default", &json!([])).unwrap();
        assert_eq!(s.kv_org_policy_revision(), org_rev0, "unrelated core:* writes must not bump kv_org_policy_revision");

        // Org-policy / gateway namespaces MUST bump kv_org_policy_revision.
        s.kv_set("core:org-cache", "acct", &json!({"ok": true})).unwrap();
        assert!(s.kv_org_policy_revision() > org_rev0);
        let org_rev1 = s.kv_org_policy_revision();
        s.kv_set("core:portal_gateway", "acct", &json!({"url": "https://x"})).unwrap();
        assert!(s.kv_org_policy_revision() > org_rev1);

        // An external SQLite connection commit MUST still break SHM freshness and refresh kv_cache.
        s.kv_set("core:app-settings", "ext", &json!("before")).unwrap();
        assert_eq!(s.kv_get("core:app-settings", "ext").unwrap(), Some(json!("before")));
        assert!(s.kv_cache_fresh_nonblocking());
        let ext = Connection::open(&db_path).unwrap();
        ext.execute(
            "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, 1) ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value",
            params!["core:app-settings", "ext", "\"after\""],
        ).unwrap();
        assert!(!s.kv_cache_fresh_nonblocking(), "external commit must break SHM freshness");
        assert_eq!(s.kv_get("core:app-settings", "ext").unwrap(), Some(json!("after")));

        // count_unsealed clean-epoch fast path when all 4 sealed stores are ready (fresh store with zero legacy plaintext).
        let (dir2, s2) = store();
        let key_dir = dir2.path().join("keys");
        let os = mini_seal::osstore::KeyFileStore::new(dir2.path().join("kf"));
        let created = mini_seal::keyring::Keyring::create(
            &key_dir,
            &mini_seal::keyring::CreateOptions::new(&protect::STORES),
            &os,
        )
        .unwrap();
        s2.protection().install(&created.unlocked).unwrap();
        assert!(s2.protection().all_stores_ready());
        // Local sealed writes keep count_unsealed == 0 and SHM freshness armed.
        s2.kv_set("app:dev.test:local", "sealed_k", &json!({"ok": true})).unwrap();
        let counts = s2.count_unsealed().unwrap();
        assert_eq!(counts.iter().map(|(_, n)| *n).sum::<i64>(), 0);
        assert_ne!(s2.all_sealed_clean_epoch.load(Ordering::Acquire), 0);
        // Immediate repeat call stays on clean-epoch fast path without clearing epoch.
        let counts_cached = s2.count_unsealed().unwrap();
        assert_eq!(counts_cached.iter().map(|(_, n)| *n).sum::<i64>(), 0);
        assert_ne!(s2.all_sealed_clean_epoch.load(Ordering::Acquire), 0);
        // External unsealed row inserted directly into SQLite breaks SHM freshness and clears clean epoch.
        let ext2 = Connection::open(dir2.path().join("mini.db")).unwrap();
        ext2.execute(
            "INSERT INTO kv (namespace, key, value, updated_at) VALUES ('app:dev.test:local', 'plain', '{\"a\":1}', 1)",
            [],
        ).unwrap();
        let counts2 = s2.count_unsealed().unwrap();
        assert_eq!(counts2.iter().map(|(_, n)| *n).sum::<i64>(), 1);
        assert_eq!(s2.all_sealed_clean_epoch.load(Ordering::Acquire), 0);
    }
}
