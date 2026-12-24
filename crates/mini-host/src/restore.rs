//! Bringing a `.minibackup` back (docs/design/data-protection.md § 9, DP8): look inside, restore, and undo.
//!
//! * `POST /data/restore/preview` opens the file and counts, for each app, what a restore would add, what is here
//!   already and what differs. Nothing is written; names of apps and workspaces and counts leave, never content.
//! * `POST /data/restore` opens the file with the same secret and writes the chosen parts, sealed again under *this*
//!   computer's keys, so a backup restores onto a new machine that has none of the old keys. What is here stays, unless
//!   the caller asks for `whenDifferent: "newer"`.
//! * `POST /data/restore/undo` takes the last restore back (the list is kept by `mini_store::restore_undo`).
//! * `GET /data/backup` says when a backup was last made and which restore can be undone.
//!
//! App data is kept in the shape of a data version (Task 13, ruling 29). An app whose data in the backup is in another
//! shape than its data here is left out, because no version could read the mix; so is one whose data is being moved to a
//! new version right now. The answer names it with a reason a person can act on.
//!
//! Who: as for a backup (`backup.rs`). The CLI's approval is bound to the file and to the choices.

use crate::auth::Caller;
use crate::backup::{app_of, as_backup_secret, blocking, file_bytes, kv_len, secret_of, section_digest, this_computer, Secret, DOC_FORMAT, DOC_VERSION, LAST_AT, MAX_UPLOAD, SECTIONS};
use crate::dataapi::{release_gate, Gate};
use crate::error::{forbidden, ApiError, ApiResult};
use crate::protect::map;
use crate::state::S;
use axum::extract::{DefaultBodyLimit, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{now_ms, ActivityEvent, ApprovalRequest, ErrorCode, Event, MiniError, MiniResult, ScopeKind};
use mini_seal::backup;
use mini_store::{HistoryEntry, LocalWorkspace, RestoreDone, RestoreInput, RestoreOptions, RestoreRow, RestoreTable, RowState, UndoRecord, UNDO_KEEP_MS, UNDO_MAX_BYTES};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// The id, in `apps` and in the preview, of what Mini itself keeps beside the apps: schedules, sidebar lists, usage.
pub const MINI: &str = "core";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/data/backup", get(status_route))
        .route("/api/v1/data/restore", post(restore_route).layer(DefaultBodyLimit::max(MAX_UPLOAD)))
        .route("/api/v1/data/restore/preview", post(preview_route).layer(DefaultBodyLimit::max(MAX_UPLOAD)))
        .route("/api/v1/data/restore/undo", post(undo_route))
        .with_state(state)
}

// ---------------------------------------------------------------- what the caller chose

/// Which parts of the file to restore, and what wins where something differs.
#[derive(Default)]
struct Choice {
    /// App ids ([`MINI`] for Mini's own); `None` is all of them.
    apps: Option<BTreeSet<String>>,
    /// Names from [`SECTIONS`]; `None` is all of them.
    sections: Option<BTreeSet<String>>,
    newer_wins: bool,
    without_way_back: bool,
}

impl Choice {
    fn of(b: &Value) -> Result<Choice, ApiError> {
        let names = |field: &str| -> Result<Option<BTreeSet<String>>, ApiError> {
            match &b[field] {
                Value::Null => Ok(None),
                Value::Array(a) => a
                    .iter()
                    .map(|v| v.as_str().map(String::from))
                    .collect::<Option<BTreeSet<_>>>()
                    .map(Some)
                    .ok_or_else(|| ApiError(MiniError::invalid(format!("`{field}` is a list of names.")))),
                _ => Err(ApiError(MiniError::invalid(format!("`{field}` is a list of names.")))),
            }
        };
        let sections = names("sections")?;
        if let Some(unknown) = sections.iter().flatten().find(|x| !SECTIONS.contains(&x.as_str())) {
            return Err(ApiError(MiniError::invalid(format!("`sections` does not know \"{unknown}\". It takes {}.", SECTIONS.join(", ")))));
        }
        let newer_wins = match b["whenDifferent"].as_str() {
            Some("newer") => true,
            Some("keep") => false,
            None if b["whenDifferent"].is_null() => false,
            _ => return Err(ApiError(MiniError::invalid("`whenDifferent` is \"keep\" or \"newer\"."))),
        };
        Ok(Choice { apps: names("apps")?, sections, newer_wins, without_way_back: b["withoutWayBack"] == true })
    }

    fn section(&self, name: &str) -> bool {
        self.sections.as_ref().is_none_or(|s| s.contains(name))
    }

    /// Whether to take a kv row. The names of the agent's runs belong to the visits they are shown with.
    fn row(&self, group: &Group<'_>) -> bool {
        match group {
            Group::Runs => self.section("history"),
            Group::Mini => self.section("kv") && self.apps.as_ref().is_none_or(|a| a.contains(MINI)),
            Group::App(id) => self.section("kv") && self.apps.as_ref().is_none_or(|a| a.contains(*id)),
        }
    }

    /// The approval the CLI asks for says what will happen, and covers exactly these choices.
    fn summary(&self) -> String {
        let what = if self.newer_wins { "adds to what is here, and replaces what is older here with the backup's newer copy" } else { "adds to what is here and replaces nothing" };
        let end = if self.without_way_back { ". It may not be possible to undo this" } else { "" };
        format!("Restore your data from a Mini backup ({what}){end}")
    }

    fn bind(&self, file: &str) -> Value {
        json!({ "restore": file, "apps": self.apps, "sections": self.sections, "newer": self.newer_wins, "withoutWayBack": self.without_way_back })
    }
}

