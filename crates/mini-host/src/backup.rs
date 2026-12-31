//! Encrypted backup of a person's own data (docs/design/data-protection.md § 9, DP8): the `.minibackup` file. The host
//! decrypts what is sealed on this computer, puts it in one document and seals that with a key from a passphrase the
//! person chooses or from their recovery key (container: `mini_seal::backup`). Bringing it back is `restore.rs`.
//!
//! What is in it: everything apps keep in `storage.kv` (notes, tasks, chats, terminal text, projects in Builder), local
//! workspace names without folder paths, activity, decided requests, browsing history, the settings that are not about one
//! computer, the names of the installed apps and the person's own skills ([`carried`]), the pictures Mini keeps for apps
//! ([`pictures`]) and, unless left out, the vault.
//! What is not: the other files on disk (a workspace's folder is the person's own), permissions and rules, website data of
//! the web engine, and the host's own records of this computer ([`this_computer`]).
//!
//! Room: a backup can be hundreds of megabytes, so the document is written section by section and row by row as the JSON text it
//! ends as, never held as values as a whole, and what is done with is dropped before the next copy is made.
//!
//! Who: the Mini window and the CLI (`mini backup`, `mini restore`); the CLI raises an approval like `mini export`.
//! External agents (MCP) cannot. Secrets arrive in the request body only (never a query or a log line).

pub(crate) mod carried;
pub(crate) mod pictures;
pub(crate) mod place;

use crate::dataapi::{release_gate, Gate};
use crate::error::{err, ApiError, ApiResult};
use crate::protect::map;
use crate::state::S;
use axum::extract::{DefaultBodyLimit, State};
use axum::routing::{get, post};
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
/// 2: with the local workspaces. 3: with settings, installed apps, skills, pictures and the workspace in use. An older Mini
/// refuses a newer document by this number, in plain words (`restore::check_doc`), and an older document still opens here.
pub const DOC_VERSION: u64 = 3;
/// Largest backup the restore routes accept (base64 in JSON).
pub(crate) const MAX_UPLOAD: usize = 768 * 1024 * 1024;
/// When a backup was last made (setting, unix milliseconds).
pub(crate) const LAST_AT: &str = "backup.lastAt";
/// The most rows of these kinds in one file, the newest first. The answer says when older ones were left out.
const MAX_ACTIVITY: usize = 20_000;
const MAX_HISTORY: usize = 50_000;
const MAX_REQUESTS: usize = 1000;
pub(crate) const SECTIONS: [&str; 10] = ["workspaces", "kv", "activity", "requests", "history", "vault", "settings", "installed", "skills", "files"];

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/data/backup", post(backup_route))
        .route("/api/v1/data/backup/contents", get(contents_route))
        .route("/api/v1/data/backup/inspect", post(inspect_route).layer(DefaultBodyLimit::max(MAX_UPLOAD)))
        .with_state(state)
}

