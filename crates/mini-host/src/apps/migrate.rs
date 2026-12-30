//! Moving an app's stored data to the shape a new version reads (Task 13, P4 item 4.5).
//!
//! A manifest's `dataVersion` names the shape of the app's `storage.kv` data. The data is shared by every installed copy of the app
//! (every scope uses the same `app:<id>:<workspace>` namespaces), so the shape it is in is recorded once per app id, for the data
//! ([`DATA_VERSION_NS`], ruling 29), not per installed copy. When a copy with a higher `dataVersion` than the recorded one is
//! installed (an update, a bundled refresh at startup, or a fresh install over data kept from an earlier uninstall), the one install
//! door (`finish_install_with`, or `refresh_one` for the bundled refresh) calls [`run`] after the old version's work has stopped and
//! before the new record is written, so the data is migrated exactly once whichever scope's copy gets there first. A copy whose
//! `dataVersion` is lower than the recorded one cannot read the data: it is not installed ([`check_before`]) and an installed one
//! does not open or run ([`check_open`]) until it is updated in its own scope. The order of effects:
//!
//! 1. [`check_before`] (before anything changes): a `dataVersion` lower than the recorded one is refused (`data_too_new`), and so is
//!    data whose stored size is larger than [`COPY_MAX_BYTES`] (`data_too_large`), because the update must keep a copy of it.
//! 2. A [`Hold`] is taken: from here until the new record is written (or the data is back), writes to the app's data from anyone
//!    but the live migration call are refused ("is updating; try again in a moment"); reads go on.
//! 3. Every row under `app:<id>:` is copied, and the copy is written to the journal ([`JOURNAL_NS`]) before the first migration write.
//! 4. The new worker's `migrateData` export is called once per workspace that has data, with `{ from, to }` (one call for a jump of
//!    several versions), through a [`MigrationEnv`] that offers the app's own `storage.kv` and nothing else, whatever is granted.
//! 5. When the calls end (finished, failed or timed out) the migration call's writes are switched off and waited for, so a call that
//!    is still running can no longer write. On a failure the copy is put back in one transaction and the journal cleared.
//! 6. Only now are the new version's grants written (ruling 28: the migration ran under none of them). The install door writes the
//!    new record, then [`finish`] records the data version and clears the journal; the copy moves to the probation record.
//!
//! If Mini stops between 3 and 6, [`recover`] (run at start) puts the copy back unless the new version's record was already written,
//! in which case it records the data version and clears the journal. A rollback that puts migrated data back (updates.rs) uses the
//! same journal, so a stop in the middle of it is finished or undone the same way.

use crate::state::HostState;
use mini_contract::{
    ActionDef, ActivityEvent, Actor, ApprovalRequest, BoxFuture, CapCall, CapOutput, Context, ErrorCode, Event, Handler, HostEnv,
    InstalledApp, InvokeRequest, InvokeResponse, Manifest, MiniError, MiniResult, Scope, SideEffect,
};
use mini_store::KvRow;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock, Weak};
use std::time::Duration;

/// The worker export the host calls, with input `{ "from": <old dataVersion>, "to": <new dataVersion> }`.
pub const ACTION: &str = "migrateData";
/// How long one workspace's migration may take, unless the host was given another limit ([`Moving::set_timeout`]).
pub const TIMEOUT: Duration = Duration::from_secs(60);
/// The largest amount of stored data (keys and values, across all workspaces) an update may move: the update keeps a copy of it
/// in the journal while it runs and in the probation record for a day after, so larger data is refused before anything changes.
pub const COPY_MAX_BYTES: i64 = 16 * 1024 * 1024;
/// Where an update that is moving data keeps the copy until the new version is recorded (one row per app).
pub const JOURNAL_NS: &str = "core:migration-journal";
/// The data version the app's stored data is in, one row per app id (ruling 29). No row is version 0.
pub const DATA_VERSION_NS: &str = "core:data-version";

/// What a migration that finished leaves for the rollback: the data before it, and a digest of the data right after it.
#[derive(Debug, Clone)]
pub struct Migration {
    pub from: u32,
    pub to: u32,
    pub before: Vec<KvRow>,
    pub after_digest: String,
    /// Workspaces whose data was migrated.
    pub workspaces: usize,
}

impl Migration {
    /// The form kept in the probation record (updates.rs).
    pub fn to_record(&self) -> Value {
        json!({ "from": self.from, "to": self.to, "before": self.before, "afterDigest": self.after_digest })
    }
}

/// The namespace prefix of every `storage.kv` namespace of `app_id` (`app:<id>:<workspace>`).
pub fn prefix(app_id: &str) -> String {
    format!("app:{app_id}:")
}

/// A digest of rows exactly as stored.
pub fn digest(rows: &[KvRow]) -> String {
    let mut h = Sha256::new();
    for r in rows {
        for part in [r.namespace.as_bytes(), r.key.as_bytes(), r.value.as_bytes()] {
            h.update((part.len() as u64).to_le_bytes());
            h.update(part);
        }
    }
    hex::encode(h.finalize())
}

/// The digest of `app_id`'s stored data now.
pub fn data_digest(state: &HostState, app_id: &str) -> MiniResult<String> {
    Ok(digest(&state.store.kv_export_namespace_prefix(&prefix(app_id))?))
}

/// The data version `app_id`'s stored data is in (0 when none was recorded).
pub fn recorded(state: &HostState, app_id: &str) -> MiniResult<u32> {
    state.cached_data_version(app_id)
}

