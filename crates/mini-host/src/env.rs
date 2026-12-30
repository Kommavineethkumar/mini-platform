//! `HostEnv` (lent to capabilities and workers) and the in-process `ActionGateway`.

use crate::state::S;
use crate::{apps, caps, dispatch};
use mini_contract::{
    ActionGateway, ActionInfo, ActivityEvent, Actor, ApprovalRequest, BoxFuture, CapOutput, Context,
    DocumentCollection, DocumentFacet, DocumentList, DocumentOrder, Event, HostEnv, InvokeRequest, InvokeResponse,
    LentSecret, LocalReach, LocalTurn, MiniError, MiniResult, SecretSend,
};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;

pub struct HostEnvImpl {
    state: S,
    /// The only servers `net.fetch` may reach for this call, redirects included (`ask_every.rs`). `None`: what the grant allows.
    only_to: Option<Arc<Vec<String>>>,
    /// The person-wide store this execution may read for a run of the Agent (personscope.rs `lend`); nearly always none.
    lend: Option<crate::personscope::Lend>,
}

pub fn host_env(state: &S) -> Arc<dyn HostEnv> {
    host_env_with(state, None, None)
}

/// The host's side for one run: what it is lent, and the servers the person allowed it.
pub(crate) fn host_env_with(state: &S, lend: Option<crate::personscope::Lend>, only_to: Option<Arc<Vec<String>>>) -> Arc<dyn HostEnv> {
    Arc::new(HostEnvImpl { state: state.clone(), only_to, lend })
}

impl HostEnvImpl {
    fn document_answer<T>(
        &self,
        namespace: &str,
        collection: DocumentCollection,
        search: mini_store::DocsSearch<T>,
    ) -> Option<T> {
        match search {
            mini_store::DocsSearch::Keys(result) => Some(result),
            mini_store::DocsSearch::Cold => {
                // The current request can scan while the store prepares the index for later queries. The build
                // slot is reserved here, without waiting on the writer, so a burst of cold answers schedules at
                // most one build per (collection, namespace) and none while every slot is in use; a reservation
                // the runtime drops unrun puts its slot back.
                if let Some(build) = self.state.store.docs_reserve_build(collection, namespace) {
                    tokio::task::spawn_blocking(move || build.run());
                }
                None
            }
            mini_store::DocsSearch::Busy | mini_store::DocsSearch::Fallback(_) => None,
        }
    }
}

impl HostEnv for HostEnvImpl {
    fn profile_dir(&self) -> PathBuf {
        self.state.profile.clone()
    }

    fn workspace_folder(&self, context: &Context) -> Option<PathBuf> {
        if !mini_contract::is_personal_workspace_id(&context.workspace) {
            // A team workspace's folder is this computer's own (D104), and only while the person is in that workspace.
            let account = context.account.as_deref()?;
            let accounts = self.state.cached_accounts().ok()?;
            if !accounts.iter().any(|a| a.id == account && crate::portal::context_known(a, context)) {
                return None;
            }
            return self.state.team_folder(&context.workspace).ok().flatten().map(PathBuf::from);
        }
        let ws = self.state.cached_workspace(&context.workspace).ok().flatten()?;
        ws.folder.map(PathBuf::from)
    }

    fn personal_workspace_unbound(&self, context: &Context) -> bool {
        mini_contract::is_personal_workspace_id(&context.workspace)
            && matches!(self.state.cached_workspace(&context.workspace), Ok(Some(ws)) if ws.folder.is_none())
    }

