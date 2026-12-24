//! Encrypted backup and restore of a person's own data (docs/design/data-protection.md § 9, DP8): the `.minibackup`
//! file. The host decrypts what is sealed on this computer, puts it in one document and seals that with a key
//! from a passphrase the person chooses or from their recovery key (container: `mini_seal::backup`). Restoring
//! opens the file with the same secret and writes everything back, sealed again under *this* computer's keys,
//! so a backup restores onto a new machine that has none of the old keys.
//!
//! What is in it: sealed app data (`storage.kv`), local workspace identities without folder paths, activity,
//! decided requests, browsing history and, unless left out, the vault. What is not: settings, installed apps, permissions and
//! rules (they are not private content and are set up again on a new computer), Notes (plain files the person
//! already has), website data of the web engine, Labs Stain's origin index (kv `core:stain-origins`, a day's memory of this
//! device's agent runs).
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
use mini_contract::{now_ms, ActivityEvent, ApprovalRequest, ErrorCode, Event, MiniError, MiniResult};
use mini_seal::backup::{self, BackupSecret, SealOptions};
use mini_seal::recovery::RecoveryKey;
use mini_store::{ActivityQuery, HistoryEntry, HistoryQuery, LocalWorkspace};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use zeroize::Zeroizing;

use crate::auth::Caller;

pub const DOC_FORMAT: &str = "mini-backup-data";
pub const DOC_VERSION: u64 = 2;
/// Largest backup the restore route accepts (base64 in JSON).
const MAX_UPLOAD: usize = 768 * 1024 * 1024;
const SECTIONS: [&str; 6] = ["workspaces", "kv", "activity", "requests", "history", "vault"];

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/data/backup", post(backup_route))
        .route("/api/v1/data/backup/inspect", post(inspect_route).layer(DefaultBodyLimit::max(MAX_UPLOAD)))
        .route("/api/v1/data/restore", post(restore_route).layer(DefaultBodyLimit::max(MAX_UPLOAD)))
        .with_state(state)
}

/// The secret in a request body: `{passphrase}` or `{recoveryKey}`, exactly one.
enum Secret {
    Passphrase(Zeroizing<String>),
    Recovery(RecoveryKey),
}

