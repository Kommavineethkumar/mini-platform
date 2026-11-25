//! Moving an app's stored data to the shape a new version reads (Task 13, P4 item 4.5).
//!
//! A manifest's `dataVersion` names the shape of the app's `storage.kv` data. When an installed app is replaced by a version with a
//! higher number, the one install door (`finish_install_with`) calls [`run`] after the old version's work has stopped and before the
//! new record is written. The order of effects:
//!
//! 1. [`check_before`] (before anything changes): a lower `dataVersion` is refused (`data_too_new`), and so is data larger than
//!    [`COPY_MAX_BYTES`] (`data_too_large`), because the update must keep a copy of it.
//! 2. A [`Hold`] is taken: from here until the new record is written (or the data is back), writes to the app's data from anyone
//!    but the live migration call are refused ("is updating; try again in a moment"); reads go on.
//! 3. Every row under `app:<id>:` is copied, and the copy is written to the journal ([`JOURNAL_NS`]) before the first migration write.
//! 4. The new worker's `migrateData` export is called once per workspace that has data, with `{ from, to }` (one call for a jump of
//!    several versions), through a [`MigrationEnv`] that offers the app's own `storage.kv` and nothing else, whatever is granted.
//! 5. When the calls end (finished, failed or timed out) the migration call's writes are switched off and waited for, so a call that
//!    is still running can no longer write. On a failure the copy is put back in one transaction and the journal cleared.
//! 6. The install door writes the new record and then clears the journal ([`finish`]); the copy moves to the probation record.
//!
//! If Mini stops between 3 and 6, [`recover`] (run at start) puts the copy back unless the new version's record was already written.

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

/// Whether replacing `prev` with `next` moves the stored data.
pub fn raises(prev: &InstalledApp, next: &Manifest) -> bool {
    next.data_version > prev.manifest.data_version
}

/// Checks made before an install changes anything: a version that reads an older shape of data than the installed one wrote cannot
/// open it, and data too large to keep a copy of cannot be moved.
pub fn check_before(state: &HostState, installed: Option<&InstalledApp>, next: &Manifest) -> MiniResult<()> {
    let Some(prev) = installed else { return Ok(()) };
    if next.data_version < prev.manifest.data_version {
        return Err(MiniError::new(
            ErrorCode::Conflict,
            format!(
                "{} {} reads data version {}, but the installed {} has already moved its data to version {}, so {} stays.",
                next.name, next.version, next.data_version, prev.version, prev.manifest.data_version, prev.version
            ),
        )
        .with_detail(json!({ "reason": "data_too_new", "version": next.version, "kept": prev.version, "dataVersion": prev.manifest.data_version })));
    }
    if !raises(prev, next) {
        return Ok(());
    }
    let (_, bytes) = state.store.kv_usage(&prefix(&next.id))?;
    if bytes > COPY_MAX_BYTES {
        let mb = |b: i64| (b + (1 << 20) - 1) >> 20;
        return Err(MiniError::new(
            ErrorCode::Conflict,
            format!(
                "{} {} needs to move {} MB of stored data, but an update can keep a copy of at most {} MB, so {} stays.",
                next.name,
                next.version,
                mb(bytes),
                COPY_MAX_BYTES >> 20,
                prev.version
            ),
        )
        .with_detail(json!({ "reason": "data_too_large", "version": next.version, "kept": prev.version, "bytes": bytes, "limit": COPY_MAX_BYTES })));
    }
    Ok(())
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
    let moving = state.moving.held.read().unwrap_or_else(|e| e.into_inner());
    match app_of(namespace) {
        Some(app_id) if moving.contains_key(app_id) => {
            let name = state.store.apps_by_id(app_id).ok().and_then(|a| a.into_iter().next()).map(|a| a.manifest.name).unwrap_or_else(|| app_id.to_string());
            Err(MiniError::new(ErrorCode::Conflict, format!("{name} is updating; try again in a moment.")).with_detail(json!({ "reason": "app_updating" })))
        }
        _ => f(),
    }
}

fn refused(what: &str) -> MiniError {
    MiniError::forbidden(format!("{what} is not available while the app's data is being moved to a new version: a data migration can use only the app's own storage.kv."))
        .with_detail(json!({ "reason": "migration_only_storage_kv" }))
}

// ---------------------------------------------------------------- the journal

fn journal_write(state: &HostState, prev: &InstalledApp, next: &InstalledApp, before: &[KvRow]) -> MiniResult<()> {
    let entry = json!({
        "appId": next.id, "scope": next.scope, "kept": prev.version, "version": next.version,
        "from": prev.manifest.data_version, "to": next.manifest.data_version, "before": before,
    });
    state.store.kv_set(JOURNAL_NS, &next.id, &entry)
}

/// The new version is recorded with the moved data: the journal is no longer needed.
pub fn finish(state: &HostState, app_id: &str) {
    if let Err(e) = state.store.kv_delete(JOURNAL_NS, app_id) {
        tracing::warn!(app = app_id, error = %e.message, "the data migration journal could not be cleared");
    }
}