    fn downloads_dir(&self) -> Option<PathBuf> {
        known_downloads_dir()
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

    fn kv_get_many(&self, namespace: &str, keys: &[String]) -> MiniResult<std::collections::HashMap<String, Value>> {
        self.state.store.kv_get_many(namespace, keys)
    }

    fn try_kv_get_cached(&self, namespace: &str, key: &str) -> Option<Option<Value>> {
        self.state
            .store
            .try_kv_get_cached(namespace, key)
            .map(|opt| opt.map(|arc| (*arc).clone()))
    }

    fn try_kv_get_many_cached(
        &self,
        namespace: &str,
        keys: &[&str],
    ) -> Option<serde_json::Map<String, Value>> {
        self.state.store.try_kv_get_many_cached(namespace, keys)
    }

    fn kv_get_prefix(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<(String, Value)>> {
        self.state.store.kv_get_prefix(namespace, prefix)
    }

    fn kv_get_prefix_limited(
        &self,
        namespace: &str,
        prefix: &str,
        limit: usize,
    ) -> MiniResult<Vec<(String, Value)>> {
        self.state.store.kv_get_prefix_limited(namespace, prefix, limit)
    }

    fn document_search(
        &self,
        namespace: &str,
        collection: DocumentCollection,
        term: &str,
        facet: Option<&DocumentFacet>,
    ) -> MiniResult<Option<Vec<String>>> {
        let store = &self.state.store;
        let search = match collection {
            DocumentCollection::Notes => store.docs_candidates_within(namespace, &[term], facet)?,
            DocumentCollection::Conversations => store.docs_agent_candidates(namespace, &[term])?,
        };
        Ok(self.document_answer(namespace, collection, search))
    }

    fn document_list(
        &self,
        namespace: &str,
        order: DocumentOrder,
        limit: usize,
        facet: Option<&DocumentFacet>,
    ) -> MiniResult<Option<DocumentList>> {
        let search = self.state.store.docs_list(namespace, order, limit, facet)?;
        Ok(self.document_answer(namespace, DocumentCollection::Notes, search))
    }

    fn kv_set(&self, namespace: &str, key: &str, value: &Value) -> MiniResult<()> {
        crate::apps::migrate::outside_write(&self.state, namespace, || self.state.store.kv_set(namespace, key, value))
    }

    fn kv_set_raw_json(&self, namespace: &str, key: &str, json: &str) -> MiniResult<()> {
        crate::apps::migrate::outside_write(&self.state, namespace, || self.state.store.kv_set_raw_json(namespace, key, json))
    }

    fn kv_set_many_raw(&self, namespace: &str, entries: &[(String, String)]) -> MiniResult<()> {
        crate::apps::migrate::outside_write(&self.state, namespace, || self.state.store.kv_set_many_raw(namespace, entries))
    }

    fn kv_compare_exchange(&self, namespace: &str, key: &str, expected: Option<&Value>, value: Option<&Value>) -> MiniResult<bool> {
        crate::apps::migrate::outside_write(&self.state, namespace, || self.state.store.kv_compare_exchange(namespace, key, expected, value))
    }

    fn kv_compare_exchange_many(
        &self,
        namespace: &str,
        checks: &[(String, Option<Value>)],
        entries: &[(String, String)],
        delete_keys: &[String],
    ) -> MiniResult<bool> {
        crate::apps::migrate::outside_write(&self.state, namespace, || {
            self.state.store.kv_compare_exchange_many(namespace, checks, entries, delete_keys)
        })
    }

    fn kv_delete(&self, namespace: &str, key: &str) -> MiniResult<()> {
        crate::apps::migrate::outside_write(&self.state, namespace, || self.state.store.kv_delete(namespace, key).map(|_| ()))
    }

    fn kv_delete_many(&self, namespace: &str, keys: &[String]) -> MiniResult<usize> {
        crate::apps::migrate::outside_write(&self.state, namespace, || self.state.store.kv_delete_many(namespace, keys))
    }

    fn kv_list(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<String>> {
        self.state.store.kv_list(namespace, prefix)
    }

    fn local_model_providers(&self) -> MiniResult<Vec<Value>> {
        Ok(crate::agent_autoreg::model_providers(&self.state)?.0)
    }

    fn unavailable_model_providers(&self) -> MiniResult<Vec<Value>> {
        Ok(crate::agent_autoreg::model_providers(&self.state)?.1)
    }

    fn env_secret(&self, var: &str) -> MiniResult<String> {
        crate::agent_autoreg::env_secret(var)
    }

    fn local_model_complete(&self, id: String, model: String, turn: LocalTurn, asker: Actor) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let state = self.state.clone();
        Box::pin(async move {
            let row = state.store.kv_get(crate::api::ACP_NS, &id)?
                .ok_or_else(|| MiniError::not_found("The local model account was removed."))?;
            let registration: crate::acp_registration::Registration = serde_json::from_value(row)
                .map_err(|_| MiniError::internal("Invalid local model registration."))?;
            if !registration.allow_turns {
                return Err(MiniError::invalid("Enable this runtime for model use in Settings › Agent › Models."));
            }
            // Claude Code's login is on this computer, not in a workspace, so every organisation's list counts.
            let accounts = if registration.protocol() == crate::acp_registration::Protocol::Claude {
                crate::policy::claude_account_rules_on_device(&state)?
            } else {
                Vec::new()
            };
            let (tx, rx) = tokio::sync::mpsc::channel(64);
            // When the agent asks before one of its own tool calls, the person answers it as a Mini request.
            let permit: crate::acp_turn::Permit = {
                let (state, agent) = (state.clone(), registration.name.clone());
                Arc::new(move |ask| {
                    let (state, asker, agent) = (state.clone(), asker.clone(), agent.clone());
                    Box::pin(async move { dispatch::agent_permission(&state, &asker, &agent, ask).await })
                })
            };
            tokio::spawn(async move {
                // The turn watches `tx` itself, so an agent that can be told it was stopped is told.
                let work = crate::acp_turn::run(&state.acp_sessions, &id, registration, &model, &turn, &tx, Some(permit), &accounts);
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

    fn allow_local_reach(&self, ask: LocalReach) -> BoxFuture<'static, MiniResult<()>> {
        let state = self.state.clone();
        Box::pin(async move { crate::net_ask::local_reach(&state, ask).await })
    }

    fn secret_for_request(&self, ask: SecretSend) -> BoxFuture<'static, MiniResult<LentSecret>> {
        let state = self.state.clone();
        Box::pin(async move { crate::net_ask::secret_for_request(&state, ask).await })
    }

    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        let state = self.state.clone();
        Box::pin(async move { dispatch::invoke(&state, actor, request).await })
    }

    fn cap(&self, actor: Actor, app_id: String, context: Context, capability: String, op: String, mut args: Value) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let state = self.state.clone();
        if let (Some(servers), "net.fetch") = (&self.only_to, capability.as_str()) {
            if !args.is_object() {
                args = serde_json::json!({});
            }
            args["onlyTo"] = serde_json::json!(servers.as_slice());
        }
        if self.lend.as_ref().is_some_and(|l| l.covers(&actor, &app_id, &capability, &op, &args)) {
            return Box::pin(async move { caps::call_lent(&state, actor, app_id, context, &capability, &op, args).await });
        }
        Box::pin(async move { caps::call(&state, actor, app_id, Some(context), &capability, &op, args).await })
    }

    fn person_country(&self) -> Option<String> {
        let kept = self.state.setting_cached("general.region").ok()??;
        let country = kept.get("country")?.as_str()?;
        (country.len() == 2 && country.bytes().all(|b| b.is_ascii_uppercase())).then(|| country.to_owned())
    }

    fn app_settings(&self, app_id: &str, context: &Context) -> MiniResult<Value> {
        let app = match apps::visible_app_arc(&self.state, context, app_id)? {
            Some(a) => a,
            None => match apps::find_app_arc(&self.state, app_id)? {
                Some(a) => a,
                None => return Ok(Value::Null),
            },
        };
        apps::app_settings_unmasked(&self.state, &app)
    }

    fn org_policy(&self, context: &Context) -> Value {
        // The published areas, plus the gateway providers of the org's portal gateway when it is on (`ModelCap` merges them).
        let eff = crate::policy::effective_arc(&self.state, context);
        crate::portal_gateway::augment(&self.state, context, crate::policy::areas_value(&eff))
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

/// The person's Downloads folder: where the engines save, and the one folder `web.pdf/keep` takes a PDF from.
pub(crate) fn known_downloads_dir() -> Option<PathBuf> {
    let os = crate::os::Os::current();
    if os.is_linux() {
        // The desktop's own folder: its name may be in the person's language, or somewhere else.
        return crate::linux_desktop::downloads_dir();
    }
    std::env::var_os("XDG_DOWNLOAD_DIR")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os(if os.is_windows() { "USERPROFILE" } else { "HOME" }).map(|h| PathBuf::from(h).join("Downloads")))
}

/// Like [`list_actions`], plus the "connect" action of every MCP server that is set up but not started. Only the
/// Agent app asks for these (see `McpHub::connect_actions`); everything else lists without them.
pub fn list_actions_with_connect(state: &S, ctx: &Context) -> MiniResult<Vec<ActionInfo>> {
    let mut out = list_actions(state, ctx, Wanted::default())?;
    out.extend(state.mcp.connect_actions(state));
    Ok(out)
}

/// Which actions a caller asks for. The whole list with every action's schema is a couple of megabytes, so a caller that only
/// needs to know whether an action or an app is there names it (`GET /actions?ids=a,b&apps=c`, or `ids` and `apps` as lists in
/// `actions.invoke` `list`). An id may be `*.` and the end of one (`*.linked.items.v1`). Neither named: every action.
#[derive(Default)]
pub struct Wanted<'a> {
    pub ids: Option<&'a str>,
    pub apps: Option<&'a str>,
}

impl Wanted<'_> {
    fn has(&self, app: &str, id: &str) -> bool {
        let named = |list: Option<&str>, it: &str| list.is_some_and(|l| l.split(',').any(|x| x == it || (x.starts_with("*.") && it.ends_with(&x[1..]))));
        (self.ids.is_none() && self.apps.is_none()) || named(self.ids, id) || named(self.apps, app)
    }
}

pub fn list_actions(state: &S, ctx: &Context, wanted: Wanted<'_>) -> MiniResult<Vec<ActionInfo>> {
    let mut out = Vec::new();
    for app in apps::visible_apps(state, ctx)? {
        if !app.enabled {
            continue;
        }
        for def in app.manifest.actions.iter().filter(|a| wanted.has(&app.id, &a.id)) {
            out.push(ActionInfo { app_id: app.id.clone(), app_name: app.manifest.name.clone(), def: def.clone() });
        }
    }
    out.extend(state.mcp.actions(state).into_iter().filter(|a| wanted.has(&a.app_id, &a.def.id)));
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
    fn list_actions(&self, actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        let state = self.state.clone();
        Box::pin(async move {
            let ctx = state.current_context()?;
            let actions = list_actions(&state, &ctx, Wanted::default())?;
            if actor.is_agentic() { crate::app_limits::offered(&state, actions) } else { Ok(actions) }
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
