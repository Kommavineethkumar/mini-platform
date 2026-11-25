//! Moving an app's stored data to the shape a new version reads (Task 13, P4 item 4.5).
//!
//! A manifest's `dataVersion` names the shape of the app's `storage.kv` data. When an installed app is replaced by a version with a
//! higher number, the one install door (`finish_install_with`) calls [`run`] after the old version's work has stopped and before the
//! new record is written. [`run`] copies every row under `app:<id>:`, calls the new worker's `migrateData` export once per workspace
//! that has data, and on any failure puts the copy back in one transaction, so the old version finds its data exactly as it was.
//! A version with a lower number than the installed one is refused by [`check_not_older`]: it cannot read the stored data.

use crate::state::HostState;
use mini_contract::{ActionDef, Actor, Context, ErrorCode, Handler, InstalledApp, Manifest, MiniError, MiniResult, SideEffect};
use mini_store::KvRow;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;

/// The worker export the host calls, with input `{ "from": <old dataVersion>, "to": <new dataVersion> }`.
pub const ACTION: &str = "migrateData";
/// How long one workspace's migration may take.
pub const TIMEOUT: Duration = Duration::from_secs(60);

/// What a migration that finished leaves for the rollback: the data before it, and a digest of the data right after it.
#[derive(Debug, Clone)]
pub struct Migration {
    pub from: u32,
    pub to: u32,
    pub before: Vec<KvRow>,
    pub after_digest: String,
    /// Workspaces whose data was migrated, and those skipped because this Mini no longer has them.
    pub workspaces: usize,
    pub skipped: usize,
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

/// Refuse a version that reads an older shape of data than the installed one wrote.
pub fn check_not_older(installed: Option<&InstalledApp>, next: &Manifest) -> MiniResult<()> {
    let Some(prev) = installed else { return Ok(()) };
    if next.data_version >= prev.manifest.data_version {
        return Ok(());
    }
    Err(MiniError::new(
        ErrorCode::Conflict,
        format!(
            "{} {} reads data version {}, but the installed {} has already moved its data to version {}, so {} stays.",
            next.name, next.version, next.data_version, prev.version, prev.manifest.data_version, prev.version
        ),
    )
    .with_detail(json!({ "reason": "data_too_new", "version": next.version, "kept": prev.version, "dataVersion": prev.manifest.data_version })))
}

/// Migrate `prev`'s data for `next`. `Ok(None)` when `next` does not raise the data version. `Err(why)` when the migration failed;
/// the data is then back as it was (or `why` says it could not be put back).
pub fn run(state: &HostState, prev: &InstalledApp, next: &InstalledApp) -> Result<Option<Migration>, String> {
    let (from, to) = (prev.manifest.data_version, next.manifest.data_version);
    if to <= from {
        return Ok(None);
    }
    let pre = prefix(&next.id);
    let before = state.store.kv_export_namespace_prefix(&pre).map_err(|e| format!("its data could not be read: {}", e.message))?;
    let mut workspaces: Vec<String> = before.iter().filter_map(|r| r.namespace.strip_prefix(&pre).map(str::to_string)).collect();
    workspaces.dedup(); // rows come ordered by namespace
    let mut contexts = Vec::new();
    let mut skipped = 0;
    for ws in &workspaces {
        match crate::dispatch::known_context(state, &Context { workspace: ws.clone(), ..Default::default() }) {
            Ok(Some(ctx)) => contexts.push(ctx),
            Ok(None) => skipped += 1,
            Err(e) => return Err(format!("workspace {ws} could not be checked: {}", e.message)),
        }
    }
    let outcome = call_all(state, next, from, to, contexts.clone());
    let after = outcome.and_then(|()| state.store.kv_export_namespace_prefix(&pre).map_err(|e| format!("its data could not be read: {}", e.message)));
    match after {
        Ok(after) => Ok(Some(Migration { from, to, before, after_digest: digest(&after), workspaces: contexts.len(), skipped })),
        Err(why) => match state.store.kv_restore_namespace_prefix(&pre, &before) {
            Ok(()) => Err(why),
            Err(e) => Err(format!("{why}; its data could not be put back: {}", e.message)),
        },
    }
}

/// Call `migrateData` of `next` once per context, in order, each within [`TIMEOUT`]. The install door is synchronous (it runs on a
/// blocking thread under the app's lock), so the calls run on the host's runtime from a scoped thread.
fn call_all(state: &HostState, next: &InstalledApp, from: u32, to: u32, contexts: Vec<Context>) -> Result<(), String> {
    if contexts.is_empty() {
        return Ok(());
    }
    let worker = state.worker.clone().ok_or_else(|| "this Mini has no worker runtime to run it".to_string())?;
    let s = state.arc().ok_or_else(|| "Mini is shutting down".to_string())?;
    let handle = tokio::runtime::Handle::try_current().map_err(|_| "no runtime to run it on".to_string())?;
    let target = with_migrate_action(next);
    let env = crate::env::host_env(&s);
    let app_id = next.id.clone();
    let fut = async move {
        for ctx in contexts {
            let ws = ctx.workspace.clone();
            let call = worker.run(target.clone(), ACTION.to_string(), json!({ "from": from, "to": to }), Actor::App { app_id: app_id.clone() }, ctx, None, env.clone());
            match tokio::time::timeout(TIMEOUT, call).await {
                Ok(Ok(_)) => {}
                Ok(Err(e)) => return Err(format!("{ACTION} failed in workspace {ws}: {}", e.message)),
                Err(_) => return Err(format!("{ACTION} took longer than {} s in workspace {ws}", TIMEOUT.as_secs())),
            }
        }
        Ok(())
    };
    std::thread::scope(|sc| sc.spawn(|| handle.block_on(fut)).join()).unwrap_or_else(|_| Err(format!("{ACTION} stopped unexpectedly")))
}

/// `next` with a worker action `migrateData` the runtime can call. It is added to this copy only, so it never shows to people or
/// agents as one of the app's actions.
fn with_migrate_action(next: &InstalledApp) -> InstalledApp {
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
        timeout_ms: Some(TIMEOUT.as_millis() as u64),
        view: None,
        reads: None,
    });
    app
}