/// Record the data version of `app_id`'s stored data (0 removes the row).
pub fn set_recorded(state: &HostState, app_id: &str, version: u32) -> MiniResult<()> {
    if version == 0 {
        state.store.kv_delete(DATA_VERSION_NS, app_id).map(|_| ())
    } else {
        state.store.kv_set(DATA_VERSION_NS, app_id, &json!(version))
    }
}

/// At start, before anything opens: an app installed before the data version was recorded per app id gets a row with the highest
/// `dataVersion` among its installed copies (the data cannot be in an older shape than a copy that opened it wrote). Returns the
/// app ids that got one.
pub fn backfill(state: &HostState) -> Vec<String> {
    let Ok(installed) = state.store.app_list() else { return Vec::new() };
    let mut highest: std::collections::BTreeMap<String, u32> = Default::default();
    for app in installed {
        let v = highest.entry(app.id).or_default();
        *v = (*v).max(app.manifest.data_version);
    }
    let mut filled = Vec::new();
    for (id, v) in highest {
        if v > 0 && matches!(state.store.kv_get(DATA_VERSION_NS, &id), Ok(None)) && set_recorded(state, &id, v).is_ok() {
            filled.push(id);
        }
    }
    filled
}

/// Whether installing `next` moves the stored data: its `dataVersion` is higher than the one the data is recorded in.
pub fn raises(state: &HostState, next: &Manifest) -> MiniResult<bool> {
    Ok(next.data_version > recorded(state, &next.id)?)
}

fn too_new(next: &Manifest, have: u32, installed: Option<&InstalledApp>) -> MiniError {
    let (msg, kept) = match installed {
        Some(prev) => (
            format!(
                "{} {} reads data version {}, but its data has already been moved to version {}, so {} stays.",
                next.name, next.version, next.data_version, have, prev.version
            ),
            Value::from(prev.version.as_str()),
        ),
        None => (
            format!(
                "{} {} reads data version {}, but its data has already been moved to version {} by a newer copy, so it was not installed. Install the newest version instead.",
                next.name, next.version, next.data_version, have
            ),
            Value::Null,
        ),
    };
    MiniError::new(ErrorCode::Conflict, msg).with_detail(json!({ "reason": "data_too_new", "version": next.version, "kept": kept, "dataVersion": have }))
}

/// Checks made before an install changes anything: a version that reads an older shape of data than the data is in cannot open it,
/// and data too large to keep a copy of cannot be moved. The size is what `storage.kv` keeps for the app in every workspace: the
/// length of each key plus the length of each stored value as stored (sealed), as `MiniStore::kv_usage` counts it.
pub fn check_before(state: &HostState, installed: Option<&InstalledApp>, next: &Manifest) -> MiniResult<()> {
    let have = recorded(state, &next.id)?;
    if next.data_version < have {
        return Err(too_new(next, have, installed));
    }
    if next.data_version == have {
        return Ok(());
    }
    let (keys, bytes) = state.store.kv_usage(&prefix(&next.id))?;
    if bytes > COPY_MAX_BYTES {
        let mut scopes: Vec<String> = state.store.app_list()?.into_iter()
            .filter(|app| app.id == next.id)
            .map(|app| super::scope_label(&app.scope))
            .collect();
        scopes.sort();
        let kept = installed.map(|p| p.version.clone());
        let stays = match &kept {
            Some(v) => format!("Version {v} stays installed."),
            None => "This version was not installed.".to_string(),
        };
        let excess = bytes - COPY_MAX_BYTES;
        return Err(MiniError::new(
            ErrorCode::Conflict,
            format!(
                "{} {} needs a rollback copy of {bytes} bytes across all workspaces. This exceeds the {} MiB limit by {excess} bytes. {stays} Your data is unchanged. Ask the developer for an update that supports data version {have} without converting it.",
                next.name, next.version, COPY_MAX_BYTES >> 20,
            ),
        )
        .with_detail(json!({
            "reason": "data_too_large", "version": next.version, "kept": kept,
            "bytes": bytes, "limit": COPY_MAX_BYTES, "overByBytes": excess, "storedKeys": keys,
            "fromDataVersion": have, "toDataVersion": next.data_version, "affectedScopes": scopes,
        })));
    }
    Ok(())
}

/// An installed copy whose `dataVersion` is lower than the one its data is in does not open or run (ruling 29): another scope's
/// newer copy has moved the data, and this copy would read a shape it does not know. It opens again once updated in its own scope.
pub fn check_open(state: &HostState, app: &InstalledApp) -> MiniResult<()> {
    let have = recorded(state, &app.id)?;
    if app.manifest.data_version >= have {
        return Ok(());
    }
    let id = app.scope.id.as_deref().unwrap_or_default();
    let place = match app.scope.kind {
        mini_contract::ScopeKind::User => "for you".to_string(),
        mini_contract::ScopeKind::Workspace => format!("in workspace {id}"),
        mini_contract::ScopeKind::Project => format!("in project {id}"),
        mini_contract::ScopeKind::Org => format!("for organisation {id}"),
        mini_contract::ScopeKind::Public => "for everyone".to_string(),
    };
    Err(MiniError::new(
        ErrorCode::Conflict,
        format!(
            "{} {} {place} cannot open its data: a newer copy of {} has moved the data to a new shape (data version {have}, this copy reads {}). Update {} {place} to open it.",
            app.manifest.name, app.version, app.manifest.name, app.manifest.data_version, app.manifest.name
        ),
    )
    .with_detail(json!({ "reason": "data_moved_on", "version": app.version, "dataVersion": have, "reads": app.manifest.data_version })))
}

// ---------------------------------------------------------------- the hold on an app's data

