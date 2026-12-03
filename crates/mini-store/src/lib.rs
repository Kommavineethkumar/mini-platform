//! Local SQLite store for the Mini host. Owner: host-core agent. See docs/HOST_API.md.
//!
//! One connection behind a mutex (WAL mode). Migrations are versioned with `PRAGMA user_version`.
//! Every repository method returns `MiniResult` so callers can surface typed errors.

pub use mini_contract;

pub mod protect;
mod restore;
mod app_update;
pub use app_update::PROBATION_NS;
mod sealed;
pub use protect::Protection;
pub use sealed::{HistoryActor, HistoryEntry, HistoryQuery, SealColumn, SealSource};

use mini_contract::{
    now_ms, Actor, ActivityEvent, ApprovalRequest, Context, ErrorCode, Grant, InstalledApp, Manifest, MiniError,
    MiniResult, RequestStatus, Rule, RuleDecision, Scope, ScopeKind,
};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

fn db_err(e: rusqlite::Error) -> MiniError {
    MiniError::new(ErrorCode::Internal, format!("storage error: {e}"))
}
fn json_err(e: serde_json::Error) -> MiniError {
    MiniError::new(ErrorCode::Internal, format!("stored data is corrupt: {e}"))
}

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
];

// ---------------------------------------------------------------- row types

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalWorkspace {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    pub created_at: i64,
}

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

