//! Encrypted backup of a person's own data (docs/design/data-protection.md § 9, DP8): the `.minibackup` file. The host
//! decrypts what is sealed on this computer, puts it in one document and seals that with a key from a passphrase the
//! person chooses or from their recovery key (container: `mini_seal::backup`). Bringing it back is `restore.rs`.
//!
//! What is in it: everything apps keep in `storage.kv` (notes, tasks, chats, terminal text, projects in Builder), local
//! workspace names without folder paths, activity, decided requests, browsing history and, unless left out, the vault.
//! What is not: files on disk (the pictures and PDFs of a note are files; the note names them), settings, installed apps,
//! permissions and rules, skills, website data of the web engine, and the host's own records of this computer
//! ([`this_computer`]).
//!
//! Who: the Mini window and the CLI (`mini backup`, `mini restore`); the CLI raises an approval like `mini export`.
//! External agents (MCP) cannot. Secrets arrive in the request body only (never a query or a log line).

use crate::dataapi::{release_gate, Gate};
use crate::error::{err, ApiError, ApiResult};
use crate::protect::map;
use crate::state::S;
use axum::extract::{DefaultBodyLimit, State};
use axum::routing::post;
use axum::{Json, Router};
use base64::Engine;
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use mini_seal::backup::{self, BackupSecret, SealOptions};
use mini_seal::recovery::RecoveryKey;
use mini_store::{ActivityQuery, HistoryQuery};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::auth::Caller;

pub const DOC_FORMAT: &str = "mini-backup-data";
pub const DOC_VERSION: u64 = 2;
/// Largest backup the restore routes accept (base64 in JSON).
pub(crate) const MAX_UPLOAD: usize = 768 * 1024 * 1024;
/// When a backup was last made (setting, unix milliseconds).
pub(crate) const LAST_AT: &str = "backup.lastAt";
/// The most rows of these kinds in one file, the newest first. The answer says when older ones were left out.
const MAX_ACTIVITY: usize = 20_000;
const MAX_HISTORY: usize = 50_000;
const MAX_REQUESTS: usize = 1000;
pub(crate) const SECTIONS: [&str; 6] = ["workspaces", "kv", "activity", "requests", "history", "vault"];

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/data/backup", post(backup_route))
        .route("/api/v1/data/backup/inspect", post(inspect_route).layer(DefaultBodyLimit::max(MAX_UPLOAD)))
        .with_state(state)
}

/// Rows the host keeps about this computer and the copies of apps installed on it. They mean nothing on another one, or later
/// on this one, so a backup does not hold them and a restore skips them in a file that does. The key of the automatic backups
/// must not be in a file it opens. The rows of a data move are here because each app's data version is this computer's own (`apps::migrate`, ruling 29), and the way back of a restore because
/// it holds values the person has replaced since.
const THIS_COMPUTER: [&str; 16] = [
    crate::apps::migrate::JOURNAL_NS,
    crate::stain_origins::NS,
    mini_store::UNDO_NS,
    mini_store::PROBATION_NS,
    crate::receipts::NS,
    crate::autobackup::NS,
    crate::trust::VOUCH_NS,
    crate::trust::FROM_NS,
    crate::apps::additions::MARKER_NS,
    "core:update-data",
    "core:update-seen",
    "core:update-history",
    "core:update-error",
    "core:rollout-rollback",
    "core:first-party-catalog",
    "core:app-update",
];

pub(crate) fn this_computer(namespace: &str) -> bool {
    THIS_COMPUTER.contains(&namespace)
}

/// The secret in a request body: `{passphrase}` or `{recoveryKey}`, exactly one.
pub(crate) enum Secret {
    Passphrase(Zeroizing<String>),
    Recovery(RecoveryKey),
}