/// The apps whose data is being moved or put back, and the time limit of one workspace's migration. Kept in `HostState`.
#[derive(Default)]
pub struct Moving {
    held: RwLock<HashMap<String, Arc<Lease>>>,
    /// 0: [`TIMEOUT`].
    timeout_ms: AtomicU64,
}

impl Moving {
    /// Change the time limit of one workspace's migration on this host (tests use a short one).
    pub fn set_timeout(&self, limit: Duration) {
        self.timeout_ms.store(limit.as_millis() as u64, Ordering::Relaxed);
    }
    pub fn timeout(&self) -> Duration {
        match self.timeout_ms.load(Ordering::Relaxed) {
            0 => TIMEOUT,
            ms => Duration::from_millis(ms),
        }
    }
    /// Whether `app_id`'s data is being moved or put back now.
    pub fn is_held(&self, app_id: &str) -> bool {
        self.held.read().unwrap_or_else(|e| e.into_inner()).contains_key(app_id)
    }
}

/// The right of one migration call to write. Writes take the read lock; [`Lease::end`] takes the write lock, so it waits for a
/// write in flight and every later write is refused.
pub struct Lease {
    live: RwLock<bool>,
}

impl Lease {
    pub fn end(&self) {
        *self.live.write().unwrap_or_else(|e| e.into_inner()) = false;
    }
    fn write<T>(&self, f: impl FnOnce() -> MiniResult<T>) -> MiniResult<T> {
        let live = self.live.read().unwrap_or_else(|e| e.into_inner());
        if !*live {
            return Err(MiniError::new(ErrorCode::Conflict, "The data migration has ended (it failed or took too long), so this write was not made."));
        }
        f()
    }
}

/// While a `Hold` lives, writes to the app's data from anyone but its lease are refused. Dropping it (also on an early return or
/// a panic) lets them through again.
pub struct Hold<'a> {
    moving: &'a Moving,
    app_id: String,
    pub lease: Arc<Lease>,
}

impl<'a> Hold<'a> {
    pub fn new(state: &'a HostState, app_id: &str) -> Hold<'a> {
        let lease = Arc::new(Lease { live: RwLock::new(true) });
        state.moving.held.write().unwrap_or_else(|e| e.into_inner()).insert(app_id.to_string(), lease.clone());
        Hold { moving: &state.moving, app_id: app_id.to_string(), lease }
    }
}

impl Drop for Hold<'_> {
    fn drop(&mut self) {
        self.lease.end();
        self.moving.held.write().unwrap_or_else(|e| e.into_inner()).remove(&self.app_id);
    }
}

/// The app whose `storage.kv` data `namespace` holds, when it is one.
fn app_of(namespace: &str) -> Option<&str> {
    namespace.strip_prefix("app:")?.split(':').next()
}

/// Make a write to `namespace` unless it is an app's data that is being moved or put back; then it is refused with a plain error.
/// Every `storage.kv` write outside the migration call goes through here (`HostEnvImpl`); reads are not checked. The registry's
/// read lock is held across the write, so a [`Hold`] (which takes the write lock to start) never begins under a write in flight.
pub fn outside_write<T>(state: &HostState, namespace: &str, f: impl FnOnce() -> MiniResult<T>) -> MiniResult<T> {
    match app_of(namespace) {
        Some(app_id) => app_write(state, app_id, f),
        None => f(),
    }
}

/// Make a host write to `app_id`'s data (every workspace of it) unless the data is being moved or put back; then it is refused with
/// a plain error ("<app> is updating; try again in a moment."). For host code that writes app data directly rather than through
/// `HostEnvImpl`: the retention sweep, a backup restore, an uninstall that removes the data. The registry's read lock is held across
/// the write, as in [`outside_write`].
pub fn app_write<T>(state: &HostState, app_id: &str, f: impl FnOnce() -> MiniResult<T>) -> MiniResult<T> {
    steady(state, |moving| if moving(app_id) { Err(updating(state, app_id)) } else { f() })
}

/// Run `f` while no app's data can start moving; `f` is told which apps' data is moving already. For host code that writes the
/// data of many apps at once (a backup restore and its undo). `f` must not call [`app_write`] or [`outside_write`]: the lock is
/// not re-entrant.
pub fn steady<T>(state: &HostState, f: impl FnOnce(&dyn Fn(&str) -> bool) -> T) -> T {
    let moving = state.moving.held.read().unwrap_or_else(|e| e.into_inner());
    f(&|app_id| moving.contains_key(app_id))
}

/// As [`steady`], for reading the data of all apps at once: `None`, and `f` is not run, while any app's data is moving.
pub fn while_still<T>(state: &HostState, f: impl FnOnce() -> T) -> Option<T> {
    let moving = state.moving.held.read().unwrap_or_else(|e| e.into_inner());
    moving.is_empty().then(f)
}

/// The refusal of a write to an app whose data is being moved.
pub fn updating(state: &HostState, app_id: &str) -> MiniError {
    let name = state.store.apps_by_id(app_id).ok().and_then(|a| a.into_iter().next()).map(|a| a.manifest.name.clone()).unwrap_or_else(|| app_id.to_string());
    MiniError::new(ErrorCode::Conflict, format!("{name} is updating; try again in a moment.")).with_detail(json!({ "reason": "app_updating" }))
}

/// Whether `e` is the refusal of [`app_write`].
pub fn is_updating(e: &MiniError) -> bool {
    e.detail.as_ref().and_then(|d| d["reason"].as_str()) == Some("app_updating")
}

fn refused(what: &str) -> MiniError {
    MiniError::forbidden(format!("{what} is not available while the app's data is being moved to a new version: a data migration can use only the app's own storage.kv."))
        .with_detail(json!({ "reason": "migration_only_storage_kv" }))
}

