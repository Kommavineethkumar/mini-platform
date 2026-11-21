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
        // A terminal ended: the sessions list changed (CR F4).
        let ended = event.kind == "pty.exit";
        self.state.emit(event);
        if ended {
            self.state.emit(Event::new("sessions.changed", serde_json::json!({})));
        }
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

    fn kv_compare_exchange(&self, namespace: &str, key: &str, expected: Option<&Value>, value: Option<&Value>) -> MiniResult<bool> {
        self.state.store.kv_compare_exchange(namespace, key, expected, value)
    }

    fn kv_delete(&self, namespace: &str, key: &str) -> MiniResult<()> {
        self.state.store.kv_delete(namespace, key).map(|_| ())
    }

    fn kv_list(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<String>> {
        self.state.store.kv_list(namespace, prefix)
    }

    fn local_model_providers(&self) -> MiniResult<Vec<Value>> {
        let mut providers = Vec::new();
        for id in self.state.store.kv_list(crate::api::ACP_NS, "acp_")? {
            let row = match self.state.store.kv_get(crate::api::ACP_NS, &id) {
                Ok(Some(row)) => row,
                Ok(None) => continue,
                // Locked: no agent registrations, but the env-key providers below still work.
                Err(error) if crate::agent_autoreg::is_sealed_locked(&error) => {
                    providers.clear();
                    break;
                }
                Err(error) => return Err(error),
            };
            if row["allowTurns"] == true && row["status"]["models"].as_array().is_some_and(|m| !m.is_empty()) {
                providers.push(serde_json::json!({
                    "id":id,"name":row["name"],"kind":"local_agent","models":row["status"]["models"]
                }));
            }
        }
        providers.extend(crate::agent_autoreg::env_providers(&self.state)?);
        Ok(providers)
    }

    fn env_secret(&self, var: &str) -> MiniResult<String> {
        crate::agent_autoreg::env_secret(var)
    }

    fn local_model_complete(&self, id: String, model: String, prompt: String) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let state = self.state.clone();
        Box::pin(async move {
            let row = state.store.kv_get(crate::api::ACP_NS, &id)?
                .ok_or_else(|| MiniError::not_found("The local model account was removed."))?;
            let registration: crate::acp_registration::Registration = serde_json::from_value(row)
                .map_err(|_| MiniError::internal("Invalid local model registration."))?;
            if !registration.allow_turns {
                return Err(MiniError::invalid("Enable this runtime for model use in Settings → Models."));
            }
            let (tx, rx) = tokio::sync::mpsc::channel(64);
            tokio::spawn(async move {
                let work = async {
                    let workdir = tempfile::Builder::new().prefix("mini-model-").tempdir()
                        .map_err(|_| "Could not create the runtime working directory.")?;
                    tokio::select! {
                        result = crate::acp_turn::run(registration, workdir.path(), &model, &prompt, &tx) => result,
                        _ = tx.closed() => Err("The turn was cancelled."),
                    }
                };
                let result = match work.await {
                    Ok(done) => {
                        if done["usage"].is_object() {
                            let sample = serde_json::json!({
                                "at": mini_contract::now_ms(), "kind":"turn", "model":model, "tokens":done["usage"]
                            });
                            if let Err(error) = crate::api::update_acp(&state, &id, |row| crate::api::append_acp_usage(row, sample.clone())) {
                                tracing::debug!(?id, code = ?error.code, "Could not retain model usage");
                            } else {
                                state.emit(Event::new("models.usage", serde_json::json!({"provider":id})));
                            }
                        }
                        done
                    },
                    Err(message) => serde_json::json!({"type":"error","message":message}),
                };
                let _ = tx.send(result).await;
            });
            let stream = futures_util::stream::unfold(rx, |mut rx| async { Some((rx.recv().await?, rx)) });
            Ok(CapOutput::Stream(Box::pin(stream)))
        })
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

    fn app_settings(&self, app_id: &str, context: &Context) -> MiniResult<Value> {
        let app = match apps::visible_app(&self.state, context, app_id)? {
            Some(a) => a,
            None => match apps::find_app(&self.state, app_id)? {
                Some(a) => a,
                None => return Ok(Value::Null),
            },
        };
        apps::app_settings_unmasked(&self.state, &app)
    }

    fn org_policy(&self, context: &Context) -> Value {
        // The published areas, plus the gateway providers of the org's portal gateway when it is on (`ModelCap` merges them).
        crate::portal_gateway::augment(&self.state, context, crate::policy::areas_value(&crate::policy::effective(&self.state, context)))
    }

    fn widget_push(&self, app_id: &str, context: &Context, widget: &str, input: &Value, data: Value) -> MiniResult<Value> {
        let input = input.as_object().filter(|m| !m.is_empty()).map(|_| input);
        crate::widgetrt::push(&self.state, context, app_id, widget, input, data)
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
            out.push(ActionInfo { app_id: app.id.clone(), app_name: app.manifest.name.clone(), def: def.clone() });
        }
    }
    out.extend(state.mcp.actions(state));
    Ok(out)
}

pub fn list_apps_json(state: &S, ctx: &Context) -> MiniResult<Value> {
    Ok(Value::Array(apps::list_json(state, ctx)?))
}

/// The activity rows written by one external agent (CR R4). The store filters by actor kind only, so
/// page through the external rows until `limit` of this agent's are found.
pub fn own_activity(state: &S, actor: &Actor, mut base: mini_store::ActivityQuery, limit: usize) -> MiniResult<Vec<ActivityEvent>> {
    const PAGE: usize = 500;
    let limit = limit.clamp(1, 1000);
    base.actor_kind = Some("external".into());
    base.limit = PAGE;
    let mut mine: Vec<ActivityEvent> = Vec::new();
    for _ in 0..20 {
        let page = state.store.activity_query(&base)?;
        let n = page.len();
        base.before = page.last().map(|r| r.at);
        mine.extend(page.into_iter().filter(|r| &r.actor == actor));
        if n < PAGE || mine.len() >= limit {
            break;
        }
    }
    mine.truncate(limit);
    Ok(mine)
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
        // The gateway serves MCP clients: external agents reach sealed content only through an approval.
        let via = matches!(actor, Actor::External { .. }).then_some("mcp");
        Box::pin(async move { dispatch::invoke_via(&state, actor, request, None, via).await })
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
            // External agents (MCP over HTTP) see their own rows only.
            if matches!(actor, Actor::External { .. }) {
                return own_activity(&state, &actor, Default::default(), limit);
            }
            state.store.activity_query(&mini_store::ActivityQuery { limit: limit.max(1), ..Default::default() })
        })
    }
}