/// Rows the host keeps about this computer and the copies of apps installed on it. They mean nothing on another one, or later
/// on this one, so a backup does not hold them and a restore skips them in a file that does. The key of the automatic backups
/// must not be in a file it opens. The rows of a data move are here because each app's data version is this computer's own (`apps::migrate`, ruling 29), and the way back of a restore because
/// it holds values the person has replaced since.
const THIS_COMPUTER: [&str; 17] = [
    crate::apps::migrate::JOURNAL_NS,
    crate::stain_origins::NS,
    mini_store::UNDO_NS,
    mini_store::PROBATION_NS,
    crate::receipts::NS,
    crate::autobackup::NS,
    place::NS,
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

/// The file of a request, taken out of it: a backup can be large, and nobody needs its text once it is read.
pub(crate) fn file_bytes(b: &mut Value) -> Result<Vec<u8>, ApiError> {
    let f = match b["file"].take() {
        Value::String(f) => f,
        _ => return Err(err(ErrorCode::InvalidInput, "Send the backup file as base64 in `file`.")),
    };
    base64::engine::general_purpose::STANDARD.decode(f).map_err(|_| err(ErrorCode::InvalidInput, "The backup file is not valid base64."))
}

// ---------------------------------------------------------------- backup

async fn backup_route(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<axum::response::Response> {
    use axum::response::IntoResponse;
    let with = Contents { vault: if b["includeVault"].as_bool().unwrap_or(true) { Vault::Include } else { Vault::LeaveOut }, pictures: b["includePictures"].as_bool().unwrap_or(true) };
    let bind = json!({ "backup": { "vault": with.vault == Vault::Include, "pictures": with.pictures } });
    let via = match release_gate(&s, &c, &b, "data.backup", "Back up all your Mini data to an encrypted file", "Back up my data", bind, false).await? {
        Gate::Pending(r) => return Ok(r),
        Gate::Pass(v) => v,
    };
    let secret = secret_of(&b)?;
    let st = s.clone();
    let Made { bytes, counts, left_out, info } = blocking(move || create(&st, &secret, with)).await?;
    s.store.setting_set(LAST_AT, &json!(now_ms()))?;
    s.log(&c.actor, None, "data.backup", Some("data.backup"), "Made an encrypted backup", "ok", json!({ "via": via, "counts": counts, "vault": with.vault == Vault::Include, "bytes": bytes.len() }), None, None);
    let about = json!({ "bytes": bytes.len(), "counts": counts, "olderLeftOut": left_out.older, "picturesLeftOut": left_out.pictures, "unreadable": left_out.unreadable, "info": info });
    Ok(with_file(bytes, &about).into_response())
}

/// `about` with the file as base64 in `file`, written out in pieces: whole, the text and the answer around it would each be larger
/// than the backup itself.
fn with_file(bytes: Vec<u8>, about: &Value) -> axum::response::Response {
    // A multiple of three, so that the pieces read as one text.
    const PIECE: usize = 768 * 1024;
    let start = "{\"file\":\"";
    let end = format!("\",{}", about.to_string().trim_start_matches('{'));
    let length = start.len() + bytes.len().div_ceil(3) * 4 + end.len();
    let bytes = axum::body::Bytes::from(bytes);
    let pieces = (0..bytes.len()).step_by(PIECE).map(move |at| base64::engine::general_purpose::STANDARD.encode(&bytes[at..bytes.len().min(at + PIECE)]));
    let all = std::iter::once(start.to_string()).chain(pieces).chain(std::iter::once(end)).map(Ok::<_, std::convert::Infallible>);
    let mut answer = axum::response::Response::new(axum::body::Body::from_stream(futures_util::stream::iter(all)));
    answer.headers_mut().insert(axum::http::header::CONTENT_TYPE, axum::http::HeaderValue::from_static("application/json"));
    answer.headers_mut().insert(axum::http::header::CONTENT_LENGTH, length.into());
    answer
}

/// What a backup made now would hold beside the data of apps, for the window that makes one: counts and sizes, no names.
async fn contents_route(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    if !c.is_user() {
        return Err(crate::error::forbidden("Only the Mini window or the command line can do this."));
    }
    let seen = blocking(move || {
        let mut named = pictures::Named::new(&s.store.workspace_list()?);
        s.store.kv_dump_each(|ns, _, v, _| {
            named.note(ns, &v);
            Ok(())
        })?;
        let chosen = named.choose();
        Ok(json!({
            "pictures": { "count": chosen.count(), "bytes": chosen.bytes, "leftOut": chosen.left_out, "leftOutBytes": chosen.left_out_bytes },
            "skills": carried::skills(&s).len(),
        }))
    })
    .await?;
    Ok(Json(seen))
}

struct Made {
    bytes: Vec<u8>,
    counts: Value,
    left_out: LeftOut,
    info: Value,
}

/// Build the document, seal it. Blocking (JSON of everything, Argon2id for a passphrase).
fn create(s: &S, secret: &Secret, with: Contents) -> MiniResult<Made> {
    if let Secret::Recovery(k) = secret {
        must_be_mine(s, k)?;
    }
    let Document { plain, counts, left_out, .. } = document(s, with)?;
    let bytes = seal(&plain, &as_backup_secret(secret))?;
    let info = serde_json::to_value(backup::inspect(&bytes).map_err(map)?).unwrap_or(Value::Null);
    Ok(Made { bytes, counts, left_out, info })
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

/// What the person wants in the file.
#[derive(Clone, Copy)]
pub(crate) struct Contents {
    pub vault: Vault,
    pub pictures: bool,
}

/// What did not fit.
pub(crate) struct LeftOut {
    /// The sections that were too long for one file, so their oldest rows are not in it.
    pub older: Vec<&'static str>,
    /// Pictures past the most a backup takes, the oldest.
    pub pictures: usize,
    /// Rows of apps' data that could not be read: the disk damaged them.
    pub unreadable: usize,
}

/// What goes into the file, before it is sealed.
pub(crate) struct Document {
    pub plain: Zeroizing<Vec<u8>>,
    pub counts: Value,
    pub left_out: LeftOut,
    /// Whether the vault is in it.
    pub vault: bool,
}

pub(crate) fn document(s: &S, with: Contents) -> MiniResult<Document> {
    // Read first: it can be locked, and then nothing else was in vain.
    let vault = match (with.vault, read_vault(s, with.vault)) {
        (Vault::IfOpen, Err(e)) if e.detail.as_ref().is_some_and(|d| d["reason"] == "vault_locked") => None,
        (_, read) => read?,
    };
    collect(s, vault, with.pictures)
}

fn read_vault(s: &S, vault: Vault) -> MiniResult<Option<Vec<Value>>> {
    if vault == Vault::LeaveOut {
        return Ok(None);
    }
    let Some(v) = s.vault.as_ref() else { return Ok(Some(vec![])) };
    v.export_all().map(Some).map_err(|e| {
        if e.code == ErrorCode::Forbidden {
            MiniError::new(ErrorCode::Conflict, "The vault is locked. Unlock it first, or make the backup without saved passwords.").with_detail(json!({ "reason": "vault_locked" }))
        } else {
            e
        }
    })
}

pub(crate) fn seal(plain: &[u8], secret: &BackupSecret<'_>) -> MiniResult<Vec<u8>> {
    backup::seal(plain, secret, &SealOptions::new(&format!("mini {}", env!("CARGO_PKG_VERSION")))).map_err(map)
}

/// The hash of a section as it is written. Fed piece by piece: a section can be most of the file.
pub(crate) fn section_digest(v: &Value) -> String {
    struct Feed(Sha256);
    impl std::io::Write for Feed {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0.update(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut feed = std::io::BufWriter::with_capacity(64 * 1024, Feed(Sha256::new()));
    let _ = serde_json::to_writer(&mut feed, v);
    feed.into_inner().map(|f| hex::encode(f.0.finalize())).unwrap_or_default()
}

/// The document as it is written: each section one JSON list, with its length and its hash kept for the end.
struct Writer {
    out: Zeroizing<Vec<u8>>,
    counts: serde_json::Map<String, Value>,
    digests: serde_json::Map<String, Value>,
}

impl std::io::Write for Writer {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        // Growing by doubling would take twice the backup's size at its largest.
        if self.out.capacity() - self.out.len() < b.len() {
            let more = b.len().max(self.out.len() / 4).max(1 << 20);
            self.out.reserve_exact(more);
        }
        self.out.extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn unwritten(e: impl std::fmt::Display) -> MiniError {
    MiniError::internal(e.to_string())
}

impl Writer {
    fn field(&mut self, name: &str, v: &Value) -> MiniResult<()> {
        self.name(name)?;
        serde_json::to_writer(self, v).map_err(unwritten)
    }

    fn name(&mut self, name: &str) -> MiniResult<()> {
        use std::io::Write;
        let before = if self.out.is_empty() { '{' } else { ',' };
        write!(self, "{before}\"{name}\":").map_err(unwritten)
    }

    /// `rows` hands over one row after the other.
    fn section(&mut self, name: &str, rows: impl FnOnce(&mut dyn FnMut(Value) -> MiniResult<()>) -> MiniResult<()>) -> MiniResult<()> {
        self.name(name)?;
        let start = self.out.len();
        let mut n = 0usize;
        std::io::Write::write_all(self, b"[").map_err(unwritten)?;
        rows(&mut |row| {
            if n > 0 {
                std::io::Write::write_all(self, b",").map_err(unwritten)?;
            }
            n += 1;
            serde_json::to_writer(&mut *self, &row).map_err(unwritten)
        })?;
        std::io::Write::write_all(self, b"]").map_err(unwritten)?;
        self.digests.insert(name.into(), json!(hex::encode(Sha256::digest(&self.out[start..]))));
        self.counts.insert(name.into(), json!(n));
        Ok(())
    }

    fn list(&mut self, name: &str, rows: impl IntoIterator<Item = Value>) -> MiniResult<()> {
        self.section(name, |put| rows.into_iter().try_for_each(put))
    }
}

/// Everything that goes into a backup, with counts and a digest per section for the integrity check on restore.
fn collect(s: &S, vault: Option<Vec<Value>>, with_pictures: bool) -> MiniResult<Document> {
    let mut w = Writer { out: Zeroizing::new(Vec::new()), counts: Default::default(), digests: Default::default() };
    w.field("format", &json!(DOC_FORMAT))?;
    w.field("version", &json!(DOC_VERSION))?;
    w.field("createdAt", &json!(now_ms()))?;
    w.field("app", &json!(format!("mini {}", env!("CARGO_PKG_VERSION"))))?;
    let mut workspaces = s.store.workspace_list()?;
    let mut named = pictures::Named::new(&workspaces);
    let active = s.current_context()?.workspace;
    if workspaces.iter().any(|ws| ws.id == active) {
        w.field("activeWorkspace", &json!(active))?;
    }
    for workspace in &mut workspaces {
        workspace.folder = None;
    }
    w.list("workspaces", workspaces.iter().map(|ws| serde_json::to_value(ws).unwrap_or(Value::Null)))?;
    let mut apps = std::collections::BTreeSet::new();
    let mut unreadable = 0;
    w.section("kv", |put| {
        unreadable = s.store.kv_dump_each(|ns, k, v, at| {
            if this_computer(ns) {
                return Ok(());
            }
            if let Some(id) = app_of(ns).filter(|id| !apps.contains(*id)) {
                apps.insert(id.to_string());
            }
            if with_pictures {
                named.note(ns, &v);
            }
            put(json!({ "namespace": ns, "key": k, "value": v, "updatedAt": at }))
        })?;
        Ok(())
    })?;
    let ((activity, requests, history, settings), passed_over) = mini_store::counting_passed_over(|| {
        (page_activity(s), s.store.request_list(None, MAX_REQUESTS), page_history(s), carried::settings(s))
    });
    let unreadable = unreadable + passed_over;
    if unreadable > 0 {
        tracing::warn!(unreadable, "rows that could not be read are not in the backup");
    }
    let mut left_out = LeftOut { older: vec![], pictures: 0, unreadable };
    let (activity, activity_cut) = activity?;
    w.list("activity", activity)?;
    let requests = requests?;
    let requests_cut = requests.len() >= MAX_REQUESTS;
    w.list("requests", requests.into_iter().filter(|r| r.status != mini_contract::RequestStatus::Pending).map(|r| serde_json::to_value(&r).unwrap_or(Value::Null)))?;
    let (history, history_cut) = history?;
    w.list("history", history)?;
    left_out.older = [(activity_cut, "activity"), (requests_cut, "requests"), (history_cut, "history")].into_iter().filter(|(cut, _)| *cut).map(|(_, name)| name).collect();
    w.list("settings", settings?)?;
    w.list("installed", carried::installed(s)?)?;
    w.list("skills", carried::skills(s))?;
    if with_pictures {
        let chosen = named.choose();
        left_out.pictures = chosen.left_out;
        w.list("files", chosen.rows())?;
    }
    let has_vault = vault.is_some();
    if let Some(items) = vault {
        w.list("vault", items)?;
    }
    w.field("appNames", &app_names(s, &apps))?;
    let counts = Value::Object(std::mem::take(&mut w.counts));
    w.field("counts", &counts)?;
    let digests = Value::Object(std::mem::take(&mut w.digests));
    w.field("digests", &digests)?;
    std::io::Write::write_all(&mut w, b"}").map_err(unwritten)?;
    Ok(Document { plain: w.out, counts, left_out, vault: has_vault })
}

/// The names of the apps whose data is in the file, so a restore can name an app that is not installed there.
fn app_names(s: &S, ids: &std::collections::BTreeSet<String>) -> Value {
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
async fn inspect_route(State(_s): State<S>, c: Caller, Json(mut b): Json<Value>) -> ApiResult<Json<Value>> {
    if !c.is_user() {
        return Err(crate::error::forbidden("Only the Mini window or the command line can do this."));
    }
    let bytes = file_bytes(&mut b)?;
    let info = backup::inspect(&bytes).map_err(|e| ApiError(map(e)))?;
    Ok(Json(serde_json::to_value(info).unwrap_or(Value::Null)))
}