// ---------------------------------------------------------------- the journal

/// One journal row: what to do with `app_id`'s data if Mini stops before the change is complete. The change is complete once the
/// copy in `scope` is `version`; then the data is recorded as version `to`. Otherwise the data is put back to `before` (version
/// `from`) and `kept` (if any) stays the installed copy.
pub struct JournalEntry<'a> {
    /// `update` (moving data for a new version) or `rollback` (putting the moved data back for the earlier version).
    pub kind: &'a str,
    pub app_id: &'a str,
    pub scope: &'a Scope,
    pub version: &'a str,
    pub kept: Option<&'a str>,
    pub from: u32,
    pub to: u32,
    pub before: &'a [KvRow],
}

/// Write the journal row; nothing may change the data before this has succeeded.
pub fn journal_write(state: &HostState, e: &JournalEntry<'_>) -> MiniResult<()> {
    let entry = json!({
        "kind": e.kind, "appId": e.app_id, "scope": e.scope, "version": e.version, "kept": e.kept,
        "from": e.from, "to": e.to, "before": e.before,
    });
    state.store.kv_set(JOURNAL_NS, e.app_id, &entry)
}

/// The change is complete: record the data version `to`, then clear the journal. If the version cannot be recorded the journal stays,
/// so the next start records it.
pub fn finish(state: &HostState, app_id: &str, to: u32) {
    if let Err(e) = set_recorded(state, app_id, to) {
        tracing::warn!(app = app_id, error = %e.message, "the data version could not be recorded; Mini records it when it next starts");
        return;
    }
    if let Err(e) = state.store.kv_delete(JOURNAL_NS, app_id) {
        tracing::warn!(app = app_id, error = %e.message, "the data migration journal could not be cleared");
    }
}

/// Put the copy back (data version `from`) after a failure, then clear the journal. If the copy cannot be put back the journal stays,
/// so the next start tries again; the error says so.
pub fn restore(state: &HostState, app_id: &str, before: &[KvRow], from: u32) -> Result<(), String> {
    let put_back = state.store.kv_restore_namespace_prefix(&prefix(app_id), before).and_then(|()| set_recorded(state, app_id, from));
    match put_back {
        Ok(()) => {
            if let Err(e) = state.store.kv_delete(JOURNAL_NS, app_id) {
                tracing::warn!(app = app_id, error = %e.message, "the data migration journal could not be cleared");
            }
            Ok(())
        }
        Err(e) => Err(format!("putting the data from before it back also failed ({}); Mini will try again when it next starts", e.message)),
    }
}

/// At start, before anything opens: a change to an app's data that was under way when Mini stopped. If the copy the change was
/// for was already recorded, only the data version is recorded and the journal goes; otherwise the data is put back and the copy
/// that was installed stays, and the update history says so.
///
/// The journal is sealed, so a start that waits for a passphrase cannot read it: [`recover_after_unlock`] does it then.
pub fn recover(state: &HostState) -> Vec<String> {
    let Ok(ids) = state.store.kv_list(JOURNAL_NS, "") else { return Vec::new() };
    ids.into_iter().filter(|id| recover_one(state, id)).collect()
}

/// The part of the start that needs the keys, for a start that did not have them. An app whose update is running now is left to it.
/// Blocks: call it off the async runtime, and before anything is told that the data can be read.
pub fn recover_after_unlock(state: &HostState) -> Vec<String> {
    backfill(state);
    let Ok(ids) = state.store.kv_list(JOURNAL_NS, "") else { return Vec::new() };
    ids.into_iter()
        .filter(|id| {
            if state.moving.is_held(id) {
                return false;
            }
            let lock = super::app_lock(id);
            let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
            recover_one(state, id)
        })
        .collect()
}

/// One row of the journal. True when the data was put back.
fn recover_one(state: &HostState, id: &str) -> bool {
    let Ok(Some(entry)) = state.store.kv_get(JOURNAL_NS, id) else { return false };
    let scope: Option<Scope> = serde_json::from_value(entry["scope"].clone()).ok();
    let num = |k: &str| entry[k].as_u64().unwrap_or(0) as u32;
    let (from, to) = (num("from"), num("to"));
    let version = entry["version"].as_str().unwrap_or_default();
    let installed = scope.and_then(|s| state.store.app_get(id, &s).ok().flatten());
    // A rebuilt package can raise the data version under the same version number, so for an update both must match.
    let recorded = |a: InstalledApp| a.version == version && (entry["kind"] != "update" || a.manifest.data_version == to);
    if installed.is_some_and(recorded) {
        finish(state, id, to);
        return false;
    }
    let Ok(before) = serde_json::from_value::<Vec<KvRow>>(entry["before"].clone()) else {
        tracing::warn!(app = %id, "the data migration journal could not be read; it is kept");
        return false;
    };
    let kept = entry["kept"].as_str().map(str::to_string);
    match restore(state, id, &before, from) {
        Ok(()) => {
            let msg = match (entry["kind"].as_str(), &kept) {
                (Some("rollback"), Some(kept)) => format!(
                    "Mini stopped while {kept} was going back to {version}; the data of {kept} was kept and {kept} stays. You can ask for the rollback again."
                ),
                (_, Some(kept)) => format!("Mini stopped while {version} was moving its data; the data from before it was put back and {kept} stays."),
                (_, None) => format!("Mini stopped while {version} was moving its data; the data from before it was put back and {version} was not installed."),
            };
            crate::updates::record_failure(state, id, version, &msg, kept.as_deref().unwrap_or_default());
            true
        }
        Err(why) => {
            tracing::warn!(app = %id, error = %why, "an interrupted data migration could not be undone");
            false
        }
    }
}