pub(crate) fn secret_of(b: &Value) -> Result<Secret, ApiError> {
    match (b["passphrase"].as_str().filter(|p| !p.is_empty()), b["recoveryKey"].as_str().filter(|p| !p.is_empty())) {
        (Some(p), None) => Ok(Secret::Passphrase(Zeroizing::new(p.to_string()))),
        (None, Some(k)) => {
            let key = RecoveryKey::parse(k).map_err(|e| {
                let mut me = map(mini_seal::SealError::RecoveryKey(e));
                if let Some(fix) = mini_seal::recovery::suggest_fix(k) {
                    me = me.with_detail(json!({ "reason": "wrong_recovery_key", "suggestion": fix.to_string() }));
                }
                ApiError(me)
            })?;
            Ok(Secret::Recovery(key))
        }
        (None, None) => Err(err(ErrorCode::InvalidInput, "Choose a passphrase for the backup, or enter your recovery key.")),
        (Some(_), Some(_)) => Err(err(ErrorCode::InvalidInput, "Use a passphrase or the recovery key, not both.")),
    }
}

pub(crate) fn as_backup_secret(s: &Secret) -> BackupSecret<'_> {
    match s {
        Secret::Passphrase(p) => BackupSecret::Passphrase(p.as_str()),
        Secret::Recovery(k) => BackupSecret::Recovery(k),
    }
}

pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> MiniResult<T> + Send + 'static) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(f).await.map_err(|e| err(ErrorCode::Internal, e.to_string()))?.map_err(ApiError)
}

pub(crate) fn file_bytes(b: &Value) -> Result<Vec<u8>, ApiError> {
    let f = b["file"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "Send the backup file as base64 in `file`."))?;
    base64::engine::general_purpose::STANDARD.decode(f).map_err(|_| err(ErrorCode::InvalidInput, "The backup file is not valid base64."))
}

// ---------------------------------------------------------------- backup