/// Whose kv row it is.
enum Group<'a> {
    App(&'a str),
    Mini,
    /// The names of the agent's runs, shown in the browsing history.
    Runs,
}

fn group_of(namespace: &str) -> Group<'_> {
    match app_of(namespace) {
        Some(id) => Group::App(id),
        None if namespace == crate::retention::RUN_NAMES_NS => Group::Runs,
        None => Group::Mini,
    }
}

// ---------------------------------------------------------------- opening the file

/// Open and check. Blocking (Argon2id for a passphrase). A wrong secret, a damaged file or a newer one ends here.
fn open(s: &S, bytes: &[u8], secret: &Secret) -> MiniResult<Value> {
    ready(s)?;
    let plain = backup::open(bytes, &as_backup_secret(secret)).map_err(map)?;
    let doc: Value = serde_json::from_slice(&plain).map_err(|_| MiniError::new(ErrorCode::InvalidInput, "This backup opened but its contents are not readable. It may be damaged.").with_detail(json!({ "reason": "bad_backup" })))?;
    check_doc(&doc)?;
    Ok(doc)
}

fn ready(s: &S) -> MiniResult<()> {
    if s.store.protection().is_ready() {
        return Ok(());
    }
    Err(mini_store::protect::locked_error(&s.store.protection().lock_reason().unwrap_or_default()))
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

fn list<'a>(doc: &'a Value, section: &str) -> &'a [Value] {
    doc[section].as_array().map_or(&[], Vec::as_slice)
}

/// The kv rows of the file that can be written here, and the apps that are left out.
struct Rows<'a> {
    rows: Vec<RestoreRow<'a>>,
    left_out: BTreeMap<&'a str, LeftOut>,
}

struct LeftOut {
    entries: usize,
    reason: &'static str,
    why: String,
}

/// Sort the file's kv rows by whether they can come back. `moving` says whose data is being moved to a new version now
/// ([`crate::apps::migrate::steady`]).
fn rows_of<'a>(s: &S, doc: &'a Value, names: &Names, moving: &dyn Fn(&str) -> bool) -> MiniResult<Rows<'a>> {
    let kv = list(doc, "kv");
    let in_backup: HashMap<&str, u32> = kv
        .iter()
        .filter(|e| e["namespace"] == crate::apps::migrate::DATA_VERSION_NS)
        .filter_map(|e| Some((e["key"].as_str()?, e["value"].as_u64()? as u32)))
        .collect();
    let mut out = Rows { rows: Vec::with_capacity(kv.len()), left_out: BTreeMap::new() };
    let mut fine: HashSet<&str> = HashSet::new();
    for e in kv {
        let (Some(namespace), Some(key)) = (e["namespace"].as_str(), e["key"].as_str()) else { continue };
        if namespace == crate::apps::migrate::DATA_VERSION_NS || this_computer(namespace) || !mini_store::protect::kv_sealed(namespace) {
            continue;
        }
        if app_of(namespace).is_some() && is_shared_room_queue(key) {
            continue;
        }
        if let Some(id) = app_of(namespace) {
            if let Some(left) = out.left_out.get_mut(id) {
                left.entries += 1;
                continue;
            }
            if !fine.contains(id) {
                let theirs = in_backup.get(id).copied().unwrap_or(0);
                if let Some((reason, why)) = cannot_come_back(names.of(id), theirs, crate::apps::migrate::recorded(s, id)?, moving(id)) {
                    out.left_out.insert(id, LeftOut { entries: 1, reason, why });
                    continue;
                }
                fine.insert(id);
            }
        }
        out.rows.push(RestoreRow { namespace, key, value: &e["value"], updated_at: e["updatedAt"].as_i64().unwrap_or(0) });
    }
    Ok(out)
}

/// What a team's shared room keeps on this computer about sending: edits made offline that still wait, those sent lately, and how
/// far it got (`sdk/js/src/collab.ts`, `collabOutbox.ts`). A backup's copy is of another day. Put back, the edits would be sent
/// once more when the app opens, over what the team has written since, and no undo here could take that back.
fn is_shared_room_queue(key: &str) -> bool {
    let Some(room) = key.strip_prefix("collab/v1/t/") else { return false };
    let entry = room.contains("/e/") || room.contains("/a/"); // whatever its id is
    room.contains("/q2/") || !entry && ["/q", "/q2-lock", "/q2-order", "/sent", "/resend-owed", "/epoch", "/access-removed"].iter().any(|end| room.ends_with(end))
}

fn cannot_come_back(name: String, theirs: u32, ours: u32, moving: bool) -> Option<(&'static str, String)> {
    if moving {
        return Some(("updating", format!("{name} is updating. Restore again when it is done to bring its data back.")));
    }
    match theirs.cmp(&ours) {
        std::cmp::Ordering::Equal => None,
        std::cmp::Ordering::Greater => Some(("backup_newer", format!("The backup comes from a newer version of {name}. Install or update {name} here, then restore again."))),
        std::cmp::Ordering::Less => Some(("backup_older", format!("The backup comes from an older version of {name}, and the version here cannot read that data."))),
    }
}

/// What to call an app: its name here, else its name in the file, else the end of its id.
struct Names {
    here: HashMap<String, String>,
    file: HashMap<String, String>,
}

impl Names {
    fn new(s: &S, doc: &Value) -> Names {
        let here = s.store.app_list().unwrap_or_default().into_iter().map(|a| (a.id, a.manifest.name)).collect();
        let file = doc["appNames"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(id, n)| Some((id.clone(), n.as_str()?)))
            .map(|(id, n)| (id, n.chars().filter(|c| !c.is_control()).take(60).collect::<String>()))
            .filter(|(_, n)| !n.trim().is_empty())
            .collect();
        Names { here, file }
    }