// ---------------------------------------------------------------- running the migration

/// Migrate the data to `next`'s shape while `hold` keeps every other writer out. `prev` is the copy installed in `next`'s scope, if
/// any (it stays if the migration fails). `Ok(None)` when `next` does not raise the data version. `Err(why)` when the migration
/// failed: the data is then back as it was, or `why` says it could not be put back (the journal then stays for the next start).
pub fn run(state: &HostState, hold: &Hold<'_>, prev: Option<&InstalledApp>, next: &InstalledApp) -> Result<Option<Migration>, String> {
    // An earlier move that is still in the journal could not be undone yet. Its copy is the only good one, so it is never written over.
    let journal = |what: &str| state.store.kv_get(JOURNAL_NS, &next.id).map_err(|e| format!("{what}: {}", e.message));
    if journal("its data could not be checked")?.is_some() {
        recover_one(state, &next.id);
        if journal("its data could not be checked")?.is_some() {
            return Err("the data from before an earlier update could not be put back yet; start Mini again and try once more".into());
        }
    }
    let from = recorded(state, &next.id).map_err(|e| format!("its data version could not be read: {}", e.message))?;
    let to = next.manifest.data_version;
    if to <= from {
        return Ok(None);
    }
    // A final ordinary write could have grown the data after preflight, while the old worker
    // was stopping. Recheck under the write hold before allocating or journaling the copy.
    check_before(state, prev, &next.manifest).map_err(|e| e.message)?;
    let pre = prefix(&next.id);
    let before = state.store.kv_export_namespace_prefix(&pre).map_err(|e| format!("its data could not be read: {}", e.message))?;
    // Every workspace with data is migrated, including one this Mini is no longer in: the call only reads and writes the data.
    let mut workspaces: Vec<String> = before.iter().filter_map(|r| r.namespace.strip_prefix(&pre).map(str::to_string)).collect();
    workspaces.dedup(); // rows come ordered by namespace
    let entry = JournalEntry {
        kind: "update",
        app_id: &next.id,
        scope: &next.scope,
        version: &next.version,
        kept: prev.map(|p| p.version.as_str()),
        from,
        to,
        before: &before,
    };
    journal_write(state, &entry).map_err(|e| format!("its data could not be copied: {}", e.message))?;
    let outcome = call_all(state, hold, next, from, to, &workspaces);
    // Whatever happened, the call can no longer write (this waits for a write in flight).
    hold.lease.end();
    let after = outcome.and_then(|()| state.store.kv_export_namespace_prefix(&pre).map_err(|e| format!("its data could not be read: {}", e.message)));
    match after {
        Ok(after) => Ok(Some(Migration { from, to, before, after_digest: digest(&after), workspaces: workspaces.len() })),
        Err(why) => match restore(state, &next.id, &before, from) {
            Ok(()) => Err(why),
            Err(also) => Err(format!("{why}; {also}")),
        },
    }
}

/// Call `migrateData` of `next` once per workspace, in order, each within [`timeout`]. The install door is synchronous (it runs on
/// a blocking thread under the app's lock), so the calls run on the host's runtime from a scoped thread.
fn call_all(state: &HostState, hold: &Hold<'_>, next: &InstalledApp, from: u32, to: u32, workspaces: &[String]) -> Result<(), String> {
    if workspaces.is_empty() {
        return Ok(());
    }
    let worker = state.worker.clone().ok_or_else(|| "this Mini has no worker runtime to run it".to_string())?;
    let handle = tokio::runtime::Handle::try_current().map_err(|_| "no runtime to run it on".to_string())?;
    let limit = state.moving.timeout();
    let target = with_migrate_action(next, limit);
    // Without an `Arc` around the state (`me` is dead) the env's every call fails with a plain error, and so the migration does.
    let env: Arc<dyn HostEnv> = Arc::new(MigrationEnv { state: state.me.clone(), app_id: next.id.clone(), lease: hold.lease.clone() });
    let app_id = next.id.clone();
    let contexts: Vec<Context> = workspaces.iter().map(|ws| Context { workspace: ws.clone(), ..Default::default() }).collect();
    let fut = async move {
        for ctx in contexts {
            let ws = ctx.workspace.clone();
            let call = worker.run(target.clone(), ACTION.to_string(), json!({ "from": from, "to": to }), Actor::App { app_id: app_id.clone() }, ctx, None, env.clone());
            match tokio::time::timeout(limit, call).await {
                Ok(Ok(_)) => {}
                Ok(Err(e)) => return Err(format!("{ACTION} failed in workspace {ws}: {}", e.message)),
                Err(_) => {
                    worker.stop(&app_id);
                    return Err(format!("{ACTION} took longer than {} s in workspace {ws}", limit.as_secs_f32()));
                }
            }
        }
        Ok(())
    };
    std::thread::scope(|sc| sc.spawn(|| handle.block_on(fut)).join()).unwrap_or_else(|_| Err(format!("{ACTION} stopped unexpectedly")))
}

/// `next` with a worker action `migrateData` the runtime can call. It is added to this copy only, so it never shows to people or
/// agents as one of the app's actions.
fn with_migrate_action(next: &InstalledApp, limit: Duration) -> InstalledApp {
    let mut app = next.clone();
    let actions = &mut Arc::make_mut(&mut app.manifest).actions;
    actions.retain(|a| a.id != ACTION);
    actions.push(ActionDef {
        id: ACTION.to_string(),
        title: "Move stored data to this version".to_string(),
        description: String::new(),
        input: json!({ "type": "object" }),
        output: json!({}),
        side_effect: SideEffect::Local,
        handler: Handler::Worker,
        timeout_ms: Some(limit.as_millis() as u64),
        view: None,
        reads: None,
        asks: None,
        card: None,
        preview: None,
    });
    app
}