#[derive(Debug, Clone, Default)]
pub struct ActivityQuery {
    pub actor_kind: Option<String>,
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
    Ok(Scope { kind: parse_scope_kind(kind)?, id: if id.is_empty() { None } else { Some(id) } })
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
    mini_seal::aad::Aad::new("kv", "kv", "value").key(namespace).key(key)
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

// ---------------------------------------------------------------- store

pub struct Store {
    conn: Mutex<Connection>,
    path: Option<PathBuf>,
    protection: Protection,
    /// Bumped after every token deletion; see [`Store::token_revision`].
    token_revision: AtomicU64,
}

impl Store {
    /// Open (or create) the database at `path` and apply migrations.
    pub fn open(path: &Path) -> MiniResult<Store> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| MiniError::internal(format!("cannot create {parent:?}: {e}")))?;
        }
        let conn = Connection::open(path).map_err(db_err)?;
        conn.pragma_update(None, "journal_mode", "WAL").map_err(db_err)?;
        conn.pragma_update(None, "synchronous", "NORMAL").map_err(db_err)?;
        conn.pragma_update(None, "foreign_keys", "ON").map_err(db_err)?;
        conn.busy_timeout(std::time::Duration::from_secs(5)).map_err(db_err)?;
        let store = Store { conn: Mutex::new(conn), path: Some(path.to_path_buf()), protection: Protection::off(), token_revision: AtomicU64::new(0) };
        store.migrate()?;
        Ok(store)
    }

    /// Open for the host: sealed columns are locked until a keyring is installed with
    /// `protection().install(..)`; nothing personal is ever written as plaintext in between.
    pub fn open_protected(path: &Path) -> MiniResult<Store> {
        let store = Store::open(path)?;
        store.protection.set_locked("starting");
        store.conn().pragma_update(None, "secure_delete", "ON").map_err(db_err)?;
        Ok(store)
    }

    pub fn protection(&self) -> &Protection {
        &self.protection
    }

    pub fn open_in_memory() -> MiniResult<Store> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        let store = Store { conn: Mutex::new(conn), path: None, protection: Protection::off(), token_revision: AtomicU64::new(0) };
        store.migrate()?;
        Ok(store)
    }

    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn migrate(&self) -> MiniResult<()> {
        let mut conn = self.conn();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(db_err)?;
        if version > MIGRATIONS.len() as i64 {
            // One-way gate: a build that does not know this schema (and its sealed values) must not touch it.
            return Err(MiniError::new(ErrorCode::Conflict, "This profile was written by a newer version of Mini. Update Mini to open it.")
                .with_detail(serde_json::json!({ "reason": "profile_too_new", "found": version })));
        }
        for (i, sql) in MIGRATIONS.iter().enumerate() {
            let v = i as i64 + 1;
            if v <= version {
                continue;
            }
            let tx = conn.transaction().map_err(db_err)?;
            tx.execute_batch(sql).map_err(db_err)?;
            tx.pragma_update(None, "user_version", v).map_err(db_err)?;
            tx.commit().map_err(db_err)?;
        }
        Ok(())
    }

    pub fn schema_version(&self) -> MiniResult<i64> {
        self.conn().query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(db_err)
    }

    // ------------------------------------------------------------ settings

    pub fn setting_get(&self, key: &str) -> MiniResult<Option<Value>> {
        let s: Option<String> = self
            .conn()
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
            .optional()
            .map_err(db_err)?;
        s.map(|s| from_json(&s)).transpose()
    }

    pub fn setting_set(&self, key: &str, value: &Value) -> MiniResult<()> {
        self.conn()
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, to_json(value)?],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn setting_delete(&self, key: &str) -> MiniResult<()> {
        self.conn().execute("DELETE FROM settings WHERE key = ?1", [key]).map_err(db_err)?;
        Ok(())
    }

    pub fn settings_all(&self) -> MiniResult<serde_json::Map<String, Value>> {
        let conn = self.conn();
        let mut st = conn.prepare("SELECT key, value FROM settings ORDER BY key").map_err(db_err)?;
        let rows = st
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(db_err)?;
        let mut out = serde_json::Map::new();
        for row in rows {
            let (k, v) = row.map_err(db_err)?;
            out.insert(k, from_json(&v)?);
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
        Ok(())
    }

    pub fn workspace_list(&self) -> MiniResult<Vec<LocalWorkspace>> {
        let conn = self.conn();
        let mut st = conn
            .prepare("SELECT id, name, folder, created_at FROM local_workspaces ORDER BY created_at, id")
            .map_err(db_err)?;
        let rows = st
            .query_map([], |r| Ok(LocalWorkspace { id: r.get(0)?, name: r.get(1)?, folder: r.get(2)?, created_at: r.get(3)? }))
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    pub fn workspace_get(&self, id: &str) -> MiniResult<Option<LocalWorkspace>> {
        self.conn()
            .query_row("SELECT id, name, folder, created_at FROM local_workspaces WHERE id = ?1", [id], |r| {
                Ok(LocalWorkspace { id: r.get(0)?, name: r.get(1)?, folder: r.get(2)?, created_at: r.get(3)? })
            })
            .optional()
            .map_err(db_err)
    }

    /// `folder: Some(None)` clears the folder.
    pub fn workspace_update(&self, id: &str, name: Option<&str>, folder: Option<Option<&str>>) -> MiniResult<bool> {
        let conn = self.conn();
        let mut changed = 0;
        if let Some(n) = name {
            changed += conn.execute("UPDATE local_workspaces SET name = ?2 WHERE id = ?1", params![id, n]).map_err(db_err)?;
        }
        if let Some(f) = folder {
            changed += conn.execute("UPDATE local_workspaces SET folder = ?2 WHERE id = ?1", params![id, f]).map_err(db_err)?;
        }
        if name.is_none() && folder.is_none() {
            let n: i64 = conn
                .query_row("SELECT COUNT(*) FROM local_workspaces WHERE id = ?1", [id], |r| r.get(0))
                .map_err(db_err)?;
            return Ok(n > 0);
        }
        Ok(changed > 0)
    }

    pub fn workspace_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self.conn().execute("DELETE FROM local_workspaces WHERE id = ?1", [id]).map_err(db_err)?;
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

    const ACCOUNT_COLS: &'static str = "id, portal_url, user_json, me_json, status, token_item, created_at, updated_at";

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
        Ok(())
    }

    pub fn account_list(&self) -> MiniResult<Vec<AccountRow>> {
        let conn = self.conn();
        let mut st = conn
            .prepare(&format!("SELECT {} FROM accounts ORDER BY created_at, id", Self::ACCOUNT_COLS))
            .map_err(db_err)?;
        let rows = st.query_map([], Self::account_from_row).map_err(db_err)?;
        let raw = rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        raw.into_iter().map(Self::finish_account).collect()
    }

    pub fn account_get(&self, id: &str) -> MiniResult<Option<AccountRow>> {
        let raw = self
            .conn()
            .query_row(&format!("SELECT {} FROM accounts WHERE id = ?1", Self::ACCOUNT_COLS), [id], Self::account_from_row)
            .optional()
            .map_err(db_err)?;
        raw.map(Self::finish_account).transpose()
    }

    pub fn account_set_status(&self, id: &str, status: &str) -> MiniResult<()> {
        self.conn()
            .execute("UPDATE accounts SET status = ?2, updated_at = ?3 WHERE id = ?1", params![id, status, now_ms()])
            .map_err(db_err)?;
        Ok(())
    }

    pub fn account_set_me(&self, id: &str, me: &Value) -> MiniResult<()> {
        self.conn()
            .execute(
                "UPDATE accounts SET me_json = ?2, status = 'online', updated_at = ?3 WHERE id = ?1",
                params![id, to_json(me)?, now_ms()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn account_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self.conn().execute("DELETE FROM accounts WHERE id = ?1", [id]).map_err(db_err)?;
        Ok(n > 0)
    }

    // ------------------------------------------------------------ active context

    pub fn active_get(&self) -> MiniResult<Option<Context>> {
        let s: Option<String> = self
            .conn()
            .query_row("SELECT json FROM active_context WHERE id = 1", [], |r| r.get(0))
            .optional()
            .map_err(db_err)?;
        s.map(|s| from_json(&s)).transpose()
    }

    pub fn active_set(&self, ctx: &Context) -> MiniResult<()> {
        self.conn()
            .execute(
                "INSERT INTO active_context (id, json) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET json = excluded.json",
                [to_json(ctx)?],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // ------------------------------------------------------------ apps

    const APP_COLS: &'static str =
        "id, scope_kind, scope_id, version, manifest_json, enabled, required, source, sha256, dir, installed_at";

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
            manifest,
            scope: scope_from(&sk, sid)?,
            enabled: enabled == "1",
            required: required == "1",
            source,
            sha256: sha256.into(),
            installed_at: at.parse().unwrap_or(0),
            dir: PathBuf::from(dir),
        })
    }

    pub fn app_upsert(&self, app: &InstalledApp) -> MiniResult<()> {
        Self::app_upsert_in(&self.conn(), app)
    }

    fn app_upsert_in(conn: &Connection, app: &InstalledApp) -> MiniResult<()> {
        conn
            .execute(
                "INSERT INTO apps (id, scope_kind, scope_id, version, manifest_json, enabled, required, source, sha256, dir, installed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                 ON CONFLICT(id, scope_kind, scope_id) DO UPDATE SET version = excluded.version,
                   manifest_json = excluded.manifest_json, enabled = excluded.enabled, required = excluded.required,
                   source = excluded.source, sha256 = excluded.sha256, dir = excluded.dir, installed_at = excluded.installed_at",
                params![
                    app.id,
                    scope_kind_str(app.scope.kind),
                    app.scope.id.clone().unwrap_or_default(),
                    app.version,
                    to_json(&app.manifest)?,
                    app.enabled as i64,
                    app.required as i64,
                    app.source,
                    app.sha256,
                    app.dir.to_string_lossy(),
                    app.installed_at
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn app_list(&self) -> MiniResult<Vec<InstalledApp>> {
        let conn = self.conn();
        let mut st = conn
            .prepare(&format!("SELECT {} FROM apps ORDER BY installed_at, id", Self::APP_COLS))
            .map_err(db_err)?;
        let rows = st.query_map([], Self::app_from_row).map_err(db_err)?;
        let raw = rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        raw.into_iter().map(Self::finish_app).collect()
    }

    pub fn apps_by_id(&self, id: &str) -> MiniResult<Vec<InstalledApp>> {
        let conn = self.conn();
        let mut st = conn
            .prepare(&format!("SELECT {} FROM apps WHERE id = ?1 ORDER BY installed_at", Self::APP_COLS))
            .map_err(db_err)?;
        let rows = st.query_map([id], Self::app_from_row).map_err(db_err)?;
        let raw = rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        raw.into_iter().map(Self::finish_app).collect()
    }

    pub fn app_get(&self, id: &str, scope: &Scope) -> MiniResult<Option<InstalledApp>> {
        let raw = self
            .conn()
            .query_row(
                &format!("SELECT {} FROM apps WHERE id = ?1 AND scope_kind = ?2 AND scope_id = ?3", Self::APP_COLS),
                params![id, scope_kind_str(scope.kind), scope.id.clone().unwrap_or_default()],
                Self::app_from_row,
            )
            .optional()
            .map_err(db_err)?;
        raw.map(Self::finish_app).transpose()
    }

    pub fn app_set_enabled(&self, id: &str, scope: &Scope, enabled: bool) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute(
                "UPDATE apps SET enabled = ?4 WHERE id = ?1 AND scope_kind = ?2 AND scope_id = ?3",
                params![id, scope_kind_str(scope.kind), scope.id.clone().unwrap_or_default(), enabled as i64],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    pub fn app_delete(&self, id: &str, scope: &Scope) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute(
                "DELETE FROM apps WHERE id = ?1 AND scope_kind = ?2 AND scope_id = ?3",
                params![id, scope_kind_str(scope.kind), scope.id.clone().unwrap_or_default()],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// Delete every install whose scope id matches (e.g. leaving a portal account).
    pub fn app_delete_scope_prefix(&self, scope_id_prefix: &str) -> MiniResult<usize> {
        let n = self
            .conn()
            .execute("DELETE FROM apps WHERE scope_id <> '' AND substr(scope_id, 1, length(?1)) = ?1", [scope_id_prefix])
            .map_err(db_err)?;
        Ok(n)
    }

    // ------------------------------------------------------------ grants

    pub fn grant_insert(&self, g: &Grant) -> MiniResult<()> {
        Self::grant_insert_in(&self.conn(), g)
    }

    fn grant_insert_in(conn: &Connection, g: &Grant) -> MiniResult<()> {
        conn
            .execute(
                "INSERT INTO grants (id, app_id, capability, constraints_json, scope_kind, scope_id, decision, granted_by, created_at, expires_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    g.id,
                    g.app_id,
                    g.capability,
                    to_json(&g.constraints)?,
                    scope_kind_str(g.scope.kind),
                    g.scope.id.clone().unwrap_or_default(),
                    decision_str(g.decision),
                    g.granted_by,
                    g.created_at,
                    g.expires_at
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    fn grants_query(&self, sql: &str, p: &[&dyn rusqlite::ToSql]) -> MiniResult<Vec<Grant>> {
        let conn = self.conn();
        let mut st = conn.prepare(sql).map_err(db_err)?;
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
        let mut out = Vec::new();
        for row in rows {
            let (id, app_id, capability, cons, sk, sid, dec, by, at, exp) = row.map_err(db_err)?;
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

    const GRANT_COLS: &'static str =
        "id, app_id, capability, constraints_json, scope_kind, scope_id, decision, granted_by, created_at, expires_at";

    pub fn grant_list(&self, app_id: Option<&str>) -> MiniResult<Vec<Grant>> {
        match app_id {
            Some(a) => self.grants_query(
                &format!("SELECT {} FROM grants WHERE app_id = ?1 ORDER BY created_at", Self::GRANT_COLS),
                &[&a],
            ),
            None => self.grants_query(&format!("SELECT {} FROM grants ORDER BY created_at", Self::GRANT_COLS), &[]),
        }
    }

    /// Live (non-expired) grants for an app × capability, newest first.
    pub fn grants_for(&self, app_id: &str, capability: &str) -> MiniResult<Vec<Grant>> {
        let now = now_ms();
        self.grants_query(
            &format!(
                "SELECT {} FROM grants WHERE app_id = ?1 AND capability = ?2 AND (expires_at IS NULL OR expires_at > ?3)
                 ORDER BY created_at DESC",
                Self::GRANT_COLS
            ),
            &[&app_id, &capability, &now],
        )
    }

    pub fn grant_get(&self, id: &str) -> MiniResult<Option<Grant>> {
        Ok(self
            .grants_query(&format!("SELECT {} FROM grants WHERE id = ?1", Self::GRANT_COLS), &[&id])?
            .into_iter()
            .next())
    }

    pub fn grant_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self.conn().execute("DELETE FROM grants WHERE id = ?1", [id]).map_err(db_err)?;
        Ok(n > 0)
    }

    pub fn grants_delete_for_app(&self, app_id: &str, scope: Option<&Scope>) -> MiniResult<usize> {
        let conn = self.conn();
        let n = match scope {
            Some(s) => conn.execute(
                "DELETE FROM grants WHERE app_id = ?1 AND scope_kind = ?2 AND scope_id = ?3",
                params![app_id, scope_kind_str(s.kind), s.id.clone().unwrap_or_default()],
            ),
            None => conn.execute("DELETE FROM grants WHERE app_id = ?1", [app_id]),
        }
        .map_err(db_err)?;
        Ok(n)
    }

    // ------------------------------------------------------------ rules

    pub fn rule_insert(&self, r: &Rule) -> MiniResult<()> {
        self.conn()
            .execute(
                "INSERT INTO rules (id, actor_kind, action_pattern, where_, decision, scope_json, source, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    r.id,
                    r.actor_kind,
                    r.action_pattern,
                    r.r#where,
                    decision_str(r.decision),
                    r.scope.as_ref().map(to_json).transpose()?,
                    r.source,
                    r.created_at
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn rule_update(&self, r: &Rule) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute(
                "UPDATE rules SET actor_kind = ?2, action_pattern = ?3, where_ = ?4, decision = ?5, scope_json = ?6, source = ?7
                 WHERE id = ?1",
                params![
                    r.id,
                    r.actor_kind,
                    r.action_pattern,
                    r.r#where,
                    decision_str(r.decision),
                    r.scope.as_ref().map(to_json).transpose()?,
                    r.source
                ],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    fn rules_query(&self, sql: &str, p: &[&dyn rusqlite::ToSql]) -> MiniResult<Vec<Rule>> {
        let conn = self.conn();
        let mut st = conn.prepare(sql).map_err(db_err)?;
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
                ))
            })
            .map_err(db_err)?;
        let mut out = Vec::new();
        for row in rows {
            let (id, actor_kind, action_pattern, w, dec, scope, source, at) = row.map_err(db_err)?;
            out.push(Rule {
                id,
                actor_kind,
                action_pattern,
                r#where: w,
                decision: parse_decision(&dec),
                scope: scope.map(|s| from_json(&s)).transpose()?,
                source,
                created_at: at,
            });
        }
        Ok(out)
    }

    pub fn rule_list(&self) -> MiniResult<Vec<Rule>> {
        self.rules_query(
            "SELECT id, actor_kind, action_pattern, where_, decision, scope_json, source, created_at FROM rules ORDER BY created_at",
            &[],
        )
    }

    pub fn rule_get(&self, id: &str) -> MiniResult<Option<Rule>> {
        Ok(self
            .rules_query(
                "SELECT id, actor_kind, action_pattern, where_, decision, scope_json, source, created_at FROM rules WHERE id = ?1",
                &[&id],
            )?
            .into_iter()
            .next())
    }

    pub fn rule_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self.conn().execute("DELETE FROM rules WHERE id = ?1", [id]).map_err(db_err)?;
        Ok(n > 0)
    }

    /// Replace all rules from one source (e.g. `org:<id>` after a policy sync).
    pub fn rules_replace_source(&self, source: &str, rules: &[Rule]) -> MiniResult<()> {
        self.conn().execute("DELETE FROM rules WHERE source = ?1", [source]).map_err(db_err)?;
        for r in rules {
            self.rule_insert(r)?;
        }
        Ok(())
    }

    // ------------------------------------------------------------ requests

    pub fn request_insert(&self, r: &ApprovalRequest) -> MiniResult<()> {
        self.request_insert_bound(r, None)
    }

    /// Insert a request bound to `input_hash` (a hash of the exact input the person is shown). An
    /// `allow_once` decision on it only covers a later call whose input hashes the same.
    pub fn request_insert_bound(&self, r: &ApprovalRequest, input_hash: Option<&str>) -> MiniResult<()> {
        let kind = to_json(&r.kind)?;
        let sealed = self.protection.seal("requests", &req_aad(&r.id), &to_json(r)?)?;
        self.conn()
            .execute(
                "INSERT INTO requests (id, kind, status, actor_json, action, task, consumed, created_at, expires_at, json, input_hash)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9, ?10)",
                params![
                    r.id,
                    kind.trim_matches('"'),
                    status_str(r.status),
                    to_json(&r.actor)?,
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
    }

    pub fn request_update(&self, r: &ApprovalRequest) -> MiniResult<bool> {
        let sealed = self.protection.seal("requests", &req_aad(&r.id), &to_json(r)?)?;
        let n = self
            .conn()
            .execute(
                "UPDATE requests SET status = ?2, expires_at = ?3, json = ?4 WHERE id = ?1",
                params![r.id, status_str(r.status), r.expires_at, sealed],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    pub fn request_get(&self, id: &str) -> MiniResult<Option<ApprovalRequest>> {
        let s: Option<String> = self
            .conn()
            .query_row("SELECT json FROM requests WHERE id = ?1", [id], |r| r.get(0))
            .optional()
            .map_err(db_err)?;
        s.map(|s| from_json(&self.protection.open("requests", &req_aad(id), &s)?)).transpose()
    }

    pub fn request_list(&self, status: Option<RequestStatus>, limit: usize) -> MiniResult<Vec<ApprovalRequest>> {
        let conn = self.conn();
        let limit = limit.clamp(1, 1000) as i64;
        let rows: Vec<(String, String)> = match status {
            Some(s) => {
                let mut st = conn
                    .prepare("SELECT id, json FROM requests WHERE status = ?1 ORDER BY created_at DESC LIMIT ?2")
                    .map_err(db_err)?;
                let r = st.query_map(params![status_str(s), limit], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
                r.collect::<Result<_, _>>().map_err(db_err)?
            }
            None => {
                let mut st = conn.prepare("SELECT id, json FROM requests ORDER BY created_at DESC LIMIT ?1").map_err(db_err)?;
                let r = st.query_map([limit], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
                r.collect::<Result<_, _>>().map_err(db_err)?
            }
        };
        drop(conn);
        rows.iter().map(|(id, s)| from_json(&self.protection.open("requests", &req_aad(id), s)?)).collect()
    }

    /// Mark pending requests whose expiry passed as expired; returns their ids.
    pub fn requests_expire(&self, now: i64) -> MiniResult<Vec<String>> {
        let due: Vec<ApprovalRequest> = {
            let conn = self.conn();
            let mut st = conn
                .prepare("SELECT id, json FROM requests WHERE status = 'pending' AND expires_at <= ?1")
                .map_err(db_err)?;
            let r = st.query_map([now], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(db_err)?;
            let raw: Vec<(String, String)> = r.collect::<Result<_, _>>().map_err(db_err)?;
            raw.iter().map(|(id, s)| from_json(&self.protection.open("requests", &req_aad(id), s)?)).collect::<MiniResult<_>>()?
        };
        let mut ids = Vec::new();
        for mut r in due {
            r.status = RequestStatus::Expired;
            self.request_update(&r)?;
            ids.push(r.id);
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
        self.request_take_allowance_at(actor, action, task, input_hash, None)
    }

    /// Like [`Self::request_take_allowance`], and `site` (the call's lower-case host, when its "where" is a
    /// site) also lets an `allow_task_site` request of the same task and host cover the call (H6b).
    pub fn request_take_allowance_at(
        &self,
        actor: &Actor,
        action: &str,
        task: Option<&str>,
        input_hash: Option<&str>,
        site: Option<&str>,
    ) -> MiniResult<Option<ApprovalRequest>> {
        let actor_json = to_json(actor)?;
        let now = now_ms();
        let candidates: Vec<(String, String, i64, Option<String>)> = {
            let conn = self.conn();
            let mut st = conn
                .prepare(
                    "SELECT id, json, consumed, input_hash FROM requests WHERE status = 'allowed' AND action = ?1
                     AND (actor_json = ?2 OR (task IS NOT NULL AND task = ?3)) ORDER BY created_at DESC LIMIT 50",
                )
                .map_err(db_err)?;
            let r = st
                .query_map(params![action, actor_json, task], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .map_err(db_err)?;
            r.collect::<Result<_, _>>().map_err(db_err)?
        };
        for (rid, json, consumed, hash) in candidates {
            let req: ApprovalRequest = from_json(&self.protection.open("requests", &req_aad(&rid), &json)?)?;
            match req.decision {
                Some(mini_contract::Decision::AllowTask) => {
                    let within = match (req.limits.get("expiresInMs").and_then(|v| v.as_i64()), req.decided_at) {
                        (Some(ms), Some(at)) => now - at < ms,
                        _ => true,
                    };
                    if within && task.is_some() && req.task.as_deref() == task && req.actor == *actor {
                        return Ok(Some(req));
                    }
                }
                Some(mini_contract::Decision::AllowTaskSite) => {
                    let within = match (req.limits.get("expiresInMs").and_then(|v| v.as_i64()), req.decided_at) {
                        (Some(ms), Some(at)) => now - at < ms,
                        _ => true,
                    };
                    let same_site = match (site, req.detail.get("where").and_then(|v| v.as_str())) {
                        (Some(a), Some(b)) => a.eq_ignore_ascii_case(b),
                        _ => false,
                    };
                    if within && same_site && task.is_some() && req.task.as_deref() == task && req.actor == *actor {
                        return Ok(Some(req));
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

    /// Expire the pending `question` requests of a task (its run ended, or its app was stopped); returns their ids.
    pub fn questions_expire_for(&self, task: Option<&str>, app_id: Option<&str>) -> MiniResult<Vec<String>> {
        let pending = self.request_list(Some(RequestStatus::Pending), 1000)?;
        let mut ids = Vec::new();
        for mut r in pending {
            if r.kind != mini_contract::RequestKind::Question {
                continue;
            }
            let hit = match (task, app_id) {
                (Some(t), _) => r.task.as_deref() == Some(t),
                (None, Some(a)) => r.app_id.as_deref() == Some(a),
                _ => false,
            };
            if hit {
                r.status = RequestStatus::Expired;
                self.request_update(&r)?;
                ids.push(r.id);
            }
        }
        Ok(ids)
    }

    /// Mark a request consumed (e.g. after the waiting invocation resumed and ran). Returns false when
    /// it was already consumed (someone else used it first).
    pub fn request_consume(&self, id: &str) -> MiniResult<bool> {
        let n = self.conn().execute("UPDATE requests SET consumed = 1 WHERE id = ?1 AND consumed = 0", [id]).map_err(db_err)?;
        Ok(n == 1)
    }

    /// The input hash a request was created with.
    pub fn request_input_hash(&self, id: &str) -> MiniResult<Option<String>> {
        self.conn()
            .query_row("SELECT input_hash FROM requests WHERE id = ?1", [id], |r| r.get::<_, Option<String>>(0))
            .optional()
            .map_err(db_err)
            .map(Option::flatten)
    }

    // ------------------------------------------------------------ activity

    pub fn activity_insert(&self, e: &ActivityEvent) -> MiniResult<()> {
        let (summary, body) = self.activity_columns(e)?;
        self.conn()
            .execute(
                "INSERT INTO activity (id, at, actor_kind, app_id, kind, action, result, task, summary, json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![e.id, e.at, e.actor.kind_str(), e.app_id, e.kind, e.action, e.result, e.task, summary, body],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn activity_query(&self, q: &ActivityQuery) -> MiniResult<Vec<ActivityEvent>> {
        let mut sql = String::from("SELECT id, json FROM activity WHERE 1 = 1");
        let mut p: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
        if let Some(a) = &q.actor_kind {
            p.push(Box::new(a.clone()));
            sql.push_str(&format!(" AND actor_kind = ?{}", p.len()));
        }
        if let Some(a) = &q.app_id {
            p.push(Box::new(a.clone()));
            sql.push_str(&format!(" AND app_id = ?{}", p.len()));
        }
        if let Some(s) = q.since {
            p.push(Box::new(s));
            sql.push_str(&format!(" AND at >= ?{}", p.len()));
        }
        if let Some(b) = q.before {
            p.push(Box::new(b));
            sql.push_str(&format!(" AND at < ?{}", p.len()));
        }
        let limit = if q.limit == 0 { 100 } else { q.limit.min(1000) };
        // The summary is sealed, so text search happens after unsealing; page through the rows until enough match.
        let needle = q.q.as_ref().filter(|t| !t.is_empty()).map(|t| t.to_lowercase());
        let page = if needle.is_some() { 500usize } else { limit };
        let mut out: Vec<ActivityEvent> = Vec::new();
        let mut offset = 0usize;
        loop {
            let mut pp: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
            let (l, o) = (page as i64, offset as i64);
            pp.push(&l);
            pp.push(&o);
            let full = format!("{sql} ORDER BY at DESC, id DESC LIMIT ?{} OFFSET ?{}", p.len() + 1, p.len() + 2);
            let raw: Vec<(String, String)> = {
                let conn = self.conn();
                let mut st = conn.prepare(&full).map_err(db_err)?;
                let rows = st.query_map(pp.as_slice(), |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            };
            let n = raw.len();
            for (id, js) in raw {
                let ev: ActivityEvent = from_json(&self.protection.open("activity", &activity_aad(&id, "json"), &js)?)?;
                if let Some(t) = &needle {
                    let hit = ev.summary.to_lowercase().contains(t)
                        || ev.action.as_deref().unwrap_or("").to_lowercase().contains(t)
                        || ev.kind.to_lowercase().contains(t);
                    if !hit {
                        continue;
                    }
                }
                out.push(ev);
                if out.len() >= limit {
                    return Ok(out);
                }
            }
            if needle.is_none() || n < page || offset > 50_000 {
                return Ok(out);
            }
            offset += page;
        }
    }

    /// `(day_start_ms_utc, actor_kind, count)` for activity since `since`.
    pub fn activity_day_counts(&self, since: i64) -> MiniResult<Vec<(i64, String, i64)>> {
        let conn = self.conn();
        let mut st = conn
            .prepare(
                "SELECT (at / 86400000) * 86400000 AS day, actor_kind, COUNT(*) FROM activity WHERE at >= ?1
                 GROUP BY day, actor_kind ORDER BY day",
            )
            .map_err(db_err)?;
        let rows = st.query_map([since], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// `(actions, allowed, denied, runs)` since `since`: action invocations, allow decisions,
    /// denied rows (rules, mode or people), distinct agent tasks.
    pub fn activity_totals(&self, since: i64) -> MiniResult<(i64, i64, i64, i64)> {
        self.conn()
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

    pub fn kv_get(&self, namespace: &str, key: &str) -> MiniResult<Option<Value>> {
        let s: Option<String> = self
            .conn()
            .query_row("SELECT value FROM kv WHERE namespace = ?1 AND key = ?2", [namespace, key], |r| r.get(0))
            .optional()
            .map_err(db_err)?;
        s.map(|s| from_json(&self.kv_open(namespace, key, &s)?)).transpose()
    }

    pub fn kv_set(&self, namespace: &str, key: &str, value: &Value) -> MiniResult<()> {
        let stored = self.kv_seal(namespace, key, &to_json(value)?)?;
        self.conn()
            .execute(
                "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![namespace, key, stored, now_ms()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    /// Compare decrypted values while holding SQLite's cross-connection write lock.
    pub fn kv_compare_exchange(&self, namespace: &str, key: &str, expected: Option<&Value>, value: Option<&Value>) -> MiniResult<bool> {
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_err)?;
        let stored: Option<String> = tx.query_row("SELECT value FROM kv WHERE namespace = ?1 AND key = ?2", [namespace, key], |r| r.get(0)).optional().map_err(db_err)?;
        let current: Option<Value> = stored.map(|s| from_json(&self.kv_open(namespace, key, &s)?)).transpose()?;
        if current.as_ref() != expected {
            return Ok(false);
        }
        if let Some(value) = value {
            let stored = self.kv_seal(namespace, key, &to_json(value)?)?;
            tx.execute("INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", params![namespace, key, stored, now_ms()]).map_err(db_err)?;
        } else {
            tx.execute("DELETE FROM kv WHERE namespace = ?1 AND key = ?2", [namespace, key]).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(true)
    }

    pub fn kv_delete(&self, namespace: &str, key: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute("DELETE FROM kv WHERE namespace = ?1 AND key = ?2", [namespace, key])
            .map_err(db_err)?;
        Ok(n > 0)
    }

    pub fn kv_list(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<String>> {
        let conn = self.conn();
        let mut st = conn
            .prepare("SELECT key FROM kv WHERE namespace = ?1 AND substr(key, 1, length(?2)) = ?2 ORDER BY key")
            .map_err(db_err)?;
        let rows = st.query_map([namespace, prefix], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// `(keys, bytes)` stored in namespaces starting with `prefix`.
    pub fn kv_usage(&self, namespace_prefix: &str) -> MiniResult<(i64, i64)> {
        self.conn()
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(length(key) + length(value)), 0) FROM kv
                 WHERE substr(namespace, 1, length(?1)) = ?1",
                [namespace_prefix],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(db_err)
    }

    pub fn kv_delete_namespace_prefix(&self, namespace_prefix: &str) -> MiniResult<usize> {
        let n = self
            .conn()
            .execute("DELETE FROM kv WHERE substr(namespace, 1, length(?1)) = ?1", [namespace_prefix])
            .map_err(db_err)?;
        Ok(n)
    }

    // ------------------------------------------------------------ layouts

    pub fn layout_get(&self, workspace: &str) -> MiniResult<Option<Value>> {
        let s: Option<String> = self
            .conn()
            .query_row("SELECT json FROM layouts WHERE workspace = ?1", [workspace], |r| r.get(0))
            .optional()
            .map_err(db_err)?;
        s.map(|s| from_json(&s)).transpose()
    }

    pub fn layout_set(&self, workspace: &str, layout: &Value) -> MiniResult<()> {
        self.conn()
            .execute(
                "INSERT INTO layouts (workspace, json, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(workspace) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
                params![workspace, to_json(layout)?, now_ms()],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn layout_delete(&self, workspace: &str) -> MiniResult<()> {
        self.conn().execute("DELETE FROM layouts WHERE workspace = ?1", [workspace]).map_err(db_err)?;
        Ok(())
    }

    // ------------------------------------------------------------ tokens

    pub fn token_insert(&self, t: &TokenRow) -> MiniResult<()> {
        self.conn()
            .execute(
                "INSERT INTO tokens (hash, kind, app_id, agent_id, meta_json, created_at, expires_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![t.hash, t.kind.as_str(), t.app_id, t.agent_id, to_json(&t.meta)?, t.created_at, t.expires_at],
            )
            .map_err(db_err)?;
        Ok(())
    }

    /// Look up a live token by hash (expired ones are deleted and not returned).
    pub fn token_lookup(&self, hash: &str) -> MiniResult<Option<TokenRow>> {
        let row = self
            .conn()
            .query_row(
                "SELECT hash, kind, app_id, agent_id, meta_json, created_at, expires_at FROM tokens WHERE hash = ?1",
                [hash],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, i64>(5)?,
                        r.get::<_, Option<i64>>(6)?,
                    ))
                },
            )
            .optional()
            .map_err(db_err)?;
        let Some((hash, kind, app_id, agent_id, meta, created_at, expires_at)) = row else { return Ok(None) };
        if expires_at.map(|e| e <= now_ms()).unwrap_or(false) {
            self.token_delete(&hash)?;
            return Ok(None);
        }
        let Some(kind) = TokenKind::parse(&kind) else { return Ok(None) };
        Ok(Some(TokenRow { hash, kind, app_id, agent_id, meta: from_json(&meta)?, created_at, expires_at }))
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
        self.tokens_delete("DELETE FROM tokens WHERE expires_at IS NOT NULL AND expires_at <= ?1", now_ms())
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
        let conn = self.conn();
        let mut st = conn
            .prepare("SELECT id, name, kind, status, created_at, last_seen_at FROM external_agents ORDER BY created_at")
            .map_err(db_err)?;
        let rows = st.query_map([], Self::agent_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    pub fn agent_get(&self, id: &str) -> MiniResult<Option<ExternalAgent>> {
        self.conn()
            .query_row(
                "SELECT id, name, kind, status, created_at, last_seen_at FROM external_agents WHERE id = ?1",
                [id],
                Self::agent_row,
            )
            .optional()
            .map_err(db_err)
    }

    pub fn agent_set_status(&self, id: &str, status: &str) -> MiniResult<bool> {
        let n = self
            .conn()
            .execute("UPDATE external_agents SET status = ?2 WHERE id = ?1", [id, status])
            .map_err(db_err)?;
        Ok(n > 0)
    }

    pub fn agent_touch(&self, id: &str) -> MiniResult<()> {
        self.conn()
            .execute("UPDATE external_agents SET last_seen_at = ?2 WHERE id = ?1", params![id, now_ms()])
            .map_err(db_err)?;
        Ok(())
    }

    pub fn agent_delete(&self, id: &str) -> MiniResult<bool> {
        let n = self.conn().execute("DELETE FROM external_agents WHERE id = ?1", [id]).map_err(db_err)?;
        Ok(n > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::{new_id, Decision, RequestKind, Risk};
    use serde_json::json;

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
        let workers: Vec<_> = (0..8).map(|i| {
            let store = Store::open(&path).unwrap();
            let barrier = barrier.clone();
            std::thread::spawn(move || {
                barrier.wait();
                (i, store.kv_compare_exchange("app:agent:ws", "claim", None, Some(&json!(i))).unwrap())
            })
        }).collect();
        let wins: Vec<_> = workers.into_iter().map(|w| w.join().unwrap()).filter(|(_, won)| *won).collect();
        assert_eq!(wins.len(), 1);
        let reopened = Store::open(&path).unwrap();
        let winner = json!(wins[0].0);
        assert_eq!(reopened.kv_get("app:agent:ws", "claim").unwrap(), Some(winner.clone()));
        assert!(!reopened.kv_compare_exchange("app:agent:ws", "claim", None, Some(&json!(99))).unwrap());
        assert!(!reopened.kv_compare_exchange("app:agent:ws", "claim", Some(&json!(99)), None).unwrap());
        assert!(reopened.kv_compare_exchange("app:agent:ws", "claim", Some(&winner), None).unwrap());
        assert!(reopened.kv_compare_exchange("app:agent:ws", "claim", None, Some(&Value::Null)).unwrap());
        assert!(!reopened.kv_compare_exchange("app:agent:ws", "claim", None, None).unwrap());
        assert!(reopened.kv_compare_exchange("app:agent:ws", "claim", Some(&Value::Null), None).unwrap());
        assert!(reopened.kv_compare_exchange("app:agent:other", "claim", None, Some(&json!(1))).unwrap());
    }

    #[test]
    fn atomic_kv_subprocess_worker() {
        let Ok(path) = std::env::var("MINI_ATOMIC_TEST_DB") else { return };
        let owner = std::env::var("MINI_ATOMIC_TEST_OWNER").unwrap();
        let ready = format!("{path}.{owner}.ready");
        let store = Store::open(std::path::Path::new(&path)).unwrap();
        std::fs::write(&ready, "ready").unwrap();
        while !std::path::Path::new(&format!("{path}.start")).exists() { std::thread::sleep(std::time::Duration::from_millis(5)); }
        if store.kv_compare_exchange("app:agent:ws", "claim", None, Some(&json!(owner))).unwrap() {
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
        let mut children: Vec<_> = (0..4).map(|i| Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "tests::atomic_kv_subprocess_worker", "--nocapture"])
            .env("MINI_ATOMIC_TEST_DB", p).env("MINI_ATOMIC_TEST_OWNER", i.to_string())
            .stdout(Stdio::piped()).spawn().unwrap()).collect();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        while !(0..4).all(|i| std::path::Path::new(&format!("{p}.{i}.ready")).exists()) {
            if std::time::Instant::now() >= deadline {
                for c in &mut children { let _ = c.kill(); let _ = c.wait(); }
                panic!("child processes did not become ready");
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        std::fs::write(format!("{p}.start"), "start").unwrap();
        let outputs: Vec<_> = children.into_iter().map(|c| c.wait_with_output().unwrap()).collect();
        assert!(outputs.iter().all(|o| o.status.success()));
        assert_eq!(outputs.iter().filter(|o| String::from_utf8_lossy(&o.stdout).contains("CLAIM_WON")).count(), 1);
        assert!(Store::open(&path).unwrap().kv_get("app:agent:ws", "claim").unwrap().is_some());
    }

    #[test]
    fn atomic_kv_write_failure_rolls_back() {
        let (_dir, store) = store();
        store.kv_set("app:agent:ws", "claim", &json!("owner")).unwrap();
        store.conn().execute_batch("CREATE TRIGGER fail_claim BEFORE UPDATE ON kv BEGIN SELECT RAISE(ABORT, 'injected'); END;").unwrap();
        assert!(store.kv_compare_exchange("app:agent:ws", "claim", Some(&json!("owner")), Some(&json!("new"))).is_err());
        assert_eq!(store.kv_get("app:agent:ws", "claim").unwrap(), Some(json!("owner")));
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
        assert_eq!(s.kv_get("app:x:user", "notes").unwrap(), Some(json!([1, 2])));
        assert_eq!(s.kv_list("app:x:user", "notes").unwrap(), vec!["notes", "notes2"]);
        assert_eq!(s.kv_usage("app:x:").unwrap().0, 2);
        assert!(s.kv_delete("app:x:user", "notes").unwrap());
        assert_eq!(s.kv_get("app:x:user", "notes").unwrap(), None);
        assert_eq!(s.kv_delete_namespace_prefix("app:x:").unwrap(), 1);
        assert_eq!(s.kv_get("app:y:user", "notes").unwrap(), Some(json!(true)));
    }

    #[test]
    fn workspaces_and_context() {
        let (_d, s) = store();
        let ws = LocalWorkspace { id: "local:ws_1".into(), name: "Personal".into(), folder: None, created_at: 1 };
        s.workspace_insert(&ws).unwrap();
        assert!(s.workspace_update("local:ws_1", Some("Home"), Some(Some("/tmp"))).unwrap());
        let got = s.workspace_get("local:ws_1").unwrap().unwrap();
        assert_eq!(got.name, "Home");
        assert_eq!(got.folder.as_deref(), Some("/tmp"));
        assert!(s.workspace_update("local:ws_1", None, Some(None)).unwrap());
        assert_eq!(s.workspace_get("local:ws_1").unwrap().unwrap().folder, None);
        assert_eq!(s.active_get().unwrap(), None);
        let ctx = Context { workspace: "local:ws_1".into(), ..Default::default() };
        s.active_set(&ctx).unwrap();
        assert_eq!(s.active_get().unwrap(), Some(ctx));
        assert!(s.workspace_delete("local:ws_1").unwrap());
        assert!(s.workspace_list().unwrap().is_empty());
    }

    #[test]
    fn apps_by_scope() {
        let (_d, s) = store();
        let mut app = InstalledApp {
            id: "dev.test.notes".into(),
            version: "1.0.0".into(),
            manifest: manifest(),
            scope: Scope { kind: ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "file".into(),
            sha256: "abc".into(),
            installed_at: 5,
            dir: PathBuf::from("/x"),
        };
        s.app_upsert(&app).unwrap();
        app.scope = Scope { kind: ScopeKind::Workspace, id: Some("local:ws_1".into()) };
        s.app_upsert(&app).unwrap();
        assert_eq!(s.app_list().unwrap().len(), 2);
        assert_eq!(s.apps_by_id("dev.test.notes").unwrap().len(), 2);
        assert!(s.app_set_enabled("dev.test.notes", &app.scope, false).unwrap());
        assert!(!s.app_get("dev.test.notes", &app.scope).unwrap().unwrap().enabled);
        assert_eq!(s.app_get("dev.test.notes", &app.scope).unwrap().unwrap().manifest, manifest());
        assert!(s.app_delete("dev.test.notes", &app.scope).unwrap());
        assert_eq!(s.app_list().unwrap().len(), 1);
    }

    #[test]
    fn workspace_update_refuses_failed_snapshot_and_restores_only_its_data() {
        let (_dir, s) = store();
        let old = InstalledApp {
            id: "dev.test.notes".into(), version: "1.0.0".into(), manifest: manifest(),
            scope: Scope { kind: ScopeKind::Workspace, id: Some("work".into()) },
            enabled: true, required: false, source: "file".into(), sha256: "abc".into(),
            installed_at: 1, dir: PathBuf::from("/v1"),
        };
        let new = InstalledApp { version: "2.0.0".into(), ..old.clone() };
        let key = "dev.test.notes|workspace:work";
        let record = json!({"dataSnapshot":true});
        let ns = "app:dev.test.notes:work";
        let other = "app:dev.test.notes:work2";
        s.app_upsert(&old).unwrap();
        s.kv_set(ns, "note", &json!("old")).unwrap();
        s.conn().execute_batch("CREATE TRIGGER full BEFORE INSERT ON kv WHEN NEW.namespace='core:update-data'
                                BEGIN SELECT RAISE(ABORT,'full'); END;").unwrap();
        assert!(s.activate_install(&new, &[], Some((key, &record))).is_err());
        assert_eq!(s.app_get(&old.id, &old.scope).unwrap().unwrap().version, old.version);
        assert!(s.kv_get(PROBATION_NS, key).unwrap().is_none());
        s.conn().execute_batch("DROP TRIGGER full").unwrap();
        s.activate_install(&new, &[], Some((key, &record))).unwrap();
        s.kv_delete(ns, "note").unwrap();
        s.kv_set(ns, "new", &json!(1)).unwrap();
        s.kv_set(other, "new", &json!(2)).unwrap();
        s.kv_set("core:app-settings", &old.id, &json!({"sort":"title"})).unwrap();
        s.finish_probation(key, &record, Some((&old, &[]))).unwrap();
        assert_eq!(s.kv_get(ns, "note").unwrap(), Some(json!("old")));
        assert!(s.kv_get(ns, "new").unwrap().is_none());
        assert_eq!(s.kv_get(other, "new").unwrap(), Some(json!(2)));
        assert!(s.kv_get("core:app-settings", &old.id).unwrap().is_none());
        assert!(s.kv_get("core:update-data", key).unwrap().is_none());
    }

    #[test]
    fn grants_rules() {
        let (_d, s) = store();
        let g = Grant {
            id: new_id("gr"),
            app_id: "a.b.c".into(),
            capability: "host.fs".into(),
            constraints: json!({"roots": ["/tmp"]}),
            scope: Scope { kind: ScopeKind::User, id: None },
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
        };
        s.rule_insert(&r).unwrap();
        r.decision = RuleDecision::Deny;
        assert!(s.rule_update(&r).unwrap());
        assert_eq!(s.rule_get(&r.id).unwrap().unwrap().decision, RuleDecision::Deny);
        assert_eq!(s.rule_list().unwrap().len(), 1);
        assert!(s.rule_delete(&r.id).unwrap());
    }

    #[test]
    fn requests_and_allowances() {
        let (_d, s) = store();
        let actor = Actor::Agent { run_id: "run_1".into(), app_id: "dev.mini.agent".into() };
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
        assert_eq!(s.request_list(Some(RequestStatus::Pending), 10).unwrap().len(), 1);
        assert!(s.request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None).unwrap().is_none());
        r.status = RequestStatus::Allowed;
        r.decision = Some(Decision::AllowOnce);
        r.decided_at = Some(now_ms());
        s.request_update(&r).unwrap();
        assert!(s.request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None).unwrap().is_some());
        // consumed
        assert!(s.request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None).unwrap().is_none());
        r.decision = Some(Decision::AllowTask);
        s.request_update(&r).unwrap();
        assert!(s.request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None).unwrap().is_some());
        assert!(s.request_take_allowance(&actor, "notes.create.v1", Some("run_1"), None).unwrap().is_some());
        assert!(s.request_take_allowance(&actor, "notes.create.v1", Some("run_2"), None).unwrap().is_none());

        let mut p = r.clone();
        p.id = new_id("req");
        p.status = RequestStatus::Pending;
        p.expires_at = 1;
        s.request_insert(&p).unwrap();
        assert_eq!(s.requests_expire(now_ms()).unwrap(), vec![p.id.clone()]);
        assert_eq!(s.request_get(&p.id).unwrap().unwrap().status, RequestStatus::Expired);
    }

    #[test]
    fn allow_once_is_bound_to_its_input_and_used_once() {
        let (_d, s) = store();
        let s = std::sync::Arc::new(s);
        let actor = Actor::External { agent_id: "ag_1".into(), name: "X".into() };
        let r = ApprovalRequest {
            id: new_id("req"),
            kind: RequestKind::Action,
            actor: actor.clone(),
            app_id: Some("dev.test.notes".into()),
            action: Some("notes.purge.v1".into()),
            capability: None,
            summary: "Purge".into(),
            detail: json!({}),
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
        assert_eq!(s.request_input_hash(&r.id).unwrap().as_deref(), Some("hash-seen"));
        // Another input (or none) does not match the approval.
        assert!(s.request_take_allowance(&actor, "notes.purge.v1", None, Some("hash-other")).unwrap().is_none());
        assert!(s.request_take_allowance(&actor, "notes.purge.v1", None, None).unwrap().is_none());
        // Many concurrent callers with the right input: exactly one wins.
        let wins: usize = (0..8)
            .map(|_| {
                let s = s.clone();
                let a = actor.clone();
                std::thread::spawn(move || s.request_take_allowance(&a, "notes.purge.v1", None, Some("hash-seen")).unwrap().is_some() as usize)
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
        assert!(s.request_take_allowance(&actor, "notes.purge.v1", None, Some("h")).unwrap().is_none());
    }

    #[test]
    fn activity_and_tokens_and_agents() {
        let (_d, s) = store();
        for i in 0..5 {
            s.activity_insert(&ActivityEvent {
                id: new_id("act"),
                at: 1_000 + i,
                actor: if i % 2 == 0 { Actor::User } else { Actor::External { agent_id: "ag".into(), name: "X".into() } },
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
        let all = s.activity_query(&ActivityQuery { limit: 10, ..Default::default() }).unwrap();
        assert_eq!(all.len(), 5);
        assert!(all[0].at > all[1].at);
        let ext = s
            .activity_query(&ActivityQuery { actor_kind: Some("external".into()), limit: 10, ..Default::default() })
            .unwrap();
        assert_eq!(ext.len(), 2);
        let q = s.activity_query(&ActivityQuery { q: Some("note 3".into()), limit: 10, ..Default::default() }).unwrap();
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

        let a = ExternalAgent { id: "ag_1".into(), name: "Claude Code".into(), kind: "mcp".into(), status: "pending".into(), created_at: 1, last_seen_at: None };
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
        s.account_set_me("acct_1", &json!({"orgs": [{"id": "o"}]})).unwrap();
        let got = s.account_list().unwrap();
        assert_eq!(got[0].me["orgs"][0]["id"], "o");
        assert_eq!(got[0].status, "online");
        assert!(s.account_delete("acct_1").unwrap());

        s.layout_set("local:ws_1", &json!({"mode": "2"})).unwrap();
        assert_eq!(s.layout_get("local:ws_1").unwrap().unwrap()["mode"], "2");
    }
}