    fn of(&self, id: &str) -> String {
        if id == MINI {
            return "Mini itself".into();
        }
        if let Some(n) = self.here.get(id).or_else(|| self.file.get(id)) {
            return n.clone();
        }
        let end: String = id.rsplit('.').next().unwrap_or(id).chars().filter(|c| !c.is_control()).take(60).collect();
        let mut c = end.chars();
        c.next().map_or_else(|| id.to_string(), |f| f.to_uppercase().chain(c).collect())
    }
}

/// The workspaces to add: those the chosen rows live in, and all of the file's when everything is restored.
fn workspaces_of(doc: &Value, rows: &[RestoreRow<'_>], all: bool) -> MiniResult<Vec<LocalWorkspace>> {
    let mut named: BTreeMap<String, LocalWorkspace> = BTreeMap::new();
    if let Some(section) = doc.get("workspaces") {
        let list: Vec<LocalWorkspace> = serde::Deserialize::deserialize(section).map_err(|_| bad_backup("the local workspaces could not be read"))?;
        for mut ws in list {
            if workspace_suffix(&ws.id).is_none() || ws.name.trim().is_empty() || ws.name.chars().count() > 80 {
                return Err(bad_backup("a local workspace has an invalid id or name"));
            }
            ws.folder = None;
            if named.insert(ws.id.clone(), ws).is_some() {
                return Err(bad_backup("a local workspace appears twice"));
            }
        }
    }
    let mut wanted: BTreeMap<String, LocalWorkspace> = if all { named.clone() } else { BTreeMap::new() };
    for row in rows {
        let Some((_, id)) = row.namespace.strip_prefix("app:").and_then(|ns| ns.split_once(':')).filter(|(app, id)| !app.is_empty() && mini_contract::is_personal_workspace_id(id)) else { continue };
        if wanted.contains_key(id) {
            continue;
        }
        let suffix = workspace_suffix(id).ok_or_else(|| bad_backup("an app refers to an invalid local workspace id"))?;
        // Version 1 did not store workspaces. Kept KV for a deleted workspace also has no metadata.
        let ws = named.get(id).cloned().unwrap_or_else(|| LocalWorkspace {
            id: id.to_owned(),
            name: format!("Recovered workspace ({})", &suffix[suffix.len().saturating_sub(8)..]),
            folder: None,
            created_at: now_ms(),
        });
        wanted.insert(id.to_owned(), ws);
    }
    Ok(wanted.into_values().collect())
}

fn workspace_suffix(id: &str) -> Option<&str> {
    id.strip_prefix("local:").filter(|suffix| {
        (1..=64).contains(&suffix.len()) && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    })
}

/// The workspaces that are not here yet, by id and name, for a sentence and a button.
fn new_workspaces(s: &S, workspaces: &[LocalWorkspace]) -> MiniResult<Vec<(String, String)>> {
    let ids: Vec<&str> = workspaces.iter().map(|w| w.id.as_str()).collect();
    let here = s.store.restore_ids_here(RestoreTable::Workspaces, &ids)?;
    Ok(workspaces.iter().filter(|w| !here.contains(&w.id)).take(20).map(|w| (w.id.clone(), w.name.clone())).collect())
}

/// The vault here: whether it is locked, and the ids it holds with their times.
struct VaultHere {
    locked: bool,
    items: HashMap<String, i64>,
}

fn vault_here(s: &S) -> MiniResult<VaultHere> {
    let vault = s.vault()?;
    let locked = vault.status()?["locked"] == true;
    let items = vault.list(None)?.iter().filter_map(|i| Some((i["id"].as_str()?.to_string(), i["updatedAt"].as_i64().unwrap_or(0)))).collect();
    Ok(VaultHere { locked, items })
}

fn vault_locked(message: &str) -> MiniError {
    MiniError::new(ErrorCode::Conflict, message).with_detail(json!({ "reason": "vault_locked" }))
}

// ---------------------------------------------------------------- preview

async fn preview_route(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<axum::response::Response> {
    use axum::response::IntoResponse;
    let bytes = file_bytes(&b)?;
    // Header first: a file that is not a backup (or too new) should not raise an approval.
    backup::inspect(&bytes).map_err(|e| ApiError(map(e)))?;
    let bind = json!({ "look": file_mark(&bytes) });
    let via = match release_gate(&s, &c, &b, "data.restore.preview", "Look inside a Mini backup (names of apps and workspaces, and counts; nothing is restored)", "Look inside a backup", bind, false).await? {
        Gate::Pending(r) => return Ok(r),
        Gate::Pass(v) => v,
    };
    let secret = secret_of(&b)?;
    let st = s.clone();
    let seen = blocking(move || preview(&st, &open(&st, &bytes, &secret)?)).await?;
    if via.is_some() {
        s.log(&c.actor, None, "data.restore.preview", Some("data.restore.preview"), "Looked inside a backup", "ok", json!({ "via": via }), None, None);
    }
    Ok(Json(seen).into_response())
}

fn file_mark(bytes: &[u8]) -> String {
    hex::encode(&Sha256::digest(bytes)[..8])
}

#[derive(Default, Clone, Copy)]
struct Counts {
    add: usize,
    same: usize,
    backup_newer: usize,
    here_newer: usize,
}

/// Count, without writing anything.
fn preview(s: &S, doc: &Value) -> MiniResult<Value> {
    let names = Names::new(s, doc);
    let sorted = crate::apps::migrate::steady(s, |moving| rows_of(s, doc, &names, moving))?;
    let (states, size) = s.store.restore_compare(&sorted.rows)?;
    let mut apps: BTreeMap<&str, Counts> = BTreeMap::new();
    for (row, state) in sorted.rows.iter().zip(&states) {
        let id = match group_of(row.namespace) {
            Group::App(id) => id,
            Group::Mini => MINI,
            Group::Runs => continue,
        };
        let n = apps.entry(id).or_default();
        match state {
            RowState::Missing => n.add += 1,
            RowState::Same => n.same += 1,
            RowState::BackupNewer => n.backup_newer += 1,
            RowState::HereNewer => n.here_newer += 1,
        }
    }
    let mut apps: Vec<Value> = apps
        .into_iter()
        .map(|(id, n)| {
            json!({
                "id": id, "name": names.of(id), "installed": id == MINI || names.here.contains_key(id),
                "add": n.add, "same": n.same, "differ": n.backup_newer + n.here_newer, "backupNewer": n.backup_newer, "hereNewer": n.here_newer,
            })
        })
        .collect();
    // By name, as a person looks for an app; Mini's own comes last.
    apps.sort_by_key(|a| (a["id"] == MINI, a["name"].as_str().unwrap_or_default().to_lowercase()));
    let left_out: Vec<Value> = sorted.left_out.iter().map(|(id, l)| json!({ "id": id, "name": names.of(id), "entries": l.entries, "reason": l.reason, "why": l.why })).collect();

    let ids = |section: &str| -> Vec<&str> { list(doc, section).iter().filter_map(|e| e["id"].as_str()).collect() };
    // 40 bytes is about one id in the way back's list: close enough to warn before a restore, which checks for real.
    let mut listed = 0;
    let mut count = |table: RestoreTable, ids: Vec<&str>| -> MiniResult<Value> {
        let here = s.store.restore_ids_here(table, &ids)?.len();
        listed += (ids.len() - here) * 40;
        Ok(json!({ "add": ids.len() - here, "here": here }))
    };
    let workspaces = workspaces_of(doc, &sorted.rows, true)?;
    let mut seen = json!({
        "madeAt": doc["createdAt"].as_i64(),
        "apps": apps,
        "leftOut": left_out,
        "workspaces": count(RestoreTable::Workspaces, workspaces.iter().map(|w| w.id.as_str()).collect())?,
        "activity": count(RestoreTable::Activity, ids("activity"))?,
        "requests": count(RestoreTable::Requests, ids("requests"))?,
        "history": count(RestoreTable::History, ids("history"))?,
        "vault": null,
    });
    // The one thing named besides apps: the person has to switch to these to find what came back.
    seen["workspaces"]["names"] = new_workspaces(s, &workspaces)?.into_iter().map(|(_, name)| name).collect();
    if doc.get("vault").is_some() {
        let ids = ids("vault");
        let here = vault_here(s)?;
        seen["vault"] = if here.locked && !ids.is_empty() {
            json!({ "count": ids.len(), "locked": true })
        } else {
            let known = ids.iter().filter(|id| here.items.contains_key(**id)).count();
            json!({ "add": ids.len() - known, "here": known })
        };
    }
    seen["wayBack"] = json!({ "keep": size.keep + listed <= UNDO_MAX_BYTES, "newer": size.newer + listed <= UNDO_MAX_BYTES, "days": UNDO_KEEP_MS / DAY_MS });
    Ok(seen)
}

// ---------------------------------------------------------------- restore

async fn restore_route(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<axum::response::Response> {
    use axum::response::IntoResponse;
    let bytes = file_bytes(&b)?;
    backup::inspect(&bytes).map_err(|e| ApiError(map(e)))?;
    let choice = Choice::of(&b)?;
    let bind = choice.bind(&file_mark(&bytes));
    let via = match release_gate(&s, &c, &b, "data.restore", &choice.summary(), "Restore from a backup", bind, false).await? {
        Gate::Pending(r) => return Ok(r),
        Gate::Pass(v) => v,
    };
    let secret = secret_of(&b)?;
    let st = s.clone();
    let report = blocking(move || restore(&st, &open(&st, &bytes, &secret)?, &choice)).await?;
    s.log(&c.actor, None, "data.restore", Some("data.restore"), "Restored data from a backup", "ok", json!({ "via": via, "report": report }), None, None);
    s.emit(Event::new("data.restored", json!({ "report": report })));
    Ok(Json(json!({ "restored": report })).into_response())
}

/// Write the chosen parts. Blocking. All of it but the vault goes in one transaction with its way back, and the vault goes
/// with that transaction or not at all (`VaultApi::import_items`).
fn restore(s: &S, doc: &Value, choice: &Choice) -> MiniResult<Value> {
    // The vault is a file of its own, so what could stop it is checked before anything is written.
    let vault: Vec<&Value> = if choice.section("vault") { list(doc, "vault").iter().collect() } else { vec![] };
    let vault_total = vault.len();
    let vault: Vec<&Value> = if vault.is_empty() {
        vec![]
    } else {
        let here = vault_here(s)?;
        if here.locked {
            return Err(vault_locked("The vault is locked, so nothing was restored. Unlock it, or leave passwords and keys out, then restore again."));
        }
        vault.into_iter().filter(|i| i["id"].as_str().is_some_and(|id| !here.items.contains_key(id))).collect()
    };
    let names = Names::new(s, doc);
    // No app's data can start moving to a new version between the check in `rows_of` and the write.
    let restored = crate::apps::migrate::steady(s, |moving| -> MiniResult<Value> {
        let Rows { mut rows, left_out } = rows_of(s, doc, &names, moving)?;
        if let Some(apps) = &choice.apps {
            let in_file: HashSet<&str> = rows.iter().filter_map(|r| app_of(r.namespace)).chain(left_out.keys().copied()).chain([MINI]).collect();
            if let Some(id) = apps.iter().find(|id| !in_file.contains(id.as_str())) {
                return Err(MiniError::invalid(format!("This backup has no data from {}.", names.of(id))).with_detail(json!({ "reason": "app_not_in_backup", "app": id })));
            }
        }
        rows.retain(|r| choice.row(&group_of(r.namespace)));
        let all = choice.apps.is_none() && choice.section("workspaces");
        let workspaces = workspaces_of(doc, &rows, all)?;
        let versions: BTreeMap<&str, u32> = rows
            .iter()
            .filter_map(|r| app_of(r.namespace))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .map(|id| Ok((id, crate::apps::migrate::recorded(s, id)?)))
            .collect::<MiniResult<_>>()?;
        let options = RestoreOptions {
            newer_wins: choice.newer_wins,
            without_way_back: choice.without_way_back,
            about: json!({ "madeAt": doc["createdAt"].as_i64(), "versions": versions }),
            now: now_ms(),
        };
        let input = RestoreInput {
            workspaces,
            activity: parsed::<ActivityEvent>(doc, "activity", choice),
            requests: parsed::<ApprovalRequest>(doc, "requests", choice),
            history: parsed::<HistoryEntry>(doc, "history", choice),
            vault: vault.iter().filter_map(|i| Some((i["id"].as_str()?.to_string(), i["updatedAt"].as_i64()?))).collect(),
            vault_mark: String::new(),
            kv: rows,
        };
        let total = |section: &str| if choice.section(section) { list(doc, section).len() } else { 0 };
        let workspace_total = input.workspaces.len();
        let new_here = new_workspaces(s, &input.workspaces)?;
        let (done, vault_done) = apply(s, input, &options, vault)?;
        let of = |state: RowState| done.kv.iter().filter(|k| **k == state).count();
        let replaced = if choice.newer_wins { of(RowState::BackupNewer) } else { 0 };
        let added = of(RowState::Missing);
        let part = |restored: usize, total: usize| json!({ "restored": restored, "skipped": total.saturating_sub(restored) });
        let left_out: Vec<Value> = left_out
            .iter()
            .filter(|(id, _)| choice.row(&Group::App(id)))
            .map(|(id, l)| json!({ "appId": id, "name": names.of(id), "reason": l.reason, "why": l.why }))
            .collect();
        Ok(json!({
            "workspaces": { "restored": done.workspaces, "skipped": workspace_total - done.workspaces, "names": new_here.iter().map(|(_, name)| name).collect::<Vec<_>>(), "ids": new_here.iter().map(|(id, _)| id).collect::<Vec<_>>() },
            "kv": {
                "restored": added + replaced,
                "skipped": done.kv.len() - added - replaced,
                "added": added, "replaced": replaced,
                "same": of(RowState::Same),
                "kept": of(RowState::HereNewer) + of(RowState::BackupNewer) - replaced,
                "appsLeftOut": left_out,
            },
            "activity": part(done.activity, total("activity")),
            "requests": part(done.requests, total("requests")),
            "history": part(done.history, total("history")),
            "undo": done.undo,
            "vault": vault_done,
        }))
    });
    // The restore's transaction writes workspaces without moving the host's copy of the list.
    s.forget_cached_workspaces();
    let mut report = restored?;
    if report["workspaces"]["restored"] != 0 {
        s.emit(Event::new("contexts.changed", json!({ "restored": report["workspaces"]["restored"] })));
    }
    let done = report["vault"].as_u64().unwrap_or(0) as usize;
    if choice.section("vault") && doc.get("vault").is_some() {
        // One item that cannot be added (a full vault, a damaged item) does not stop the rest; it counts as skipped.
        report["vault"] = json!({ "restored": done, "skipped": vault_total - done });
    } else if let Some(r) = report.as_object_mut() {
        r.remove("vault");
    }
    let _ = s.store.checkpoint();
    Ok(report)
}

/// Write the rows and the vault items: both or neither. Returns how many items were added.
fn apply(s: &S, mut input: RestoreInput<'_>, options: &RestoreOptions, vault: Vec<&Value>) -> MiniResult<(RestoreDone, usize)> {
    if vault.is_empty() {
        return Ok((s.store.restore_apply(input, options)?, 0));
    }
    let mut done = None;
    let added = s.vault()?.import_items(vault.into_iter().cloned().collect(), &mut |mark| {
        let mut input = std::mem::take(&mut input);
        input.vault_mark = mark.into();
        done = Some(s.store.restore_apply(input, options)?);
        // On disk before the vault follows, so that a power cut does not leave the vault ahead.
        let _ = s.store.checkpoint();
        Ok(())
    });
    if done.is_some() {
        // With the items in, or with an error that says they are not: no file has to follow at the next start.
        let _ = s.store.setting_delete(mini_store::VAULT_MARK);
    }
    Ok((done.ok_or_else(|| added.as_ref().err().cloned().unwrap_or_else(|| MiniError::internal("the restore wrote nothing")))?, added?))
}

/// A section's rows as their type. One that cannot be read is skipped, like one that is here already.
fn parsed<T: serde::de::DeserializeOwned>(doc: &Value, section: &str, choice: &Choice) -> Vec<T> {
    if !choice.section(section) {
        return vec![];
    }
    list(doc, section).iter().filter_map(|v| T::deserialize(v).ok()).collect()
}

// ---------------------------------------------------------------- the way back

/// When a backup was last made, and the restore that can be undone. No secret, no content.
async fn status_route(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    if !c.is_user() {
        return Err(forbidden("Only the Mini window or the command line can do this."));
    }
    let last = s.store.setting_get(LAST_AT)?.and_then(|v| v.as_i64());
    let undo = if s.store.protection().is_ready() { s.store.restore_undo_records(now_ms())?.first().map(undo_json) } else { None };
    Ok(Json(json!({ "lastAt": last, "undo": undo })))
}

fn undo_json(r: &UndoRecord) -> Value {
    json!({ "id": r.id, "at": r.at, "until": r.until, "added": r.added, "replaced": r.replaced, "madeAt": r.about["madeAt"] })
}

async fn undo_route(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<axum::response::Response> {
    use axum::response::IntoResponse;
    let asked = b["id"].as_str().map(String::from);
    let via = match release_gate(&s, &c, &b, "data.restore.undo", "Undo the last restore from a backup (what it added is removed, and what it replaced comes back)", "Undo the restore", json!({ "undo": asked }), false).await? {
        Gate::Pending(r) => return Ok(r),
        Gate::Pass(v) => v,
    };
    let st = s.clone();
    let report = blocking(move || undo(&st, asked.as_deref())).await?;
    s.log(&c.actor, None, "data.restore.undo", Some("data.restore.undo"), "Undid a restore from a backup", "ok", json!({ "via": via, "report": report }), None, None);
    s.emit(Event::new("data.restored", json!({ "report": report, "undone": true })));
    Ok(Json(json!({ "undone": report })).into_response())
}

/// Take the last restore back. With an id, only while that restore is still the last one, so a second press cannot undo another.
fn undo(s: &S, asked: Option<&str>) -> MiniResult<Value> {
    ready(s)?;
    let nothing = |message: &str| MiniError::new(ErrorCode::Conflict, message).with_detail(json!({ "reason": "nothing_to_undo" }));
    let record = s.store.restore_undo_records(now_ms())?.into_iter().next().ok_or_else(|| nothing("There is no restore to undo."))?;
    if asked.is_some_and(|id| id != record.id) {
        return Err(nothing("That restore was already undone, or another one came after it."));
    }
    let added = s.store.restore_undo_vault(&record)?;
    let versions = record.about["versions"].as_object().cloned().unwrap_or_default();
    let active = s.current_context()?.workspace;
    let with_installs: HashSet<String> = s.store.app_list()?.into_iter().filter(|a| a.scope.kind == ScopeKind::Workspace).filter_map(|a| a.scope.id).collect();
    let done = crate::apps::migrate::steady(s, |moving| -> MiniResult<Value> {
        if let Some(id) = versions.keys().find(|id| moving(id)) {
            return Err(crate::apps::migrate::updating(s, id));
        }
        // Rows of an app that has moved to another data version since are no longer what the restore wrote.
        let mut moved: HashSet<&str> = HashSet::new();
        for (id, version) in &versions {
            if Some(u64::from(crate::apps::migrate::recorded(s, id)?)) != version.as_u64() {
                moved.insert(id);
            }
        }
        let (mut removed, mut changed) = (0, 0);
        if !added.is_empty() {
            let here = vault_here(s)?;
            if here.locked {
                return Err(vault_locked("The vault is locked, so nothing was undone. Unlock it, then try again."));
            }
            let vault = s.vault()?;
            for (id, at) in &added {
                match here.items.get(id) {
                    Some(now) if now == at => {
                        vault.delete(id)?;
                        removed += 1;
                    }
                    Some(_) => changed += 1,
                    None => {}
                }
            }
        }
        let done = s.store.restore_undo(&record, &|ns| app_of(ns).is_some_and(|id| moved.contains(id)), &|ws| ws == active || with_installs.contains(ws))?;
        Ok(json!({ "at": record.at, "removed": done.removed + removed, "putBack": done.put_back, "changed": done.changed + changed, "workspacesKept": done.workspaces_kept }))
    });
    s.forget_cached_workspaces();
    let report = done?;
    s.emit(Event::new("contexts.changed", json!({})));
    let _ = s.store.checkpoint();
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_app_left_out_says_what_to_do_about_it() {
        let why = |theirs, ours, moving| cannot_come_back("Notes".into(), theirs, ours, moving).map(|(r, _)| r);
        assert_eq!(why(1, 1, false), None);
        assert_eq!(why(2, 1, false), Some("backup_newer"));
        assert_eq!(why(0, 1, false), Some("backup_older"));
        assert_eq!(why(1, 1, true), Some("updating"));
    }

    #[test]
    fn an_app_is_called_by_its_name_here_then_in_the_file_then_by_its_id() {
        let names = Names { here: HashMap::from([("a.notes".into(), "Notes".into())]), file: HashMap::from([("a.notes".into(), "Other".into()), ("a.gone".into(), "Gone app".into())]) };
        assert_eq!(names.of("a.notes"), "Notes");
        assert_eq!(names.of("a.gone"), "Gone app");
        assert_eq!(names.of("dev.mini.tasks"), "Tasks");
        assert_eq!(names.of(MINI), "Mini itself");
    }

    #[test]
    fn choices_are_checked_and_the_approval_covers_them() {
        let of = |v: Value| Choice::of(&v).map_err(|e| e.0.code);
        assert_eq!(of(json!({ "sections": ["passwords"] })).err(), Some(ErrorCode::InvalidInput));
        assert_eq!(of(json!({ "whenDifferent": "mine" })).err(), Some(ErrorCode::InvalidInput));
        assert_eq!(of(json!({ "whenDifferent": 3 })).err(), Some(ErrorCode::InvalidInput));
        assert_eq!(of(json!({ "apps": "dev.mini.notes" })).err(), Some(ErrorCode::InvalidInput));
        let (keep, newer) = (of(json!({})).unwrap(), of(json!({ "whenDifferent": "newer" })).unwrap());
        assert!(!keep.newer_wins && newer.newer_wins);
        assert_ne!(keep.bind("f"), newer.bind("f"));
        assert!(keep.summary().contains("replaces nothing"));
        assert!(newer.summary().contains("newer copy"));
    }

    const NOTES: &str = "app:a.notes:local:ws_1";

    fn host() -> (tempfile::TempDir, S) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        (dir, state)
    }

    /// A version 1 document: no workspaces section, no vault, digests as a backup writes them.
    fn doc(kv: Value) -> Value {
        json!({
            "format": DOC_FORMAT, "version": 1, "createdAt": 7, "appNames": { "a.notes": "Notes" },
            "counts": { "kv": kv_len(&kv) }, "digests": { "kv": section_digest(&kv) }, "kv": kv,
        })
    }
    fn entry(ns: &str, key: &str, value: Value) -> Value {
        json!({ "namespace": ns, "key": key, "value": value, "updatedAt": 5 })
    }

    #[test]
    fn an_app_on_another_data_version_is_named_in_the_preview_and_left_out() {
        let (_dir, s) = host();
        let doc = doc(json!([
            entry(crate::apps::migrate::DATA_VERSION_NS, "a.notes", json!(2)),
            entry(NOTES, "n1", json!("x")),
            entry(NOTES, "n2", json!("y")),
            entry("app:a.tasks:local:ws_1", "t1", json!("z")),
        ]));
        check_doc(&doc).unwrap();
        let seen = preview(&s, &doc).unwrap();
        assert_eq!(seen["leftOut"][0]["name"], "Notes");
        assert_eq!((&seen["leftOut"][0]["entries"], &seen["leftOut"][0]["reason"]), (&json!(2), &json!("backup_newer")));
        assert_eq!(seen["apps"].as_array().unwrap().len(), 1, "{seen}");
        let report = restore(&s, &doc, &Choice::default()).unwrap();
        assert_eq!(report["kv"]["appsLeftOut"][0]["appId"], "a.notes");
        assert!(s.store.kv_get(NOTES, "n1").unwrap().is_none());
        assert!(s.store.kv_get("app:a.tasks:local:ws_1", "t1").unwrap().is_some());
    }

    /// A version 1 document with a note and a saved password.
    fn doc_with_a_password() -> Value {
        let mut doc = doc(json!([entry(NOTES, "n1", json!("x"))]));
        let vault = json!([{ "id": "vit_1", "name": "Bank", "kind": "login", "username": "sam", "password": "pw", "site": "https://bank.example", "createdAt": 5, "updatedAt": 5 }]);
        doc["counts"]["vault"] = json!(1);
        doc["digests"]["vault"] = json!(section_digest(&vault));
        doc["vault"] = vault;
        check_doc(&doc).unwrap();
        doc
    }

    /// The vault is a file of its own, so it can fail on its own: a full disk after the notes were written.
    #[test]
    fn a_restore_whose_passwords_cannot_be_saved_changes_nothing_and_says_so() {
        let (dir, s) = host();
        // A file where the vault's folder goes: nothing can be written there.
        std::fs::write(dir.path().join("vault"), b"").unwrap();
        let doc = doc_with_a_password();
        assert!(restore(&s, &doc, &Choice::default()).is_err());
        assert!(s.store.kv_get(NOTES, "n1").unwrap().is_none(), "all of it or nothing");
        assert!(s.store.restore_undo_records(now_ms()).unwrap().is_empty());

        std::fs::remove_file(dir.path().join("vault")).unwrap();
        let report = restore(&s, &doc, &Choice::default()).unwrap();
        assert_eq!((&report["vault"]["restored"], &report["kv"]["restored"]), (&json!(1), &json!(1)), "{report}");
        assert_eq!(s.vault().unwrap().secret("vit_1", "password").unwrap(), "pw");
        assert_eq!(undo(&s, None).unwrap()["removed"], 3, "the note, its workspace and the password");
    }

    /// The profile as a kill would leave it, opened again. Its keys are in a file, so they are the same ones.
    #[test]
    fn a_restore_cut_off_before_the_passwords_is_finished_at_the_next_start_and_one_cut_off_earlier_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let build = |profile: &std::path::Path| {
            let keys = mini_seal::osstore::KeyFileStore::new(dir.path().join("kf"));
            crate::HostBuilder::new(profile).os_keystore(keys).port(0).ui_dir(None).build().unwrap().state
        };
        let as_it_is = |to: &std::path::Path| {
            for sub in ["", "keys", "vault"] {
                std::fs::create_dir_all(to.join(sub)).unwrap();
                for e in std::fs::read_dir(dir.path().join("live").join(sub)).unwrap().flatten().filter(|e| e.path().is_file()) {
                    std::fs::copy(e.path(), to.join(sub).join(e.file_name())).unwrap();
                }
            }
        };
        let s = build(&dir.path().join("live"));
        s.vault().unwrap().create(json!({ "name": "Mine", "kind": "note", "text": "here before" })).unwrap();
        let (early, late) = (dir.path().join("early"), dir.path().join("late"));
        let doc = doc_with_a_password();
        let note = json!("x");
        let row = RestoreRow { namespace: NOTES, key: "n1", value: &note, updated_at: 5 };
        s.vault().unwrap().import_items(list(&doc, "vault").to_vec(), &mut |mark| {
            as_it_is(&early);
            let input = RestoreInput { kv: vec![row], vault: vec![("vit_1".into(), 5)], vault_mark: mark.into(), ..Default::default() };
            s.store.restore_apply(input, &RestoreOptions { now: now_ms(), ..Default::default() })?;
            as_it_is(&late);
            Ok(())
        }).unwrap();

        let s = build(&early);
        assert!(s.store.kv_get(NOTES, "n1").unwrap().is_none());
        assert_eq!(s.vault().unwrap().list(None).unwrap().len(), 1, "only what was here before");
        assert_eq!(std::fs::read_dir(early.join("vault")).unwrap().count(), 1, "and no file with the backup's passwords is left");

        let s = build(&late);
        assert_eq!(s.store.kv_get(NOTES, "n1").unwrap(), Some(json!("x")));
        assert_eq!(s.vault().unwrap().secret("vit_1", "password").unwrap(), "pw");
        assert_eq!(s.vault().unwrap().list(None).unwrap().len(), 2);
        assert_eq!(s.store.setting_get(mini_store::VAULT_MARK).unwrap(), None);
        assert_eq!(undo(&s, None).unwrap()["removed"], 2, "and all of it can be taken back");
    }

    #[test]
    fn an_app_being_updated_is_left_out_of_a_restore_and_stops_an_undo() {
        let (_dir, s) = host();
        let doc = doc(json!([entry(NOTES, "n1", json!("x"))]));
        {
            let _hold = crate::apps::migrate::Hold::new(&s, "a.notes");
            assert_eq!(preview(&s, &doc).unwrap()["leftOut"][0]["reason"], "updating");
            assert_eq!(restore(&s, &doc, &Choice::default()).unwrap()["undo"], Value::Null);
        }
        restore(&s, &doc, &Choice::default()).unwrap();
        {
            let _hold = crate::apps::migrate::Hold::new(&s, "a.notes");
            assert!(crate::apps::migrate::is_updating(&undo(&s, None).unwrap_err()));
        }
        assert_eq!(undo(&s, None).unwrap()["removed"], 2, "the note and its workspace");
    }

    #[test]
    fn an_undo_leaves_an_app_alone_once_its_data_has_moved_to_another_version() {
        let (_dir, s) = host();
        let doc = doc(json!([entry(NOTES, "n1", json!("x")), entry("app:a.tasks:local:ws_1", "t1", json!("z"))]));
        restore(&s, &doc, &Choice::default()).unwrap();
        crate::apps::migrate::set_recorded(&s, "a.notes", 1).unwrap();
        let done = undo(&s, None).unwrap();
        assert_eq!((&done["removed"], &done["changed"], &done["workspacesKept"]), (&json!(1), &json!(1), &json!(1)), "{done}");
        assert!(s.store.kv_get(NOTES, "n1").unwrap().is_some());
    }

    /// An edit that waited to be sent when the backup was made was sent long ago. It must not go out to the team again.
    #[test]
    fn edits_that_waited_for_a_teams_room_are_not_sent_again() {
        let (_dir, s) = host();
        const TEAM: &str = "app:a.notes:acct/ws_team";
        let room = "collab/v1/t/workspace:acct/org_1:acct/ws_team/notes";
        let queue = ["q", "q2/000000000000001-ab", "q2-lock", "q2-order", "sent", "resend-owed", "epoch", "access-removed"];
        let mut kv: Vec<Value> = queue.iter().map(|k| entry(TEAM, &format!("{room}/{k}"), json!({ "op": "set" }))).collect();
        for kept in [format!("{room}/e/n1"), format!("{room}/e/sent"), format!("{room}/a/order"), format!("{room}/meta"), "collab/v1/p/notes/e/n1".into(), "n_1".into()] {
            kv.push(entry(TEAM, &kept, json!("x")));
        }
        let doc = doc(json!(kv));
        assert_eq!(preview(&s, &doc).unwrap()["apps"][0]["add"], 6);
        restore(&s, &doc, &Choice::default()).unwrap();
        for k in queue {
            assert!(s.store.kv_get(TEAM, &format!("{room}/{k}")).unwrap().is_none(), "{k}");
        }
        assert!(s.store.kv_get(TEAM, &format!("{room}/e/sent")).unwrap().is_some());
    }

    /// A file can hold anything its maker put in it: the host's own records and the settings that stay plain are not taken from it.
    #[test]
    fn the_hosts_own_records_are_never_taken_from_a_file() {
        let (_dir, s) = host();
        let mut kv: Vec<Value> = ["core:mcp", "core:trust-use", "core:models", mini_store::UNDO_NS, mini_store::PROBATION_NS, crate::receipts::NS, crate::apps::migrate::DATA_VERSION_NS, crate::apps::migrate::JOURNAL_NS]
            .iter()
            .map(|ns| entry(ns, "planted", json!(1)))
            .collect();
        kv.push(entry("core:sidebar", "fine", json!([])));
        let doc = doc(json!(kv));
        let seen = preview(&s, &doc).unwrap();
        assert_eq!((&seen["apps"][0]["id"], &seen["apps"][0]["add"]), (&json!(MINI), &json!(1)), "{seen}");
        restore(&s, &doc, &Choice { newer_wins: true, ..Default::default() }).unwrap();
        for ns in ["core:mcp", "core:trust-use", "core:models", mini_store::UNDO_NS, mini_store::PROBATION_NS, crate::receipts::NS, crate::apps::migrate::DATA_VERSION_NS, crate::apps::migrate::JOURNAL_NS] {
            assert!(s.store.kv_get(ns, "planted").unwrap().is_none(), "{ns}");
        }
    }
}