fn secret_of(b: &Value) -> Result<Secret, ApiError> {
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

fn as_backup_secret(s: &Secret) -> BackupSecret<'_> {
    match s {
        Secret::Passphrase(p) => BackupSecret::Passphrase(p.as_str()),
        Secret::Recovery(k) => BackupSecret::Recovery(k),
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> MiniResult<T> + Send + 'static) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(f).await.map_err(|e| err(ErrorCode::Internal, e.to_string()))?.map_err(ApiError)
}

fn file_bytes(b: &Value) -> Result<Vec<u8>, ApiError> {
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
    let (bytes, counts, info) = blocking(move || create(&st, &secret, include_vault)).await?;
    s.store.setting_set("backup.lastAt", &json!(now_ms()))?;
    s.log(&c.actor, None, "data.backup", Some("data.backup"), "Made an encrypted backup", "ok", json!({ "via": via, "counts": counts, "vault": include_vault, "bytes": bytes.len() }), None, None);
    Ok(Json(json!({
        "file": base64::engine::general_purpose::STANDARD.encode(&bytes),
        "bytes": bytes.len(),
        "counts": counts,
        "info": info,
    }))
    .into_response())
}

/// Build the document, seal it. Blocking (JSON of everything, Argon2id for a passphrase).
fn create(s: &S, secret: &Secret, include_vault: bool) -> MiniResult<(Vec<u8>, Value, Value)> {
    if let Secret::Recovery(k) = secret {
        // A backup sealed with a recovery key that is not this computer's would be unreadable by the person later.
        if !s.protection.is_my_recovery_key(k) {
            return Err(MiniError::new(ErrorCode::InvalidInput, "That is not this computer's recovery key. Check the key check on your saved sheet, or use a passphrase.").with_detail(json!({ "reason": "not_my_recovery_key" })));
        }
    }
    let doc = Zeroizing::new(serde_json::to_vec(&collect(s, include_vault)?).map_err(|e| MiniError::internal(e.to_string()))?);
    let counts = serde_json::from_slice::<Value>(&doc).map_err(|e| MiniError::internal(e.to_string()))?["counts"].clone();
    let producer = format!("mini {}", env!("CARGO_PKG_VERSION"));
    let bytes = backup::seal(&doc, &as_backup_secret(secret), &SealOptions::new(&producer)).map_err(map)?;
    let info = serde_json::to_value(backup::inspect(&bytes).map_err(map)?).unwrap_or(Value::Null);
    Ok((bytes, counts, info))
}

fn section_digest(v: &Value) -> String {
    hex::encode(Sha256::digest(serde_json::to_vec(v).unwrap_or_default()))
}

/// Everything that goes into a backup, with counts and a digest per section for the integrity check on restore.
fn collect(s: &S, include_vault: bool) -> MiniResult<Value> {
    // Labs Stain's origin index is a day's memory of one device's agent runs, never carried to another computer.
    let kv: Vec<Value> = s
        .store
        .kv_dump()?
        .into_iter()
        .filter(|(ns, ..)| ns != crate::stain_origins::NS)
        .map(|(ns, k, v, at)| json!({ "namespace": ns, "key": k, "value": v, "updatedAt": at }))
        .collect();
    let mut workspaces = s.store.workspace_list()?;
    for workspace in &mut workspaces {
        workspace.folder = None;
    }
    let activity = page_activity(s)?;
    let requests: Vec<Value> = s
        .store
        .request_list(None, 1000)?
        .into_iter()
        .filter(|r| r.status != mini_contract::RequestStatus::Pending)
        .map(|r| serde_json::to_value(&r).unwrap_or(Value::Null))
        .collect();
    let history = page_history(s)?;
    let mut doc = json!({
        "format": DOC_FORMAT,
        "version": DOC_VERSION,
        "createdAt": now_ms(),
        "app": format!("mini {}", env!("CARGO_PKG_VERSION")),
        "workspaces": workspaces, "kv": kv, "activity": activity, "requests": requests, "history": history,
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
    Ok(doc)
}

fn kv_len(v: &Value) -> usize {
    v.as_array().map_or(0, Vec::len)
}

fn page_activity(s: &S) -> MiniResult<Vec<Value>> {
    let query = ActivityQuery { limit: 1000, ..Default::default() };
    let mut out = Vec::new();
    let mut cursor: Option<(i64, String)> = None;
    while out.len() < 20_000 {
        let page = s.store.activity_query_page(&query, cursor.as_ref().map(|(at, id)| (*at, id.as_str())))?;
        let Some(last) = page.last() else { break };
        cursor = Some((last.at, last.id.clone()));
        let n = page.len();
        out.extend(page.iter().map(|e| serde_json::to_value(e).unwrap_or(Value::Null)));
        if n < query.limit {
            break;
        }
    }
    Ok(out)
}

fn page_history(s: &S) -> MiniResult<Vec<Value>> {
    let query = HistoryQuery { limit: 1000, ..Default::default() };
    let mut out = Vec::new();
    let mut cursor: Option<(i64, String)> = None;
    while out.len() < 50_000 {
        let page = s.store.history_query_page(&query, cursor.as_ref().map(|(at, id)| (*at, id.as_str())))?;
        let Some(last) = page.last() else { break };
        cursor = Some((last.visited_at, last.id.clone()));
        let n = page.len();
        out.extend(page.iter().map(|e| serde_json::to_value(e).unwrap_or(Value::Null)));
        if n < query.limit {
            break;
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------- inspect and restore

/// What the file says about itself, without a secret: how it is sealed and when it was made. Lets the restore
/// screen ask for the right thing.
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

async fn restore_route(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<axum::response::Response> {
    use axum::response::IntoResponse;
    let bytes = file_bytes(&b)?;
    // Header first: a file that is not a backup (or too new) should not raise an approval.
    backup::inspect(&bytes).map_err(|e| ApiError(map(e)))?;
    let bind = json!({ "restore": hex::encode(&Sha256::digest(&bytes)[..8]) });
    let via = match release_gate(&s, &c, &b, "data.restore", "Restore your data from a Mini backup (adds to what is here)", "Restore from a backup", bind, false).await? {
        Gate::Pending(r) => return Ok(r),
        Gate::Pass(v) => v,
    };
    let secret = secret_of(&b)?;
    let st = s.clone();
    let report = blocking(move || restore(&st, &bytes, &secret)).await?;
    s.log(&c.actor, None, "data.restore", Some("data.restore"), "Restored data from a backup", "ok", json!({ "via": via, "report": report }), None, None);
    s.emit(Event::new("data.restored", json!({ "report": report })));
    Ok(Json(json!({ "restored": report })).into_response())
}

/// Open, check, write back. Blocking. Existing rows are never overwritten by older copies; ids that exist are skipped.
fn restore(s: &S, bytes: &[u8], secret: &Secret) -> MiniResult<Value> {
    if !s.store.protection().is_ready() {
        return Err(mini_store::protect::locked_error(&s.store.protection().lock_reason().unwrap_or_default()));
    }
    let plain = backup::open(bytes, &as_backup_secret(secret)).map_err(map)?;
    let doc: Value = serde_json::from_slice(&plain).map_err(|_| MiniError::new(ErrorCode::InvalidInput, "This backup opened but its contents are not readable. It may be damaged.").with_detail(json!({ "reason": "bad_backup" })))?;
    check_doc(&doc)?;
    let arr = |k: &str| doc[k].as_array().cloned().unwrap_or_default();

    // App data is kept in the shape of a data version (Task 13, ruling 29). An app whose data in the backup is in another shape than
    // its data here is left out (mixing the two would leave rows no version can read), and the report names it; so is an app whose
    // data is being moved to a new version right now. The data-version and migration-journal rows describe this computer's data
    // and are never taken from a backup.
    use crate::apps::migrate::{DATA_VERSION_NS, JOURNAL_NS};
    let kv = arr("kv");
    let backup_version = |id: &str| {
        kv.iter()
            .find(|e| e["namespace"].as_str() == Some(DATA_VERSION_NS) && e["key"].as_str() == Some(id))
            .and_then(|e| e["value"].as_u64())
            .map_or(0, |v| v as u32)
    };
    let mut left_out: BTreeMap<String, String> = Default::default();
    let mut kept: Vec<&Value> = Vec::with_capacity(kv.len());
    for e in &kv {
        let Some(ns) = e["namespace"].as_str() else { continue };
        if ns == DATA_VERSION_NS || ns == JOURNAL_NS || ns == crate::stain_origins::NS {
            continue;
        }
        let Some(app_id) = ns.strip_prefix("app:").and_then(|r| r.split(':').next()) else {
            kept.push(e);
            continue;
        };
        if left_out.contains_key(app_id) {
            continue;
        }
        let (theirs, ours) = (backup_version(app_id), crate::apps::migrate::recorded(s, app_id)?);
        if theirs != ours {
            left_out.insert(app_id.to_string(), format!("its data in the backup is data version {theirs} and here it is data version {ours}, so the backup's copy was left out"));
            continue;
        }
        match crate::apps::migrate::app_write(s, app_id, || Ok(())) {
            Err(e) if crate::apps::migrate::is_updating(&e) => {
                left_out.insert(app_id.to_string(), format!("{} Restore the backup again afterwards to bring its data back.", e.message));
            }
            Err(e) => return Err(e),
            Ok(()) => kept.push(e),
        }
    }
    // The workspaces and the kept rows go in one transaction. It runs under the migration registry's read lock (`app_write` of an
    // id no app has), so no app's data can start moving while it writes. The registry lock is not re-entrant, so the per-app
    // check above runs before it: a move that starts between that check and this line is not caught (see the merge report).
    let restored = crate::apps::migrate::app_write(s, "", || restore_workspace_data(s, &doc, &kept, kv.len()));
    // The restore's transaction writes workspaces without moving the store's workspace revision.
    s.forget_cached_workspaces();
    let mut report = restored?;
    let left_out: Vec<Value> = left_out.into_iter().map(|(app, why)| json!({ "appId": app, "why": why })).collect();
    report["kv"]["appsLeftOut"] = Value::Array(left_out);

    let (mut done, mut skipped) = (0, 0);
    for e in arr("activity") {
        match serde_json::from_value::<ActivityEvent>(e) {
            Ok(ev) => if s.store.activity_import(&ev)? { done += 1 } else { skipped += 1 },
            Err(_) => skipped += 1,
        }
    }
    report["activity"] = json!({ "restored": done, "skipped": skipped });

    let (mut done, mut skipped) = (0, 0);
    for e in arr("requests") {
        match serde_json::from_value::<ApprovalRequest>(e) {
            Ok(r) => if s.store.request_import(&r)? { done += 1 } else { skipped += 1 },
            Err(_) => skipped += 1,
        }
    }
    report["requests"] = json!({ "restored": done, "skipped": skipped });

    let (mut done, mut skipped) = (0, 0);
    for e in arr("history") {
        match serde_json::from_value::<HistoryEntry>(e) {
            Ok(h) => if s.store.history_import(&h)? { done += 1 } else { skipped += 1 },
            Err(_) => skipped += 1,
        }
    }
    report["history"] = json!({ "restored": done, "skipped": skipped });

    if doc.get("vault").is_some() {
        let vault = s.vault()?;
        let (mut done, mut skipped) = (0, 0);
        for it in arr("vault") {
            match vault.import_item(it) {
                Ok(true) => done += 1,
                Ok(false) => skipped += 1,
                Err(e) if e.code == ErrorCode::Forbidden => return Err(MiniError::new(ErrorCode::Conflict, "The vault is locked. Unlock it, then restore again (nothing was added to it).").with_detail(json!({ "reason": "vault_locked", "restored": report }))),
                Err(_) => skipped += 1,
            }
        }
        report["vault"] = json!({ "restored": done, "skipped": skipped });
    }
    let _ = s.store.checkpoint();
    Ok(report)
}

/// `rows` are the backup's KV rows that may be written (out of `total`); the rest count as skipped.
fn restore_workspace_data(s: &S, doc: &Value, rows: &[&Value], total: usize) -> MiniResult<Value> {
    let mut workspaces = BTreeMap::new();
    if let Some(section) = doc.get("workspaces") {
        let named: Vec<LocalWorkspace> = serde::Deserialize::deserialize(section).map_err(|_| bad_backup("the local workspaces could not be read"))?;
        for ws in named {
            if workspace_suffix(&ws.id).is_none() || ws.name.trim().is_empty() || ws.name.chars().count() > 80 {
                return Err(bad_backup("a local workspace has an invalid id or name"));
            }
            if workspaces.insert(ws.id.clone(), ws).is_some() {
                return Err(bad_backup("a local workspace appears twice"));
            }
        }
    }

    let mut kv = Vec::with_capacity(rows.len());
    for e in rows.iter().copied() {
        let (Some(ns), Some(key)) = (e["namespace"].as_str(), e["key"].as_str()) else { continue };
        if let Some((_, id)) = ns.strip_prefix("app:").and_then(|ns| ns.split_once(':')).filter(|(app, id)| !app.is_empty() && mini_contract::is_personal_workspace_id(id)) {
            let suffix = workspace_suffix(id).ok_or_else(|| bad_backup("an app refers to an invalid local workspace id"))?;
            // Version 1 did not store workspaces. Kept KV for a deleted workspace also has no metadata.
            workspaces.entry(id.to_owned()).or_insert_with(|| LocalWorkspace {
                id: id.to_owned(),
                name: format!("Recovered workspace ({})", &suffix[suffix.len().saturating_sub(8)..]),
                folder: None,
                created_at: now_ms(),
            });
        }
        kv.push((ns, key, &e["value"], e["updatedAt"].as_i64().unwrap_or(0)));
    }
    let workspace_total = workspaces.len();
    let (workspaces, kv) = s.store.workspace_data_import(workspaces.into_values(), kv)?;
    if workspaces > 0 {
        s.emit(Event::new("contexts.changed", json!({ "restored": workspaces })));
    }
    Ok(json!({
        "workspaces": { "restored": workspaces, "skipped": workspace_total - workspaces },
        "kv": { "restored": kv, "skipped": total - kv },
    }))
}

fn workspace_suffix(id: &str) -> Option<&str> {
    id.strip_prefix("local:").filter(|suffix| {
        (1..=64).contains(&suffix.len()) && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    })
}

fn bad_backup(why: &str) -> MiniError {
    MiniError::new(ErrorCode::InvalidInput, format!("This backup is damaged: {why}.")).with_detail(json!({ "reason": "bad_backup" }))
}

/// Format, version, and that counts and digests match what was written: a backup that opens but disagrees with itself is refused.
fn check_doc(doc: &Value) -> MiniResult<()> {
    if doc["format"] != DOC_FORMAT {
        return Err(bad_backup("it does not hold Mini data"));
    }
    match doc["version"].as_u64() {
        Some(v) if v > DOC_VERSION => return Err(MiniError::new(ErrorCode::InvalidInput, "This backup was made by a newer version of Mini. Update Mini to restore it.").with_detail(json!({ "reason": "backup_too_new" }))),
        Some(2) if !doc["workspaces"].is_array() => return Err(bad_backup("the local workspaces section is missing or is not a list")),
        Some(1..=DOC_VERSION) => {}
        _ => return Err(bad_backup("no supported document version")),
    }
    for sec in SECTIONS {
        match (doc.get(sec), doc["digests"].get(sec)) {
            (Some(v), Some(d)) => {
                if d.as_str() != Some(section_digest(v).as_str()) {
                    return Err(bad_backup(&format!("the {sec} section does not match its check")));
                }
                if doc["counts"][sec].as_u64() != Some(kv_len(v) as u64) {
                    return Err(bad_backup(&format!("the {sec} count is wrong")));
                }
            }
            (None, None) => {}
            _ => return Err(bad_backup(&format!("the {sec} section and its check disagree"))),
        }
    }
    Ok(())
}
