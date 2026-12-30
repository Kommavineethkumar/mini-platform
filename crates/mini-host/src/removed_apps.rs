//! What apps that are not installed any more left on this computer: "Keep my data" when one is removed keeps it for good, so there has
//! to be a place that says so and where it can be deleted (Settings › Privacy and data › Data of removed apps).

use crate::auth::Caller;
use crate::error::ApiResult;
use crate::state::{HostState, S};
use axum::extract::{Path, State};
use axum::routing::{delete, get};
use axum::{Json, Router};
use mini_contract::{now_ms, Actor, ErrorCode, MiniError, MiniResult};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// What a removed app was called and when it went, by its id. An app removed before this was written down has only its id.
const NS: &str = "core:removed-apps";

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Left {
    pub id: String,
    pub name: String,
    pub removed_at: Option<i64>,
    pub bytes: u64,
}

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/data/removed-apps", get(list_route))
        .route("/api/v1/data/removed-apps/{id}", delete(delete_route))
        .with_state(state)
}

/// The last copy of `id` was removed and its data stays.
pub(crate) fn note(state: &HostState, id: &str, name: &str) -> MiniResult<()> {
    state.store.kv_set(NS, id, &json!({ "name": name, "at": now_ms() }))
}

pub(crate) fn forget(state: &HostState, id: &str) -> MiniResult<()> {
    state.store.kv_delete(NS, id).map(|_| ())
}

/// The largest first. An app that is installed in any workspace is not here, and neither is one whose record cannot be read.
pub fn list(state: &HostState) -> MiniResult<Vec<Left>> {
    let mut sizes: BTreeMap<String, u64> = state.store.kv_app_sizes()?.into_iter().collect();
    for entry in std::fs::read_dir(state.profile.join("services")).into_iter().flatten().flatten() {
        if let (Ok(id), true) = (entry.file_name().into_string(), entry.path().is_dir()) {
            *sizes.entry(id).or_default() += crate::metrics::dir_size(&entry.path());
        }
    }
    let mut here: Vec<String> = state.store.app_list()?.into_iter().map(|a| a.id).collect();
    here.extend(state.store.apps_unreadable()?);
    let mut left: Vec<Left> = sizes
        .into_iter()
        .filter(|(id, bytes)| *bytes > 0 && !here.contains(id))
        .map(|(id, bytes)| {
            let noted = state.store.kv_get(NS, &id).ok().flatten().unwrap_or(Value::Null);
            let name = noted["name"].as_str().or_else(|| crate::updates::bundled_name(&id)).unwrap_or(&id).to_string();
            Left { name, removed_at: noted["at"].as_i64(), bytes, id }
        })
        .collect();
    left.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.name.cmp(&b.name)));
    Ok(left)
}

/// Delete what `id` left. An app that is installed again meanwhile keeps everything.
pub fn delete_left(state: &HostState, id: &str) -> MiniResult<()> {
    let lock = crate::apps::app_lock(id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let Some(left) = list(state)?.into_iter().find(|l| l.id == id) else {
        return Err(if state.store.apps_by_id(id)?.is_empty() {
            MiniError::not_found("Nothing of that app is on this computer.")
        } else {
            MiniError::new(ErrorCode::Conflict, "That app is installed. Uninstall it to delete its data.")
        });
    };
    crate::apps::delete_app_data(state, id, true)?;
    state.log(&Actor::User, Some(id), "app.data.deleted", None, format!("Deleted the data that {} had left", left.name), "ok", json!({ "bytes": left.bytes }), None, None);
    Ok(())
}

async fn list_route(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    crate::api::off_worker(move || Ok(Json(json!({ "apps": list(&s)? })))).await
}

async fn delete_route(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    crate::api::off_worker(move || {
        delete_left(&s, &id)?;
        Ok(Json(json!({ "ok": true })))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apps::{begin_install, local_package_bytes, uninstall, InstallOutcome};
    use mini_contract::{Scope, ScopeKind};

    #[test]
    fn data_kept_from_a_removed_app_is_listed_and_can_be_deleted_and_an_installed_app_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let install = |id: &str| {
            let InstallOutcome::Installed(app) = begin_install(state, local_package_bytes(id).unwrap(), scope.clone(), "local", false, true).unwrap() else { panic!("install") };
            state.store.kv_set(&format!("app:{id}:local:ws_1"), "note", &json!("hello")).unwrap();
            app
        };
        let (notes, _) = (install("dev.mini.notes"), install("dev.mini.browser"));
        state.store.kv_set("app:dev.old.thing:local:ws_1", "k", &json!(1)).unwrap();
        let names = || list(state).unwrap().into_iter().map(|l| (l.name, l.removed_at.is_some())).collect::<Vec<_>>();
        assert_eq!(names(), [("dev.old.thing".to_string(), false)], "from before Mini wrote names down");

        uninstall(state, "dev.mini.notes", &scope, false).unwrap();
        assert!(names().contains(&(notes.manifest.name.clone(), true)));
        assert_eq!(delete_left(state, "dev.mini.browser").unwrap_err().code, ErrorCode::Conflict);
        delete_left(state, "dev.mini.notes").unwrap();
        delete_left(state, "dev.old.thing").unwrap();
        assert!(names().is_empty());
        assert_eq!(state.store.kv_get("app:dev.mini.notes:local:ws_1", "note").unwrap(), None);
        assert_eq!(state.store.kv_get("app:dev.mini.browser:local:ws_1", "note").unwrap(), Some(json!("hello")));
        assert_eq!(delete_left(state, "dev.mini.notes").unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn data_that_was_kept_is_there_again_when_the_app_comes_back() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let install = || begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), scope.clone(), "local", false, true).unwrap();
        install();
        state.store.kv_set("app:dev.mini.notes:local:ws_1", "note", &json!("hello")).unwrap();
        uninstall(state, "dev.mini.notes", &scope, false).unwrap();
        install();
        assert!(list(state).unwrap().is_empty());
        assert_eq!(state.store.kv_get("app:dev.mini.notes:local:ws_1", "note").unwrap(), Some(json!("hello")));
    }
}