// ---------------------------------------------------------------- what the migration call can reach

/// The host the `migrateData` call sees: the app's own `storage.kv` (all its workspaces) and nothing else. No other capability,
/// action, approval, secret, setting, widget or event is reachable, whatever the old or new version was granted, and its writes
/// stop when its lease ends.
pub struct MigrationEnv {
    state: Weak<HostState>,
    app_id: String,
    lease: Arc<Lease>,
}

impl MigrationEnv {
    fn state(&self) -> MiniResult<Arc<HostState>> {
        self.state.upgrade().ok_or_else(|| MiniError::internal("Mini is shutting down"))
    }
    fn own(&self, namespace: &str) -> MiniResult<()> {
        if app_of(namespace) == Some(self.app_id.as_str()) {
            Ok(())
        } else {
            Err(refused("Data of another app or of the host"))
        }
    }
}

impl HostEnv for MigrationEnv {
    fn profile_dir(&self) -> PathBuf {
        PathBuf::new()
    }
    fn workspace_folder(&self, _context: &Context) -> Option<PathBuf> {
        None
    }
    fn emit(&self, _event: Event) {}
    fn log_activity(&self, _event: ActivityEvent) {}
    fn kv_get(&self, namespace: &str, key: &str) -> MiniResult<Option<Value>> {
        self.own(namespace)?;
        self.state()?.store.kv_get(namespace, key)
    }
    fn kv_set(&self, namespace: &str, key: &str, value: &Value) -> MiniResult<()> {
        self.own(namespace)?;
        let state = self.state()?;
        self.lease.write(|| state.store.kv_set(namespace, key, value))
    }
    fn kv_compare_exchange(&self, namespace: &str, key: &str, expected: Option<&Value>, value: Option<&Value>) -> MiniResult<bool> {
        self.own(namespace)?;
        let state = self.state()?;
        self.lease.write(|| state.store.kv_compare_exchange(namespace, key, expected, value))
    }
    fn kv_delete(&self, namespace: &str, key: &str) -> MiniResult<()> {
        self.own(namespace)?;
        let state = self.state()?;
        self.lease.write(|| state.store.kv_delete(namespace, key).map(|_| ()))
    }
    fn kv_list(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<String>> {
        self.own(namespace)?;
        self.state()?.store.kv_list(namespace, prefix)
    }
    fn vault_secret(&self, _item_id: &str, _field: &str) -> MiniResult<String> {
        Err(refused("The vault"))
    }
    fn env_secret(&self, _var: &str) -> MiniResult<String> {
        Err(refused("A secret"))
    }
    fn invoke(&self, _actor: Actor, _request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        Box::pin(async { Err(refused("Running an action")) })
    }
    fn cap(&self, actor: Actor, app_id: String, context: Context, capability: String, op: String, args: Value) -> BoxFuture<'static, MiniResult<CapOutput>> {
        if capability != "storage.kv" || app_id != self.app_id {
            return Box::pin(async move { Err(refused(&capability)) });
        }
        let state = match self.state() {
            Ok(s) => s,
            Err(e) => return Box::pin(async move { Err(e) }),
        };
        let env: Arc<dyn HostEnv> = Arc::new(MigrationEnv { state: self.state.clone(), app_id: self.app_id.clone(), lease: self.lease.clone() });
        Box::pin(async move {
            let provider = state.caps.get("storage.kv").cloned().ok_or_else(|| MiniError::new(ErrorCode::UnsupportedRole, "storage.kv is not available in this host."))?;
            if !provider.ops().contains(&op.as_str()) {
                return Err(MiniError::not_found(format!("storage.kv has no operation {op}.")));
            }
            provider.call(CapCall { actor, app_id: Some(app_id), context, op, args, constraints: json!({}), env }).await
        })
    }
    fn ask(&self, _request: ApprovalRequest, _wait_ms: u64) -> BoxFuture<'static, MiniResult<ApprovalRequest>> {
        Box::pin(async { Err(refused("Asking the person")) })
    }
    fn widget_push(&self, _app_id: &str, _context: &Context, _widget: &str, _input: &Value, _data: Value) -> MiniResult<Value> {
        Err(refused("A widget"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apps::{begin_install, local_package_bytes, InstallOutcome};
    use mini_contract::ScopeKind;

    fn host_with_notes() -> (tempfile::TempDir, crate::Host, InstalledApp) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let scope = Scope { kind: ScopeKind::User, id: None };
        let InstallOutcome::Installed(app) = begin_install(&host.state, local_package_bytes("dev.mini.notes").unwrap(), scope, "local", false, true).unwrap() else {
            panic!("install")
        };
        (dir, host, *app)
    }

    fn journal_update(state: &HostState, prev: &InstalledApp, next: &InstalledApp, before: &[KvRow]) {
        let entry = JournalEntry {
            kind: "update",
            app_id: &next.id,
            scope: &next.scope,
            version: &next.version,
            kept: Some(&prev.version),
            from: prev.manifest.data_version,
            to: next.manifest.data_version,
            before,
        };
        journal_write(state, &entry).unwrap();
    }

    /// I2: Mini stopped part-way through a migration (journal written, data half moved, new version not recorded). The next start
    /// puts the data back, keeps the old version and says so in the update history.
    #[test]
    fn a_start_after_a_stop_mid_migration_puts_the_data_back() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        let ns = format!("{}ws_a", prefix(&app.id));
        state.store.kv_set(&ns, "note:1", &json!("milk")).unwrap();
        state.store.kv_set(&ns, "note:2", &json!("eggs")).unwrap();
        let before = state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap();
        let mut next = app.clone();
        next.version = "9.0.0".into();
        Arc::make_mut(&mut next.manifest).data_version = app.manifest.data_version + 1;
        journal_update(state, &app, &next, &before);
        state.store.kv_set(&ns, "note:1", &json!({ "v2": "milk" })).unwrap(); // half moved
        state.store.kv_set(&ns, "note:3", &json!({ "v2": "new" })).unwrap();

        assert_eq!(recover(state), vec![app.id.clone()]);
        assert_eq!(state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap(), before, "the data is exactly as before");
        assert!(state.store.kv_get(JOURNAL_NS, &app.id).unwrap().is_none(), "the journal is cleared");
        let history = crate::updates::history(state, &app.id);
        assert_eq!(history[0]["result"], "failed", "{history:?}");
        assert!(history[0]["error"].as_str().unwrap().contains("Mini stopped while 9.0.0 was moving its data"), "{history:?}");
        assert!(recover(state).is_empty(), "a second start changes nothing");
    }

    /// A rebuilt package with the same version number and a new shape of data: the version alone does not say the change was complete.
    #[test]
    fn a_stop_mid_migration_under_the_same_version_puts_the_data_back() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        let ns = format!("{}ws_a", prefix(&app.id));
        state.store.kv_set(&ns, "note:1", &json!("milk")).unwrap();
        let before = state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap();
        let mut next = app.clone();
        Arc::make_mut(&mut next.manifest).data_version = app.manifest.data_version + 1;
        journal_update(state, &app, &next, &before);
        state.store.kv_set(&ns, "note:1", &json!({ "v2": "half" })).unwrap();
        assert_eq!(recover(state), vec![app.id.clone()]);
        assert_eq!(state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap(), before);
    }

    /// The journal is sealed: a start that waits for a passphrase puts the data back once it is unlocked.
    #[test]
    fn an_interrupted_migration_is_undone_when_a_locked_start_is_unlocked() {
        let (dir, host, app) = host_with_notes();
        let state = &host.state;
        let keys = mini_seal::Keyring::create(&dir.path().join("test-keys"), &mini_seal::CreateOptions::new(&mini_store::protect::STORES), &mini_seal::osstore::MemoryKeyStore::new()).unwrap().unlocked;
        state.store.protection().install(&keys).unwrap();
        let ns = format!("{}ws_a", prefix(&app.id));
        state.store.kv_set(&ns, "note:1", &json!("milk")).unwrap();
        let before = state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap();
        let mut next = app.clone();
        next.version = "9.0.0".into();
        Arc::make_mut(&mut next.manifest).data_version = app.manifest.data_version + 1;
        journal_update(state, &app, &next, &before);
        state.store.kv_set(&ns, "note:1", &json!({ "v2": "half" })).unwrap();
        state.store.protection().set_locked("os_store");
        assert!(recover(state).is_empty(), "it cannot be read yet");
        state.store.protection().install(&keys).unwrap();
        {
            let _updating = Hold::new(state, &app.id);
            assert!(recover_after_unlock(state).is_empty(), "an update that is running now is left alone");
        }
        assert_eq!(recover_after_unlock(state), vec![app.id.clone()]);
        assert_eq!(state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap(), before);
    }

    /// Trying the update again must not take the half-moved data for the copy from before.
    #[test]
    fn a_new_move_first_undoes_the_one_that_was_cut_off() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        let ns = format!("{}ws_a", prefix(&app.id));
        state.store.kv_set(&ns, "note:1", &json!("milk")).unwrap();
        let before = state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap();
        let mut next = app.clone();
        next.version = "9.0.0".into();
        Arc::make_mut(&mut next.manifest).data_version = app.manifest.data_version + 1;
        journal_update(state, &app, &next, &before);
        state.store.kv_set(&ns, "note:1", &json!({ "v2": "half" })).unwrap();
        let hold = Hold::new(state, &app.id);
        // Notes has no `migrateData`, so the move itself fails; what counts is what the data is then.
        assert!(run(state, &hold, Some(&app), &next).is_err());
        assert_eq!(state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap(), before, "the data from before both tries");
    }

    #[test]
    fn an_unreadable_migration_snapshot_keeps_live_data_and_the_journal() {
        let (dir, host, app) = host_with_notes();
        let state = &host.state;
        let store = &state.store;
        let mut keys = mini_seal::Keyring::create(
            &dir.path().join("test-keys"),
            &mini_seal::CreateOptions::new(&mini_store::protect::STORES),
            &mini_seal::osstore::MemoryKeyStore::new(),
        )
        .unwrap()
        .unlocked;
        store.protection().install(&keys).unwrap();
        let old = store.protection().active_kid("kv").unwrap();
        let app_prefix = prefix(&app.id);
        let ns = format!("{app_prefix}ws_a");
        store.kv_set(&ns, "note:1", &json!("old")).unwrap();
        let before = store.kv_export_namespace_prefix(&app_prefix).unwrap();

        keys.rotate_data_key("kv").unwrap();
        keys.retire_data_key("kv", mini_seal::KeyId(old)).unwrap();
        store.protection().install(&keys).unwrap();
        store.kv_set(&ns, "note:1", &json!({"v2": "live"})).unwrap();
        let current = store.kv_export_namespace_prefix(&app_prefix).unwrap();

        // The reseal can update the journal's outer envelope without updating its nested snapshot.
        let mut next = app.clone();
        next.version = "9.0.0".into();
        Arc::make_mut(&mut next.manifest).data_version += 1;
        journal_update(state, &app, &next, &before);
        let journal = store.kv_get(JOURNAL_NS, &app.id).unwrap();
        assert!(journal.is_some());

        assert!(recover(state).is_empty());
        assert_eq!(store.kv_export_namespace_prefix(&app_prefix).unwrap(), current);
        assert_eq!(store.kv_get(&ns, "note:1").unwrap(), Some(json!({"v2": "live"})));
        assert_eq!(store.kv_get(JOURNAL_NS, &app.id).unwrap(), journal);
    }

    /// I2: a journal left after the new version was recorded (stopped between the two writes) is only cleared: the moved data stays.
    #[test]
    fn a_start_after_the_new_version_was_recorded_keeps_the_moved_data() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        let ns = format!("{}ws_a", prefix(&app.id));
        state.store.kv_set(&ns, "note:1", &json!("milk")).unwrap();
        let before = state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap();
        let mut next = app.clone();
        Arc::make_mut(&mut next.manifest).data_version = app.manifest.data_version + 1;
        journal_update(state, &app, &next, &before);
        state.store.kv_set(&ns, "note:1", &json!({ "v2": "milk" })).unwrap();
        state.store.app_upsert(&next).unwrap();

        assert!(recover(state).is_empty());
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!({ "v2": "milk" })));
        assert!(state.store.kv_get(JOURNAL_NS, &app.id).unwrap().is_none());
        assert_eq!(recorded(state, &app.id).unwrap(), next.manifest.data_version, "the data version is recorded at the next start");
    }

    /// I3: Mini stopped while a rollback was putting migrated data back (journal written, data half back, earlier version not yet
    /// recorded). The next start gives the failed version back the data it moved, and it stays.
    #[test]
    fn a_start_after_a_stop_mid_rollback_gives_the_moved_data_back() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        let ns = format!("{}ws_a", prefix(&app.id));
        let mut newer = app.clone();
        newer.version = "9.0.0".into();
        Arc::make_mut(&mut newer.manifest).data_version = app.manifest.data_version + 1;
        state.store.app_upsert(&newer).unwrap();
        set_recorded(state, &app.id, newer.manifest.data_version).unwrap();
        state.store.kv_set(&ns, "note:1", &json!({ "v2": "milk" })).unwrap();
        let moved = state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap();
        let entry = JournalEntry {
            kind: "rollback",
            app_id: &app.id,
            scope: &app.scope,
            version: &app.version,
            kept: Some(&newer.version),
            from: newer.manifest.data_version,
            to: app.manifest.data_version,
            before: &moved,
        };
        journal_write(state, &entry).unwrap();
        state.store.kv_set(&ns, "note:1", &json!("milk")).unwrap(); // half back

        assert_eq!(recover(state), vec![app.id.clone()]);
        assert_eq!(state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap(), moved, "the moved data is back");
        assert_eq!(recorded(state, &app.id).unwrap(), newer.manifest.data_version);
        assert_eq!(state.store.app_get(&app.id, &app.scope).unwrap().unwrap().version, "9.0.0", "the failed version stays");
        let history = crate::updates::history(state, &app.id);
        assert!(history[0]["error"].as_str().unwrap().contains("Mini stopped while 9.0.0 was going back to"), "{history:?}");
        assert!(recover(state).is_empty(), "a second start changes nothing");
    }

    /// Ruling 29: an installed copy whose `dataVersion` is lower than the version the data is in does not open, and says why.
    #[test]
    fn a_copy_older_than_its_data_does_not_open() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        check_open(state, &app).unwrap();
        set_recorded(state, &app.id, app.manifest.data_version + 1).unwrap();
        let e = check_open(state, &app).unwrap_err();
        assert_eq!(e.detail.as_ref().unwrap()["reason"], "data_moved_on");
        assert!(e.message.contains("for you cannot open its data") && e.message.contains("Update"), "{}", e.message);
    }

    /// An app installed before the data version was recorded per app id gets the highest `dataVersion` of its copies at start.
    #[test]
    fn backfill_records_the_highest_data_version_of_the_installed_copies() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        let mut ws = app.clone();
        ws.scope = Scope { kind: ScopeKind::Workspace, id: Some("ws_a".into()) };
        Arc::make_mut(&mut ws.manifest).data_version = 3;
        state.store.app_upsert(&ws).unwrap();
        state.store.kv_delete(DATA_VERSION_NS, &app.id).unwrap();
        assert_eq!(backfill(state), vec![app.id.clone()]);
        assert_eq!(recorded(state, &app.id).unwrap(), 3);
        assert!(backfill(state).is_empty(), "a recorded version is never changed by the backfill");
    }

    /// I1: while a `Hold` lives, writes from outside the migration are refused in plain words, reads are not; dropping it (also on
    /// a panic) lets writes through again.
    #[test]
    fn a_hold_refuses_outside_writes_until_it_is_dropped() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        let ns = format!("{}ws_a", prefix(&app.id));
        let write = || outside_write(state, &ns, || state.store.kv_set(&ns, "k", &json!(1)));
        {
            let _hold = Hold::new(state, &app.id);
            assert!(state.moving.is_held(&app.id));
            let err = write().unwrap_err();
            assert_eq!(err.message, format!("{} is updating; try again in a moment.", app.manifest.name));
            assert!(outside_write(state, "app:other.app:ws_a", || Ok(())).is_ok(), "another app's data is not held");
        }
        write().unwrap();
        let caught = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _hold = Hold::new(state, &app.id);
            panic!("a migration step panicked");
        }));
        assert!(caught.is_err());
        assert!(!state.moving.is_held(&app.id), "a panic releases the hold");
        write().unwrap();
    }
}
