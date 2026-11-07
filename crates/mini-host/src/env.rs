//! `HostEnv` (lent to capabilities and workers) and the in-process `ActionGateway`.

use crate::state::S;
use crate::{apps, caps, dispatch};
use mini_contract::{
    ActionGateway, ActionInfo, ActivityEvent, Actor, ApprovalRequest, BoxFuture, CapOutput, Context, Event, HostEnv,
    InvokeRequest, InvokeResponse, MiniError, MiniResult,
};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;

pub struct HostEnvImpl {
    state: S,
}

pub fn host_env(state: &S) -> Arc<dyn HostEnv> {
    Arc::new(HostEnvImpl { state: state.clone() })
}

impl HostEnv for HostEnvImpl {
    fn profile_dir(&self) -> PathBuf {
        self.state.profile.clone()
    }

    fn workspace_folder(&self, context: &Context) -> Option<PathBuf> {
        if !context.workspace.starts_with("local:") {
            return None;
        }
        let ws = self.state.store.workspace_get(&context.workspace).ok().flatten()?;
        ws.folder.map(PathBuf::from)
    }

    fn emit(&self, event: Event) {
        self.state.emit(event)
    }

    fn log_activity(&self, event: ActivityEvent) {
        self.state.activity(event)
    }

    fn kv_get(&self, namespace: &str, key: &str) -> MiniResult<Option<Value>> {
        self.state.store.kv_get(namespace, key)
    }

    fn kv_set(&self, namespace: &str, key: &str, value: &Value) -> MiniResult<()> {
        self.state.store.kv_set(namespace, key, value)
    }

    fn kv_delete(&self, namespace: &str, key: &str) -> MiniResult<()> {
        self.state.store.kv_delete(namespace, key).map(|_| ())
    }

    fn kv_list(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<String>> {
        self.state.store.kv_list(namespace, prefix)
    }

    fn vault_secret(&self, item_id: &str, field: &str) -> MiniResult<String> {
        self.state.vault()?.secret(item_id, field)
    }

    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        let state = self.state.clone();
        Box::pin(async move { dispatch::invoke(&state, actor, request).await })
    }

    fn cap(&self, actor: Actor, app_id: String, context: Context, capability: String, op: String, args: Value) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let state = self.state.clone();
        Box::pin(async move { caps::call(&state, actor, app_id, Some(context), &capability, &op, args).await })
    }

    fn ask(&self, request: ApprovalRequest, wait_ms: u64) -> BoxFuture<'static, MiniResult<ApprovalRequest>> {
        let state = self.state.clone();
        Box::pin(async move {
            let r = dispatch::create_request(&state, request)?;
            dispatch::wait_request(&state, &r.id, wait_ms).await
        })
    }
}

pub fn list_actions(state: &S, ctx: &Context) -> MiniResult<Vec<ActionInfo>> {
    let mut out = Vec::new();
    for app in apps::visible_apps(state, ctx)? {
        if !app.enabled {
            continue;
        }
        for def in &app.manifest.actions {
            out.push(ActionInfo { id: def.id.clone(), app_id: app.id.clone(), app_name: app.manifest.name.clone(), def: def.clone() });
        }
    }
    Ok(out)
}

pub fn list_apps_json(state: &S, ctx: &Context) -> MiniResult<Value> {
    Ok(Value::Array(apps::visible_apps(state, ctx)?.iter().map(apps::app_json).collect()))
}

/// In-process gateway for `mini mcp` (when embedded) and the CLI paths.
pub struct HostGateway {
    pub(crate) state: S,
}

impl ActionGateway for HostGateway {
    fn list_actions(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        let state = self.state.clone();
        Box::pin(async move {
            let ctx = state.current_context()?;
            list_actions(&state, &ctx)
        })
    }

    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        let state = self.state.clone();
        Box::pin(async move { dispatch::invoke(&state, actor, request).await })
    }

    fn list_apps(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        let state = self.state.clone();
        Box::pin(async move {
            let ctx = state.current_context()?;
            list_apps_json(&state, &ctx)
        })
    }

    fn activity(&self, actor: Actor, limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        let state = self.state.clone();
        Box::pin(async move {
            if matches!(actor, Actor::App { .. }) {
                return Err(MiniError::forbidden("Apps need activity.read."));
            }
            state.store.activity_query(&mini_store::ActivityQuery { limit: limit.max(1), ..Default::default() })
        })
    }
}