/// Put the copy back after a failure, then clear the journal. If the copy cannot be put back the journal stays, so the next start
/// tries again; the error says so.
pub fn restore(state: &HostState, app_id: &str, before: &[KvRow]) -> Result<(), String> {
    match state.store.kv_restore_namespace_prefix(&prefix(app_id), before) {
        Ok(()) => {
            finish(state, app_id);
            Ok(())
        }
        Err(e) => Err(format!("putting the data from before it back also failed ({}); Mini will try again when it next starts", e.message)),
    }
}

/// At start: an update that was moving data when Mini stopped. If the new version's record was written, the data is the new
/// version's and only the journal goes; otherwise the old version is still the installed one, so its data is put back.
pub fn recover(state: &HostState) -> Vec<String> {
    let Ok(ids) = state.store.kv_list(JOURNAL_NS, "") else { return Vec::new() };
    let mut restored = Vec::new();
    for id in ids {
        let Ok(Some(entry)) = state.store.kv_get(JOURNAL_NS, &id) else { continue };
        let scope: Option<Scope> = serde_json::from_value(entry["scope"].clone()).ok();
        let to = entry["to"].as_u64().unwrap_or(0) as u32;
        let version = entry["version"].as_str().unwrap_or_default();
        let installed = scope.and_then(|s| state.store.app_get(&id, &s).ok().flatten());
        if installed.is_some_and(|a| a.version == version && a.manifest.data_version == to) {
            finish(state, &id);
            continue;
        }
        let Ok(before) = serde_json::from_value::<Vec<KvRow>>(entry["before"].clone()) else {
            tracing::warn!(app = %id, "the data migration journal could not be read; it is kept");
            continue;
        };
        let kept = entry["kept"].as_str().unwrap_or_default().to_string();
        match restore(state, &id, &before) {
            Ok(()) => {
                let msg = format!("Mini stopped while {version} was moving its data; the data from before it was put back and {kept} stays.");
                crate::updates::record_failure(state, &id, version, &msg, &kept);
                restored.push(id);
            }
            Err(why) => tracing::warn!(app = %id, error = %why, "an interrupted data migration could not be undone"),
        }
    }
    restored
}

// ---------------------------------------------------------------- running the migration

/// Migrate `prev`'s data for `next` while `hold` keeps every other writer out. `Ok(None)` when `next` does not raise the data
/// version. `Err(why)` when the migration failed; the data is then back as it was, or `why` says it could not be put back (the
/// journal then stays for the next start).
pub fn run(state: &HostState, hold: &Hold<'_>, prev: &InstalledApp, next: &InstalledApp) -> Result<Option<Migration>, String> {
    let (from, to) = (prev.manifest.data_version, next.manifest.data_version);
    if to <= from {
        return Ok(None);
    }
    let pre = prefix(&next.id);
    let before = state.store.kv_export_namespace_prefix(&pre).map_err(|e| format!("its data could not be read: {}", e.message))?;
    // Every workspace with data is migrated, including one this Mini is no longer in: the call only reads and writes the data.
    let mut workspaces: Vec<String> = before.iter().filter_map(|r| r.namespace.strip_prefix(&pre).map(str::to_string)).collect();
    workspaces.dedup(); // rows come ordered by namespace
    journal_write(state, prev, next, &before).map_err(|e| format!("its data could not be copied: {}", e.message))?;
    let outcome = call_all(state, hold, next, from, to, &workspaces);
    // Whatever happened, the call can no longer write (this waits for a write in flight).
    hold.lease.end();
    let after = outcome.and_then(|()| state.store.kv_export_namespace_prefix(&pre).map_err(|e| format!("its data could not be read: {}", e.message)));
    match after {
        Ok(after) => Ok(Some(Migration { from, to, before, after_digest: digest(&after), workspaces: workspaces.len() })),
        Err(why) => match restore(state, &next.id, &before) {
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
    app.manifest.actions.retain(|a| a.id != ACTION);
    app.manifest.actions.push(ActionDef {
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
        next.manifest.data_version = app.manifest.data_version + 1;
        journal_write(state, &app, &next, &before).unwrap();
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

    /// I2: a journal left after the new version was recorded (stopped between the two writes) is only cleared: the moved data stays.
    #[test]
    fn a_start_after_the_new_version_was_recorded_keeps_the_moved_data() {
        let (_dir, host, app) = host_with_notes();
        let state = &host.state;
        let ns = format!("{}ws_a", prefix(&app.id));
        state.store.kv_set(&ns, "note:1", &json!("milk")).unwrap();
        let before = state.store.kv_export_namespace_prefix(&prefix(&app.id)).unwrap();
        let mut next = app.clone();
        next.manifest.data_version = app.manifest.data_version + 1;
        journal_write(state, &app, &next, &before).unwrap();
        state.store.kv_set(&ns, "note:1", &json!({ "v2": "milk" })).unwrap();
        state.store.app_upsert(&next).unwrap();

        assert!(recover(state).is_empty());
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!({ "v2": "milk" })));
        assert!(state.store.kv_get(JOURNAL_NS, &app.id).unwrap().is_none());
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