async fn backup_route(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<axum::response::Response> {
    use axum::response::IntoResponse;
    let include_vault = b["includeVault"].as_bool().unwrap_or(true);
    let via = match release_gate(&s, &c, &b, "data.backup", "Back up all your Mini data to an encrypted file", "Back up my data", json!({ "backup": { "vault": include_vault } }), false).await? {
        Gate::Pending(r) => return Ok(r),
        Gate::Pass(v) => v,
    };
    let secret = secret_of(&b)?;
    let st = s.clone();
    let Made { bytes, counts, older_left_out, info } = blocking(move || create(&st, &secret, include_vault)).await?;
    s.store.setting_set(LAST_AT, &json!(now_ms()))?;
    s.log(&c.actor, None, "data.backup", Some("data.backup"), "Made an encrypted backup", "ok", json!({ "via": via, "counts": counts, "vault": include_vault, "bytes": bytes.len() }), None, None);
    Ok(Json(json!({
        "file": base64::engine::general_purpose::STANDARD.encode(&bytes),
        "bytes": bytes.len(),
        "counts": counts,
        "olderLeftOut": older_left_out,
        "info": info,
    }))
    .into_response())
}

struct Made {
    bytes: Vec<u8>,
    counts: Value,
    /// The sections that were too long for one file, so their oldest rows are not in it.
    older_left_out: Vec<&'static str>,
    info: Value,
}

/// Build the document, seal it. Blocking (JSON of everything, Argon2id for a passphrase).
fn create(s: &S, secret: &Secret, include_vault: bool) -> MiniResult<Made> {
    if let Secret::Recovery(k) = secret {
        must_be_mine(s, k)?;
    }
    let Document { plain, counts, older_left_out, .. } = document(s, if include_vault { Vault::Include } else { Vault::LeaveOut })?;
    let bytes = seal(&plain, &as_backup_secret(secret))?;
    let info = serde_json::to_value(backup::inspect(&bytes).map_err(map)?).unwrap_or(Value::Null);
    Ok(Made { bytes, counts, older_left_out, info })
}

/// A backup sealed with a recovery key that is not this computer's would be unreadable by the person later.
pub(crate) fn must_be_mine(s: &S, key: &RecoveryKey) -> MiniResult<()> {
    if s.protection.is_my_recovery_key(key) {
        return Ok(());
    }
    Err(MiniError::new(ErrorCode::InvalidInput, "That is not this computer's recovery key. Check the key check on your saved sheet, or use a passphrase.").with_detail(json!({ "reason": "not_my_recovery_key" })))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Vault {
    /// Refuse when it is locked: the person is there to unlock it.
    Include,
    /// Leave it out when it is locked.
    IfOpen,
    LeaveOut,
}

/// What goes into the file, before it is sealed.
pub(crate) struct Document {
    pub plain: Zeroizing<Vec<u8>>,
    pub counts: Value,
    pub older_left_out: Vec<&'static str>,
    /// Whether the vault is in it.
    pub vault: bool,
}

pub(crate) fn document(s: &S, vault: Vault) -> MiniResult<Document> {
    let (doc, older_left_out) = match collect(s, vault != Vault::LeaveOut) {
        Err(e) if vault == Vault::IfOpen && e.detail.as_ref().is_some_and(|d| d["reason"] == "vault_locked") => collect(s, false)?,
        other => other?,
    };
    Ok(Document { plain: Zeroizing::new(serde_json::to_vec(&doc).map_err(|e| MiniError::internal(e.to_string()))?), counts: doc["counts"].clone(), older_left_out, vault: doc.get("vault").is_some() })
}

pub(crate) fn seal(plain: &[u8], secret: &BackupSecret<'_>) -> MiniResult<Vec<u8>> {
    backup::seal(plain, secret, &SealOptions::new(&format!("mini {}", env!("CARGO_PKG_VERSION")))).map_err(map)
}

pub(crate) fn section_digest(v: &Value) -> String {
    hex::encode(Sha256::digest(serde_json::to_vec(v).unwrap_or_default()))
}

/// Everything that goes into a backup, with counts and a digest per section for the integrity check on restore.
fn collect(s: &S, include_vault: bool) -> MiniResult<(Value, Vec<&'static str>)> {
    let kv: Vec<Value> = s
        .store
        .kv_dump()?
        .into_iter()
        .filter(|(ns, ..)| !this_computer(ns))
        .map(|(ns, k, v, at)| json!({ "namespace": ns, "key": k, "value": v, "updatedAt": at }))
        .collect();
    let mut workspaces = s.store.workspace_list()?;
    for workspace in &mut workspaces {
        workspace.folder = None;
    }
    let (activity, activity_cut) = page_activity(s)?;
    let requests = s.store.request_list(None, MAX_REQUESTS)?;
    let requests_cut = requests.len() >= MAX_REQUESTS;
    let requests: Vec<Value> = requests
        .into_iter()
        .filter(|r| r.status != mini_contract::RequestStatus::Pending)
        .map(|r| serde_json::to_value(&r).unwrap_or(Value::Null))
        .collect();
    let (history, history_cut) = page_history(s)?;
    let mut doc = json!({
        "format": DOC_FORMAT,
        "version": DOC_VERSION,
        "createdAt": now_ms(),
        "app": format!("mini {}", env!("CARGO_PKG_VERSION")),
        "workspaces": workspaces, "kv": kv, "activity": activity, "requests": requests, "history": history,
        "appNames": app_names(s, &kv),
    });
    let mut counts = serde_json::Map::new();
    if include_vault {
        let vault = match s.vault.as_ref() {
            Some(v) => v.export_all().map_err(|e| {
                if e.code == ErrorCode::Forbidden {
                    MiniError::new(ErrorCode::Conflict, "The vault is locked. Unlock it first, or make the backup without saved passwords.").with_detail(json!({ "reason": "vault_locked" }))
                } else {
                    e
                }
            })?,
            None => vec![],
        };
        doc["vault"] = Value::Array(vault);
    }
    let mut digests = serde_json::Map::new();
    for sec in SECTIONS {
        if let Some(v) = doc.get(sec) {
            counts.insert(sec.into(), json!(kv_len(v)));
            digests.insert(sec.into(), json!(section_digest(v)));
        }
    }
    doc["counts"] = Value::Object(counts);
    doc["digests"] = Value::Object(digests);
    let older = [(activity_cut, "activity"), (requests_cut, "requests"), (history_cut, "history")].into_iter().filter(|(cut, _)| *cut).map(|(_, name)| name).collect();
    Ok((doc, older))
}

/// The names of the apps whose data is in the file, so a restore can name an app that is not installed there.
fn app_names(s: &S, kv: &[Value]) -> Value {
    let ids: std::collections::BTreeSet<&str> = kv.iter().filter_map(|e| app_of(e["namespace"].as_str()?)).collect();
    let installed = s.store.app_list().unwrap_or_default();
    Value::Object(installed.into_iter().filter(|a| ids.contains(a.id.as_str())).map(|a| (a.id, Value::String(a.manifest.name.clone()))).collect())
}

/// The app whose data a kv namespace (`app:<id>:<workspace>`) holds.
pub(crate) fn app_of(namespace: &str) -> Option<&str> {
    namespace.strip_prefix("app:")?.split(':').next().filter(|id| !id.is_empty())
}

pub(crate) fn kv_len(v: &Value) -> usize {
    v.as_array().map_or(0, Vec::len)
}

/// The newest rows, and whether older ones were left out.
fn page_activity(s: &S) -> MiniResult<(Vec<Value>, bool)> {
    let query = ActivityQuery { limit: 1000, ..Default::default() };
    let mut out = Vec::new();
    let mut cursor: Option<(i64, String)> = None;
    while out.len() < MAX_ACTIVITY {
        let page = s.store.activity_query_page(&query, cursor.as_ref().map(|(at, id)| (*at, id.as_str())))?;
        let Some(last) = page.last() else { break };
        cursor = Some((last.at, last.id.clone()));
        let n = page.len();
        out.extend(page.iter().map(|e| serde_json::to_value(e).unwrap_or(Value::Null)));
        if n < query.limit {
            return Ok((out, false));
        }
    }
    let more = match &cursor {
        Some((at, id)) => !s.store.activity_query_page(&query, Some((*at, id.as_str())))?.is_empty(),
        None => false,
    };
    Ok((out, more))
}

/// The newest rows, and whether older ones were left out.
fn page_history(s: &S) -> MiniResult<(Vec<Value>, bool)> {
    let query = HistoryQuery { limit: 1000, ..Default::default() };
    let mut out = Vec::new();
    let mut cursor: Option<(i64, String)> = None;
    while out.len() < MAX_HISTORY {
        let page = s.store.history_query_page(&query, cursor.as_ref().map(|(at, id)| (*at, id.as_str())))?;
        let Some(last) = page.last() else { break };
        cursor = Some((last.visited_at, last.id.clone()));
        let n = page.len();
        out.extend(page.iter().map(|e| serde_json::to_value(e).unwrap_or(Value::Null)));
        if n < query.limit {
            return Ok((out, false));
        }
    }
    let more = match &cursor {
        Some((at, id)) => !s.store.history_query_page(&query, Some((*at, id.as_str())))?.is_empty(),
        None => false,
    };
    Ok((out, more))
}

// ---------------------------------------------------------------- inspect

/// What a file is (version, how it is sealed), without any secret and without opening it. The CLI asks this to know
/// whether to prompt for a passphrase or a recovery key.
async fn inspect_route(State(_s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    if !c.is_user() {
        return Err(crate::error::forbidden("Only the Mini window or the command line can do this."));
    }
    let bytes = file_bytes(&b)?;
    let info = backup::inspect(&bytes).map_err(|e| ApiError(map(e)))?;
    Ok(Json(serde_json::to_value(info).unwrap_or(Value::Null)))
}
