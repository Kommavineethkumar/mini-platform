//! HTTP routes (HOST_API.md).

use crate::auth::{Caller, SameOrigin};
use crate::error::{err, forbidden, ApiError, ApiResult};
use crate::state::S;
use crate::{app_update, apps, assets, caps, dispatch, env, policy, portal, updates, vibe, ws};
use axum::body::{Body, Bytes};
use axum::extract::{FromRequest, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, delete, get, patch, post, put};
use axum::{Json, Router};
use futures_util::StreamExt;
use mini_contract::{
    new_id, now_ms, Actor, CapOutput, Context, Decision, ErrorCode, Event, InvokeRequest, InvokeResponse, MiniError,
    RequestKind, RequestStatus, Risk, Rule, RuleDecision, Scope, ScopeKind,
};
use mini_store::{ExternalAgent, TokenKind};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

type Q = Query<HashMap<String, String>>;

/// Largest JSON body of `POST /api/v1/cap/{capability}/{op}`: `model/transcribe` accepts 25 MB of audio, which is
/// about 33.4 MB of base64, plus the rest of the JSON.
pub const CAP_BODY_LIMIT: usize = 36 * 1024 * 1024;
/// An action's input: room for a whole address book (People, 5,000 cards) in one import, so that one Undo takes all of it back.
const ACTION_BODY_LIMIT: usize = 8 * 1024 * 1024;

/// Largest JSON body of `POST /api/v1/apps/install` and `POST /api/v1/packages/publish`: the shell sends a dropped
/// package of up to `apps::MAX_PACKAGE_BYTES` as base64, which is a third larger, plus the rest of the JSON.
pub const PACKAGE_BODY_LIMIT: usize = apps::MAX_PACKAGE_BYTES * 4 / 3 + 64 * 1024;

/// JSON body with contract errors (instead of axum's plain-text rejection).
pub struct JsonBody<T>(pub T);

impl<T: DeserializeOwned> FromRequest<S> for JsonBody<T> {
    type Rejection = ApiError;
    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        let bytes = Bytes::from_request(req, state).await.map_err(|e| {
            if e.status() == StatusCode::PAYLOAD_TOO_LARGE {
                err(ErrorCode::InvalidInput, "That request is too large.")
            } else {
                err(ErrorCode::InvalidInput, format!("Could not read the request body: {e}"))
            }
        })?;
        let slice: &[u8] = if bytes.iter().all(|b| b.is_ascii_whitespace()) { b"{}" } else { &bytes };
        serde_json::from_slice(slice)
            .map(JsonBody)
            .map_err(|e| err(ErrorCode::InvalidInput, format!("Request body is not valid: {e}")))
    }
}

fn ok(v: Value) -> ApiResult<Json<Value>> {
    Ok(Json(v))
}

fn to_value<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).unwrap_or(Value::Null)
}

pub fn router(state: S, mcp_stub: bool) -> Router {
    let api = Router::new()
        .route("/status", get(status))
        .route("/desktop/capabilities", get(desktop_capabilities))
        .route("/bootstrap", get(bootstrap))
        .route("/contexts", get(contexts))
        .route("/contexts/active", put(set_active))
        .route("/local/workspaces", post(create_workspace))
        .route("/local/workspaces/{id}", patch(update_workspace).delete(delete_workspace))
        .route("/local/workspaces/{id}/seed", get(seed_place).post(seed_workspace))
        .route("/team/workspace-folder", put(set_team_folder))
        .route("/accounts", get(list_accounts).post(connect_account))
        .route("/accounts/{id}", delete(delete_account))
        .route("/accounts/{id}/refresh", post(refresh_account))
        .route("/accounts/{id}/password", post(change_account_password))
        .route("/portal/{account}/{*path}", any(portal_proxy))
        .route("/collab/{scope_kind}/{scope_id}/{room}", get(collab_room).delete(collab_room))
        .route("/collab/{scope_kind}/{scope_id}/{room}/{action}", post(collab_action).get(collab_action).delete(collab_action))
        .route("/messages/conversations", get(messages_conversations).post(messages_conversations))
        .route("/messages/conversations/{id}", get(messages_conversation))
        .route("/messages/conversations/{id}/messages", get(messages_history).post(messages_history))
        .route("/messages/conversations/{id}/messages/receipts/{client_id}", get(messages_receipt))
        .route("/messages/conversations/{id}/read", post(messages_read))
        .route("/messages/conversations/{id}/members", post(messages_members))
        .route("/messages/mailbox", get(messages_mailbox))
        .route("/messages/me", get(messages_me))
        .route("/apps", get(list_apps))
        .route("/apps/install", post(install).layer(axum::extract::DefaultBodyLimit::max(PACKAGE_BODY_LIMIT)))
        .route("/apps/install/confirm", post(install_confirm))
        .route("/apps/storage", get(apps_storage))
        .route("/apps/{id}", get(get_app).delete(uninstall))
        .route("/apps/{id}/source", get(get_app_source))
        .route("/apps/{id}/uninstall-reviewed", post(uninstall_reviewed))
        .route("/apps/{id}/enable", post(enable_app))
        .route("/apps/{id}/disable", post(disable_app))
        .route("/apps/{id}/stop", post(stop_app))
        .route("/apps/{id}/settings", get(get_settings).put(put_settings))
        .route("/apps/{id}/icon", get(app_icon))
        .route("/apps/{id}/icon/{n}", get(app_icon_layer))
        .route("/apps/{id}/org-config", get(app_org_config))
        .route("/apps/{id}/token", post(app_token))
        .route("/catalog", get(catalog))
        .route("/catalog/programs", get(catalog_programs))
        .route("/catalog/{id}/listing/{*file}", get(listing_file))
        .route("/updates", get(updates_list))
        .route("/app-update", get(app_update_status))
        .route("/app-update/check", post(app_update_check))
        .route("/app-update/download", post(app_update_download))
        .route("/app-update/install", post(app_update_install))
        .route("/apps/{id}/update", post(update_app))
        .route("/apps/{id}/update-policy", get(get_update_policy).put(put_update_policy))
        .route("/apps/{id}/started", post(app_started))
        .route("/apps/{id}/rollback", post(roll_back_app))
        .route("/packages/source", post(listed_app_source))
        .route("/vibe/check", post(vibe_check).layer(axum::extract::DefaultBodyLimit::max(PACKAGE_BODY_LIMIT)))
        .route("/packages/publish", post(publish).layer(axum::extract::DefaultBodyLimit::max(PACKAGE_BODY_LIMIT)))
        .route("/packages/inspect", post(inspect_package))
        .route("/dev/link", post(dev_link))
        .route("/dev/patch", post(dev_patch))
        .route("/dev/shell-token", get(dev_shell_token))
        .route("/layout", get(get_layout).put(put_layout))
        .route("/layout/versioned", get(get_versioned_layout).put(put_versioned_layout))
        .route("/views/open", post(views_open))
        .route("/sessions", get(list_sessions))
        .route("/sidebar", get(list_sidebar))
        .route("/widgets", get(list_widgets))
        .route("/policy", get(get_policy))
        .route("/policy/refresh", post(refresh_policy))
        .route("/mcp/servers", get(mcp_list))
        .route("/mcp/agent-ids", get(wag_get).put(wag_put))
        .route("/mcp/agent-ids/rotate", post(wag_rotate))
        .route("/mcp/agent-ids/next", post(wag_next))
        .route("/mcp/servers/{name}", put(mcp_put).delete(mcp_delete))
        .route("/mcp/servers/{name}/start", post(mcp_start))
        .route("/mcp/servers/{name}/tools", post(mcp_tools))
        .route("/mcp/servers/{name}/sign-in", post(mcp_sign_in))
        .route("/mcp/servers/{name}/sign-in/{id}", get(mcp_sign_in_step).post(mcp_sign_in_return).delete(mcp_sign_in_cancel))
        .route("/mcp/servers/{name}/sign-out", post(mcp_sign_out))
        .route("/mcp/servers/{name}/stop", post(mcp_stop))
        .route("/mcp/servers/{name}/enable", post(mcp_enable))
        .route("/mcp/servers/{name}/disable", post(mcp_disable))
        .route("/skills", get(list_skills))
        .route("/skills/read", get(read_skill))
        .route("/skills/personal", post(save_personal_skill))
        .route("/intents", get(list_intents))
        .route("/intents/deliver", post(deliver_intent).layer(axum::extract::DefaultBodyLimit::max(4 * 1024 * 1024)))
        .route("/fs/blob", get(crate::blob::get).head(crate::blob::get))
        .route("/actions", get(list_actions))
        .route("/agent/apps/{id}", put(put_agent_use))
        .route("/actions/invoke", post(invoke).layer(axum::extract::DefaultBodyLimit::max(ACTION_BODY_LIMIT)))
        .route("/actions/ui-result", post(ui_result))
        .route("/grants", get(list_grants))
        .route("/grants/{id}", delete(delete_grant))
        .route("/apps/{id}/grants", post(allow_grant))
        .route("/rules", get(list_rules).post(create_rule))
        .route("/rules/{id}", patch(update_rule).delete(delete_rule))
        .route("/trust", get(list_trust))
        .route("/trust/lines", post(create_trust_line))
        .route("/trust/lines/preview", post(preview_trust_line))
        .route("/trust/{id}/revoke", post(revoke_trust))
        .route("/trust/{id}/restore", post(restore_trust))
        .route("/trust/{id}/leash/accept", post(accept_leash))
        .route("/trust/{id}/leash/decline", post(decline_leash))
        .route("/trust/{id}/leash/forgive", post(forgive_leash))
        .route("/trust/{id}/renew", post(renew_trust))
        .route("/trust/{id}/renew/preview", post(preview_renew_trust))
        .route("/trust/keep", post(keep_trust))
        .route("/trust/export", get(export_trust))
        .route("/trust/stain-stats", get(stain_stats))
        .route("/trust/stain-origins", get(stain_origins_list))
        .route("/trust/stain-origins/forget", post(stain_origins_forget))
        .route("/trust/stain-origins/restore", post(stain_origins_restore))
        .route("/trust/leash/rewound", post(leash_rewound))
        .route("/requests", get(list_requests))
        .route("/requests/{id}", get(get_request))
        .route("/requests/{id}/wait", get(wait_request))
        .route("/requests/{id}/decide", post(decide_request))
        .route("/requests/{id}/stain-swap", post(stain_swap_request))
        .route("/requests/{id}/stain-unswap", post(stain_unswap_request))
        .route("/activity", get(activity))
        .route("/activity/stats", get(activity_stats))
        // `model/transcribe` takes up to 25 MB of audio (about 34 MB as base64 in JSON): the default 2 MB limit
        // refused clips of a minute or two (CR V4). Every other body stays small because the ops validate sizes.
        .route("/cap/{capability}/{op}", post(cap_call).layer(axum::extract::DefaultBodyLimit::max(CAP_BODY_LIMIT)))
        .route("/settings", get(get_core_settings).put(put_core_settings))
        .route("/settings/core", get(get_core_settings).put(put_core_settings))
        .route("/models/providers/discover", get(discover_providers))
        .route("/models/providers/catalog", post(fetch_provider_catalog))
        .route("/models/providers/auto-connect", post(auto_connect_provider))
        .route("/portal/local", get(local_portal_status))
        .route("/portal/local/start", post(local_portal_start))
        .route("/portal/local/stop", post(local_portal_stop))
        .route("/models/providers", get(list_providers).post(upsert_provider))
        .route("/models/providers/{id}", get(get_provider).delete(delete_provider))
        .route("/models/acp", get(list_acp_registrations).post(register_acp))
        .route("/models/acp/{id}", delete(remove_acp_registration).patch(set_acp_turns))
        .route("/models/acp/{id}/check", post(check_acp_registration))
        .route("/models/acp/{id}/login", post(login_acp_registration))
        .route("/models/acp/registry", get(list_acp_registry))
        .route("/models/acp/registry/{id}", post(register_acp_from_registry))
        .route("/models/detected", get(list_detected))
        .route("/models/detected/rescan", post(rescan_detected))
        .route("/models/detected/{id}/restore", post(restore_detected))
        .route("/models/routing", get(get_routing).put(put_routing))
        .route("/vault/status", get(vault_status))
        .route("/vault/unlock", post(vault_unlock))
        .route("/vault/lock", post(vault_lock))
        .route("/vault/start-empty", post(vault_start_empty))
        .route("/vault/items", get(vault_list).post(vault_create))
        .route("/vault/items/{id}", get(vault_get).patch(vault_update).delete(vault_delete))
        .route("/vault/items/{id}/reveal", post(vault_reveal))
        .route("/agents", get(list_agents).post(preauthorize_agent))
        .route("/agents/connect", post(agent_connect))
        .route("/agents/connect/{request_id}", get(agent_connect_poll))
        .route("/agents/{id}", delete(revoke_agent))
        .route("/events", get(ws::events))
        .route("/ws/pty/{id}", get(ws::pty))
        .merge(crate::access::routes())
        .fallback(api_not_found);

    let mut root = Router::new().nest("/api/v1", api);
    if mcp_stub {
        root = root.route("/mcp", any(mcp_missing));
    }
    root.route("/shared/v1/fonts/{name}", get(assets::shared_font))
        .route(assets::SHARED_KIT_CSS, get(assets::shared_kit_stylesheet))
        .route(assets::SHARED_DOCUMENTS, get(assets::shared_documents))
        .route("/apps/{id}/{version}/{*path}", get(assets::app_asset))
        .route("/_grant/{grant}/apps/{id}/{version}/{*path}", get(assets::granted_app_asset))
        .fallback(assets::shell)
        .with_state(state)
}

/// Adds `/api/v1/environments` on a desktop host. The routes authenticate themselves (`Manager::routes`), the same
/// way here as on every environment's endpoint.
pub fn environments(app: Router, manager: Option<&std::sync::Arc<crate::environments::Manager>>) -> Router {
    match manager {
        Some(manager) => app.merge(manager.routes()),
        None => app,
    }
}

async fn api_not_found() -> ApiError {
    err(ErrorCode::NotFound, "No such endpoint.")
}

async fn mcp_missing() -> ApiError {
    err(ErrorCode::UnsupportedRole, "The MCP endpoint is not enabled in this host.")
}

/// `?workspace=&account=&org=&project=` override, else the active context.
fn ctx_from_query(state: &S, q: &HashMap<String, String>) -> Result<Context, ApiError> {
    match q.get("workspace").filter(|w| !w.is_empty()) {
        Some(ws) => Ok(Context {
            account: q.get("account").cloned().filter(|s| !s.is_empty()),
            org: q.get("org").cloned().filter(|s| !s.is_empty()),
            workspace: ws.clone(),
            project: q.get("project").cloned().filter(|s| !s.is_empty()),
        }),
        None => Ok(state.current_context()?),
    }
}

// ---------------------------------------------------------------- status and context

async fn desktop_capabilities(State(s): State<S>, _caller: Caller) -> impl IntoResponse {
    let provider = s.desktop_capabilities.get().and_then(std::sync::Weak::upgrade);
    ([(header::CACHE_CONTROL, "no-store")], Json(provider.map(|p| p.snapshot())))
}

async fn status(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    ok(off_worker(move || status_json(&s, &c)).await?)
}

/// The `GET /api/v1/status` document (also the `status` part of `GET /api/v1/bootstrap`).
fn status_json(s: &S, c: &Caller) -> Result<Value, ApiError> {
    let portals: Vec<Value> = s
        .cached_accounts()?
        .iter()
        .map(|a| json!({ "id": a.id, "url": a.portal_url, "status": a.status }))
        .collect();
    let res = crate::engines::cef::sample_system_resources_cached();
    Ok(json!({
        "version": env!("CARGO_PKG_VERSION"),
        "api": mini_contract::HOST_API_VERSION,
        "shellBuild": crate::assets::shell_build_id(),
        "role": s.role,
        "profile": s.profile,
        "uptimeMs": s.started.elapsed().as_millis() as u64,
        "port": s.port(),
        "dev": s.dev,
        "worker": s.worker.is_some(),
        "totalMemoryBytes": res.total_mem_bytes,
        "availableMemoryBytes": res.available_mem_bytes,
        "memoryUsedPct": (res.mem_used_pct * 10.0).round() / 10.0,
        "cpuUsedPct": (res.cpu_used_pct * 10.0).round() / 10.0,
        "capabilities": s.caps.keys().collect::<Vec<_>>(),
        "capabilityAvailability": capability_availability(s),
        "portals": portals,
        "vaultUnlocked": s.vault.as_ref().and_then(|v| v.status().ok()).and_then(|v| v["locked"].as_bool()).map(|locked| !locked).unwrap_or(false),
        "relaySession": c.relay_session,
        "relayScope": c.relay_session.as_ref().map(|_| if c.read_only { "read-only" } else { "full" }),
    }))
}

fn capability_availability(s: &S) -> Value {
    let mut ids: std::collections::BTreeSet<String> = s.caps.keys().cloned().collect();
    ids.extend(["host.webview", "host.pty", "host.process", "host.desktop", "engine.chromium"].into_iter().map(str::to_string));
    let mobile = s.role == "mobile";
    let mut availability = serde_json::Map::new();
    for id in ids {
        let (available, reason) = match id.as_str() {
            "host.webview" if s.role == "server" => (false, Some("headless")),
            "host.webview" => (true, None),
            "host.pty" if mobile => (false, Some("desktop_only")),
            "host.pty" => (s.caps.contains_key(&id), (!s.caps.contains_key(&id)).then_some("not_registered")),
            "host.process" | "engine.chromium" if mobile => (false, Some("desktop_only")),
            "host.process" => (s.caps.contains_key(&id), (!s.caps.contains_key(&id)).then_some("not_registered")),
            "engine.chromium" => (true, None),
            _ => (s.caps.contains_key(&id), (!s.caps.contains_key(&id)).then_some("not_registered")),
        };
        let mut entry = json!({ "available": available });
        if let Some(reason) = reason { entry["reason"] = json!(reason); }
        availability.insert(id, entry);
    }
    Value::Object(availability)
}

fn contexts_json(s: &S) -> Result<Value, ApiError> {
    let active = s.current_context()?;
    let local: Vec<Value> = s.cached_workspaces()?.iter().map(to_value).collect();
    let mut accounts: Vec<Value> = s.cached_accounts()?.iter().map(portal::account_tree).collect();
    // Which team workspaces have a folder on this computer (D104). Added here: the portal does not know it.
    let folders = s.team_folders()?;
    if !folders.is_empty() {
        for account in &mut accounts {
            for org in account["orgs"].as_array_mut().into_iter().flatten() {
                for workspace in org["workspaces"].as_array_mut().into_iter().flatten() {
                    let folder = workspace["id"].as_str().and_then(|id| folders.get(id)).cloned();
                    if let Some(folder) = folder {
                        workspace["folder"] = json!(folder);
                    }
                }
            }
        }
    }
    Ok(json!({ "local": local, "accounts": accounts, "active": active }))
}

async fn contexts(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(off_worker(move || contexts_json(&s)).await?)
}

/// `GET /api/v1/bootstrap`: everything the shell needs for its first paint in one round trip and one blocking task. Each
/// part has exactly the shape of its own endpoint (`status`, `settings`, `contexts`, `apps`, `layout`,
/// `requests?status=pending`, `sessions`, `sidebar`), for the active context. `?apps=slim` sends `apps` as
/// `GET /apps?view=slim` does.
async fn bootstrap(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let view = manifest_view(q.get("apps"));
    let v = tokio::task::spawn_blocking(move || bootstrap_json(&s, &c, view))
        .await
        .map_err(|e| err(ErrorCode::Internal, e.to_string()))??;
    ok(v)
}

/// `slim` asks for slim manifests in app rows; anything else (or nothing) keeps the full ones.
fn manifest_view(v: Option<&String>) -> apps::ManifestView {
    if v.is_some_and(|v| v == "slim") {
        apps::ManifestView::Slim
    } else {
        apps::ManifestView::Full
    }
}

/// The app rows for `ctx`: the full list goes through `env` as before; slim rows are the same rows with slim manifests.
fn app_rows(s: &S, ctx: &Context, view: apps::ManifestView) -> Result<Value, ApiError> {
    Ok(match view {
        apps::ManifestView::Full => env::list_apps_json(s, ctx)?,
        apps::ManifestView::Slim => Value::Array(apps::list_json_view(s, ctx, view)?),
    })
}

fn bootstrap_json(s: &S, c: &Caller, view: apps::ManifestView) -> Result<Value, ApiError> {
    let ctx = s.current_context()?;
    Ok(json!({
        "status": status_json(s, c)?,
        "settings": core_settings_json(s)?,
        "contexts": contexts_json(s)?,
        "apps": app_rows(s, &ctx, view)?,
        "layout": layout_json(s, &ctx.workspace)?,
        "requests": requests_json(s, Some(RequestStatus::Pending), 200)?,
        "sessions": apps::list_sessions(s, &ctx)?,
        "sidebar": crate::sidebar::for_context(s, &ctx)?,
    }))
}

async fn set_active(State(s): State<S>, c: Caller, JsonBody(ctx): JsonBody<Context>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    // The checks and the write are synchronous SQLite (the write waits on the writer lock), so they run off the worker.
    let ctx = {
        let s = s.clone();
        off_worker(move || {
            set_active_blocking(&s, &ctx)?;
            Ok(ctx)
        })
        .await?
    };
    if ctx.account.is_some() {
        let s2 = s.clone();
        let c2 = ctx.clone();
        tokio::spawn(async move {
            if let Err(e) = portal::apply_templates(&s2, &c2).await {
                tracing::info!(error = %e.message, "could not apply templates");
            }
        });
    }
    ok(json!({ "active": ctx }))
}

/// Validate `ctx`, persist it as the active context and announce it (`context.changed`). Blocking: run off the worker.
fn set_active_blocking(s: &S, ctx: &Context) -> Result<(), ApiError> {
    match &ctx.account {
        None => {
            if s.store.workspace_get(&ctx.workspace)?.is_none() {
                return Err(err(ErrorCode::NotFound, "That workspace does not exist."));
            }
            if ctx.org.is_some() || ctx.project.is_some() {
                return Err(err(ErrorCode::InvalidInput, "Personal workspaces have no organisation or projects."));
            }
        }
        Some(acct) => {
            let a = portal::account(s, acct)?;
            if !portal::context_known(&a, ctx) {
                return Err(err(ErrorCode::NotFound, "That workspace is not in this account."));
            }
        }
    }
    s.store.active_set(ctx)?;
    s.emit(Event::new("context.changed", json!({ "context": ctx })));
    Ok(())
}

#[derive(Deserialize)]
struct NewWorkspace {
    name: String,
    folder: Option<String>,
    #[serde(rename = "seedStarter", default)]
    seed_starter: bool,
}

async fn create_workspace(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<NewWorkspace>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let ws = s.create_local_workspace(&b.name, b.folder.filter(|f| !f.is_empty()))?;
    let ws = if b.seed_starter { s.seed_starter_workspace(&ws.id)? } else { ws };
    s.emit(Event::new("contexts.changed", json!({ "workspace": ws.id })));
    ok(to_value(&ws))
}

/// Where the folder would go, for the words beside the button. Makes nothing.
async fn seed_place(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let folder = off_worker(move || Ok(s.starter_folder(&id)?)).await?;
    ok(json!({ "folder": folder.to_string_lossy() }))
}

async fn seed_workspace(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let ws = s.seed_starter_workspace(&id)?;
    s.emit(Event::new("contexts.changed", json!({ "workspace": ws.id })));
    ok(to_value(&ws))
}

async fn update_workspace(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let name = match b.get("name") {
        Some(Value::String(n)) => Some(mini_contract::workspace_name(n)?),
        Some(_) => return Err(err(ErrorCode::InvalidInput, "name must be a string")),
        None => None,
    };
    let folder: Option<Option<String>> = match b.get("folder") {
        Some(Value::Null) => Some(None),
        Some(Value::String(f)) if f.is_empty() => Some(None),
        Some(Value::String(f)) => {
            Some(Some(crate::state::folder_from(f)?))
        }
        Some(_) => return Err(err(ErrorCode::InvalidInput, "folder must be a string")),
        None => None,
    };
    if !s.store.workspace_update(&id, name.as_deref(), folder.as_ref().map(|f| f.as_deref()))? {
        return Err(err(ErrorCode::NotFound, "That workspace does not exist."));
    }
    s.emit(Event::new("contexts.changed", json!({ "workspace": id })));
    ok(to_value(&s.store.workspace_get(&id)?))
}

#[derive(Deserialize)]
struct TeamFolder {
    context: Context,
    folder: Option<String>,
}

/// `PUT /team/workspace-folder`: the folder a team workspace has on this computer (D104); null or "" takes it away. The
/// person's own choice in Settings: it opens a folder to every app of that workspace that was granted the workspace folder.
async fn set_team_folder(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<TeamFolder>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    // One folder for the workspace; its projects use it too.
    let ctx = Context { project: None, ..b.context };
    let Some(account) = ctx.account.as_deref() else {
        return Err(err(ErrorCode::InvalidInput, "Set a personal workspace's folder on the workspace itself."));
    };
    if !portal::context_known(&portal::account(&s, account)?, &ctx) {
        return Err(err(ErrorCode::NotFound, "That workspace is not in this account."));
    }
    let folder = match b.folder.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(f) => Some(crate::state::folder_from(f)?),
    };
    s.set_team_folder(&ctx.workspace, folder.as_deref())?;
    s.emit(Event::new("contexts.changed", json!({ "workspace": ctx.workspace })));
    ok(json!({ "workspace": ctx.workspace, "folder": folder }))
}

async fn delete_workspace(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let list = s.store.workspace_list()?;
    if !list.iter().any(|w| w.id == id) {
        return Err(err(ErrorCode::NotFound, "That workspace does not exist."));
    }
    // Bots, reminders and signing out all fall back to a personal workspace, so one always stays (design/workspaces.md).
    if list.len() <= 1 {
        return Err(err(ErrorCode::Conflict, "You need at least one personal workspace."));
    }
    // Workspace-scoped installs go with it (package data is kept). Off the async runtime: each uninstall can
    // wait seconds for the app's terminals to exit.
    let (s2, id2) = (s.clone(), id.clone());
    blocking(move || {
        for app in s2.store.app_list()? {
            if app.scope.kind == ScopeKind::Workspace && app.scope.id.as_deref() == Some(id2.as_str()) {
                apps::uninstall(&s2, &app.id, &app.scope, false)?;
            }
        }
        Ok(())
    })
    .await?;
    s.store.workspace_delete(&id)?;
    s.store.layout_delete(&id)?;
    let active = s.current_context()?;
    if active.workspace == id {
        let next = match s.store.workspace_list()?.into_iter().next() {
            Some(w) => w,
            None => s.create_local_workspace("Personal", None)?,
        };
        let ctx = Context { workspace: next.id, ..Default::default() };
        s.store.active_set(&ctx)?;
        s.emit(Event::new("context.changed", json!({ "context": ctx })));
    }
    s.emit(Event::new("contexts.changed", json!({ "workspace": id, "deleted": true })));
    ok(json!({}))
}

// ---------------------------------------------------------------- accounts

async fn list_accounts(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?; // the CLI lists and disconnects accounts because a headless server has no window
    ok(Value::Array(s.store.account_list()?.iter().map(portal::account_json).collect()))
}

async fn connect_account(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(portal::connect(&s, &b).await?)
}

async fn refresh_account(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    portal::refresh_me(&s, &id).await?;
    ok(portal::account_tree(&portal::account(&s, &id)?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangePasswordBody {
    current_password: String,
    new_password: String,
}

/// `POST /api/v1/accounts/{id}/password`: the person changes their portal password from Settings. A remote session
/// is refused at the gateway (only refresh may write to an account there), so this is the person at this machine.
async fn change_account_password(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<ChangePasswordBody>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(portal::change_password(&s, &id, &b.current_password, &b.new_password).await?)
}

async fn delete_account(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?; // see `list_accounts`: the CLI needs this on a headless server
    portal::disconnect(&s, &id).await?;
    ok(json!({}))
}

/// The portal's answer as it is, with its `Retry-After` (whole seconds), so an app backs off as long as the portal asked.
fn passthrough(r: portal::PortalResponse) -> Response {
    let mut b = Response::builder()
        .status(StatusCode::from_u16(r.status).unwrap_or(StatusCode::BAD_GATEWAY))
        .header("content-type", r.content_type);
    if let Some(ms) = r.retry_after_ms {
        b = b.header("retry-after", ms.div_ceil(1000).to_string());
    }
    b.body(Body::from(r.body)).unwrap()
}

async fn portal_proxy(
    State(s): State<S>,
    c: Caller,
    method: Method,
    Path((account, path)): Path<(String, String)>,
    headers: HeaderMap,
    req: Request,
) -> ApiResult<Response> {
    if !c.is_shell() {
        let app_id = c.app_id.clone().ok_or_else(|| forbidden("Only the shell and apps with portal.api can use the portal."))?;
        let app = apps::find_app(&s, &app_id)?.ok_or_else(|| forbidden("App not installed."))?;
        dispatch::grant_constraints(&s, &app, "portal.api")?;
        // The person's own sign-in is theirs to change, from Settings: no app reaches it, whatever it was granted.
        if portal::app_blocked(method.as_str(), &path) {
            return Err(portal::app_blocked_error().into());
        }
    }
    let query = req.uri().query().map(String::from);
    let body = axum::body::to_bytes(req.into_body(), 60 * 1024 * 1024)
        .await
        .map_err(|_| err(ErrorCode::InvalidInput, "Request body too large."))?;
    let ct = headers.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/json").to_string();
    let body = if body.is_empty() { None } else { Some((body.to_vec(), ct)) };
    let r = portal::proxy(&s, &account, method.as_str(), &path, query.as_deref(), body).await?;
    Ok(passthrough(r))
}

// ---------------------------------------------------------------- collab rooms

/// Largest body of `POST /api/v1/collab/…/ops` (the portal accepts 50 entries of 64 KB).
const COLLAB_BODY_LIMIT: usize = 4 * 1024 * 1024;

/// Whose room this is. An app (or an agent run of it) only ever reaches its own rooms: the id comes from its token and whatever
/// it passes is ignored. The person (shell, CLI) names the app with `?app_id=`.
fn collab_app_id(c: &Caller, q: &HashMap<String, String>) -> Result<String, ApiError> {
    if c.is_user() {
        return q
            .get("app_id")
            .or_else(|| q.get("appId"))
            .filter(|s| !s.is_empty())
            .cloned()
            .ok_or_else(|| err(ErrorCode::InvalidInput, "app_id is required."));
    }
    match (c.kind, &c.app_id) {
        (TokenKind::App | TokenKind::AgentRun, Some(id)) => Ok(id.clone()),
        _ => Err(forbidden("Only the shell and apps can use team rooms.")),
    }
}

/// `GET|DELETE /api/v1/collab/{scopeKind}/{scopeId}/{room}?account=&org=&since=`
async fn collab_room(
    State(s): State<S>,
    c: Caller,
    method: Method,
    Path((kind, scope, room)): Path<(String, String, String)>,
    Query(q): Q,
    req: Request,
) -> ApiResult<Response> {
    collab_forward(&s, &c, method, (kind, scope, room, None), q, req).await
}

/// Room ops/presence and narrowly scoped first-party Browser, Canvas and Notes actions.
async fn collab_action(
    State(s): State<S>,
    c: Caller,
    method: Method,
    Path((kind, scope, room, action)): Path<(String, String, String, String)>,
    Query(q): Q,
    req: Request,
) -> ApiResult<Response> {
    let browser_project_walkthrough = c.kind == TokenKind::App
        && c.app_id.as_deref() == Some("dev.mini.browser")
        && kind == "project"
        && room.starts_with("walkthrough-");
    let walkthrough_receipt = browser_project_walkthrough
        && method == Method::GET && action == "walkthrough-share-receipt";
    let browser_walkthrough = browser_project_walkthrough
        && method == Method::POST && matches!(action.as_str(), "walkthrough-end" | "walkthrough-share"
            | "walkthrough-remove-guest" | "walkthrough-invite-candidates" | "walkthrough-invite" | "walkthrough-presence");
    let canvas = c.kind == TokenKind::App
        && c.app_id.as_deref() == Some("dev.mini.canvas")
        && matches!(kind.as_str(), "workspace" | "project")
        && room == "canvas-workshop";
    let canvas_action = canvas && ((method == Method::POST && action == "workshop-close")
        || (method == Method::GET && action == "workshop-ballot-receipt"));
    let notes_initialize = c.kind == TokenKind::App
        && c.app_id.as_deref() == Some("dev.mini.notes")
        && matches!(kind.as_str(), "workspace" | "project")
        && room == "notes.brief"
        && method == Method::POST
        && action == "notes-brief-initialize-v1";
    let generic = method == Method::POST && matches!(action.as_str(), "ops" | "presence");
    // What the shared records of an app made in Builder were before. The portal says who may read it and who may have it forgotten.
    let past = kind == "workspace" && action == "past" && matches!(method, Method::GET | Method::DELETE);
    if !generic && !past && !browser_walkthrough && !walkthrough_receipt && !canvas_action && !notes_initialize {
        return Err(err(ErrorCode::NotFound, "No such endpoint."));
    }
    if canvas_action && !["account", "org"].iter().all(|key| q.get(*key).is_some_and(|v| !v.is_empty())) {
        return Err(err(ErrorCode::InvalidInput, "The Canvas workspace and account must be explicit."));
    }
    if notes_initialize && !["account", "org"].iter().all(|key| q.get(*key).is_some_and(|v| !v.is_empty())) {
        return Err(err(ErrorCode::InvalidInput, "The Notes brief account and organisation must be explicit."));
    }
    if walkthrough_receipt && !["account", "org"].iter().all(|key| q.get(*key).is_some_and(|v| !v.is_empty())) {
        return Err(err(ErrorCode::InvalidInput, "The walkthrough receipt account and organisation must be explicit."));
    }
    collab_forward(&s, &c, method, (kind, scope, room, Some(action)), q, req).await
}

/// Sends a room request to the portal of the scope with the person's portal token. The portal decides what the person may do
/// (viewers and guests get its `403`); its answer is passed through as it is.
async fn collab_forward(
    s: &S,
    c: &Caller,
    method: Method,
    (kind, scope, room, action): (String, String, String, Option<String>),
    q: HashMap<String, String>,
    req: Request,
) -> ApiResult<Response> {
    let app_id = collab_app_id(c, &q)?;
    let text = |k: &str| q.get(k).map(String::as_str).filter(|v| !v.is_empty());
    let (acct, org, raw) = portal::collab_target(s, text("account"), text("org"), &kind, &scope)?;
    let enc = portal::enc;
    let mut path = format!("orgs/{}/collab/{}/{}/{}/{}", enc(&org), enc(&kind), enc(&raw), enc(&app_id), enc(&room));
    match &action {
        Some(a) if a == "workshop-ballot-receipt" => {
            let workshop = text("workshop").filter(|s| s.len() == 12 &&
                s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
            let seal = text("seal").filter(|s| s.len() <= 96 &&
                s.bytes().all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c)));
            let (Some(workshop), Some(seal)) = (workshop, seal) else {
                return Err(err(ErrorCode::InvalidInput, "A workshop and its close seal are required."));
            };
            path.push_str(&format!("/{a}/{}?seal={}", enc(workshop), enc(seal)));
        }
        Some(a) if a == "walkthrough-share-receipt" => {
            // Forward one exact query mode, never a room write or arbitrary user-supplied query fields.
            match (q.get("operationId"), q.get("probe").map(String::as_str)) {
                (Some(operation), None) if (16..=80).contains(&operation.len())
                    && operation.bytes().all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c)) => {
                    path.push_str(&format!("/{a}?operationId={}", enc(operation)));
                }
                (None, Some("1")) => path.push_str(&format!("/{a}?probe=1")),
                _ => return Err(err(ErrorCode::InvalidInput, "Use a walkthrough share operation id or a capability probe, not both.")),
            }
        }
        Some(a) if a == "past" => {
            let mut ask = Vec::new();
            if let Some(id) = text("id") { ask.push(format!("id={}", enc(id))); }
            if text("gone") == Some("1") { ask.push("gone=1".to_string()); }
            if let Some(before) = text("before").and_then(|v| v.parse::<u64>().ok()) { ask.push(format!("before={before}")); }
            path.push_str(&format!("/{a}?{}", ask.join("&")));
        }
        Some(a) => path.push_str(&format!("/{a}")),
        None => {
            if let Some(since) = text("since").and_then(|v| v.parse::<u64>().ok()).filter(|_| method == Method::GET) {
                path.push_str(&format!("?since={since}"));
            }
        }
    }
    let body = axum::body::to_bytes(req.into_body(), COLLAB_BODY_LIMIT)
        .await
        .map_err(|_| err(ErrorCode::InvalidInput, "Request body too large."))?;
    if action.as_deref() == Some("walkthrough-share-receipt") && !body.is_empty() {
        return Err(err(ErrorCode::InvalidInput, "Walkthrough receipt checks do not take a request body."));
    }
    let body = if body.is_empty() { None } else { Some((body.to_vec(), "application/json".to_string())) };
    let mut r = portal::call(s, &acct, method.as_str(), &path, body).await?;
    if method == Method::GET && action.is_none() && r.status == 200 {
        add_restore_epoch(&mut r, portal::restore_epoch(s, &acct.id, &org));
    }
    if method == Method::POST && action.as_deref() == Some("ops") && r.ok() && kind != "person" {
        let (ws_id, proj_id) = if kind == "project" {
            (None, Some(raw.as_str()))
        } else {
            (Some(raw.as_str()), None)
        };
        crate::shareddata::collab_changed(s, &app_id, &acct.id, &org, ws_id, proj_id);
        if crate::widgetrt::holds_records(&room) {
            s.widgets.touched(&app_id);
        }
        let head = r.json()["head"].as_u64().unwrap_or(0);
        crate::collab_cap::on_collab_ops(s, &app_id, &acct.id, &org, &kind, &raw, &room, head);
    }
    let mut response = passthrough(r);
    if matches!(action.as_deref(), Some("workshop-ballot-receipt" | "walkthrough-share-receipt" | "past")) {
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    }
    Ok(response)
}

/// A room read carries `restoreEpoch`: the portal epoch this host last saw for the org. A room remembers the one it last
/// synced under and re-checks its kept writes on open only when it changed, so an ordinary open never re-sends (and a room
/// deleted on purpose is not brought back), while a restore that happened with the room closed still is (sdk/js/src/collab.ts,
/// docs/PORTAL_API.md "Restore and resend"). The portal's own answer is otherwise passed on unchanged.
fn add_restore_epoch(r: &mut portal::PortalResponse, epoch: Option<i64>) {
    let Some(epoch) = epoch else { return };
    // Zero-DOM fast path: splice `,"restoreEpoch":<epoch>}` onto raw JSON object bytes without parsing up to 4 MiB into Value.
    let trimmed = r.body.as_slice().trim_ascii();
    if trimmed.first() == Some(&b'{') && trimmed.last() == Some(&b'}') && !trimmed.windows(14).any(|w| w == b"\"restoreEpoch\"") {
        let inner = &trimmed[1..trimmed.len() - 1];
        let is_empty = inner.trim_ascii().is_empty();
        let suffix = if is_empty {
            format!(r#""restoreEpoch":{epoch}}}"#)
        } else {
            format!(r#","restoreEpoch":{epoch}}}"#)
        };
        let prefix_len = trimmed.len() - 1;
        let mut out = Vec::with_capacity(prefix_len + suffix.len());
        out.extend_from_slice(&trimmed[..prefix_len]);
        out.extend_from_slice(suffix.as_bytes());
        r.body = out;
        return;
    }
    let Ok(Value::Object(mut body)) = serde_json::from_slice::<Value>(&r.body) else { return };
    body.insert("restoreEpoch".into(), json!(epoch));
    if let Ok(bytes) = serde_json::to_vec(&Value::Object(body)) {
        r.body = bytes;
    }
}

// ---------------------------------------------------------------- messages

/// Largest body of a messages call: a 16 KB message escaped as JSON, with room to spare. The portal checks the real limits.
const MESSAGES_BODY_LIMIT: usize = 256 * 1024;

/// The person (shell, CLI), or an app or its agent run that holds `collab.messages`. Messages cross apps, so unlike rooms the
/// app id narrows nothing: the grant is the whole check, and what the person may read is the portal's to decide.
fn messages_caller(s: &S, c: &Caller) -> Result<(), ApiError> {
    if c.is_user() {
        return Ok(());
    }
    let app_id = match (c.kind, &c.app_id) {
        (TokenKind::App | TokenKind::AgentRun, Some(id)) => id,
        _ => return Err(forbidden("Only the shell and apps with collab.messages can use team messages.")),
    };
    let app = apps::find_app(s, app_id)?.ok_or_else(|| forbidden("App not installed."))?;
    dispatch::grant_constraints(s, &app, portal::MESSAGES_CAPABILITY)?;
    Ok(())
}

/// Which connected accounts and orgs a caller may reach: the person (shell, CLI) and first-party apps (Portal shows any org the
/// person is in, the Agent's runs work in theirs) any of them; any other app only the account and org of the context it runs in,
/// so `collab.messages` granted for one org does not read or write the person's messages in another.
fn messages_scope(s: &S, c: &Caller, account: &str, org: &str) -> Result<(), ApiError> {
    if c.is_user() {
        return Ok(());
    }
    let first = c.app_id.as_deref().is_some_and(|id| apps::find_app(s, id).ok().flatten().is_some_and(|a| apps::is_first_party(&a)));
    if first {
        return Ok(());
    }
    let ctx = s.current_context()?;
    if ctx.account.as_deref() == Some(account) && ctx.org.as_deref() == Some(org) {
        return Ok(());
    }
    // A personal workspace has no account of its own: its messages are on the host's personal portal.
    if ctx.account.is_none() && account == mini_store::PERSONAL_ACCOUNT_ID {
        return Ok(());
    }
    Err(forbidden("This app may use team messages only in the organisation it is open in."))
}

/// Sends a messages call to `orgs/{org}/{rest}` on the portal of `?account=&org=` with the person's portal token, passing on
/// only the query keys in `pass`. `rest` is `conversations/<id><tail>` when `id` is given, else `tail`. The portal's answer
/// comes back as it is.
#[allow(clippy::too_many_arguments)]
async fn messages_forward(s: &S, c: &Caller, method: Method, id: Option<&str>, tail: &str, pass: &[&str], q: HashMap<String, String>, req: Request) -> ApiResult<Response> {
    messages_caller(s, c)?;
    let rest = match id {
        Some(id) => format!("conversations/{}{tail}", conversation_id(id)?),
        None => tail.to_string(),
    };
    let text = |k: &str| q.get(k).map(String::as_str).filter(|v| !v.is_empty());
    let (acct, org) = portal::messages_target(s, text("account"), text("org"))?;
    messages_scope(s, c, &acct.id, &org)?;
    let enc = portal::enc;
    let query: Vec<String> = pass.iter().filter_map(|k| text(k).map(|v| format!("{k}={}", enc(v)))).collect();
    let mut path = format!("orgs/{}/{rest}", enc(&org));
    if !query.is_empty() {
        path = format!("{path}?{}", query.join("&"));
    }
    let body = if method == Method::GET {
        None
    } else {
        let b = axum::body::to_bytes(req.into_body(), MESSAGES_BODY_LIMIT)
            .await
            .map_err(|_| err(ErrorCode::InvalidInput, "Request body too large."))?;
        (!b.is_empty()).then(|| (b.to_vec(), "application/json".to_string()))
    };
    // A message an app or an agent run sends names its writer by the host's word (the token), never the request's `via`.
    let body = match (portal::written(method.as_str(), &path), portal::writer_stamp(s, &c.actor, c.app_id.as_deref())) {
        (Some(kind), Some(stamp)) => {
            let mut v: Value = body.as_ref().and_then(|(b, _)| serde_json::from_slice(b).ok()).unwrap_or(Value::Null);
            portal::stamp_body(&mut v, kind, &stamp)?;
            Some((serde_json::to_vec(&v).unwrap_or_default(), "application/json".to_string()))
        }
        _ => body,
    };
    let r = portal::write_through(s, &acct, method.as_str(), &path, body).await?;
    Ok(passthrough(r))
}

/// `GET /api/v1/messages/me?account=&org=`: the account and organization a messages call from here goes to, and who the
/// person is there. A personal workspace has no team scope to read this from, so its bots learn their owner here.
async fn messages_me(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    messages_caller(&s, &c)?;
    let text = |k: &str| q.get(k).map(String::as_str).filter(|v| !v.is_empty());
    let (acct, org) = portal::messages_target(&s, text("account"), text("org"))?;
    messages_scope(&s, &c, &acct.id, &org)?;
    let personal = acct.id == mini_store::PERSONAL_ACCOUNT_ID;
    Ok(Json(json!({ "account": acct.id, "org": org, "personal": personal, "self": { "id": acct.user["id"], "name": acct.user["name"] } })))
}

/// `GET|POST /api/v1/messages/conversations?account=&org=&kind=`
async fn messages_conversations(State(s): State<S>, c: Caller, method: Method, Query(q): Q, req: Request) -> ApiResult<Response> {
    messages_forward(&s, &c, method, None, "conversations", &["kind"], q, req).await
}

/// `GET /api/v1/messages/conversations/{id}`
async fn messages_conversation(State(s): State<S>, c: Caller, method: Method, Path(id): Path<String>, Query(q): Q, req: Request) -> ApiResult<Response> {
    messages_forward(&s, &c, method, Some(&id), "", &[], q, req).await
}

/// `GET|POST /api/v1/messages/conversations/{id}/messages?since=&limit=`
async fn messages_history(State(s): State<S>, c: Caller, method: Method, Path(id): Path<String>, Query(q): Q, req: Request) -> ApiResult<Response> {
    messages_forward(&s, &c, method, Some(&id), "/messages", &["since", "limit"], q, req).await
}

/// `GET /api/v1/messages/conversations/{id}/messages/receipts/{client_id}`
async fn messages_receipt(
    State(s): State<S>, c: Caller, Path((id, client_id)): Path<(String, String)>, Query(q): Q, req: Request,
) -> ApiResult<Response> {
    if !(1..=128).contains(&client_id.len())
        || !client_id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')) {
        return Err(err(ErrorCode::InvalidInput, "Provide the original send's client ID."));
    }
    let mut response = messages_forward(&s, &c, Method::GET, Some(&id),
        &format!("/messages/receipts/{client_id}"), &[], q, req).await?;
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

/// `POST /api/v1/messages/conversations/{id}/read`
async fn messages_read(State(s): State<S>, c: Caller, method: Method, Path(id): Path<String>, Query(q): Q, req: Request) -> ApiResult<Response> {
    messages_forward(&s, &c, method, Some(&id), "/read", &[], q, req).await
}

/// `POST /api/v1/messages/conversations/{id}/members {add?, remove?}`
async fn messages_members(State(s): State<S>, c: Caller, method: Method, Path(id): Path<String>, Query(q): Q, req: Request) -> ApiResult<Response> {
    messages_forward(&s, &c, method, Some(&id), "/members", &[], q, req).await
}

/// A conversation id as the portal makes them (`cnv_<hex>`): letters, digits, `_` and `-`, so it is always one path segment.
fn conversation_id(id: &str) -> Result<&str, ApiError> {
    if (1..=128).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')) {
        Ok(id)
    } else {
        Err(err(ErrorCode::InvalidInput, "That is not a conversation id."))
    }
}

/// `GET /api/v1/messages/mailbox?account=&org=&as=`
async fn messages_mailbox(State(s): State<S>, c: Caller, method: Method, Query(q): Q, req: Request) -> ApiResult<Response> {
    messages_forward(&s, &c, method, None, "mailbox", &["as"], q, req).await
}

// ---------------------------------------------------------------- apps

/// Apps (the Dashboard's Workspace summary) hold `actions.invoke` or `activity.read` and may read a **short**
/// overview of apps and sessions: no manifests, no paths, nothing they could not already learn from `/widgets`.
/// Returns `true` for such a caller. Agent-run tokens and apps without either grant are refused.
fn overview_reader(s: &S, c: &Caller) -> Result<bool, ApiError> {
    if matches!(c.kind, TokenKind::Shell | TokenKind::Cli | TokenKind::External) {
        return Ok(false);
    }
    let (Actor::App { app_id }, Some(_)) = (&c.actor, &c.app_id) else {
        return Err(forbidden("Only the shell, the CLI and apps with actions.invoke or activity.read can list this."));
    };
    let app = apps::find_app(s, app_id)?.ok_or_else(|| forbidden("App not installed."))?;
    if dispatch::grant_constraints(s, &app, "actions.invoke").is_err() {
        dispatch::grant_constraints(s, &app, "activity.read")?;
    }
    Ok(true)
}

async fn list_apps(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    let view = manifest_view(q.get("view"));
    ok(off_worker(move || {
        let overview = overview_reader(&s, &c)?;
        let ctx = ctx_from_query(&s, &q)?;
        if overview {
            return Ok(Value::Array(apps::overview_rows(&s, &ctx)?));
        }
        app_rows(&s, &ctx, view)
    })
    .await?)
}

/// The space each app takes on this computer (`app_storage.rs`). It reads folders and the store, so it runs off the worker.
async fn apps_storage(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(off_worker(move || Ok(crate::app_storage::usage(&s)?)).await?)
}

async fn get_app(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(off_worker(move || app_detail_json(&s, id)).await?)
}

/// Editable Builder source bundled inside an installed package (`builder-source.json`).
/// Shell-only: apps, agents, and external MCP callers cannot read another app's editable source.
async fn get_app_source(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || {
        let ctx = s.current_context()?;
        let app = apps::visible_app_arc(&s, &ctx, &id)?
            .ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?;
        let source = apps::read_builder_source(&app)?;
        Ok(json!({ "source": source, "teamKey": apps::builder_team_key(&app) }))
    }).await?)
}

/// The `GET /api/v1/apps/{id}` document. Blocking (SQLite and the app's files): run off the worker.
fn app_detail_json(s: &S, id: String) -> Result<Value, ApiError> {
    let app = apps::find_app(s, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?;
    let installs: Vec<Value> = s.store.apps_by_id(&id)?.iter().map(|a| json!({ "scope": a.scope, "version": a.version, "enabled": a.enabled, "required": a.required })).collect();
    let (keys, bytes) = s.store.kv_usage(&format!("app:{id}:"))?;
    let mut v = apps::app_json(&app);
    v["grants"] = to_value(&s.store.grant_list(Some(&id))?);
    if let Some(names) = app.manifest.declares("actions.invoke").and_then(apps::action_names) {
        v["actionNames"] = names;
    }
    v["settings"] = apps::app_settings(s, &app)?;
    v["storage"] = json!({ "keys": keys, "bytes": bytes });
    v["installs"] = Value::Array(installs);
    if let Some(review) = apps::uninstall_review(s, &app)? {
        v["uninstallReview"] = review;
    }
    // kind, listing (screenshots), update policy and history, any update error (AK5, AK6).
    if let (Some(extra), Some(o)) = (updates::app_extras(s, &s.current_context()?, &app).as_object(), v.as_object_mut()) {
        for (k, x) in extra {
            o.entry(k.clone()).or_insert_with(|| x.clone());
        }
    }
    Ok(v)
}

/// The organisation's settings for one app, as the portal serves them for the active context (`orgSettings` in the
/// app's manifest, PORTAL_API "App configuration"): `{values, sources, level, stale}`. The shell and CLI may read any
/// app's; an app only its own (DOC7), so a third-party app can finally see what its admins configured. Cached for
/// offline use. Outside an org it answers `{values: {}}`.
async fn app_org_config(State(s): State<S>, c: Caller, Path(id): Path<String>, Query(q): Q) -> ApiResult<Json<Value>> {
    match (&c.actor, &c.app_id) {
        (Actor::App { app_id }, Some(_)) if app_id == &id => {}
        _ if c.is_user() => {}
        _ => return Err(forbidden("An app can read only its own organisation settings.")),
    }
    apps::find_app(&s, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?;
    let supplied = ctx_from_query(&s, &q)?;
    let ctx = dispatch::effective_context(&s, &c.actor, Some(&supplied))?;
    ok(portal::org_config(&s, &ctx, &id).await?)
}

#[derive(Deserialize)]
struct InstallBody {
    source: Value,
    scope: Option<ScopeBody>,
    /// Replace an installed app with the same id from another publisher or source (after a review).
    #[serde(default)]
    replace: bool,
    /// Opt-in express install for hash-verified bundled first-party local catalog packages (onboarding).
    #[serde(default, rename = "trustFirstParty")]
    trust_first_party: bool,
}

#[derive(Deserialize)]
struct ScopeBody {
    kind: String,
    id: Option<String>,
}

fn scope_of(s: &S, b: Option<ScopeBody>) -> Result<Scope, ApiError> {
    match b {
        None => Ok(Scope { kind: ScopeKind::User, id: None }),
        Some(b) => Ok(apps::resolve_scope(s, mini_store::parse_scope_kind(&b.kind)?, b.id.filter(|i| !i.is_empty()))?),
    }
}

async fn install(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<InstallBody>) -> ApiResult<Response> {
    c.need_sc()?;
    let scope = scope_of(&s, b.scope)?;
    let src = &b.source;
    let (bytes, source, expect_sha) = match src["kind"].as_str() {
        Some("file") => {
            let path = src["path"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "source.path is required"))?;
            let p = std::path::Path::new(path);
            if !p.is_absolute() {
                return Err(err(ErrorCode::InvalidInput, "source.path must be absolute"));
            }
            // Up to 50 MB of disk I/O: tokio::fs runs it on the blocking pool, not on this worker.
            let meta = tokio::fs::metadata(p).await.map_err(|_| err(ErrorCode::NotFound, "Package file not found."))?;
            if meta.len() as usize > apps::MAX_PACKAGE_BYTES {
                return Err(err(ErrorCode::InvalidInput, "Package is larger than 50 MB."));
            }
            let bytes = tokio::fs::read(p).await.map_err(|e| err(ErrorCode::InvalidInput, format!("Cannot read package: {e}")))?;
            (bytes, "file".to_string(), src["sha256"].as_str().map(String::from))
        }
        Some("bytes") => {
            use base64::Engine;
            let b64 = src["base64"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "source.base64 is required"))?;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|_| err(ErrorCode::InvalidInput, "source.base64 is not valid base64"))?;
            (bytes, "file".to_string(), None)
        }
        Some("catalog") => {
            let pid = src["packageId"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "source.packageId is required"))?;
            let from = src["from"].as_str().unwrap_or("local");
            if from == "local" {
                let listing = apps::local_catalog().into_iter().find(|l| l.package_id == pid);
                if let (Some(v), Some(l)) = (src["version"].as_str(), &listing) {
                    if v != l.version {
                        return Err(err(ErrorCode::NotFound, format!("The local catalog has {pid} {} only.", l.version)));
                    }
                }
                (apps::local_package_bytes(pid)?, "local".to_string(), listing.and_then(|l| l.sha256))
            } else if mini_contract::namespace::id_is_reserved(pid) {
                // Mini's own ids never install from a portal (apps::check_namespace): a portal that lists one gets the bundled copy.
                (apps::local_package_bytes(pid)?, "local".to_string(), None)
            } else {
                let bytes = portal::download(&s, from, pid, src["version"].as_str()).await?;
                (bytes, format!("portal:{from}"), src["sha256"].as_str().map(String::from))
            }
        }
        _ => return Err(err(ErrorCode::InvalidInput, "source.kind must be catalog, file or bytes")),
    };
    if let Some(expected) = expect_sha {
        let got = crate::state::sha256_hex(&bytes);
        if !got.eq_ignore_ascii_case(&expected) {
            return Err(err(ErrorCode::Conflict, "The package does not match its catalog checksum."));
        }
    }
    let s2 = s.clone();
    let options = apps::InstallOptions {
        replace: b.replace,
        trust_first_party: b.trust_first_party && c.is_user(),
    };
    let outcome = tokio::task::spawn_blocking(move || apps::begin_install_with_options(&s2, bytes, scope, &source, false, false, options))
        .await
        .map_err(|e| err(ErrorCode::Internal, e.to_string()))??;
    Ok(match outcome {
        apps::InstallOutcome::Installed(app) => Json(json!({ "status": "installed", "app": apps::app_json(&app) })).into_response(),
        apps::InstallOutcome::Review(review) => {
            s.emit(Event::new("install.review", json!({ "review": review })));
            Json(json!({ "status": "review", "review": review })).into_response()
        }
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConfirmBody {
    review_id: String,
    #[serde(default)]
    grants: Vec<String>,
}

async fn install_confirm(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<ConfirmBody>) -> ApiResult<Json<Value>> {
    // S, and C (the person at the terminal running `mini app install`).
    c.need_sc()?;
    // Consume the review once, then check the recorded Portal release before authorizing local activation.
    let review = apps::take_install_review(&s, &b.review_id)?;
    updates::recheck_portal_review(&s, &review).await?;
    let app = tokio::task::spawn_blocking(move || apps::confirm_review(&s, review, &b.grants))
        .await
        .map_err(|e| err(ErrorCode::Internal, e.to_string()))??;
    ok(json!({ "status": "installed", "app": apps::app_json(&app) }))
}

fn install_scope_param(s: &S, id: &str, q: &HashMap<String, String>) -> Result<Option<Scope>, ApiError> {
    match q.get("scope").filter(|v| !v.is_empty()) {
        Some(v) => Ok(Some(apps::parse_scope_param(s, Some(v))?)),
        None => Ok(apps::find_app(s, id)?.map(|a| a.scope)),
    }
}

async fn uninstall(State(s): State<S>, c: Caller, Path(id): Path<String>, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let scope = install_scope_param(&s, &id, &q)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?;
    let purge = matches!(q.get("purge").map(String::as_str), Some("1" | "true"))
        || matches!(q.get("keepData").map(String::as_str), Some("0" | "false"));
    // Off the async runtime: uninstall can wait seconds for the app's terminals to exit.
    let (s2, id2, scope2) = (s.clone(), id.clone(), scope.clone());
    let still_running = blocking(move || apps::uninstall(&s2, &id2, &scope2, purge)).await?;
    ok(json!({ "removed": id, "scope": scope, "purged": purge, "stillRunning": still_running }))
}

#[derive(Deserialize)]
struct ReviewedUninstall {
    scope: String,
    review: String,
    purge: bool,
}

async fn uninstall_reviewed(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<ReviewedUninstall>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let scope = apps::parse_scope_param(&s, Some(&b.scope))?;
    if apps::scope_label(&scope) != b.scope {
        return Err(err(ErrorCode::InvalidInput, "Name the exact install scope."));
    }
    let (s2, id2, scope2) = (s.clone(), id.clone(), scope.clone());
    let still_running = blocking(move || apps::uninstall_reviewed(&s2, &id2, &scope2, b.purge, &b.review)).await?;
    ok(json!({ "removed": id, "scope": scope, "purged": b.purge, "stillRunning": still_running }))
}

async fn enable_app(State(s): State<S>, c: Caller, Path(id): Path<String>, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let scope = install_scope_param(&s, &id, &q)?;
    // Off the async runtime: it waits for the app's lock, which an uninstall or a disable can hold for seconds.
    let (s2, id2) = (s.clone(), id.clone());
    blocking(move || apps::set_enabled(&s2, &id2, scope.as_ref(), true)).await?;
    ok(json!({ "id": id, "enabled": true }))
}

async fn disable_app(State(s): State<S>, c: Caller, Path(id): Path<String>, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let scope = install_scope_param(&s, &id, &q)?;
    // Off the async runtime: turning an app off can wait seconds for its terminals to exit.
    let (s2, id2) = (s.clone(), id.clone());
    blocking(move || apps::set_enabled(&s2, &id2, scope.as_ref(), false)).await?;
    ok(json!({ "id": id, "enabled": false }))
}

async fn stop_app(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    // Off the async runtime: stopping can wait seconds for the app's terminals to exit.
    ok(blocking(move || apps::stop_app(&s, &id)).await?)
}

fn settings_target(s: &S, c: &Caller, id: &str) -> Result<std::sync::Arc<mini_contract::InstalledApp>, ApiError> {
    if !c.is_shell() && c.app_id.as_deref() != Some(id) {
        return Err(forbidden("Apps can only read their own settings."));
    }
    apps::find_app_arc(s, id)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))
}

async fn get_settings(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    ok(off_worker(move || {
        let app = settings_target(&s, &c, &id)?;
        Ok(apps::app_settings(&s, &app)?)
    })
    .await?)
}

async fn put_settings(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    ok(off_worker(move || {
        let app = settings_target(&s, &c, &id)?;
        Ok(apps::put_app_settings(&s, &app, &b)?)
    })
    .await?)
}

const DEFAULT_ICON: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="4" y="4" width="56" height="56" rx="14" fill="#232329" stroke="#3c3c46" stroke-width="2"/><rect x="19" y="19" width="26" height="26" rx="7" stroke="#d4d4dc" stroke-width="3"/></svg>"##;

async fn app_icon(State(s): State<S>, Path(id): Path<String>, Query(q): Q, headers: axum::http::HeaderMap) -> Response {
    serve_icon(&s, id, None, &q, &headers)
}

/// `GET /apps/{id}/icon/{n}`: one layer (0-based, back to front) of a layered icon. 404 when the app has no such layer.
async fn app_icon_layer(State(s): State<S>, Path((id, n)): Path<(String, String)>, Query(q): Q, headers: axum::http::HeaderMap) -> Response {
    match n.parse::<usize>() {
        Ok(layer) if layer.to_string() == n => serve_icon(&s, id, Some(layer), &q, &headers),
        _ => axum::http::StatusCode::NOT_FOUND.into_response(),
    }
}

fn serve_icon(s: &S, id: String, layer: Option<usize>, q: &HashMap<String, String>, headers: &axum::http::HeaderMap) -> Response {
    let rev = s.store.app_revision();
    let own = q.get("pack").is_some_and(|p| p == "classic");
    // A layer is cached under `id#n` and the app's own icon under `id#own`: an app id never holds `#`.
    let key = match layer {
        Some(n) => format!("{id}#{n}"),
        None if own => format!("{id}#own"),
        None => id.clone(),
    };
    let cached = s.caches.icons.read().ok().filter(|g| g.0 == rev).and_then(|g| g.1.get(&key).cloned());
    let (svg, etag) = match cached {
        Some(pair) => pair,
        None => {
            let found = apps::find_app(s, &id).ok().flatten();
            let is_dev = found.as_ref().is_some_and(|a| a.source == "dev");
            let raw = match layer {
                Some(n) => found.and_then(|app| apps::app_icon_layer(&app, n)),
                None => Some(
                    found
                        .and_then(|app| {
                            if apps::is_first_party(&app) {
                                if let Some(ours) = crate::icon_pack::icon(&app.id).filter(|_| !own) {
                                    return Some(ours.to_string());
                                }
                                if let Some(bundled) = apps::local_icon(&app.id) {
                                    return Some(bundled);
                                }
                            }
                            // The icon of its newest version, which this person has not taken yet.
                            if let Some(new) = crate::app_look::icon(s, &app) {
                                return Some(crate::icon_tile::tiled(&app.id, &new).unwrap_or(new));
                            }
                            let name = app.manifest.icon.clone().unwrap_or_else(|| "icon.svg".into());
                            if name.contains("..") || name.starts_with('/') {
                                return None;
                            }
                            let own = std::fs::read_to_string(app.dir.join(name)).ok()?;
                            // An outline in the text's colour would be drawn black here, whatever is behind it.
                            Some(if apps::is_first_party(&app) { own } else { crate::icon_tile::tiled(&app.id, &own).unwrap_or(own) })
                        })
                        .or_else(|| {
                            // Not installed: only an app that ships with Mini has one here.
                            let shipped = apps::local_icon(&id)?;
                            Some(crate::icon_pack::icon(&id).filter(|_| !own).map_or(shipped, str::to_string))
                        })
                        .unwrap_or_else(|| DEFAULT_ICON.to_string()),
                ),
            };
            let Some(raw) = raw else {
                return axum::http::StatusCode::NOT_FOUND.into_response();
            };
            let tag: std::sync::Arc<str> = format!("\"{}\"", &crate::state::sha256_hex(raw.as_bytes())[..16]).into();
            let pair = (axum::body::Bytes::from(raw), tag);
            if !is_dev {
                if let Ok(mut g) = s.caches.icons.write() {
                    if g.0 != rev || g.1.len() > 256 {
                        g.0 = rev;
                        g.1.clear();
                    }
                    g.1.insert(key, pair.clone());
                }
            }
            pair
        }
    };
    let cache = if q.get("v").is_some_and(|v| !v.is_empty()) {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    if headers
        .get(axum::http::header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == etag.as_ref() || t.trim() == "*"))
    {
        return (
            axum::http::StatusCode::NOT_MODIFIED,
            [
                ("cache-control", cache),
                ("etag", etag.as_ref()),
            ],
        )
            .into_response();
    }
    (
        [
            ("content-type", "image/svg+xml"),
            ("cache-control", cache),
            ("etag", etag.as_ref()),
            ("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'"),
        ],
        svg,
    )
        .into_response()
}

async fn app_token(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    // Lookups, the migration check, the parent-token read and the token insert are all SQLite work, so the
    // whole mint runs on the blocking pool (W10 #4). Validation order and every refusal are unchanged.
    ok(off_worker(move || {
        // The view instance is an authenticated claim (`Caller::instance`): `host.webview` binds pages to it and checks
        // every view-scoped op against it, so it is refused when malformed rather than truncated into another identity.
        let instance = match b.get("instance") {
            None | Some(Value::Null) => None,
            Some(Value::String(v)) if crate::auth::valid_instance(v) => Some(v.clone()),
            Some(_) => return Err(err(ErrorCode::InvalidInput, "instance must be 1 to 128 printable characters.")),
        };
        let (app, authority) = if instance.is_some() {
            let requested = match b.get("context").filter(|v| !v.is_null()) {
                Some(v) => serde_json::from_value(v.clone()).map_err(|_| err(ErrorCode::InvalidInput, "Invalid view context."))?,
                None => s.current_context()?,
            };
            let context = dispatch::known_context(&s, &requested)?.ok_or_else(|| forbidden("This view's workspace or project is no longer available."))?;
            let app = apps::visible_app(&s, &context, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed in this context."))?;
            if let Some(expected) = b.get("install") {
                if expected["scope"] != json!(app.scope) || expected["sha256"] != json!(app.sha256) || expected["installedAt"] != json!(app.installed_at) {
                    return Err(err(ErrorCode::Conflict, "This view's installation changed. Reopen the view to continue."));
                }
            }
            let authority = caps::ViewAuthority { context, scope: app.scope.clone(), sha256: app.sha256.clone(), installed_at: app.installed_at };
            (app, Some(authority))
        } else {
            (apps::find_app(&s, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?, None)
        };
        apps::check_host_range(&app.manifest, env!("CARGO_PKG_VERSION"))?;
        if !app.enabled {
            return Err(forbidden(format!("{} is turned off.", app.manifest.name)));
        }
        // A copy that reads an older shape of data than another scope's newer copy moved it to does not open (Task 13, ruling 29).
        apps::migrate::check_open(&s, &app)?;
        let surface = crate::surfaces::token_claim(&s, &app, &b)?;
        let parent = crate::auth::live_token(&s, &c.token_hash)?;
        // An app token never outlives its parent (and lasts at most a day): bound it by the parent's absolute expiry,
        // from one clock read, so time passing before the mint cannot push it past the parent.
        let now = now_ms();
        let expires_at = parent.expires_at.map_or(now + 24 * 3600 * 1000, |parent| parent.max(now)).min(now + 24 * 3600 * 1000);
        let (token, expires_at) = s.mint_token_until(TokenKind::App, Some(&id), None, json!({ "instance": instance, "surface": surface, "parentToken": c.token_hash, "viewAuthority": authority }), Some(expires_at))?;
        // A local shell gets its frame's grant path now (`/_grant/...`); a Relay session gets its session-owned
        // reusable asset grant path (`/_relay/assets/...`) so app reopens and split panes skip the 307 redirect hop.
        let entry_url = if c.relay_session.is_none() {
            assets::granted_entry_path(&s, &app)
        } else {
            assets::granted_relay_entry_path(&s, &c.token_hash, &app)
        };
        let mut out = json!({ "token": token, "expiresAt": expires_at, "context": authority.map(|binding| binding.context) });
        if let Some(entry_url) = entry_url {
            out["entryUrl"] = json!(entry_url);
        }
        Ok(out)
    })
    .await?)
}

fn cached_catalog_response(headers: &axum::http::HeaderMap, entry: &crate::state::CachedCatalogBody) -> Response {
    if assets::etag_matches(headers, &entry.etag) {
        return axum::response::Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(axum::http::header::ETAG, &entry.etag)
            .header(axum::http::header::VARY, "accept-encoding")
            .body(axum::body::Body::empty())
            .unwrap();
    }
    let builder = axum::response::Response::builder()
        .status(StatusCode::OK)
        .header(axum::http::header::CONTENT_TYPE, "application/json")
        .header(axum::http::header::ETAG, &entry.etag)
        .header(axum::http::header::VARY, "accept-encoding");
    if assets::accepts_gzip(headers) {
        if let Some(ref gz) = entry.gz {
            return builder
                .header(axum::http::header::CONTENT_ENCODING, "gzip")
                .body(axum::body::Body::from(gz.clone()))
                .unwrap();
        }
    }
    builder.body(axum::body::Body::from(entry.raw.clone())).unwrap()
}

/// Takes off a catalogue entry what only an installed app needs: its actions' `input` and `output` schemas, and the `description` words
/// of its actions and settings. Together they are most of the list's bytes and grow with every app; an installed app's are in
/// `GET /apps` (its actions' in `GET /actions` too). The rows themselves stay: a listing says how many there are, and the Library
/// finds an app by what its actions are called.
fn without_installed_only(entry: &mut Value) {
    let Some(manifest) = entry.get_mut("manifest") else { return };
    let mut strip = |list: &str, keys: &[&str]| {
        let rows = manifest.get_mut(list).and_then(Value::as_array_mut);
        for row in rows.into_iter().flatten().filter_map(Value::as_object_mut) {
            keys.iter().for_each(|k| drop(row.remove(*k)));
        }
    };
    strip("actions", &["input", "output", "description"]);
    strip("settings", &["description"]);
}

async fn catalog(State(s): State<S>, c: Caller, headers: axum::http::HeaderMap, Query(q): Q) -> ApiResult<Response> {
    c.need_sc()?;
    let ctx = ctx_from_query(&s, &q)?;
    let text = q.get("q").map(|t| t.to_lowercase()).filter(|t| !t.is_empty());
    let include_status = q.get("includeStatus").is_some_and(|v| v == "1");
    let mode = if q.get("local").is_some_and(|v| v == "1") {
        updates::CatalogFetch::LocalOnly
    } else if q.get("refresh").is_some_and(|v| v == "1") {
        portal::invalidate_catalog_cache(&s);
        updates::CatalogFetch::Live
    } else if q.get("swr").is_some_and(|v| v == "1") {
        updates::CatalogFetch::Swr
    } else {
        updates::CatalogFetch::Live
    };
    let cacheable = matches!(mode, updates::CatalogFetch::Swr | updates::CatalogFetch::LocalOnly) && text.is_none();
    let mode_tag = match mode {
        updates::CatalogFetch::LocalOnly => "local",
        updates::CatalogFetch::Swr => "swr",
        updates::CatalogFetch::Live => "live",
    };
    let make_key = || {
        format!(
            "{mode_tag}|{:?}|{:?}|{}|{:?}|{}|{}|{}|{}|{}",
            ctx.account,
            ctx.org,
            ctx.workspace,
            ctx.project,
            include_status,
            s.store.app_revision(),
            s.store.account_revision(),
            s.store.settings_revision(),
            s.caches.portal_catalog_gen.load(std::sync::atomic::Ordering::SeqCst),
        )
    };
    if cacheable {
        let key = make_key();
        if let Ok(guard) = s.caches.catalog_swr_body.read() {
            if let Some(entry) = guard.as_ref() {
                if entry.key == key && entry.at.elapsed() <= std::time::Duration::from_secs(15) {
                    return Ok(cached_catalog_response(&headers, entry));
                }
            }
        }
    }
    let drops = crate::portal::catalog_drops(&s);
    // Local entries first, then the portals'; `kind`, `extends`, screenshots, `whatsNew`, `permissionsAdded` and the update
    // policy are added by updates.rs (AK5, AK6).
    let search = q.get("q").map(String::as_str);
    let (mut out, unchecked) = if include_status {
        let (entries, unchecked) = updates::prepared_entries_with_status_mode(&s, &ctx, search, mode).await?;
        (entries, Some(unchecked))
    } else {
        (updates::prepared_entries_mode(&s, &ctx, search, mode).await?, None)
    };
    if let Some(t) = text {
        out.retain(|v| {
            ["packageId", "name", "description", "category", "summary"]
                .iter()
                .any(|k| v[*k].as_str().map(|x| x.to_lowercase().contains(&t)).unwrap_or(false))
        });
    }
    out.iter_mut().for_each(without_installed_only);
    let payload = match unchecked {
        Some(unchecked) => json!({"entries": out, "uncheckedUpdates": unchecked}),
        None => Value::Array(out),
    };
    if cacheable {
        let raw = axum::body::Bytes::from(serde_json::to_vec(&payload).unwrap_or_default());
        let etag = format!("\"{}\"", &crate::state::sha256_hex(&raw)[..16]);
        let gz = if raw.len() >= 1024 {
            assets::gzip_to_keep(raw.clone()).await.filter(|g| g.len() < raw.len())
        } else {
            None
        };
        // Recompute key after fetch so portal_catalog_gen reflects any freshly fetched portals.
        let post_key = make_key();
        let entry = crate::state::CachedCatalogBody {
            key: post_key,
            at: std::time::Instant::now(),
            etag,
            raw,
            gz,
        };
        let resp = cached_catalog_response(&headers, &entry);
        if let Ok(mut guard) = s.caches.catalog_swr_body.write() {
            // Dropped while this was put together: it may be missing what the drop was about.
            if crate::portal::catalog_drops(&s) == drops {
                *guard = Some(entry);
            }
        }
        return Ok(resp);
    }
    Ok(Json(payload).into_response())
}

/// Which of the programs a catalogue entry says it needs (`?names=python3,npx`) are on this computer, found the way the
/// programs Mini starts are (the shell's search path, not the bare one of an app opened from the desktop).
async fn catalog_programs(c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let names: Vec<String> = q.get("names").map(|n| n.split(',').filter(|n| !n.is_empty()).map(str::to_string).collect()).unwrap_or_default();
    if names.len() > crate::listing::NEEDS_MAX || names.iter().any(|n| !crate::listing::program_name_ok(n)) {
        return Err(err(ErrorCode::InvalidInput, "names must be up to 8 program names in lower case, separated by commas."));
    }
    // Scanning PATH on disk is blocking fs I/O: run off the Tokio worker thread.
    let found = off_worker(move || {
        let map: serde_json::Map<String, Value> = names
            .into_iter()
            .map(|n| {
                let ok = crate::acp_registration::find_executable(&n).is_some();
                (n, json!(ok))
            })
            .collect();
        Ok(json!({ "programs": map }))
    })
    .await?;
    ok(found)
}

/// `GET /api/v1/catalog/{packageId}/listing/screenshots/{name}`: a screenshot from the package (bundled catalogue first, then the
/// installed copy). Public like the app icon, so an `<img>` can load it; only files the listing rules allow are served.
async fn listing_file(State(s): State<S>, Path((id, file)): Path<(String, String)>) -> Response {
    let ct = if file.ends_with(".png") { "image/png" } else if file.ends_with(".webp") { "image/webp" } else { "" };
    let name = file.strip_prefix("screenshots/").unwrap_or("");
    let ok_name = !name.is_empty() && !name.contains('/') && !name.starts_with('.') && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_'));
    let id_ok = !id.is_empty() && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-');
    if ct.is_empty() || !ok_name || !id_ok {
        return StatusCode::NOT_FOUND.into_response();
    }
    // Offload SQLite lookup + disk screenshot read from the Tokio worker pool.
    let bytes = tokio::task::spawn_blocking(move || {
        apps::local_listing_file(&id, &file).or_else(|| {
            let app = apps::find_app(&s, &id).ok()??;
            std::fs::read(app.dir.join("listing").join(&file)).ok()
        })
    })
    .await
    .ok()
    .flatten();
    match bytes {
        Some(b) => (
            [
                ("content-type", ct),
                ("cache-control", "max-age=300"),
                ("x-content-type-options", "nosniff"),
                ("content-security-policy", "default-src 'none'"),
            ],
            b,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// `GET /api/v1/app-update`: Mini's own version, the newer one if the last check found it, and when it looked.
async fn app_update_status(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || {
        // The shell asking is the sign that this version's window works: an update on probation is confirmed here.
        crate::app_update_install::confirm_started(&s);
        Ok(app_update::status(&s))
    })
    .await?)
}

/// `POST /api/v1/app-update/check`: look now (the person asked, so the off switch does not apply). Offline is a normal answer.
async fn app_update_check(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(app_update::check(&s, true).await?)
}

/// `POST /api/v1/app-update/download`: fetch the newer Mini, check it against the release key and hold it ready. Returns at once with
/// the stage `downloading`; the end arrives as an `app.update.stage` event.
async fn app_update_download(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(crate::app_update_stage::download(&s).await?)
}

/// `POST /api/v1/app-update/install`: check the held download against the release key again, put it in place of the installed
/// Mini (the old one is kept) and answer with the status. The desktop restarts Mini on the `app.update.installed` event.
async fn app_update_install(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(crate::app_update_install::install(&s).await?)
}

/// `GET /api/v1/updates`: the updates on offer for the installed apps (with the permissions each adds and the policy in force)
/// and the new versions still on probation.
async fn updates_list(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let ctx = ctx_from_query(&s, &q)?;
    ok(updates::list(&s, &ctx).await?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateBody {
    scope: Option<ScopeBody>,
    /// Update to this version (the host offers the newest; a pinned app is limited to its pin).
    version: Option<String>,
    expected_source: Option<String>,
    expected_sha256: Option<String>,
}

/// `POST /api/v1/apps/{id}/update`: the person clicked the update icon. No new permissions: installs now. New permissions: a
/// review comes back and nothing is installed until `POST /apps/install/confirm`.
async fn update_app(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<UpdateBody>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let ctx = s.current_context()?;
    let scope = match b.scope {
        Some(sc) => Some(scope_of(&s, Some(sc))?),
        None => None,
    };
    let (outcome, _) = updates::update_now(&s, &ctx, &id, scope, b.version.as_deref(),
        b.expected_source.as_deref(), b.expected_sha256.as_deref()).await?;
    ok(match outcome {
        updates::UpdateOutcome::Updated(app) => json!({ "status": "updated", "app": apps::app_json(&app) }),
        updates::UpdateOutcome::Review(review) => json!({ "status": "review", "review": review }),
    })
}

async fn get_update_policy(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let ctx = s.current_context()?;
    apps::find_app(&s, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?;
    ok(updates::effective_policy(&s, &policy::effective(&s, &ctx), &id).to_json())
}

async fn put_update_policy(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let ctx = s.current_context()?;
    apps::find_app(&s, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?;
    let value = b["value"].as_str().and_then(updates::Policy::parse).ok_or_else(|| err(ErrorCode::InvalidInput, "value must be click, auto-safe or off."))?;
    let eff = policy::effective(&s, &ctx);
    if updates::effective_policy(&s, &eff, &id).locked {
        return Err(err(ErrorCode::DeniedByRule, "Your organisation decides how apps update, so this cannot be changed here."));
    }
    updates::set_person_policy(&s, &id, value)?;
    ok(updates::effective_policy(&s, &eff, &id).to_json())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartedBody {
    ok: bool,
    error: Option<String>,
    scope: Option<ScopeBody>,
    sha256: Option<String>,
    installed_at: Option<i64>,
}

/// `POST /api/v1/apps/{id}/started` (shell only): the new version of an app started (`ok`) or did not. While it is on probation, a
/// failure puts the previous version back.
async fn app_started(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<StartedBody>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let (Some(scope), Some(sha256), Some(installed_at)) = (b.scope, b.sha256, b.installed_at) else {
        return ok(json!({ "probation": false }));
    };
    let scope = scope_of(&s, Some(scope))?;
    let msg = b.error.as_deref().map(|e| e.chars().take(200).collect::<String>());
    // Off the async runtime: a rollback can wait seconds for the failed version's terminals to exit.
    let s2 = s.clone();
    ok(blocking(move || updates::report_started(&s2, &id, &scope, &sha256, installed_at, b.ok, msg.as_deref())).await?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RollBackBody {
    scope: ScopeBody,
    sha256: String,
    installed_at: i64,
}

/// `POST /api/v1/apps/{id}/rollback` (shell only): the person puts the version before back while the new one is on probation.
/// The body names the exact installation they were looking at. Never an app, an agent or the command line.
async fn roll_back_app(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<RollBackBody>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let scope = scope_of(&s, Some(b.scope))?;
    // Off the async runtime: a rollback can wait seconds for the new version's terminals to exit.
    ok(blocking(move || updates::rollback_by_person(&s, &id, &scope, &b.sha256, b.installed_at)).await?)
}

/// `POST /api/v1/packages/inspect {path}`: what a .minipkg on disk is and asks for, so Publish can show it before sending.
/// Reads nothing but the package (same absolute-path and 50 MB rules as publish); nothing is installed or kept.
async fn inspect_package(State(_s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let p = b["path"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "path is required"))?;
    if !std::path::Path::new(p).is_absolute() {
        return Err(err(ErrorCode::InvalidInput, "path must be absolute"));
    }
    let meta = tokio::fs::metadata(p).await.map_err(|_| err(ErrorCode::NotFound, "Package file not found."))?;
    if meta.len() as usize > apps::MAX_PACKAGE_BYTES {
        return Err(err(ErrorCode::InvalidInput, "Package is larger than 50 MB."));
    }
    let bytes = tokio::fs::read(p).await.map_err(|_| err(ErrorCode::NotFound, "Package file not found."))?;
    let pkg = apps::parse_package(bytes)?;
    let m = &pkg.manifest;
    Ok(Json(json!({
        "appId": m.id, "name": m.name, "version": m.version, "publisher": m.publisher.name, "sha256": pkg.sha256,
        "capabilities": apps::capability_lines(m, "file"),
    })))
}

/// `POST /api/v1/packages/source {account, packageId, version}`: the page of an app made in Builder that is listed but not added, for
/// Mini's own window to show sealed before the person decides (ui/shell/src/pages/library/made). The Portal hands the package only to
/// someone who may add it. Nothing is installed or kept, and no app, agent or other program can ask.
async fn listed_app_source(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let field = |k: &str| b[k].as_str().filter(|v| !v.is_empty()).ok_or_else(|| err(ErrorCode::InvalidInput, format!("{k} is required")));
    let (account, app, version) = (field("account")?, field("packageId")?, field("version")?);
    let bytes = portal::download(&s, account, app, Some(version)).await?;
    ok(off_worker(move || Ok(json!({ "source": apps::builder_source_in(bytes)? }))).await?)
}

/// `POST /api/v1/vibe/check {account?, scope: {kind, id}, pkg | listing: {packageId, version}}`: reads an app against the style of the
/// place it is for (vibe.rs), and answers `{check, guide, decides, sha256, result}`. For the person in Mini's own window and the CLI, and
/// for an app that holds `portal.api` (the Portal app's approvals), which can have only a shared one checked.
async fn vibe_check(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    use base64::Engine;
    let by_app = !c.is_user();
    if by_app {
        let app_id = match &c.actor {
            Actor::App { app_id } => app_id.clone(),
            _ => return Err(forbidden("Only the Mini shell, the CLI or an app with portal.api can check an app.")),
        };
        let app = apps::find_app(&s, &app_id)?.ok_or_else(|| forbidden("App not installed."))?;
        dispatch::grant_constraints(&s, &app, "portal.api")?;
    }
    let ctx = s.current_context()?;
    let account = b["account"].as_str().map(String::from).or(ctx.account.clone()).ok_or_else(|| err(ErrorCode::InvalidInput, "account is required"))?;
    let kind = b["scope"]["kind"].as_str().filter(|k| matches!(*k, "org" | "workspace" | "project")).ok_or_else(|| err(ErrorCode::InvalidInput, "scope.kind must be org, workspace or project"))?;
    let id = b["scope"]["id"].as_str().map(|i| i.strip_prefix(&format!("{account}/")).unwrap_or(i)).ok_or_else(|| err(ErrorCode::InvalidInput, "scope.id is required"))?;
    let bytes = if let Some(l) = b["listing"].as_object() {
        let app = l.get("packageId").and_then(Value::as_str).ok_or_else(|| err(ErrorCode::InvalidInput, "listing.packageId is required"))?;
        portal::download(&s, &account, app, l.get("version").and_then(Value::as_str)).await?
    } else if let Some(b64) = b["pkg"].as_str().filter(|_| !by_app) {
        base64::engine::general_purpose::STANDARD.decode(b64).map_err(|_| err(ErrorCode::InvalidInput, "pkg is not valid base64"))?
    } else {
        return Err(err(ErrorCode::InvalidInput, "pkg or listing is required"));
    };
    let page = vibe::page_of(bytes)?;
    let acct = portal::account(&s, &account)?;
    let mut out = vibe::place(&s, &acct, kind, id, page.style.as_deref()).await?;
    out["result"] = vibe::run(&s, &ctx, &page, &out["guide"]).await?;
    out["sha256"] = json!(page.sha256);
    ok(out)
}

async fn publish(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    // S and C (the person), or an app that holds `portal.api` (the Portal app's Publish form, CR A1).
    let by_app = !c.is_user();
    if by_app {
        let app_id = match &c.actor {
            Actor::App { app_id } => app_id.clone(),
            _ => return Err(forbidden("Only the Mini shell, the CLI or an app with portal.api can publish.")),
        };
        let app = apps::find_app(&s, &app_id)?.ok_or_else(|| forbidden("App not installed."))?;
        dispatch::grant_constraints(&s, &app, "portal.api")?;
    }
    use base64::Engine;
    let bytes = if let Some(p) = b["path"].as_str() {
        let path = std::path::Path::new(p);
        if !path.is_absolute() {
            return Err(err(ErrorCode::InvalidInput, "path must be absolute"));
        }
        // An app may only point the host at a package file, never at any file on the disk.
        if by_app && !path.extension().map(|e| e.eq_ignore_ascii_case("minipkg")).unwrap_or(false) {
            return Err(err(ErrorCode::InvalidInput, "path must be a .minipkg file."));
        }
        // The 50 MB cap `apps::parse_package` applies, checked before the read so an oversized file is never loaded;
        // the read itself runs on the blocking pool (tokio::fs), not on this worker.
        let meta = tokio::fs::metadata(p).await.map_err(|_| err(ErrorCode::NotFound, "Package file not found."))?;
        if meta.len() as usize > apps::MAX_PACKAGE_BYTES {
            return Err(err(ErrorCode::InvalidInput, "Package is larger than 50 MB."));
        }
        tokio::fs::read(p).await.map_err(|_| err(ErrorCode::NotFound, "Package file not found."))?
    } else if let Some(b64) = b["pkg"].as_str().or(b["base64"].as_str()) {
        base64::engine::general_purpose::STANDARD.decode(b64).map_err(|_| err(ErrorCode::InvalidInput, "pkg is not valid base64"))?
    } else {
        return Err(err(ErrorCode::InvalidInput, "path or pkg is required"));
    };
    let account = b["account"]
        .as_str()
        .map(String::from)
        .or_else(|| s.current_context().ok().and_then(|c| c.account))
        .ok_or_else(|| err(ErrorCode::InvalidInput, "account is required"))?;
    let kind = match b["scope"]["kind"].as_str().unwrap_or("user") {
        "personal" => "user",
        k @ ("user" | "project" | "workspace" | "org" | "public") => k,
        _ => return Err(err(ErrorCode::InvalidInput, "scope.kind must be user, project, workspace, org or public")),
    };
    // Workspace ids in the contexts tree are `acct_…/ws_…`; the portal wants its own id.
    let id = b["scope"]["id"].as_str().map(|i| i.strip_prefix(&format!("{account}/")).unwrap_or(i).to_string());
    if kind != "user" && kind != "public" && id.is_none() {
        return Err(err(ErrorCode::InvalidInput, "scope.id is required for this scope"));
    }
    // Who in the workspace or project it is for, by the portal's user ids; left out, everyone there. The ids go into a form field,
    // so anything that is not an id is refused rather than sent on.
    let people = match &b["people"] {
        Value::Null => None,
        Value::Array(list) if list.len() <= 200 => Some(
            list.iter()
                .map(|p| p.as_str().filter(|p| !p.is_empty() && p.len() <= 80 && p.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')).map(String::from))
                .collect::<Option<Vec<_>>>()
                .ok_or_else(|| err(ErrorCode::InvalidInput, "people must be a list of user ids"))?,
        ),
        _ => return Err(err(ErrorCode::InvalidInput, "people must be a list of user ids")),
    };
    let vibe = match &b["vibe"] {
        Value::Null => None,
        v @ Value::Object(_) => Some(v),
        _ => return Err(err(ErrorCode::InvalidInput, "vibe must be an object")),
    };
    ok(portal::publish(&s, &account, bytes, kind, id.as_deref(), b["availability"].as_str(), people.as_deref(), vibe).await?)
}

async fn dev_patch(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    if !s.dev {
        return Err(forbidden("Start the host with --dev to patch an app."));
    }
    ok(blocking(move || apps::dev_patch::activate(&s, &b)).await?)
}

async fn dev_link(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    if !s.dev {
        return Err(forbidden("Start the host with --dev to link app folders."));
    }
    let path = b["path"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "path is required"))?;
    let p = std::path::Path::new(path);
    if !p.is_absolute() || !p.is_dir() {
        return Err(err(ErrorCode::InvalidInput, "path must be an existing absolute folder"));
    }
    let app = apps::dev_link(&s, p)?;
    ok(json!({ "status": "installed", "app": apps::app_json(&app) }))
}

async fn dev_shell_token(State(s): State<S>, _l: SameOrigin) -> ApiResult<Json<Value>> {
    if !s.dev {
        return Err(err(ErrorCode::NotFound, "No such endpoint."));
    }
    ok(json!({ "token": s.shell_token, "hostUrl": format!("http://127.0.0.1:{}", s.port()) }))
}

// ---------------------------------------------------------------- layout and views

async fn get_layout(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || {
        let ws = match q.get("workspace") {
            Some(w) if !w.is_empty() => w.clone(),
            _ => s.current_context()?.workspace,
        };
        layout_json(&s, &ws)
    })
    .await?)
}

/// The `GET /api/v1/layout` document of one workspace.
fn layout_json(s: &S, ws: &str) -> Result<Value, ApiError> {
    Ok(s.store.layout_get(ws)?.unwrap_or_else(|| json!({ "panes": [], "mode": "1" })))
}

async fn put_layout(State(s): State<S>, c: Caller, Query(q): Q, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    // Context resolution and the write are SQLite work: off the async worker, same order and refusals (W10 #4).
    ok(off_worker(move || {
        let ws = match q.get("workspace") {
            Some(w) if !w.is_empty() => w.clone(),
            _ => s.current_context()?.workspace,
        };
        validate_layout(&b)?;
        s.store.layout_set(&ws, &b)?;
        Ok(b)
    })
    .await?)
}

fn validate_layout(b: &Value) -> Result<(), ApiError> {
    if !b.is_object() || !b.get("panes").map(|p| p.is_array()).unwrap_or(true) {
        return Err(err(ErrorCode::InvalidInput, "Layout must be an object with a panes array."));
    }
    if let Some(m) = b.get("mode").and_then(|m| m.as_str()) {
        if !matches!(m, "1" | "2" | "3") {
            return Err(err(ErrorCode::InvalidInput, "mode must be 1, 2 or 3."));
        }
    }
    if serde_json::to_vec(b).map(|v| v.len()).unwrap_or(0) > 256 * 1024 {
        return Err(err(ErrorCode::InvalidInput, "Layout is too large."));
    }
    Ok(())
}

fn layout_destination(s: &S, q: &HashMap<String, String>) -> Result<Context, ApiError> {
    let workspace = q.get("workspace").filter(|w| !w.is_empty()).ok_or_else(|| {
        err(ErrorCode::InvalidInput, "A destination workspace is required.")
    })?;
    let target = Context { workspace: workspace.clone(), ..Default::default() };
    dispatch::known_context(s, &target)?.ok_or_else(|| err(ErrorCode::NotFound, "The destination workspace no longer exists."))
}

fn layout_revision(layout: Option<&Value>) -> String {
    layout.map_or_else(|| "missing".into(), |value| crate::state::sha256_hex(value.to_string().as_bytes()))
}

async fn get_versioned_layout(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || {
        let target = layout_destination(&s, &q)?;
        let layout = s.store.layout_get(&target.workspace)?;
        if let Some(layout) = &layout {
            validate_layout(layout)?;
        }
        Ok(json!({ "revision": layout_revision(layout.as_ref()), "layout": layout }))
    })
    .await?)
}

#[derive(Deserialize)]
struct LayoutUpdate {
    revision: String,
    layout: Value,
}

async fn put_versioned_layout(State(s): State<S>, c: Caller, Query(q): Q, JsonBody(b): JsonBody<LayoutUpdate>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || {
        let target = layout_destination(&s, &q)?;
        validate_layout(&b.layout)?;
        let current = s.store.layout_get(&target.workspace)?;
        if b.revision != layout_revision(current.as_ref()) || !s.store.layout_compare_exchange(&target.workspace, current.as_ref(), &b.layout)? {
            return Err(err(ErrorCode::Conflict, "The destination layout changed. Try the move again."));
        }
        Ok(json!({ "revision": layout_revision(Some(&b.layout)) }))
    })
    .await?)
}

/// Running sessions in a context (CR F4). `context=current` (the default) or `?workspace=…` like the other lists.
async fn list_sessions(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    ok(off_worker(move || {
        let slim = if c.is_user() { false } else { overview_reader(&s, &c)? };
        let ctx = ctx_from_query(&s, &q)?;
        let all = apps::list_sessions(&s, &ctx)?;
        if !slim {
            return Ok(all);
        }
        // Apps get who has what open, not where (`cwd` is a path on the person's disk).
        let rows: Vec<Value> = all
            .as_array()
            .into_iter()
            .flatten()
            .map(|r| json!({ "appId": r["appId"], "id": r["id"], "title": r["title"], "status": r["status"], "startedAt": r["startedAt"], "kind": r["kind"] }))
            .collect();
        Ok(Value::Array(rows))
    })
    .await?)
}

/// Every visible app's `shell.sidebar` entries in a context (CONTRACT § 3.4), for the shell.
async fn list_sidebar(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(off_worker(move || {
        let ctx = ctx_from_query(&s, &q)?;
        Ok(crate::sidebar::for_context(&s, &ctx)?)
    })
    .await?)
}

/// Widgets of every enabled app in a context (CONTRACT § 3.7). S, or an app with `actions.invoke` (the Dashboard).
async fn list_widgets(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    ok(off_worker(move || {
        if !c.is_user() {
            let own = c.app_id.clone().ok_or_else(|| forbidden("Only the shell and apps may list widgets."))?;
            let app = apps::find_app_arc(&s, &own)?.ok_or_else(|| forbidden("App not installed."))?;
            dispatch::grant_constraints(&s, &app, "actions.invoke")?;
        }
        let ctx = ctx_from_query(&s, &q)?;
        Ok(crate::widgets::for_context(&s, &ctx)?)
    })
    .await?)
}

// ---------------------------------------------------------------- org policy and MCP servers

/// The effective org policy for a context (CONTRACT § 4 "Org policy"). Any authenticated caller: apps read it
/// to enforce `browser.*` and `dashboard.*`.
async fn get_policy(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    let ctx = if let Some(view) = view_authority(&c)? {
        let context = dispatch::known_context(&s, &view.context)?.ok_or_else(|| forbidden("This view's workspace or project is no longer available."))?;
        if q.contains_key("workspace") {
            let supplied = ctx_from_query(&s, &q)?;
            if dispatch::known_context(&s, &supplied)?.as_ref() != Some(&context) {
                return Err(forbidden("That policy belongs to a different workspace or project."));
            }
        }
        context
    } else {
        let supplied = ctx_from_query(&s, &q)?;
        dispatch::effective_context(&s, &c.actor, Some(&supplied))?
    };
    ok(crate::policy::response(&s, &ctx))
}

async fn refresh_policy(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    crate::orgdata::refresh_all(&s).await?;
    let ctx = dispatch::effective_context(&s, &c.actor, Some(&ctx_from_query(&s, &q)?))?;
    ok(crate::policy::response(&s, &ctx))
}

async fn mcp_list(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let profile = s.profile.clone();
    // Found out once, by a small command that tries to get out.
    let can_limit = tokio::task::spawn_blocking(move || mini_caps::can_hold(&profile).is_ok()).await.unwrap_or(false);
    let mut v = s.mcp.servers_json(&s);
    v["canLimit"] = json!(can_limit);
    ok(v)
}

/// Agent IDs (Labs): the issuer, the documents to publish and the recent grants.
async fn wag_get(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(crate::wag::status_json(&s)?)
}

async fn wag_put(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    crate::wag::set_issuer(&s, b.get("issuer").and_then(Value::as_str))?;
    ok(crate::wag::status_json(&s)?)
}

/// Rotate the issuer key: a new key signs, the old public key stays published for the grace period. With
/// `{"leaked": true}` the old key stops being published at once.
async fn wag_rotate(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let leaked = b.get("leaked").and_then(Value::as_bool) == Some(true);
    let how = if leaked { crate::wag::Rotation::Leaked } else { crate::wag::Rotation::Planned };
    ok(crate::wag::rotate_for(&s, &c.actor, how)?)
}

/// Make the next issuer key ahead of a rotation: published at once, signs after the next planned rotation.
async fn wag_next(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(crate::wag::prepare_next_for(&s, &c.actor)?)
}

async fn mcp_put(State(s): State<S>, c: Caller, Path(name): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(off_worker(move || Ok(s.mcp.put_server(&s, &name, &b)?)).await?)
}

/// One tool of a server on or off (`{tool, on}`), or the person's yes to tools that changed (`{agree: {name: fp}}`), each as they
/// read it. Only from Mini's own window: a script or a command of an agent must not be able to say it.
async fn mcp_tools(State(s): State<S>, c: Caller, Path(name): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    if let Some(seen) = b.get("agree").and_then(Value::as_object) {
        let seen = seen.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect();
        let agreed = s.mcp.agree(&s, &name, None, &seen)?;
        let mut v = s.mcp.server_named(&s, &name)?;
        v["agreed"] = json!(agreed);
        return ok(v);
    }
    match (b["tool"].as_str(), b["on"].as_bool()) {
        (Some(tool), Some(on)) => ok(s.mcp.set_tool(&s, &name, tool, on)?),
        _ => Err(err(ErrorCode::InvalidInput, "Say which tool and whether it is on, or what is agreed to.")),
    }
}

/// Signing in to a server on its own web page, and out again. Only from Mini's own window: the person gives the access.
async fn mcp_sign_in(State(s): State<S>, c: Caller, Path(name): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(s.mcp.sign_in(&s, &name, &b).await?)
}

async fn mcp_sign_in_step(State(s): State<S>, c: Caller, Path((name, id)): Path<(String, String)>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(s.mcp.sign_ins.step(&name, &id)?)
}

async fn mcp_sign_in_return(State(s): State<S>, c: Caller, Path((name, id)): Path<(String, String)>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(s.mcp.sign_ins.returned(&s, &name, &id, b["address"].as_str().unwrap_or_default()).await?)
}

async fn mcp_sign_in_cancel(State(s): State<S>, c: Caller, Path((name, id)): Path<(String, String)>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    s.mcp.sign_ins.cancel(&name, &id)?;
    ok(json!({ "cancelled": true }))
}

async fn mcp_sign_out(State(s): State<S>, c: Caller, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(s.mcp.sign_out(&s, &name).await?)
}

async fn mcp_delete(State(s): State<S>, c: Caller, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(s.mcp.remove_server(&s, &name)?)
}

async fn mcp_start(State(s): State<S>, c: Caller, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(s.mcp.start(&s, &name, c.need_shell().is_ok()).await?)
}

async fn mcp_stop(State(s): State<S>, c: Caller, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(s.mcp.stop(&s, &name)?)
}

async fn mcp_enable(State(s): State<S>, c: Caller, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(s.mcp.set_enabled(&s, &name, true)?)
}

async fn mcp_disable(State(s): State<S>, c: Caller, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(s.mcp.set_enabled(&s, &name, false)?)
}

/// Skills visible in a context (CONTRACT § 3.9), without bodies. S, or an app with `actions.invoke` (the Agent).
async fn list_skills(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    // The access check, context resolution and the profile-wide SKILL.md scan are SQLite plus disk reads, so
    // they run on the blocking pool (W10 #5). Same order, same refusals.
    ok(off_worker(move || {
        skills_access(&s, &c)?;
        let ctx = dispatch::effective_context(&s, &c.actor, Some(&ctx_from_query(&s, &q)?))?;
        Ok(crate::skills::list_json(&s, &ctx)?)
    })
    .await?)
}

/// One skill's text: `?id=profile:name` (or a bare name). Same access as the list.
async fn read_skill(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    ok(off_worker(move || {
        skills_access(&s, &c)?;
        let ctx = dispatch::effective_context(&s, &c.actor, Some(&ctx_from_query(&s, &q)?))?;
        Ok(crate::skills::read_json(&s, &ctx, q.get("id").map(String::as_str).unwrap_or(""))?)
    })
    .await?)
}

/// Shell-mediated save of a personal skill copy (e.g. copying a team skill to Personal while in an org context).
/// Refuses non-shell callers (apps, runs, CLI, external agents) and remote/relay sessions. Never logs description or body.
async fn save_personal_skill(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    if c.relay_session.is_some() {
        return Err(ApiError(
            MiniError::forbidden("A skill can only be saved on the computer itself.")
                .with_detail(json!({ "reason": "remote_session" })),
        ));
    }
    let name = b.get("name").and_then(Value::as_str).map(str::to_string).ok_or_else(|| err(ErrorCode::InvalidInput, "name is required."))?;
    let description = b.get("description").and_then(Value::as_str).map(str::to_string).ok_or_else(|| err(ErrorCode::InvalidInput, "description is required."))?;
    let body = b.get("body").and_then(Value::as_str).map(str::to_string).ok_or_else(|| err(ErrorCode::InvalidInput, "body is required."))?;
    let logged_name = if crate::skills::valid_name(&name) { name.clone() } else { "skill".into() };
    let state_for_log = s.clone();
    let res = off_worker(move || Ok(crate::skills::save_personal(&s, &name, &description, &body)?)).await;
    let ok_flag = res.is_ok();
    state_for_log.activity(mini_contract::ActivityEvent {
        id: new_id("act"),
        at: now_ms(),
        actor: Actor::User,
        app_id: None,
        kind: "skill.copy".into(),
        action: Some("skills.personal.save".into()),
        summary: if ok_flag { format!("Copied skill /{logged_name} to Personal") } else { format!("Could not copy skill /{logged_name} to Personal") },
        result: if ok_flag { "ok".into() } else { "error".into() },
        detail: json!({ "name": logged_name }),
        task: None,
        context: None,
    });
    ok(res?)
}

fn skills_access(s: &S, c: &Caller) -> Result<(), ApiError> {
    if c.is_user() {
        return Ok(());
    }
    let own = c.app_id.clone().ok_or_else(|| forbidden("Only the shell and apps may read skills."))?;
    let app = apps::find_app(s, &own)?.ok_or_else(|| forbidden("App not installed."))?;
    dispatch::grant_constraints(s, &app, "actions.invoke")?;
    Ok(())
}

/// Intent handlers in a context (CONTRACT § 3.8), for the shell's chooser. `?intent=` narrows, `?from=` leaves out the sender.
async fn list_intents(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let ctx = ctx_from_query(&s, &q)?;
    let intent = q.get("intent").map(String::as_str).filter(|i| !i.is_empty());
    let from = q.get("from").map(String::as_str).filter(|i| !i.is_empty());
    let file_data = if matches!(intent, Some("open.file" | "share.file")) {
        let mut data = serde_json::Map::new();
        if let Some(path) = q.get("path") { data.insert("path".into(), json!(path)); }
        if let Some(name) = q.get("name") { data.insert("name".into(), json!(name)); }
        if let Some(mime) = q.get("mime") { data.insert("mime".into(), json!(mime)); }
        (!data.is_empty()).then_some(Value::Object(data))
    } else { None };
    ok(crate::intents::list_json(&s, &ctx, intent, from, file_data.as_ref())?)
}

/// Deliver an intent to the handler the person picked: `{from, intent, data, handler}` (S). See intents.rs.
async fn deliver_intent(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let field = |k: &str| b.get(k).and_then(Value::as_str).filter(|v| !v.is_empty() && v.len() <= 200).ok_or_else(|| err(ErrorCode::InvalidInput, format!("{k} is required")));
    let (from, intent, handler) = (field("from")?, field("intent")?, field("handler")?);
    let data = b.get("data").cloned().unwrap_or_else(|| json!({}));
    let ctx = s.current_context()?;
    ok(crate::intents::deliver(&s, &ctx, crate::intents::Delivery { from, intent, data: &data, handler, relay_session: c.relay_session.as_deref() }).await?)
}

async fn views_open(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    let ctx = s.current_context()?;
    let app_id = b["appId"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "appId is required"))?.to_string();
    if let Some(own) = &c.app_id {
        if own != &app_id {
            let app = apps::find_app(&s, own)?.ok_or_else(|| forbidden("App not installed."))?;
            let authority = view_authority(&c)?;
            let out = caps::call_in(&s, c.actor.clone(), app.id, Some(ctx), "shell.views", "open", b, c.relay_session.as_deref(), authority).await?;
            return match out {
                CapOutput::Json(v) => ok(v),
                CapOutput::Stream(_) => Err(err(ErrorCode::Internal, "unexpected stream")),
            };
        }
    }
    ok(caps::open_view_in(&s, &ctx, &app_id, &b, &c.actor, c.relay_session.as_deref())?)
}

// ---------------------------------------------------------------- actions

async fn list_actions(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    // The whole list is a couple of megabytes with Mini's own apps, so it is made off the async worker.
    ok(off_worker(move || {
        let ctx = ctx_from_query(&s, &q)?;
        let actions = env::list_actions(&s, &ctx, env::Wanted { ids: q.get("ids").map(String::as_str), apps: q.get("apps").map(String::as_str) })?;
        if c.actor.is_agentic() {
            return Ok(to_value(&crate::app_limits::offered(&s, actions)?));
        }
        Ok(crate::app_limits::marked(&s, &actions)?)
    })
    .await?)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentUseBody {
    r#use: String,
}

/// What agents may do with one app: `{use: "all" | "read" | "off"}` (app_limits.rs). S only: no app and no agent widens it.
async fn put_agent_use(State(s): State<S>, c: Caller, Path(app): Path<String>, JsonBody(b): JsonBody<AgentUseBody>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || Ok(json!({ "apps": crate::app_limits::set(&s, &app, &b.r#use)? }))).await?)
}

async fn invoke(State(s): State<S>, c: Caller, headers: HeaderMap, JsonBody(body): JsonBody<Value>) -> ApiResult<Response> {
    let terms = dispatch::CallTerms::of(&body);
    let mut req: InvokeRequest = serde_json::from_value(body).map_err(|e| err(ErrorCode::InvalidInput, format!("Request body is not valid: {e}")))?;
    // Only a view on screen has a person in front of it: any other caller's word for it is dropped (ask_every.rs).
    req.attended = req.attended && c.kind == TokenKind::App && c.instance.is_some() && c.surface.is_none();
    // `mini call` from a command an agent runs has the person's token, and nobody was asked about this run (ask_every.rs).
    if c.kind == TokenKind::Cli && headers.contains_key("x-mini-run-by-agent") {
        crate::ask_every::refuse_command(&s, &req)?;
        crate::app_limits::refuse_command(&s, &req)?;
    }
    let pinned = match view_authority(&c)? {
        Some(view) => {
            req.context.get_or_insert_with(|| view.context.clone());
            let id = c.app_id.as_deref().ok_or_else(|| forbidden("A view token belongs to an app."))?;
            Some(view.app(&s, id)?)
        }
        None => None,
    };
    // Data protection (D7): the channel comes from the token, so a caller cannot claim to be the shell.
    let via = match c.kind {
        TokenKind::Cli => Some("cli"),
        TokenKind::External => Some("mcp"),
        _ => None,
    };
    let claim = crate::surfaces::claim_for_invoke(&s, &c, &req.action)?; // a surface token's worker calls are narrowed too (AK7)
    let invoke = async {
        match pinned.as_ref() {
            Some(app) if c.surface.is_none() => dispatch::invoke_from_view(&s, c.actor.clone(), req, terms, app).await,
            Some(app) => dispatch::invoke_from_app(&s, c.actor.clone(), req, terms, app).await,
            None => dispatch::invoke_on_terms(&s, c.actor.clone(), req, terms, via).await,
        }
    };
    let resp = match claim {
        Some(claim) => crate::surfaces::with_claim(claim, invoke).await?,
        None => invoke.await?,
    };
    let code = match &resp {
        InvokeResponse::Ok { .. } => StatusCode::OK,
        InvokeResponse::Pending { .. } => StatusCode::ACCEPTED,
        InvokeResponse::Denied { .. } => StatusCode::FORBIDDEN,
    };
    Ok((code, Json(&resp)).into_response())
}

async fn ui_result(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    let app_id = if c.is_shell() {
        None
    } else {
        Some(c.app_id.clone().ok_or_else(|| forbidden("Only the app's view can answer."))?)
    };
    let inv = b["invocation"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "invocation is required"))?;
    let result = if !b["error"].is_null() {
        let message = b["error"]["message"].as_str().or(b["error"].as_str()).unwrap_or("The app reported an error.").to_string();
        let code = serde_json::from_value(b["error"]["code"].clone()).unwrap_or(ErrorCode::WorkerError);
        Err(MiniError::new(code, message))
    } else {
        Ok(b.get("output").cloned().unwrap_or(Value::Null))
    };
    dispatch::ui_result(&s, app_id.as_deref(), inv, result)?;
    ok(json!({}))
}

// ---------------------------------------------------------------- grants and rules

async fn list_grants(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let app = q.get("app").cloned();
    // Every grant (or one app's) from SQLite, serialised: off the worker.
    ok(off_worker(move || Ok(to_value(&s.store.grant_list(app.as_deref())?))).await?)
}

/// The capability's name, and how long at most: a body that brings limits, a scope or a decision is refused, not ignored.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AllowBody {
    capability: String,
    /// Only for this long, a minute to 30 days.
    #[serde(default)]
    for_ms: Option<i64>,
    /// Only for the app's next call (access.rs).
    #[serde(default)]
    once: bool,
}

/// The person allows an access they had declined or revoked (`apps::allow_capability`). S only: never the CLI, an app, an
/// agent run or an external agent, whatever they were granted.
async fn allow_grant(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<AllowBody>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || {
        if b.once {
            if b.for_ms.is_some() {
                return Err(err(ErrorCode::InvalidInput, "Choose once or for a while, not both."));
            }
            let until = crate::access::allow_once(&s, &id, &b.capability)?;
            s.taken.send_modify(|n| *n = n.wrapping_add(1));
            s.log(&Actor::User, Some(&id), "grant.allowed", None, format!("Allowed {} once for {id}", b.capability), "ok", json!({ "capability": b.capability, "once": true }), None, None);
            return Ok(json!({ "once": { "capability": b.capability, "until": until } }));
        }
        let until = match b.for_ms {
            Some(ms) if !(crate::access::SHORTEST_MS..=crate::access::LONGEST_MS).contains(&ms) => return Err(err(ErrorCode::InvalidInput, "Choose between a minute and 30 days.")),
            ms => ms.map(|ms| now_ms() + ms),
        };
        let (g, changed) = apps::allow_capability_in(&s, &id, None, &b.capability, until)?;
        // What went on under a longer yes is looked at again.
        if until.is_some() {
            s.watching.changed();
        }
        if changed {
            crate::access::tell(&s, &g.app_id, &g.capability, true);
            // An ask of the app that waits for this looks again (access.rs).
            s.taken.send_modify(|n| *n = n.wrapping_add(1));
            s.log(&Actor::User, Some(&g.app_id), "grant.allowed", None, format!("Allowed {} for {}", g.capability, g.app_id), "ok", json!({ "grant": g.id, "capability": g.capability }), None, None);
        }
        Ok(json!({ "grant": g }))
    })
    .await?)
}

async fn delete_grant(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let g = s.store.grant_get(&id)?.ok_or_else(|| err(ErrorCode::NotFound, "No such grant."))?;
    s.store.grant_delete(&id)?;
    // A folder the app may no longer read is no longer watched for it.
    s.watching.changed();
    // Nor may a terminal or a program it opened with this go on.
    let ended = apps::access_taken(&s, &g.app_id, &g.capability)?;
    s.log(&Actor::User, Some(&g.app_id), "grant.revoked", None, format!("Revoked {} for {}", g.capability, g.app_id), "ok", json!({ "grant": id, "capability": g.capability, "ended": ended }), None, None);
    // A grant made from a request is a Trust line (`grant:<id>`): an open ledger and the pane's beads read it again.
    if g.granted_by == dispatch::GRANTED_BY_REQUEST {
        s.emit(Event::new("trust.changed", json!({ "line": format!("grant:{id}") })));
    }
    ok(json!({ "ended": ended }))
}

async fn list_rules(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let rules: Vec<Value> = s
        .store
        .rule_list()?
        .iter()
        .map(|r| {
            let mut v = to_value(r);
            v["locked"] = json!(r.source.starts_with("org:"));
            v
        })
        .collect();
    ok(Value::Array(rules))
}

fn parse_rule_decision(v: &Value) -> Result<RuleDecision, ApiError> {
    serde_json::from_value(v.clone()).map_err(|_| err(ErrorCode::InvalidInput, "decision must be allow, ask or deny"))
}

fn check_rule_fields(actor_kind: &str, pattern: &str) -> Result<(), ApiError> {
    if !matches!(actor_kind, "user" | "agent" | "external" | "any") {
        return Err(err(ErrorCode::InvalidInput, "actorKind must be user, agent, external or any"));
    }
    if pattern.is_empty() || pattern.len() > 200 {
        return Err(err(ErrorCode::InvalidInput, "actionPattern is required"));
    }
    Ok(())
}

/// `rules.changed` and, alongside it, `trust.changed` (every rule is a Trust line).
fn rules_changed(s: &S, id: &str) {
    s.emit(Event::new("rules.changed", json!({ "rule": id })));
    s.emit(Event::new("trust.changed", json!({ "line": format!("rule:{id}") })));
}

/// Touch ID before a rule that would let saved logins be used with no card (`biometric::rule_skips_login_card`).
async fn confirm_login_rule(s: &S, rule: &Rule, relay_session: Option<&str>) -> ApiResult<()> {
    if relay_session.is_some() {
        return Ok(());
    }
    let (st, rule) = (s.clone(), rule.clone());
    blocking(move || crate::biometric::confirm_rule(&st.store, &rule)).await
}

async fn create_rule(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let actor_kind = b["actorKind"].as_str().unwrap_or("agent").to_string();
    let pattern = b["actionPattern"].as_str().unwrap_or_default().to_string();
    check_rule_fields(&actor_kind, &pattern)?;
    let now = now_ms();
    let expires_at = match &b["expiresAt"] {
        Value::Null => None,
        v => Some(v.as_i64().filter(|at| *at > now).ok_or_else(|| err(ErrorCode::InvalidInput, "expiresAt must be a time in the future (ms)"))?),
    };
    let rule = Rule {
        id: new_id("rule"),
        actor_kind,
        action_pattern: pattern,
        r#where: b["where"].as_str().unwrap_or("*").to_string(),
        decision: parse_rule_decision(&b["decision"])?,
        scope: serde_json::from_value(b["scope"].clone()).ok(),
        source: "local".into(),
        created_at: now,
        expires_at,
        created_from: Some(mini_contract::RuleOrigin { request_id: None, via: Some("settings".into()) }),
        kind: None,
        risk: None,
        constraints: None,
    };
    confirm_login_rule(&s, &rule, c.relay_session.as_deref()).await?;
    s.store.rule_insert(&rule)?;
    s.log(&Actor::User, None, "rule.created", Some(&rule.action_pattern), format!("Rule: {} {} → {:?}", rule.actor_kind, rule.action_pattern, rule.decision).to_lowercase(), "ok", to_value(&rule), None, None);
    rules_changed(&s, &rule.id);
    ok(to_value(&rule))
}

async fn update_rule(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let mut rule = s.store.rule_get(&id)?.ok_or_else(|| err(ErrorCode::NotFound, "No such rule."))?;
    if rule.source != "local" {
        return Err(forbidden("This rule comes from your organisation and cannot be changed here."));
    }
    if let Some(v) = b["actorKind"].as_str() {
        rule.actor_kind = v.into();
    }
    if let Some(v) = b["actionPattern"].as_str() {
        rule.action_pattern = v.into();
    }
    if let Some(v) = b["where"].as_str() {
        rule.r#where = v.into();
    }
    if !b["decision"].is_null() {
        rule.decision = parse_rule_decision(&b["decision"])?;
    }
    if b.get("scope").is_some() {
        rule.scope = serde_json::from_value(b["scope"].clone()).ok();
    }
    check_rule_fields(&rule.actor_kind, &rule.action_pattern)?;
    confirm_login_rule(&s, &rule, c.relay_session.as_deref()).await?;
    s.store.rule_update(&rule)?;
    rules_changed(&s, &rule.id);
    ok(to_value(&rule))
}

async fn delete_rule(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let rule = s.store.rule_get(&id)?.ok_or_else(|| err(ErrorCode::NotFound, "No such rule."))?;
    if rule.source != "local" {
        return Err(forbidden("This rule comes from your organisation and cannot be removed here."));
    }
    s.store.rule_delete(&id)?;
    rules_changed(&s, &id);
    ok(json!({}))
}

// ---------------------------------------------------------------- trust (TRUST-HOST.md)

async fn list_trust(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let include = crate::trust::Include::parse(q.get("include").map(String::as_str));
    ok(off_worker(move || Ok(json!({ "lines": to_value(&crate::trust::lines_with(&s, include)?) }))).await?)
}

/// `GET /api/v1/trust/export` (spec 6.10): every line as `mini-trust.v1` JSON, request ids left out.
async fn export_trust(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || Ok(crate::trust::export(&s)?)).await?)
}

/// `GET /api/v1/trust/stain-stats` (Labs "Stain"): the last 30 days of stained cards on this device, counts and vouch
/// speeds only: `{ days, stained, allowed, denied, vouched, vouchShare, medianVouchMs, theatre }`. Shell only.
async fn stain_stats(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || Ok(crate::stain_stats::summary(&s, mini_contract::now_ms())?)).await?)
}

/// `GET /api/v1/trust/stain-origins` (Labs "Stain", Settings › Labs › Stain): what the host's origin index keeps, one
/// entry for each token and site and for each site's overflow, a card or routing number masked (stain_origins.rs
/// `Index::kept`): `{ entries: [{id, kind, display, site, seenAt, overflowed}], more }`. Shell only, never an app, an
/// agent run, a guest or the command line; `not_found` with the lab off.
async fn stain_origins_list(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || {
        let (entries, more) = crate::stain_origins::list(&s)?;
        Ok(json!({ "entries": entries, "more": more }))
    })
    .await?)
}

/// `POST /api/v1/trust/stain-origins/forget {id} | {all: true}`, each with `undo: true` or without it (Labs "Stain"): the
/// person forgets one entry the list gave, in every run that kept it, or everything, and the host's database is written to
/// match → `{forgotten}`. With `undo: true` (round one hundred and ninety-one) what went is kept in memory for two minutes
/// and its id answered too (`{forgotten, undo}`), for `.../restore`; only the latest forget is kept. Logs
/// `trust.stain_forgotten` with counts only. Shell only, as the list; `not_found` with the lab off or for an id that names
/// nothing kept (`reason: "not_kept"`), `invalid_input` (`reason: "bad_request"`) unless the body is exactly one of these.
async fn stain_origins_forget(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let bad = || ApiError(MiniError::invalid("Send {id} or {all: true}, with undo: true or without it.").with_detail(json!({ "reason": "bad_request" })));
    let o = b.as_object().ok_or_else(bad)?;
    let id = match (o.get("id"), o.get("all")) {
        (Some(Value::String(id)), None) if !id.is_empty() && id.len() <= 64 => Some(id.clone()),
        (None, Some(Value::Bool(true))) => None,
        _ => return Err(bad()),
    };
    let undo = match o.get("undo") {
        None => false,
        Some(Value::Bool(true)) => true,
        Some(_) => return Err(bad()),
    };
    if o.len() != 1 + usize::from(undo) {
        return Err(bad());
    }
    ok(off_worker(move || {
        let all = id.is_none();
        let (n, kept) = crate::stain_origins::forget_kept_undo(&s, id.as_deref(), undo)?;
        let summary = if all { "Forgot everything Stain kept from web pages" } else { "Forgot one thing Stain kept from a web page" };
        s.log(&Actor::User, None, "trust.stain_forgotten", None, summary, "ok", json!({ "all": all, "count": n }), None, None);
        Ok(match kept {
            Some(undo) => json!({ "forgotten": n, "undo": undo }),
            None => json!({ "forgotten": n }),
        })
    })
    .await?)
}

/// `POST /api/v1/trust/stain-origins/restore {undo}` (Labs "Stain", round one hundred and ninety-one): the Undo beside a
/// forget in What Stain kept puts back what that forget took out (the id its `undo: true` answered), once, within two
/// minutes, and the database is written to match → `{restored}`, how many listed entries came back (0 when it can no
/// longer be undone). It only marks more. Logs `trust.stain_restored` with counts only. Shell only, as the list;
/// `not_found` with the lab off, `invalid_input` (`reason: "bad_request"`) unless the body is exactly `{undo}`.
async fn stain_origins_restore(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let bad = || ApiError(MiniError::invalid("Send {undo}, the id a forget answered.").with_detail(json!({ "reason": "bad_request" })));
    let o = b.as_object().ok_or_else(bad)?;
    let undo = match o.get("undo") {
        Some(Value::String(u)) if o.len() == 1 && crate::stain_origins::undo_id_ok(u) => u.clone(),
        _ => return Err(bad()),
    };
    ok(off_worker(move || {
        let n = crate::stain_origins::restore_kept(&s, &undo)?;
        if n > 0 {
            s.log(&Actor::User, None, "trust.stain_restored", None, "Kept again what Stain had forgotten from web pages", "ok", json!({ "count": n }), None, None);
        }
        Ok(json!({ "restored": n }))
    })
    .await?)
}

/// Renew and keep (TRUST-HOST.md Part 6): only the person, in the shell. A remote (phone) session and a surface token are
/// refused, as for the leash answers.
fn need_ledger(c: &Caller) -> Result<(), ApiError> {
    c.need_shell()?;
    if c.relay_session.is_some() || c.surface.is_some() {
        return Err(ApiError(MiniError::new(ErrorCode::Forbidden, "Do this in Mini's main window or in Settings.").with_detail(json!({ "reason": "surface_not_allowed" }))));
    }
    Ok(())
}

fn renew_body(b: Value) -> Result<crate::trust::RenewBody, MiniError> {
    serde_json::from_value(b).map_err(|e| MiniError::invalid(format!("A renewal takes expiresInMs and confirm: {e}")).with_detail(json!({ "reason": "bad_renew" })))
}

/// `POST /api/v1/trust/{lineId}/renew` `{ expiresInMs?, confirm? }`: the same line with a new end. Returns `{ line }`.
async fn renew_trust(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    need_ledger(&c)?;
    ok(off_worker(move || Ok(json!({ "line": to_value(&crate::trust::renew(&s, &id, &renew_body(b)?)?) }))).await?)
}

/// `POST /api/v1/trust/{lineId}/renew/preview` `{ expiresInMs? }`: `{ sentence, needsConfirm, expiresAt, risk, kind }`.
async fn preview_renew_trust(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    need_ledger(&c)?;
    ok(off_worker(move || Ok(crate::trust::preview_renew(&s, &id, &renew_body(b)?)?)).await?)
}

/// `POST /api/v1/trust/keep` `{ ids, days? }`: give yeses with no end an end in place. Returns `{ kept, skipped }`.
async fn keep_trust(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<crate::trust::KeepBody>) -> ApiResult<Json<Value>> {
    need_ledger(&c)?;
    ok(off_worker(move || Ok(crate::trust::keep(&s, &b)?)).await?)
}

fn new_line(b: Value) -> Result<crate::trust::NewLine, MiniError> {
    serde_json::from_value(b).map_err(|e| MiniError::invalid(format!("A line needs who, action, where, kind and risk: {e}")).with_detail(json!({ "reason": "bad_line" })))
}

/// `POST /api/v1/trust/lines` (TRUST-HOST.md Part 2): a line typed out in the ledger, confirmed by its sentence.
async fn create_trust_line(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let relayed = c.relay_session.is_some();
    let touch = move |s: &S, rule: &Rule| if relayed { Ok(()) } else { crate::biometric::confirm_rule(&s.store, rule) };
    ok(off_worker(move || Ok(json!({ "line": to_value(&crate::trust::create_line(&s, &new_line(b)?, |rule| touch(&s, rule))?) }))).await?)
}

/// `POST /api/v1/trust/lines/preview`: the sentence the person types back and the line's end.
async fn preview_trust_line(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || Ok(crate::trust::preview_line(&s, &new_line(b)?)?)).await?)
}

/// `POST /api/v1/trust/{lineId}/revoke`, with an optional body `{ when: "after_turn" | "now" }` for a harness line.
async fn revoke_trust(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<crate::trust::RevokeBody>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let when = b.end()?;
    ok(off_worker(move || Ok(json!({ "line": to_value(&crate::trust::revoke_when(&s, &id, when)?) }))).await?)
}

async fn restore_trust(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || Ok(json!({ "line": to_value(&crate::trust::restore(&s, &id)?) }))).await?)
}

/// Earned leash (TRUST-HOST.md Part 4): only the person, in Mini's main window or Settings. A remote (phone) session is
/// refused, and so is a `via` naming the island, the menu bar, the phone, a Portal or the Dashboard.
fn need_leash_surface(c: &Caller, via: Option<&str>) -> Result<(), ApiError> {
    c.need_shell()?;
    if c.relay_session.is_some() || c.surface.is_some() {
        return Err(ApiError(MiniError::new(ErrorCode::Forbidden, "Answer this in Mini's main window or in Settings.").with_detail(json!({ "reason": "surface_not_allowed" }))));
    }
    crate::leash::check_surface(via)?;
    Ok(())
}

/// `POST /api/v1/trust/{lineId}/leash/accept` `{ to?, via? }`: widen the line as its proposal says. Returns `{ line }`.
async fn accept_leash(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<crate::leash::AnswerBody>) -> ApiResult<Json<Value>> {
    need_leash_surface(&c, b.via.as_deref())?;
    ok(off_worker(move || Ok(json!({ "line": to_value(&crate::leash::accept(&s, &id, &b)?) }))).await?)
}

/// `POST /api/v1/trust/{lineId}/leash/decline` `{ via? }` ("Not now"). Returns `{ line }`.
async fn decline_leash(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<crate::leash::AnswerBody>) -> ApiResult<Json<Value>> {
    need_leash_surface(&c, b.via.as_deref())?;
    ok(off_worker(move || Ok(json!({ "line": to_value(&crate::leash::decline(&s, &id, &b)?) }))).await?)
}

/// `POST /api/v1/trust/{lineId}/leash/forgive` `{ at?, via? }`: forgive a rewind (it counts as clean; nothing widens).
async fn forgive_leash(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<crate::leash::ForgiveBody>) -> ApiResult<Json<Value>> {
    need_leash_surface(&c, b.via.as_deref())?;
    ok(off_worker(move || Ok(json!({ "line": to_value(&crate::leash::forgive(&s, &id, &b)?) }))).await?)
}

/// `POST /api/v1/trust/leash/rewound` `{ task, actions? }`: the shell reports a Replay rewind of a run's steps. Returns
/// `{ shortened, touched }`. Apps report their own runs' rewinds with the capability op `actions.invoke/rewound`.
async fn leash_rewound(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<crate::leash::RewoundBody>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || Ok(to_value(&crate::leash::rewound(&s, &b, None)?))).await?)
}

// ---------------------------------------------------------------- requests

fn may_see_request(c: &Caller, r: &mini_contract::ApprovalRequest) -> bool {
    if c.is_user() {
        return true;
    }
    if r.actor == c.actor {
        return true;
    }
    // An app sees requests raised by its own agent runs.
    match (&r.actor, &c.app_id) {
        (Actor::Agent { app_id, .. }, Some(mine)) | (Actor::App { app_id }, Some(mine)) => app_id == mine,
        _ => false,
    }
}

async fn list_requests(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    ok(off_worker(move || list_requests_json(&s, &c, &q)).await?)
}

/// `GET /api/v1/requests`. Blocking (expiry is a SQLite write): run off the worker.
fn list_requests_json(s: &S, c: &Caller, q: &HashMap<String, String>) -> Result<Value, ApiError> {
    // Apps holding `activity.read` (the Dashboard's "Needs you") may see what is waiting, as summaries
    // only: no inputs or details, and deciding stays with the person (shell).
    if !c.is_user() {
        let app_id = c.app_id.clone().ok_or_else(|| forbidden("Listing requests needs activity.read."))?;
        let app = apps::find_app(s, &app_id)?.ok_or_else(|| forbidden("App not installed."))?;
        dispatch::grant_constraints(s, &app, "activity.read")?;
        dispatch::announce_decided(s, s.store.requests_expire(now_ms())?);
        let limit = q.get("limit").and_then(|l| l.parse().ok()).unwrap_or(50).min(200);
        let pending = s.store.request_list(Some(RequestStatus::Pending), limit)?;
        let rows: Vec<Value> = to_value(&pending)
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .map(|r| {
                json!({
                    "id": r["id"], "kind": r["kind"], "summary": r["summary"], "risk": r["risk"],
                    "status": r["status"], "createdAt": r["createdAt"], "expiresAt": r["expiresAt"],
                    "actor": { "kind": r["actor"]["kind"] }, "action": r["action"],
                })
            })
            .collect();
        return Ok(Value::Array(rows));
    }
    c.need_sc()?;
    let status = match q.get("status").map(String::as_str) {
        None | Some("") | Some("all") => None,
        Some(v) => Some(
            serde_json::from_value::<RequestStatus>(json!(v)).map_err(|_| err(ErrorCode::InvalidInput, "Unknown status."))?,
        ),
    };
    let limit = q.get("limit").and_then(|l| l.parse().ok()).unwrap_or(200);
    requests_json(s, status, limit)
}

/// The shell's `GET /api/v1/requests` document: lapsed requests are expired first so none shows as waiting.
fn requests_json(s: &S, status: Option<RequestStatus>, limit: usize) -> Result<Value, ApiError> {
    dispatch::announce_decided(s, s.store.requests_expire(now_ms())?);
    Ok(to_value(&s.store.request_list(status, limit)?))
}

async fn get_request(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let r = dispatch::get_request(&s, &id)?;
    if !may_see_request(&c, &r) {
        return Err(err(ErrorCode::NotFound, "No such request."));
    }
    ok(to_value(&r))
}

async fn wait_request(State(s): State<S>, c: Caller, Path(id): Path<String>, Query(q): Q) -> ApiResult<Json<Value>> {
    let r = dispatch::get_request(&s, &id)?;
    if !may_see_request(&c, &r) {
        return Err(err(ErrorCode::NotFound, "No such request."));
    }
    let timeout = q.get("timeoutMs").and_then(|t| t.parse().ok()).unwrap_or(30_000u64);
    ok(to_value(&dispatch::wait_request(&s, &id, timeout).await?))
}

#[derive(Deserialize)]
struct DecideBody {
    decision: Decision,
    limits: Option<Value>,
    note: Option<String>,
    answer: Option<Value>,
    /// Where the person decided, when not in the main window: `menubar` or `island`.
    via: Option<String>,
    /// How many Stain swaps the surface showed on this request (`detail.stainSwaps`); an allow of a swapped request needs it.
    #[serde(rename = "seenSwaps")]
    seen_swaps: Option<u64>,
}

async fn decide_request(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<DecideBody>) -> ApiResult<Json<Value>> {
    // The person decides: the shell, or the command line with no agent named. An agent identity is refused before the
    // request is read, so it learns nothing about a request it may not see.
    let via = c.need_decider(b.via.as_deref())?;
    if c.relay_session.is_some() && dispatch::get_request(&s, &id)?.kind == RequestKind::AgentConnect {
        return Err(err(ErrorCode::Forbidden, "Authorize persistent agent access from the local Mini shell."));
    }
    confirm_login_yes(&s, &id, b.decision, via, c.relay_session.as_deref()).await?;
    ok(to_value(&dispatch::decide_from_seen(&s, &id, b.decision, b.limits, b.note, b.answer, "user", via, b.seen_swaps)?))
}

/// Touch ID before a yes that lets a saved login or a sign-in code out, when the person turned it on
/// (`biometric::guards_yes`). Every route that takes the person's decision on this computer calls it, so none is a way
/// round it. A shell opened on another device through the relay (`relay_session`) has no sensor of this computer in reach;
/// it signed in on its own and keeps the card alone.
pub(crate) async fn confirm_login_yes(s: &S, id: &str, decision: Decision, via: Option<&str>, relay_session: Option<&str>) -> ApiResult<()> {
    if relay_session.is_some() || decision == Decision::Deny {
        return Ok(());
    }
    let (st, id, via) = (s.clone(), id.to_string(), via.map(String::from));
    blocking(move || crate::biometric::confirm_yes(&st.store, &dispatch::get_request(&st, &id)?, decision, via.as_deref())).await
}

/// `POST /api/v1/requests/{id}/stain-swap {from, to}` (Labs Stain, "Send to my address instead" on Mini's own card): the
/// person puts one of their own signed-in addresses in place of an address the host marked on a waiting stained request
/// (`trust::person_swap`). The shell's alone, as deciding is: never an app, an agent run or a guest.
async fn stain_swap_request(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || Ok(crate::trust::person_swap(&s, &id, &b)?)).await?)
}

/// `POST /api/v1/requests/{id}/stain-unswap {}` (Labs Stain, "Undo swap" on Mini's own card): every swap on the waiting
/// request is undone in one step (`trust::person_unswap`). The shell's alone.
async fn stain_unswap_request(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(off_worker(move || Ok(crate::trust::person_unswap(&s, &id)?)).await?)
}

// ---------------------------------------------------------------- activity

async fn activity(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    ok(off_worker(move || activity_json(&s, &c, &q)).await?)
}

/// `GET /api/v1/activity`. Blocking (SQLite, possibly a full-text search): run off the worker.
fn activity_json(s: &S, c: &Caller, q: &HashMap<String, String>) -> Result<Value, ApiError> {
    if let Actor::External { .. } = &c.actor {
        // External agents read their own rows only (CR R4): the actor filter is forced, whatever the query says.
        let limit: usize = q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(100).clamp(1, 1000);
        let base = mini_store::ActivityQuery {
            app_id: q.get("app").cloned().filter(|v| !v.is_empty()),
            q: q.get("q").cloned(),
            since: q.get("since").and_then(|v| v.parse().ok()),
            before: q.get("before").and_then(|v| v.parse().ok()),
            ..Default::default()
        };
        return Ok(to_value(&env::own_activity(s, &c.actor, base, limit)?));
    }
    if !c.is_user() {
        let app_id = c.app_id.clone().ok_or_else(|| forbidden("Reading activity needs activity.read."))?;
        let app = apps::find_app(s, &app_id)?.ok_or_else(|| forbidden("App not installed."))?;
        dispatch::grant_constraints(s, &app, "activity.read")?;
    }
    let before = q.get("before").and_then(|v| v.parse().ok());
    let before_id = q.get("beforeId").filter(|v| !v.is_empty()).map(String::as_str);
    let before_row = before.zip(before_id);
    let query = mini_store::ActivityQuery {
        actor_kind: q.get("actor").cloned().filter(|v| !v.is_empty()),
        result: q.get("result").cloned().filter(|v| !v.is_empty()),
        kind: q.get("kind").cloned().filter(|v| !v.is_empty()),
        app_id: q.get("app").cloned().filter(|v| !v.is_empty()),
        q: q.get("q").cloned(),
        since: q.get("since").and_then(|v| v.parse().ok()),
        before: if before_row.is_some() { None } else { before },
        limit: q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(100),
    };
    Ok(to_value(&s.store.activity_query_page(&query, before_row)?))
}

use mini_contract::civil_from_days as civil;

async fn activity_stats(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let weeks: i64 = q.get("weeks").and_then(|w| w.parse().ok()).unwrap_or(20).clamp(1, 104);
    let clock = match q.get("tz") {
        Some(tz) => Some(mini_store::LocalClock::parse(tz).ok_or_else(|| MiniError::invalid("tz must be minutes east of UTC, then each change of the clock as <unix ms>:<minutes>."))?),
        None => None,
    };
    let windows = q.get("windows").map(|w| activity_windows(w)).transpose()?;
    let by_hour = q.get("by").is_some_and(|b| b == "hour");
    // Two SQLite aggregates over the activity table and a fold of up to 728 days: off the worker.
    ok(off_worker(move || {
        let mut out = activity_stats_blocking(&s, weeks, now_ms(), clock.as_ref())?;
        if let Some(windows) = windows {
            out["windows"] = activity_windows_json(&s, &windows, by_hour.then(|| clock.unwrap_or_default()).as_ref())?;
            out["oldest"] = json!(s.store.activity_oldest()?);
        }
        Ok(out)
    })
    .await?)
}

/// The most stretches one ask names, and the longest: a page compares two, and Mini keeps 90 days.
const ACTIVITY_WINDOWS_MAX: usize = 4;
const ACTIVITY_WINDOW_DAYS: i64 = 100;

/// `windows=<since>:<until>[,<since>:<until>…]`, unix ms, `until` left out of the stretch.
fn activity_windows(text: &str) -> Result<Vec<(i64, i64)>, MiniError> {
    let wrong = || MiniError::invalid(format!("windows must be up to {ACTIVITY_WINDOWS_MAX} of <since>:<until> in unix ms, each at most {ACTIVITY_WINDOW_DAYS} days long."));
    let read = |one: &str| {
        let (since, until) = one.split_once(':')?;
        let (since, until): (i64, i64) = (since.parse().ok()?, until.parse().ok()?);
        (since >= 0 && until > since && until - since <= ACTIVITY_WINDOW_DAYS * 86_400_000).then_some((since, until))
    };
    let all: Vec<(i64, i64)> = text.split(',').map(read).collect::<Option<_>>().ok_or_else(wrong)?;
    if all.len() > ACTIVITY_WINDOWS_MAX { Err(wrong()) } else { Ok(all) }
}

/// Who did what in each stretch, counted: never a summary, an action's name or anything else an event says.
fn activity_windows_json(s: &S, windows: &[(i64, i64)], by_hour: Option<&mini_store::LocalClock>) -> Result<Value, ApiError> {
    let mut out = Vec::with_capacity(windows.len());
    for &(since, until) in windows {
        let rows: Vec<Value> = s
            .store
            .activity_tallies(since, until, by_hour)?
            .into_iter()
            .map(|t| {
                let mut row = json!({
                    "actor": t.actor_kind, "count": t.count, "lookUps": t.look_ups, "changes": t.changes, "denied": t.denied,
                    "failed": t.failed, "decided": t.decided, "refused": t.refused, "first": t.first, "last": t.last,
                });
                if let Some(app) = t.app_id {
                    row["appId"] = json!(app);
                }
                if let Some(hour) = t.hour {
                    row["hour"] = json!(hour);
                }
                row
            })
            .collect();
        out.push(json!({ "since": since, "until": until, "rows": rows }));
    }
    Ok(Value::Array(out))
}

/// `GET /activity/stats`: the last `weeks` weeks up to the day of `now` (ms), per day and in total. The days are the person's own
/// with a `clock`, and UTC days without. Blocking: run off the worker.
fn activity_stats_blocking(s: &S, weeks: i64, now: i64, clock: Option<&mini_store::LocalClock>) -> Result<Value, ApiError> {
    let day_ms = 86_400_000i64;
    let today = clock.map_or(now.div_euclid(day_ms), |c| c.day(now));
    let first = today - weeks * 7 + 1;
    let start = |d: i64| clock.map_or(d * day_ms, |c| c.day_start(d));
    let since = start(first);
    let rows = match clock {
        Some(c) => s.store.activity_local_day_counts(since, c)?.into_iter().map(|(d, kind, n)| (d * day_ms, kind, n)).collect(),
        None => s.store.activity_day_counts(since)?,
    };
    // Each day's rows in row order, in one pass (each day used to filter every row).
    let mut by_day: Vec<Vec<(&String, i64)>> = vec![Vec::new(); (today - first + 1) as usize];
    for (day, kind, n) in &rows {
        let d = day / day_ms;
        if (first..=today).contains(&d) {
            by_day[(d - first) as usize].push((kind, *n));
        }
    }
    let mut days: Vec<Value> = Vec::with_capacity(by_day.len());
    let mut totals: serde_json::Map<String, Value> = serde_json::Map::new();
    let mut all = 0i64;
    for (d, rows) in (first..=today).zip(&by_day) {
        let (y, m, dd) = civil(d);
        let mut by = serde_json::Map::new();
        let mut count = 0;
        for &(kind, n) in rows {
            by.insert(kind.clone(), json!(n));
            count += n;
            let t = totals.get(kind).and_then(|v| v.as_i64()).unwrap_or(0);
            totals.insert(kind.clone(), json!(t + n));
        }
        all += count;
        days.push(json!({ "day": start(d), "date": format!("{y:04}-{m:02}-{dd:02}"), "count": count, "byActor": by }));
    }
    let (actions, allowed, denied, runs) = s.store.activity_totals(since)?;
    let mut out = json!({
        "weeks": weeks,
        "days": days,
        "totals": { "actions": actions, "allowed": allowed, "denied": denied, "runs": runs, "all": all },
        "byActor": totals,
    });
    if clock.is_some() {
        out["local"] = json!(true);
    }
    Ok(out)
}

// ---------------------------------------------------------------- capabilities

/// `host.webview` ops that create a page in, or act on a page bound to, one view (plus `adopt`, which binds one). Their
/// caller identity (`viewInstance`) is the view instance the app token was minted for (`Caller::instance`); both
/// engines refuse an op whose view is not the one the page is bound to, so an op missing here would go unchecked.
const WEBVIEW_INSTANCE_OPS: &[&str] =
    &["create", "adopt", "closeAll", "setBounds", "show", "hide", "close", "setMuted", "navigate", "back", "forward", "reload", "stop", "input", "edit"];

/// The view-scoped ops that act on the page's content (typing, clicking, editing). An agent's call to one is Mini's
/// explicit trusted automation path: it names no view (any view it carries is dropped) and acts on whichever view shows
/// the page. Every other caller is bound to its token's view like any other view-scoped op.
const WEBVIEW_ACTING_OPS: &[&str] = &["input", "edit"];

/// The view instance a request's headers name: `instance`, or `X-Mini-Instance` (what the SDK's `HostClient` sends). A
/// header that is present but malformed is refused rather than ignored, and two headers that disagree are refused.
fn instance_header(headers: &HeaderMap) -> ApiResult<Option<String>> {
    let mut named: Option<String> = None;
    for raw in headers.get_all("instance").iter().chain(headers.get_all("x-mini-instance").iter()) {
        let v = raw
            .to_str()
            .ok()
            .filter(|v| crate::auth::valid_instance(v))
            .ok_or_else(|| err(ErrorCode::InvalidInput, "The instance header must be 1 to 128 printable characters."))?;
        match &named {
            Some(seen) if seen != v => return Err(err(ErrorCode::InvalidInput, "The request names two different view instances.")),
            Some(_) => {}
            None => named = Some(v.to_owned()),
        }
    }
    Ok(named)
}

/// The view a `host.webview` call acts for. Only the token's own claim counts: the instance header is a hint the SDK
/// sends, accepted when it agrees with the claim and refused when it does not, and the body never names the view. A
/// view-scoped op needs a token minted for a view (`POST /apps/{id}/token {instance}`); an unbound app token cannot
/// stand in for one, whatever header or body it carries.
fn webview_caller_view(c: &Caller, headers: &HeaderMap, scoped: bool) -> ApiResult<Option<String>> {
    let header = instance_header(headers)?;
    match (&c.instance, header) {
        (Some(claim), Some(h)) if h != *claim => Err(forbidden("The instance header does not match the view this token was issued for.")),
        (Some(claim), _) => Ok(Some(claim.clone())),
        (None, _) if scoped => Err(forbidden("This call acts for a view: use the token issued for that view.")),
        (None, _) => Ok(None),
    }
}

/// Puts the authenticated view into a `host.webview` call's arguments, replacing whatever identity the body carried.
fn bind_webview_view(c: &Caller, headers: &HeaderMap, op: &str, app_id: &str, args: &mut Value) -> ApiResult<()> {
    if WEBVIEW_ACTING_OPS.contains(&op) && c.actor.is_agentic() {
        if let Some(obj) = args.as_object_mut() {
            obj.remove("viewInstance");
            obj.remove("instance");
        }
        return Ok(());
    }
    let scoped = WEBVIEW_INSTANCE_OPS.contains(&op);
    let view = webview_caller_view(c, headers, scoped)?;
    let Some(obj) = args.as_object_mut() else {
        return if scoped { Err(err(ErrorCode::InvalidInput, "Arguments must be an object.")) } else { Ok(()) };
    };
    // A body field never names the caller's view (a stale or forged one must not stand in for the token's claim).
    obj.remove("viewInstance");
    if scoped {
        obj.remove("instance");
    }
    let Some(view) = view else { return Ok(()) };
    obj.insert("viewInstance".into(), json!(view));
    if op == "adopt" {
        obj.insert("instance".into(), json!(view));
        obj.insert("appId".into(), json!(app_id));
    }
    Ok(())
}

fn view_authority(c: &Caller) -> Result<Option<&caps::ViewAuthority>, ApiError> {
    if c.instance.is_none() {
        return Ok(None);
    }
    c.view_authority.as_ref().map(Some).ok_or_else(|| forbidden("This view's token has no installation binding. Reopen the view to continue."))
}

/// The host's stop flag (`serve()` layers it on the router), so a response that would stream until its client leaves
/// ends with the host instead of holding the shutdown drain.
#[derive(Clone)]
pub(crate) struct StopSignal(pub(crate) tokio::sync::watch::Receiver<bool>);

impl StopSignal {
    /// Resolves once the host stops (or is gone).
    async fn stopped(mut self) {
        let _ = self.0.wait_for(|stop| *stop).await;
    }
}

async fn cap_call(
    State(s): State<S>,
    c: Caller,
    Path((capability, op)): Path<(String, String)>,
    stop: Option<axum::Extension<StopSignal>>,
    headers: HeaderMap,
    JsonBody(mut args): JsonBody<Value>,
) -> ApiResult<Response> {
    let app_id = c.app_id.clone().ok_or_else(|| forbidden("Capabilities are called with an app token."))?;
    if capability == "host.webview" {
        bind_webview_view(&c, &headers, &op, &app_id, &mut args)?;
    }
    // `schedule` is the host's own: served here until the contract lists it (then caps::call routes it).
    if capability == crate::schedule::CAPABILITY && !mini_contract::CAPABILITIES.contains(&crate::schedule::CAPABILITY) {
        return Ok(Json(crate::schedule::app_call(&s, &c.actor, &op, &args)?).into_response());
    }
    crate::surfaces::check_call(&s, &c, &capability, &op, &args)?; // a surface token gets only what its surface lists (AK7)
    let authority = view_authority(&c)?;
    let out = caps::call_in(&s, c.actor.clone(), app_id, None, &capability, &op, args, c.relay_session.as_deref(), authority).await?;
    Ok(match out {
        CapOutput::Json(v) => Json(v).into_response(),
        CapOutput::Stream(stream) => {
            let stopped = async move {
                match stop {
                    Some(axum::Extension(stop)) => stop.stopped().await,
                    None => std::future::pending().await,
                }
            };
            let body = stream.take_until(stopped).map(|v| {
                Ok::<_, std::convert::Infallible>(Bytes::from(format!("data: {}\n\n", v)))
            });
            Response::builder()
                .header("content-type", "text/event-stream")
                .header("cache-control", "no-cache")
                .header("x-accel-buffering", "no")
                .body(Body::from_stream(body))
                .unwrap()
        }
    })
}

// ---------------------------------------------------------------- core settings

async fn get_core_settings(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    ok(off_worker(move || core_settings_json(&s)).await?)
}

/// Settings the general settings API neither lists nor writes: each has its own API. `relay.`: the relay's pairing and
/// devices. `channels.`: who is connected to a chat channel, their chat ids, and the bot token's keystore reference.
const PRIVATE_SETTING_PREFIXES: [&str; 2] = ["relay.", "channels."];

/// The `GET /api/v1/settings` document: stored core settings with defaults and organisation locks applied.
fn core_settings_json(s: &S) -> Result<Value, ApiError> {
    let mut all = (*s.cached_settings()?).clone();
    all.retain(|key, _| !PRIVATE_SETTING_PREFIXES.iter().any(|prefix| key.starts_with(prefix)));
    all.entry("agent.mode").or_insert(json!("ask"));
    all.entry(crate::REOPEN_SETTING).or_insert(json!(true));
    all.entry("theme").or_insert(json!("system"));
    // Where Mini opens (D4): the person's choice, a fresh profile lands on the Dashboard when it is installed
    // (CR DB4), and an organization can enforce `dashboard.startPage` inside its workspaces.
    let (start, start_locked) = start_page(s, all.get("general.startPage").and_then(|v| v.as_str()));
    all.insert("general.startPage".into(), json!(start));
    all.insert("general.startPageLocked".into(), json!(start_locked));
    all.entry("onboarding").or_insert(json!({ "done": false }));
    all.entry(crate::engines::SETTING).or_insert(json!(crate::engines::SYSTEM));
    // Developer mode (D21): what the person chose, forced off while the organisation locks it (`devices.allowDeveloperMode`).
    let locked = !crate::engines::devmode::allowed(s);
    all.insert(crate::engines::devmode::SETTING.into(), json!(crate::engines::devmode::setting_on(s) && !locked));
    all.insert("developer.modeLocked".into(), json!(locked));
    // Background Mini (AK20): what the person chose, forced off while the organization locks it (`background.allow`). The
    // desktop's facts (tray, login item status) are in `GET /api/v1/background`.
    let bg = crate::background::prefs(s);
    all.insert(crate::background::KEEP_SETTING.into(), json!(bg.keep_running));
    all.insert(crate::background::LOGIN_SETTING.into(), json!(bg.start_at_login));
    all.insert("background.locked".into(), json!(!bg.allowed));
    all.insert(crate::background::ISLAND_SETTING.into(), json!(bg.island));
    // Mini's own widget suggestions from local usage counters (AK10): on unless the person switched them off.
    all.insert(crate::usage::SETTING.into(), json!(crate::usage::enabled(s)));
    Ok(Value::Object(all))
}

const DASHBOARD_APP: &str = "dev.mini.dashboard";

/// The effective `general.startPage` and whether the organization fixed it: `saved` is what the person stored
/// (`None` on a fresh profile). `dashboard.startPage` = `dashboard` opens the Dashboard, `newtab` keeps it off the
/// start (the shell treats `home` as "open nothing extra"); `person`, absent, or no org leaves the choice alone.
pub fn start_page(s: &S, saved: Option<&str>) -> (String, bool) {
    let dash = format!("app:{DASHBOARD_APP}");
    let dash_on = apps::find_app_arc(s, DASHBOARD_APP).ok().flatten().is_some_and(|a| a.enabled);
    let mine = match saved {
        Some(v) => v.to_string(),
        None if dash_on => dash.clone(),
        None => "home".to_string(),
    };
    let org = s.current_context().ok().map(|c| crate::policy::effective_arc(s, &c));
    match org.as_ref().and_then(|e| e.area("dashboard")).and_then(|d| d.get("startPage")).and_then(|v| v.as_str()) {
        Some("dashboard") if dash_on => (dash, true),
        Some("newtab") => (if mine == dash { "home".to_string() } else { mine }, true),
        _ => (mine, false),
    }
}

async fn put_core_settings(State(s): State<S>, c: Caller, engines: Option<axum::Extension<std::sync::Arc<crate::engines::Engines>>>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let s2 = s.clone();
    let (sync_dev, result) = off_worker(move || {
        let obj = b.as_object().ok_or_else(|| err(ErrorCode::InvalidInput, "Settings must be an object."))?;
        if obj.keys().any(|key| key.starts_with("relay.")) {
            return Err(err(ErrorCode::Forbidden, "Use the local Mini Relay management API for relay settings."));
        }
        // A channel's state names who is connected: written here it would be a pairing nobody approved.
        if obj.keys().any(|key| key.starts_with("channels.")) {
            return Err(err(ErrorCode::Forbidden, "Use the Channels page in Settings for chat channel settings."));
        }
        if obj.contains_key(crate::app_limits::SETTING) {
            return Err(err(ErrorCode::Forbidden, "Use PUT /api/v1/agent/apps/{id} to choose what agents may do with an app."));
        }
        // Nobody changes the launcher between its check here and its write below.
        let launcher = obj.contains_key(crate::launcher::SETTING).then(crate::launcher::writing);
        for (k, v) in obj {
            if k.is_empty() || k.len() > 100 || !k.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
                return Err(err(ErrorCode::InvalidInput, format!("Invalid setting key {k}.")));
            }
            if k == crate::biometric::SETTING {
                return Err(err(ErrorCode::Forbidden, "Use PUT /api/v1/data-protection/touch-id to change this setting."));
            }
            if k == crate::REOPEN_SETTING && !v.is_boolean() && !v.is_null() {
                return Err(err(ErrorCode::InvalidInput, "Reopen windows and tabs must be a boolean."));
            }
            if k == "agent.mode" && !matches!(v.as_str(), Some("ask" | "full" | "read")) {
                return Err(err(ErrorCode::InvalidInput, "agent.mode must be ask, full or read."));
            }
            if k == "general.startPage" && !v.is_null() {
                let (effective, locked) = start_page(&s2, s2.setting_cached("general.startPage")?.as_ref().and_then(|x| x.as_str()));
                if locked && v.as_str() != Some(effective.as_str()) {
                    return Err(ApiError(MiniError::new(ErrorCode::DeniedByRule, "Your organisation decides where Mini opens in its workspaces.").with_detail(json!({ "policy": "dashboard.startPage" }))));
                }
            }
            // Top-bar alerts (AK18): Do Not Disturb and the per-app choices.
            if k == crate::proactive::SETTING_DND || k == crate::proactive::SETTING_DND_UNTIL || k == crate::proactive::SETTING_ALERTS {
                crate::proactive::validate_setting(k, v)?;
            }
            if k == "theme" && !v.is_null() && !matches!(v.as_str(), Some("system" | "light" | "dark")) {
                return Err(err(ErrorCode::InvalidInput, "theme must be system, light or dark."));
            }
            if k == crate::engines::SETTING && !v.is_null() {
                crate::engines::validate_setting(&s2, v)?;
            }
            // Background Mini: turning one on is refused while the organization locks it or this computer shows no icon. An unchanged `true` is not a new request.
            if (k == crate::background::KEEP_SETTING || k == crate::background::LOGIN_SETTING) && !(v.as_bool() == Some(true) && crate::background::stored(&s2, k)) {
                crate::background::validate_setting(&s2, k, v)?;
            }
            if k == crate::background::ISLAND_SETTING {
                crate::background::validate_island(v)?;
            }
            // The palette's quicklinks (PARITY § 5.12, P5): web or mail links only, a bounded list, flat or nested under `palette`.
            if k == crate::quicklinks::SETTING {
                crate::quicklinks::validate(v)?;
            }
            if k == "palette" {
                crate::quicklinks::validate_parent(v)?;
            }
            // What the person changed about the launcher (CONTRACT § 3.17), checked against what is stored.
            if k == crate::launcher::SETTING {
                crate::launcher::validate(v, s2.setting_cached(k)?.as_ref())?;
            }
            // Settings pages save the whole object they read, so an unchanged `true` is not a new request to turn it on.
            if k == crate::engines::devmode::SETTING && !(v.as_bool() == Some(true) && crate::engines::devmode::setting_on(&s2)) {
                crate::engines::devmode::validate_setting(&s2, v)?;
            }
        }
        let engine_before = crate::engines::current(&s2);
        let dev_before = crate::engines::devmode::setting_on(&s2);
        let mut batch: Vec<(&str, Option<&Value>)> = Vec::with_capacity(obj.len());
        for (k, v) in obj {
            // `developer.modeLocked` is read-only (it follows the organization's policy); an echo of it is not stored.
            if k == "developer.modeLocked" || k == "general.startPageLocked" || k == "background.locked" {
                continue;
            }
            // While the organization fixes the start page, an echo of the enforced value is not stored as the person's own.
            if k == "general.startPage" && start_page(&s2, s2.setting_cached("general.startPage")?.as_ref().and_then(|x| x.as_str())).1 {
                continue;
            }
            batch.push((k.as_str(), (!v.is_null()).then_some(v)));
        }
        s2.store.settings_apply_many(&batch)?;
        drop(launcher);
        let engine_after = crate::engines::current(&s2);
        if engine_before != engine_after {
            s2.emit(Event::new("engine.changed", json!({"from":engine_before,"to":engine_after})));
        }
        // Switching usage suggestions off deletes the counters (AK10).
        crate::usage::on_settings_saved(&s2, obj);
        // Turning developer mode on or off is a security-relevant choice: it is written to Activity.
        let dev_after = crate::engines::devmode::setting_on(&s2);
        if dev_after != dev_before {
            let ctx = s2.current_context().ok();
            s2.log(
                &Actor::User,
                None,
                "settings.developerMode",
                None,
                if dev_after { "Turned developer mode on (Inspect Element is available)" } else { "Turned developer mode off" },
                "ok",
                json!({ "enabled": dev_after }),
                None,
                ctx.as_ref(),
            );
        }
        s2.emit(Event::new("settings.changed", json!({ "keys": obj.keys().collect::<Vec<_>>() })));
        let sync_dev = obj.contains_key(crate::engines::devmode::SETTING);
        let json = core_settings_json(&s2)?;
        Ok((sync_dev, json))
    })
    .await?;
    if sync_dev {
        if let Some(axum::Extension(engines)) = engines {
            engines.sync_developer_mode(&s).await;
        }
    }
    ok(result)
}

// ---------------------------------------------------------------- models

const MODEL_NS: &str = "core:models";

fn providers(s: &S) -> Result<Vec<Value>, ApiError> {
    Ok(s.store.kv_get(MODEL_NS, "providers")?.and_then(|v| v.as_array().cloned()).unwrap_or_default())
}

fn provider_public(p: &Value) -> Value {
    let mut v = p.clone();
    v["hasKey"] = json!(p.get("apiKeyItem").map(|k| !k.is_null()).unwrap_or(false));
    v
}

/// The largest context window a provider may state, in tokens: far above any model's, low enough to catch a typo.
const MAX_CONTEXT_WINDOW: u64 = 100_000_000;

/// Checks a provider's `contextWindow` (tokens for every model it does not name): a positive whole number, or null for none.
fn provider_window(v: &Value) -> Result<Value, ApiError> {
    if v.is_null() {
        return Ok(Value::Null);
    }
    v.as_u64()
        .filter(|n| (1..=MAX_CONTEXT_WINDOW).contains(n))
        .map(|n| json!(n))
        .ok_or_else(|| err(ErrorCode::InvalidInput, "contextWindow must be a whole number of tokens, from 1 to 100000000"))
}

/// Checks a provider's `contextWindows` (`{"<model>": tokens}`) and drops null entries. Null when nothing is stated.
fn provider_windows(v: &Value) -> Result<Value, ApiError> {
    if v.is_null() {
        return Ok(Value::Null);
    }
    let o = v.as_object().ok_or_else(|| err(ErrorCode::InvalidInput, "contextWindows must be an object of model names"))?;
    if o.len() > 500 {
        return Err(err(ErrorCode::InvalidInput, "contextWindows names at most 500 models"));
    }
    let mut out = serde_json::Map::new();
    for (model, n) in o {
        if model.trim().is_empty() || model.len() > 200 || model.chars().any(char::is_control) {
            return Err(err(ErrorCode::InvalidInput, "contextWindows model names are 1 to 200 characters"));
        }
        let n = provider_window(n)?;
        if !n.is_null() {
            out.insert(model.clone(), n);
        }
    }
    Ok(if out.is_empty() { Value::Null } else { Value::Object(out) })
}

/// Checks a provider's declared speech models (`{transcribe?, speak?, voice?}`) and drops blank
/// fields. Null when nothing is declared. Only OpenAI-style providers have speech endpoints.
fn provider_speech(kind: &str, v: &Value) -> Result<Value, ApiError> {
    if v.is_null() {
        return Ok(Value::Null);
    }
    let o = v.as_object().ok_or_else(|| err(ErrorCode::InvalidInput, "speech must be an object"))?;
    let mut out = serde_json::Map::new();
    for (k, val) in o {
        if !matches!(k.as_str(), "transcribe" | "speak" | "voice") {
            return Err(err(ErrorCode::InvalidInput, "speech takes transcribe, speak and voice"));
        }
        let name = match val {
            Value::Null => continue,
            Value::String(x) => x.trim(),
            _ => return Err(err(ErrorCode::InvalidInput, "speech model names must be text")),
        };
        if name.len() > 100 || name.chars().any(char::is_control) {
            return Err(err(ErrorCode::InvalidInput, "speech model names are at most 100 characters"));
        }
        if !name.is_empty() {
            out.insert(k.clone(), json!(name));
        }
    }
    if out.is_empty() {
        return Ok(Value::Null);
    }
    if !matches!(kind, "openai" | "openai_compatible") {
        return Err(err(ErrorCode::InvalidInput, "only openai and openai_compatible providers have speech models"));
    }
    Ok(Value::Object(out))
}

async fn discover_providers(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    // Agent detection stats files and may ask the keychain, so it runs off the async workers,
    // alongside the local runtime probes.
    let (runtimes, agents) = tokio::join!(
        crate::model_discovery::discover(s.model_discovery_targets.clone()),
        tokio::task::spawn_blocking(crate::agent_detect::detect_cached),
    );
    let agents = agents.unwrap_or_else(|e| { tracing::warn!("agent detection failed: {e}"); Vec::new() });
    ok(json!({ "runtimes": runtimes, "agents": agents }))
}

async fn fetch_provider_catalog(State(_): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let models = tokio::task::spawn_blocking(move || {
        let kind = b["kind"].as_str().unwrap_or_default();
        crate::model_discovery::fetch_models(kind, b["baseUrl"].as_str(), b["apiKey"].as_str())
    }).await.map_err(|_| err(ErrorCode::Internal, "Model discovery failed."))?
      .map_err(|message| err(ErrorCode::InvalidInput, message))?;
    ok(json!(models))
}

async fn auto_connect_provider(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    // Registers a reachable local runtime only. A key in the environment is never copied into the vault:
    // it is used by reference (`agent_autoreg::env_providers`).
    if !b["envVar"].is_null() {
        return Err(err(ErrorCode::InvalidInput, "An environment key is used where it is set and is never copied. Only local runtimes can be connected here."));
    }
    let kind = b["kind"]
        .as_str()
        .ok_or_else(|| err(ErrorCode::InvalidInput, "kind is required"))?;
    let target = s
        .model_discovery_targets
        .iter()
        .find(|&t| t.kind == kind)
        .cloned()
        .ok_or_else(|| err(ErrorCode::InvalidInput, "Unknown local runtime"))?;
    let runtime = crate::model_discovery::discover(vec![target])
        .await
        .remove(0);
    if !runtime.reachable {
        return Err(err(
            ErrorCode::InvalidInput,
            "Local runtime is not reachable",
        ));
    }
    let entry = json!({"kind": if kind == "ollama" { "ollama" } else { "openai_compatible" }, "name": runtime.label, "baseUrl": runtime.base_url, "models": runtime.models});
    upsert_provider(State(s), c, JsonBody(entry)).await
}

async fn local_portal_status(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?; ok(to_value(&s.local_portal.status().await))
}
async fn local_portal_start(State(s): State<S>, c: Caller, JsonBody(options): JsonBody<crate::local_portal::StartOptions>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let status = s.local_portal.start(options).await.map_err(|e| err(ErrorCode::InvalidInput, e))?;
    ok(to_value(&status))
}
async fn local_portal_stop(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?; ok(to_value(&s.local_portal.stop().await))
}

async fn list_providers(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(Value::Array(providers(&s)?.iter().map(provider_public).collect()))
}

async fn get_provider(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let p = providers(&s)?.into_iter().find(|p| p["id"] == id).ok_or_else(|| err(ErrorCode::NotFound, "No such provider."))?;
    ok(provider_public(&p))
}

async fn upsert_provider(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let kind = b["kind"].as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "kind is required"))?;
    if !matches!(kind, "anthropic" | "openai" | "ollama" | "openai_compatible") {
        return Err(err(ErrorCode::InvalidInput, "kind must be anthropic, openai, ollama or openai_compatible"));
    }
    if let Some(u) = b["baseUrl"].as_str() {
        if !(u.starts_with("http://") || u.starts_with("https://")) {
            return Err(err(ErrorCode::InvalidInput, "baseUrl must be an http(s) URL"));
        }
    }
    if kind == "openai_compatible" && b["baseUrl"].as_str().is_none() {
        return Err(err(ErrorCode::InvalidInput, "baseUrl is required for openai_compatible"));
    }
    let models: Vec<String> = match &b["models"] {
        Value::Null => vec![],
        Value::Array(a) => a.iter().filter_map(|m| m.as_str().map(String::from)).collect(),
        _ => return Err(err(ErrorCode::InvalidInput, "models must be an array of names")),
    };
    let id = b["id"].as_str().map(String::from).unwrap_or_else(|| new_id("prov"));
    if id.is_empty() || id.len() > 64 {
        return Err(err(ErrorCode::InvalidInput, "id is not valid"));
    }
    // The speech models installed on this computer answer to this id (mini-caps speech.rs).
    if id == mini_caps::speech::LOCAL_PROVIDER {
        return Err(err(ErrorCode::InvalidInput, "this id is used for speech on this device; pick another"));
    }
    let mut list = providers(&s)?;
    let existing = list.iter().position(|p| p["id"] == id);
    // The speech models a provider declares: sent means replace (null clears), left out means keep.
    let speech = match b.get("speech") {
        None => existing.and_then(|i| list[i].get("speech").cloned()).unwrap_or(Value::Null),
        Some(v) => provider_speech(kind, v)?,
    };
    // The context windows the person states (mini-caps model/context.rs), the same way: the catalog reports them
    // and Ollama is sent them as `num_ctx`, so a long prompt is not cut short at the server's default window.
    let window = match b.get("contextWindow") {
        None => existing.and_then(|i| list[i].get("contextWindow").cloned()).unwrap_or(Value::Null),
        Some(v) => provider_window(v)?,
    };
    let windows = match b.get("contextWindows") {
        None => existing.and_then(|i| list[i].get("contextWindows").cloned()).unwrap_or(Value::Null),
        Some(v) => provider_windows(v)?,
    };
    let mut key_item = existing.and_then(|i| list[i].get("apiKeyItem").cloned()).unwrap_or(Value::Null);
    if let Some(key) = b["apiKey"].as_str().filter(|k| !k.is_empty()) {
        let vault = s.vault()?.clone();
        if let Some(old) = key_item.as_str() {
            let _ = vault.delete(old);
        }
        let title = format!("{kind} API key ({id})");
        let item = vault.create(crate::backends::api_key_item(&title, kind, key))?;
        key_item = item["id"].clone();
    }
    // The first provider added becomes the default, unless it has no chat models (a speech-only server).
    let default = b["default"].as_bool().unwrap_or(list.is_empty() && !models.is_empty());
    if default {
        for p in list.iter_mut() {
            p["default"] = json!(false);
        }
    }
    let mut entry = json!({
        "id": id,
        "kind": kind,
        "baseUrl": b["baseUrl"],
        "apiKeyItem": key_item,
        "models": models,
        "default": default,
        "name": b["name"].as_str().unwrap_or(kind),
    });
    if !speech.is_null() {
        entry["speech"] = speech;
    }
    if !window.is_null() {
        entry["contextWindow"] = window;
    }
    if !windows.is_null() {
        entry["contextWindows"] = windows;
    }
    match existing {
        Some(i) => list[i] = entry.clone(),
        None => list.push(entry.clone()),
    }
    s.store.kv_set(MODEL_NS, "providers", &Value::Array(list))?;
    s.emit(Event::new("models.changed", json!({ "provider": id })));
    ok(provider_public(&entry))
}

async fn delete_provider(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let mut list = providers(&s)?;
    let i = list.iter().position(|p| p["id"] == id).ok_or_else(|| err(ErrorCode::NotFound, "No such provider."))?;
    let removed = list.remove(i);
    if let (Some(item), Some(v)) = (removed["apiKeyItem"].as_str(), s.vault.as_ref()) {
        let _ = v.delete(item);
    }
    s.store.kv_set(MODEL_NS, "providers", &Value::Array(list))?;
    s.emit(Event::new("models.changed", json!({ "provider": id, "deleted": true })));
    ok(json!({}))
}

pub(crate) const ACP_NS: &str = "core:acp";

pub(crate) fn acp_public(id: &str, row: &Value) -> Value {
    let can_sign_in = serde_json::from_value::<crate::acp_registration::Registration>(row.clone())
        .is_ok_and(|registration| acp_login(&registration).is_some());
    json!({
        "id": id, "name": row["name"], "allowTurns": row["allowTurns"] == true, "canSignIn": can_sign_in,
        "status": row["status"], "history": row.get("history").cloned().unwrap_or_else(|| json!([])),
        "checkError": row["checkError"], "detectedId": row["detectedId"],
    })
}

pub(crate) fn update_acp(
    s: &S, id: &str, mut update: impl FnMut(&mut Value),
) -> mini_contract::MiniResult<Value> {
    for _ in 0..8 {
        let current = s.store.kv_get(ACP_NS, id)?.ok_or_else(|| mini_contract::MiniError::not_found("No such agent registration."))?;
        let mut next = current.clone();
        update(&mut next);
        if s.store.kv_compare_exchange(ACP_NS, id, Some(&current), Some(&next))? {
            return Ok(next);
        }
    }
    Err(mini_contract::MiniError::new(ErrorCode::Conflict, "This account changed during the operation. Try again."))
}

pub(crate) fn append_acp_usage(row: &mut Value, sample: Value) {
    let mut history = row["history"].as_array().cloned().unwrap_or_default();
    history.push(sample);
    if history.len() > 30 {
        history.drain(..history.len() - 30);
    }
    row["history"] = json!(history);
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AcpTurnPreference { allow_turns: bool }

async fn set_acp_turns(
    State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(preference): JsonBody<AcpTurnPreference>,
) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let row = update_acp(&s, &id, |row| row["allowTurns"] = json!(preference.allow_turns))?;
    if !preference.allow_turns {
        // An agent kept for a conversation's next turn has no next turn to wait for.
        s.acp_sessions.end_account(&id);
    }
    s.emit(Event::new("models.changed", json!({"provider":id})));
    ok(acp_public(&id, &row))
}

async fn list_acp_registrations(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(blocking(move || acp_registrations_json(&s)).await?)
}

/// Every agent registration in key order, as [`acp_public`] shows it. One range query over `core:acp` (it was one
/// `kv_list` plus one `kv_get` per registration); `kv_get_prefix` unseals each row exactly as `kv_get` does.
fn acp_registrations_json(s: &S) -> mini_contract::MiniResult<Value> {
    let rows: Vec<Value> = s.store.kv_get_prefix(ACP_NS, "acp_")?.iter().map(|(id, row)| acp_public(id, row)).collect();
    Ok(Value::Array(rows))
}

async fn register_acp(
    State(s): State<S>, c: Caller, JsonBody(registration): JsonBody<crate::acp_registration::Registration>,
) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    save_acp_registration(&s, registration)
}

async fn list_acp_registry(c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(crate::acp_registry::list().await?)
}

async fn register_acp_from_registry(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    save_acp_registration(&s, crate::acp_registry::resolve(&id).await?)
}

fn save_acp_registration(s: &S, registration: crate::acp_registration::Registration) -> ApiResult<Json<Value>> {
    registration.validate().map_err(|message| err(ErrorCode::InvalidInput, message))?;
    let id = new_id("acp");
    let mut row = to_value(&registration);
    row["allowTurns"] = json!(false);
    s.store.kv_set(ACP_NS, &id, &row)?;
    ok(acp_public(&id, &row))
}

async fn remove_acp_registration(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let row = s.store.kv_get(ACP_NS, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "No such ACP registration."))?;
    // Remembered first: a rescan between the two steps must not bring it back.
    crate::agent_autoreg::remember_removal(&s, &row)?;
    if !s.store.kv_delete(ACP_NS, &id)? {
        return Err(err(ErrorCode::NotFound, "No such ACP registration."));
    }
    s.acp_sessions.end_account(&id);
    s.emit(Event::new("models.changed", json!({ "provider": id, "deleted": true })));
    ok(json!({}))
}

fn acp_login(registration: &crate::acp_registration::Registration) -> Option<crate::provider_login::LoginDescriptor<'_>> {
    let profile = registration.profile.as_ref().map(|(key, value)| (key.as_str(), value.as_str()));
    crate::provider_login::for_registration(&registration.command, &registration.args, profile)
}

async fn login_acp_registration(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    const TERMINAL: &str = "dev.mini.terminal";
    if s.pty.is_none() || !s.caps.contains_key("host.pty") || apps::find_app(&s, TERMINAL)?.is_none() {
        return Err(err(ErrorCode::UnsupportedRole, "Sign-in requires Mini Terminal on the runtime host."));
    }
    let row = s.store.kv_get(ACP_NS, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "No such agent registration."))?;
    let registration: crate::acp_registration::Registration = serde_json::from_value(row)
        .map_err(|_| err(ErrorCode::Internal, "Invalid stored agent registration."))?;
    registration.validate().map_err(|message| err(ErrorCode::InvalidInput, message))?;
    let login = acp_login(&registration)
        .ok_or_else(|| err(ErrorCode::InvalidInput, "This registration uses a custom command. Sign in with its runtime on the host."))?;
    let opts = mini_caps::pty::SpawnOptions {
        cwd: std::env::temp_dir(),
        shell: Some(crate::acp_registration::resolve_executable(login.command).to_string_lossy().into_owned()),
        args: Some(login.args.iter().map(|arg| (*arg).to_owned()).chain(registration.profile_args()).collect()),
        cols: 100, rows: 30,
        env: registration.profile_environment(),
        owner: Some(TERMINAL.into()),
    };
    let session = mini_caps::pty::PtyManager::global().spawn(opts, env::host_env(&s))?;
    ok(json!({"sessionId":session["id"],"instruction":login.instruction}))
}

/// `?quiet=1` is the shell refreshing quota on its own: a failure is answered but not recorded.
async fn check_acp_registration(State(s): State<S>, c: Caller, Path(id): Path<String>, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let quiet = q.get("quiet").is_some_and(|v| v == "1");
    ok(crate::agent_autoreg::check_and_record(&s, &id, quiet).await?)
}

/// Coding agents on this machine and env-key providers, joined with their registrations. No side effects.
async fn list_detected(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let agents = tokio::task::spawn_blocking(crate::agent_detect::detect_cached).await.unwrap_or_default();
    ok(crate::agent_autoreg::view(&s, &agents)?)
}

/// Detect again and register what is new and signed in (removed agents stay removed).
async fn rescan_detected(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(crate::agent_autoreg::rescan(&s).await?)
}

/// Undo the removal of a detected agent.
async fn restore_detected(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(crate::agent_autoreg::restore(&s, &id).await?)
}

async fn get_routing(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(blocking(move || Ok(s.store.kv_get(MODEL_NS, "routing")?.unwrap_or_else(|| json!({})))).await?)
}

async fn put_routing(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    if !b.is_object() {
        return Err(err(ErrorCode::InvalidInput, "Routing must be an object of task type → {provider, model}."));
    }
    s.store.kv_set(MODEL_NS, "routing", &b)?;
    ok(b)
}

// ---------------------------------------------------------------- vault

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> mini_contract::MiniResult<T> + Send + 'static) -> ApiResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| err(ErrorCode::Internal, e.to_string()))?.map_err(ApiError)
}

/// [`blocking`] for a handler body that builds its own [`ApiError`]s: SQLite reads and writes (and disk reads) run on
/// the blocking pool, so a slow query or a busy writer never stalls a tokio worker that is serving other requests.
pub(crate) async fn off_worker<T: Send + 'static>(f: impl FnOnce() -> Result<T, ApiError> + Send + 'static) -> ApiResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| err(ErrorCode::Internal, e.to_string()))?
}

/// Shell body `{kind, title, site?, username?, provider?, secret}` → mini-caps item JSON
/// (`{name, kind, …kind fields}`). Bodies already in the mini-caps shape pass through.
fn vault_body_in(b: Value, existing_kind: Option<&str>, patch: bool) -> Result<Value, ApiError> {
    let shell_shape = b.get("secret").is_some() || b.get("title").is_some();
    if !shell_shape {
        return Ok(b);
    }
    let kind = b["kind"].as_str().or(existing_kind).unwrap_or("login").to_string();
    let mut out = serde_json::Map::new();
    if let Some(t) = b["title"].as_str() {
        out.insert("name".into(), json!(t));
    }
    if !patch {
        out.insert("kind".into(), json!(kind));
    }
    let secret_field = match kind.as_str() {
        "login" => "password",
        "api_key" => "key",
        "note" => "text",
        "portal_token" => "token",
        _ => return Err(err(ErrorCode::InvalidInput, "kind must be login, api_key or note")),
    };
    if let Some(sec) = b.get("secret").filter(|v| !v.is_null()) {
        out.insert(secret_field.into(), sec.clone());
    } else if !patch {
        return Err(err(ErrorCode::InvalidInput, "secret is required"));
    }
    match kind.as_str() {
        "login" => {
            for k in ["site", "username"] {
                if let Some(v) = b.get(k).filter(|v| !v.is_null()) {
                    out.insert(k.into(), v.clone());
                }
            }
            if !patch && !out.contains_key("site") {
                return Err(err(ErrorCode::InvalidInput, "site is required for a login"));
            }
        }
        "api_key" => {
            if let Some(v) = b.get("provider").or_else(|| b.get("site")).filter(|v| !v.is_null()) {
                out.insert("provider".into(), v.clone());
            } else if !patch {
                out.insert("provider".into(), json!(b["title"].as_str().unwrap_or("api")));
            }
        }
        _ => {}
    }
    Ok(Value::Object(out))
}

/// Metadata for the shell: adds `title` (= name). Never contains secrets.
fn vault_meta_out(mut v: Value) -> Value {
    if let Some(n) = v.get("name").cloned() {
        v["title"] = n;
    }
    v
}

/// Revealed item: adds `title` and `secret` (password / key / text / token).
fn vault_reveal_out(mut v: Value) -> Value {
    let secret = ["password", "key", "text", "token"].iter().find_map(|k| v.get(*k).cloned());
    if let Some(sec) = secret {
        v["secret"] = sec;
    }
    vault_meta_out(v)
}

async fn vault_status(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    match &s.vault {
        None => ok(json!({ "available": false })),
        Some(v) => {
            let v = v.clone();
            ok(blocking(move || v.status()).await?)
        }
    }
}

async fn vault_unlock(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let v = s.vault()?.clone();
    let pass = b["passphrase"].as_str().or(b["password"].as_str()).map(String::from);
    let r = blocking(move || v.unlock(pass.as_deref())).await?;
    s.emit(Event::new("vault.status", json!({ "locked": false })));
    ok(r)
}

/// The person's word that a vault which is missing or damaged may be left behind.
async fn vault_start_empty(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let v = s.vault()?.clone();
    let r = blocking(move || v.start_empty()).await?;
    s.log(&Actor::User, None, "vault.started_empty", None, "Started with an empty vault", "ok", json!({}), None, None);
    s.emit(Event::new("vault.status", json!({ "locked": r["locked"] })));
    ok(r)
}

async fn vault_lock(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    s.vault()?.lock()?;
    s.emit(Event::new("vault.status", json!({ "locked": true })));
    ok(json!({}))
}

async fn vault_list(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let v = s.vault()?.clone();
    let filter = q.get("q").or(q.get("site")).cloned();
    ok(Value::Array(blocking(move || v.list(filter.as_deref())).await?.into_iter().map(vault_meta_out).collect()))
}

async fn vault_create(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let v = s.vault()?.clone();
    let item = vault_body_in(b, None, false)?;
    let meta = vault_meta_out(blocking(move || v.create(item)).await?);
    s.log(&Actor::User, None, "vault.item_created", None, format!("Saved {}", meta["title"].as_str().unwrap_or("an item")), "ok", json!({ "item": meta["id"] }), None, None);
    ok(meta)
}

async fn vault_get(State(s): State<S>, c: Caller, Path(id): Path<String>, Query(q): Q) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let v = s.vault()?.clone();
    if matches!(q.get("reveal").map(String::as_str), Some("1" | "true")) {
        let id2 = id.clone();
        // Touch ID, when the person turned it on and this computer can ask, is an extra step before the secret leaves the vault.
        let st = s.clone();
        blocking(move || crate::biometric::confirm(&st.store, "reveal a saved secret")).await?;
        let item = vault_reveal_out(blocking(move || v.reveal(&id2)).await?);
        s.log(&Actor::User, None, "vault.revealed", None, format!("Revealed {}", item["title"].as_str().unwrap_or("an item")), "ok", json!({ "item": id }), None, None);
        return ok(item);
    }
    let list = blocking(move || v.list(None)).await?;
    ok(vault_meta_out(list.into_iter().find(|i| i["id"] == id).ok_or_else(|| err(ErrorCode::NotFound, "No such vault item."))?))
}

async fn vault_reveal(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let mut q = HashMap::new();
    q.insert("reveal".to_string(), "1".to_string());
    vault_get(State(s), c, Path(id), Query(q)).await
}

async fn vault_update(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let v = s.vault()?.clone();
    let v2 = v.clone();
    let id2 = id.clone();
    let kind = blocking(move || v2.list(None)).await?.into_iter().find(|i| i["id"] == id2).and_then(|i| i["kind"].as_str().map(String::from));
    let patch = vault_body_in(b, kind.as_deref(), true)?;
    ok(vault_meta_out(blocking(move || v.update(&id, patch)).await?))
}

async fn vault_delete(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let v = s.vault()?.clone();
    blocking(move || v.trash(&id)).await?;
    ok(json!({}))
}

// ---------------------------------------------------------------- external agents

async fn list_agents(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    ok(to_value(&s.store.agent_list()?))
}

fn agent_fields(b: &Value) -> Result<(String, String), ApiError> {
    let name = b["name"].as_str().map(str::trim).filter(|n| !n.is_empty()).ok_or_else(|| err(ErrorCode::InvalidInput, "name is required"))?;
    if name.chars().count() > 60 {
        return Err(err(ErrorCode::InvalidInput, "name is too long"));
    }
    let kind = b["kind"].as_str().unwrap_or("mcp");
    if kind.len() > 30 {
        return Err(err(ErrorCode::InvalidInput, "kind is too long"));
    }
    Ok((name.to_string(), kind.to_string()))
}

async fn preauthorize_agent(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    if c.relay_session.is_some() {
        return Err(err(ErrorCode::Forbidden, "Authorize persistent agent access from the local Mini shell."));
    }
    let (name, kind) = agent_fields(&b)?;
    let agent = ExternalAgent { id: new_id("ag"), name, kind, status: "active".into(), created_at: now_ms(), last_seen_at: None };
    s.store.agent_insert(&agent)?;
    let (token, _) = s.mint_token(TokenKind::External, None, Some(&agent.id), json!({}), None)?;
    s.log(&Actor::User, None, "agent.authorized", None, format!("Connected {}", agent.name), "ok", json!({ "agentId": agent.id }), None, None);
    ok(json!({ "agent": agent, "token": token }))
}

async fn agent_connect(State(s): State<S>, _l: SameOrigin, JsonBody(b): JsonBody<Value>) -> ApiResult<Response> {
    let (name, kind) = agent_fields(&b)?;
    // Bound the number of pending connection requests. A row older than its request's lifetime can no
    // longer be answered (older builds left them behind), so clear those before counting.
    let stale_before = now_ms() - dispatch::REQUEST_TTL_MS;
    let mut pending = 0;
    for a in s.store.agent_list()?.iter().filter(|a| a.status == "pending") {
        if a.created_at <= stale_before {
            s.store.agent_delete(&a.id)?;
        } else {
            pending += 1;
        }
    }
    if pending >= 20 {
        return Err(err(ErrorCode::Conflict, "Too many agents are waiting for approval."));
    }
    let agent = ExternalAgent { id: new_id("ag"), name: name.clone(), kind: kind.clone(), status: "pending".into(), created_at: now_ms(), last_seen_at: None };
    s.store.agent_insert(&agent)?;
    let actor = Actor::External { agent_id: agent.id.clone(), name: name.clone() };
    let req = dispatch::create_request(
        &s,
        dispatch::new_request(
            RequestKind::AgentConnect,
            &actor,
            None,
            None,
            None,
            format!("{name} wants to connect to Mini"),
            json!({ "agentId": agent.id, "name": name, "kind": kind, "tokenIssued": false }),
            Risk::Medium,
            None,
        ),
    )?;
    Ok((StatusCode::ACCEPTED, Json(json!({ "requestId": req.id, "agentId": agent.id, "expiresAt": req.expires_at }))).into_response())
}

async fn agent_connect_poll(State(s): State<S>, _l: SameOrigin, Path(request_id): Path<String>, Query(q): Q) -> ApiResult<Response> {
    let mut r = dispatch::get_request(&s, &request_id)?;
    if r.kind != RequestKind::AgentConnect {
        return Err(err(ErrorCode::NotFound, "No such request."));
    }
    if r.status == RequestStatus::Pending {
        if let Some(t) = q.get("waitMs").and_then(|v| v.parse::<u64>().ok()) {
            r = dispatch::wait_request(&s, &request_id, t.min(60_000)).await?;
        }
    }
    match r.status {
        RequestStatus::Pending => Ok((StatusCode::ACCEPTED, Json(json!({ "status": "pending", "expiresAt": r.expires_at }))).into_response()),
        RequestStatus::Denied => Err(err(ErrorCode::RequestDenied, "The connection was denied.")),
        RequestStatus::Expired => Err(err(ErrorCode::RequestExpired, "Nobody approved the connection in time.")),
        RequestStatus::Allowed => {
            if r.detail["tokenIssued"].as_bool().unwrap_or(false) {
                return Err(err(ErrorCode::Conflict, "The token for this connection was already handed out."));
            }
            let agent_id = r.detail["agentId"].as_str().unwrap_or_default().to_string();
            let agent = s.store.agent_get(&agent_id)?.ok_or_else(|| err(ErrorCode::NotFound, "Agent was removed."))?;
            if agent.status != "active" {
                return Err(err(ErrorCode::Forbidden, "This agent was revoked."));
            }
            // Compare-and-set: only the first poll after approval gets the token.
            if !s.store.request_consume(&r.id)? {
                return Err(err(ErrorCode::Conflict, "The token for this connection was already handed out."));
            }
            r.detail["tokenIssued"] = json!(true);
            s.store.request_update(&r)?;
            let (token, _) = s.mint_token(TokenKind::External, None, Some(&agent_id), json!({}), None)?;
            Ok(Json(json!({ "status": "allowed", "token": token, "agentId": agent_id, "name": agent.name })).into_response())
        }
    }
}

/// Disconnect (TRUST-HOST.md Part 5): the agent's tokens stop working, and its pane scopes in the ledger are struck with it.
async fn revoke_agent(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    crate::guest::disconnect(&s, &id)?;
    ok(json!({}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_catalogue_entry_leaves_out_what_only_an_installed_app_needs() {
        let mut entry = json!({ "packageId": "dev.test.one", "manifest": {
            "actions": [{ "id": "a.one.v1", "title": "One", "description": "Does one thing", "input": {}, "output": {} }],
            "settings": [{ "key": "k", "title": "K", "type": "boolean", "description": "What K does" }],
        } });
        without_installed_only(&mut entry);
        assert_eq!(entry["manifest"]["actions"], json!([{ "id": "a.one.v1", "title": "One" }]));
        assert_eq!(entry["manifest"]["settings"], json!([{ "key": "k", "title": "K", "type": "boolean" }]));
        let mut bare = json!({ "packageId": "dev.test.two" });
        without_installed_only(&mut bare);
        assert_eq!(bare, json!({ "packageId": "dev.test.two" }));
    }

    /// `GET /models/acp` reads the namespace in one query and answers exactly what the `kv_list` + per-key `kv_get`
    /// loop answered: same rows, same (key) order, nothing outside the `acp_` prefix, for 0, 1 and many rows.
    #[test]
    fn acp_registrations_match_the_per_key_reads() {
        let dir = tempfile::tempdir().unwrap();
        let s = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        let per_key = |s: &S| -> Value {
            let mut rows = Vec::new();
            for id in s.store.kv_list(ACP_NS, "acp_").unwrap() {
                if let Some(row) = s.store.kv_get(ACP_NS, &id).unwrap() {
                    rows.push(acp_public(&id, &row));
                }
            }
            json!(rows)
        };
        // neighbours of the prefix never show up
        for key in ["acp", "acp`x", "acq_1", "zz"] {
            s.store.kv_set(ACP_NS, key, &json!({ "name": key })).unwrap();
        }
        assert_eq!(acp_registrations_json(&s).unwrap(), json!([]));
        assert_eq!(acp_registrations_json(&s).unwrap(), per_key(&s));
        let rows = [
            ("acp_m", json!({ "name": "M", "allowTurns": true, "status": { "ok": true }, "history": [{ "t": 1 }] })),
            ("acp_b", json!({ "name": "B", "command": "/bin/sh", "args": [], "checkError": "boom", "detectedId": "claude" })),
            ("acp_Z", json!({ "name": "Z" })),
            ("acp_a1", json!({ "name": "A1", "allowTurns": false })),
            ("acp_a", json!({ "name": "A" })),
        ];
        for (n, (key, row)) in rows.iter().enumerate() {
            s.store.kv_set(ACP_NS, key, row).unwrap();
            let got = acp_registrations_json(&s).unwrap();
            assert_eq!(got, per_key(&s), "after {} rows", n + 1);
            assert_eq!(got.as_array().unwrap().len(), n + 1);
        }
        let all = acp_registrations_json(&s).unwrap();
        let ids: Vec<&str> = all.as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["acp_Z", "acp_a", "acp_a1", "acp_b", "acp_m"]);
    }

    #[test]
    fn civil_dates() {
        assert_eq!(super::civil(0), (1970, 1, 1));
        assert_eq!(super::civil(20_399), (2025, 11, 7));
    }

    #[test]
    fn a_passed_through_answer_keeps_the_portals_retry_after() {
        let r = |status, retry_after_ms| passthrough(portal::PortalResponse { status, content_type: "application/json".into(), body: b"{}".to_vec(), retry_after_ms, from_app: false });
        let limited = r(429, Some(1500));
        assert_eq!((limited.status().as_u16(), limited.headers()["retry-after"].to_str().unwrap()), (429, "2"));
        assert!(r(200, None).headers().get("retry-after").is_none());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn notes_first_brief_converges_through_two_hosts() {
        notes_first_brief_fixture(None).await;
    }

    /// Stage an up-to-date Notes .minipkg as dev.mini.notes.minipkg and a Shell build as shell/ in MINI_NOTES_BROWSER_STAGE.
    /// MINI_NOTES_BROWSER_STAGE=/path/to/stage cargo test --offline --locked -p mini-host --lib notes_first_brief_packaged_in_browser -- --ignored --nocapture
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "requires staged Notes and Shell, Node, Playwright and an installed Chrome"]
    async fn notes_first_brief_packaged_in_browser() {
        let stage = std::path::PathBuf::from(std::env::var_os("MINI_NOTES_BROWSER_STAGE").expect("set MINI_NOTES_BROWSER_STAGE"));
        assert!(stage.is_absolute() && stage.join("shell/index.html").is_file() && stage.join("dev.mini.notes.minipkg").is_file());
        notes_first_brief_fixture(Some(stage)).await;
    }

    async fn notes_first_brief_fixture(browser_stage: Option<std::path::PathBuf>) {
        async fn call(base: &str, method: &str, path: &str, token: &str, body: Option<Value>) -> portal::PortalResponse {
            let body = body.map(|v| (serde_json::to_vec(&v).unwrap(), "application/json".to_owned()));
            portal::request(method, format!("{base}{path}"), (!token.is_empty()).then(|| token.to_owned()), body).await.unwrap()
        }
        fn ok(response: portal::PortalResponse) -> Value {
            assert_eq!(response.status, 200);
            response.json()
        }

        let dir = tempfile::tempdir().unwrap();
        let portal_state = mini_portal::open_state(&dir.path().join("portal"), None, Some(false)).unwrap();
        let code = portal_state.store.write(|tx| mini_portal::setup_code::issue(tx)).await.unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let portal_url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, mini_portal::http::router(portal_state)).await.unwrap() });
        let api = format!("{portal_url}/portal/v1");
        let password = "notes integration fixture only";
        let owner = ok(call(&api, "POST", "/auth/register", "", Some(json!({
            "email": "owner@notes.test", "name": "Owner", "password": password, "setupCode": code,
        }))).await);
        let owner_token = owner["token"].as_str().unwrap();
        let org = ok(call(&api, "POST", "/orgs", owner_token, Some(json!({"name": "Notes test", "slug": "notes-brief-test"}))).await);
        let org = org["org"]["id"].as_str().unwrap();
        let ws = ok(call(&api, "POST", &format!("/orgs/{org}/workspaces"), owner_token, Some(json!({"name": "Notes workspace"}))).await);
        let ws = ws["workspace"]["id"].as_str().unwrap();
        let project = ok(call(&api, "POST", &format!("/workspaces/{ws}/projects"), owner_token, Some(json!({"name": "Launch"}))).await);
        let project = project["project"]["id"].as_str().unwrap();

        let mut clients = Vec::new();
        for name in ["alpha", "beta"] {
            let email = format!("{name}@notes.test");
            let invite = ok(call(&api, "POST", &format!("/orgs/{org}/invites"), owner_token,
                Some(json!({"email": email, "role": "member", "workspaceIds": [ws]}))).await);
            let who = ok(call(&api, "POST", "/auth/register", "", Some(json!({
                "email": email, "name": name, "password": password, "inviteToken": invite["token"],
            }))).await);
            let actor = who["user"]["id"].as_str().unwrap().to_owned();
            let host = crate::HostBuilder::new(dir.path().join(name)).detect_agents(false).memory_keystore()
                .capabilities(crate::default_capabilities()).port(0).role("server").dev(browser_stage.is_some())
                .ui_dir(browser_stage.as_ref().map(|p| p.join("shell"))).build().unwrap().serve().await.unwrap();
            let base = format!("{}/api/v1", host.url());
            let account = ok(call(&base, "POST", "/accounts", &host.shell_token, Some(json!({
                "portalUrl": portal_url, "email": email, "password": password,
            }))).await);
            let account = account["id"].as_str().unwrap();
            if let Some(stage) = &browser_stage {
                let ws_id = format!("{account}/{ws}");
                ok(call(&base, "PUT", "/contexts/active", &host.shell_token, Some(json!({
                    "account": account, "org": org, "workspace": ws_id, "project": project,
                }))).await);
                let install = ok(call(&base, "POST", "/apps/install", &host.shell_token, Some(json!({
                    "source": {"kind": "file", "path": stage.join("dev.mini.notes.minipkg")},
                }))).await);
                if install["status"] == "review" {
                    let grants: Vec<_> = install["review"]["capabilities"].as_array().unwrap().iter()
                        .filter(|c| c["autoGranted"] != true).map(|c| c["id"].clone()).collect();
                    ok(call(&base, "POST", "/apps/install/confirm", &host.shell_token, Some(json!({
                        "reviewId": install["review"]["id"], "grants": grants,
                    }))).await);
                }
            }
            let (token, _) = host.state.mint_token(TokenKind::App, Some("dev.mini.notes"), None, json!({}), None).unwrap();
            let path = format!("/collab/project/{project}/notes.brief");
            let query = format!("account={account}&org={org}");
            let read = format!("{path}?{query}");
            let write = format!("{path}/notes-brief-initialize-v1?{query}");
            assert_eq!(ok(call(&base, "GET", &read, &token, None).await)["head"], 0);
            clients.push((name, actor, host, base, token, read, write));
        }

        if browser_stage.is_some() {
            let urls: Vec<_> = clients.iter().map(|client| client.2.url()).collect();
            let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
            let status = tokio::process::Command::new("node").arg(repo.join("tools/e2e/notes-first-brief.browser.mjs"))
                .args(urls).status().await.unwrap();
            for (_, _, host, _, _, _, _) in clients { host.stop().await.unwrap(); }
            server.abort();
            assert!(status.success());
            return;
        }
        let a = &clients[0];
        let b = &clients[1];
        let first_brief = |name: &str| json!({"sections": [
            {"id": format!("s_{name}_1"), "heading": "Goal", "body": format!("Reviewed by {name}")},
            {"id": format!("s_{name}_2"), "heading": "Next", "body": "Check the notes"},
        ]});
        // Each already read an empty room, and these two app requests travel through independent Hosts.
        let (left, right) = tokio::join!(
            call(&a.3, "POST", &a.6, &a.4, Some(first_brief(a.0))),
            call(&b.3, "POST", &b.6, &b.4, Some(first_brief(b.0))),
        );
        let (winner, loser, refused) = match (left.status, right.status) {
            (200, 409) => (a, b, right),
            (409, 200) => (b, a, left),
            statuses => panic!("expected one success and one conflict, got {statuses:?}"),
        };
        assert_eq!(refused.json()["error"]["detail"]["code"], "notes_brief_initialized");
        let doc = ok(call(&winner.3, "GET", &winner.5, &winner.4, None).await);
        let peer = ok(call(&loser.3, "GET", &loser.5, &loser.4, None).await);
        assert_eq!(doc["entries"], peer["entries"]);
        let id = format!("s_{}_1", winner.0);
        let id2 = format!("s_{}_2", winner.0);
        assert_eq!(doc["entries"].as_object().unwrap().len(), 2);
        assert_eq!(doc["entries"][&id]["by"], winner.1);
        assert_eq!(doc["entries"][&id]["value"]["body"], format!("Reviewed by {}", winner.0));
        assert_eq!(doc["arrangement"]["order"]["value"], json!([id, id2]));
        for (_, _, host, _, _, _, _) in clients { host.stop().await.unwrap(); }
        server.abort();
    }

    /// portal-kept-PK1: a GET through `portal.api` with `maxAgeMs` is answered again from the host for the same app, context
    /// and path, never for another app or another context, and never after a write to the account's portal.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn portal_api_reads_with_max_age_are_kept_briefly_and_dropped_on_a_write() {
        use axum::http::Uri;
        use mini_contract::CapCall;
        use std::sync::atomic::{AtomicUsize, Ordering as AO};
        use std::sync::Arc;
        let gets = Arc::new(AtomicUsize::new(0));
        let me = || async {
            Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
                "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_1", "name": "Eng", "role": "member", "projects": []}]}]}))
        };
        let counter = gets.clone();
        let app = Router::new()
            .route("/portal/v1/auth/login", post(|| async { Json(json!({"token": "ptok", "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "device": {"id": "dev_1"}})) }))
            .route("/portal/v1/me", get(me))
            .fallback(move |method: Method, uri: Uri| {
                let counter = counter.clone();
                async move {
                    let path = uri.path_and_query().map(|p| p.to_string()).unwrap_or_default();
                    if !path.contains("/knowledge/") {
                        return StatusCode::NOT_FOUND.into_response();
                    }
                    if method == Method::GET {
                        let n = counter.fetch_add(1, AO::SeqCst) + 1;
                        if path.contains("broken") {
                            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({"n": n}))).into_response();
                        }
                        return Json(json!({"n": n, "path": path})).into_response();
                    }
                    Json(json!({"ok": true})).into_response()
                }
            });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let portal_url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let r = portal::request("POST", format!("{}/api/v1/accounts", host.url()), Some(host.shell_token.clone()), Some((serde_json::to_vec(&json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "x"})).unwrap(), "application/json".into()))).await.unwrap();
        assert_eq!(r.status, 200);
        let account = serde_json::from_slice::<Value>(&r.body).unwrap()["id"].as_str().unwrap().to_string();
        let state = host.state.clone();
        let ws1 = Context { account: Some(account.clone()), org: Some(format!("{account}/org_1")), workspace: format!("{account}/ws_1"), ..Default::default() };
        let ask = |app: &'static str, ctx: Context, method: &'static str, path: &'static str, max_age: Option<u64>| {
            let state = state.clone();
            let mut args = json!({ "method": method, "path": path });
            if let Some(m) = max_age {
                args["maxAgeMs"] = json!(m);
            }
            async move {
                let call = CapCall { actor: Actor::App { app_id: app.into() }, app_id: Some(app.into()), context: ctx, op: "request".into(), args, constraints: json!({}), env: crate::env::host_env(&state) };
                match portal::cap_request(&state, call).await {
                    Ok(CapOutput::Json(v)) => v,
                    Ok(_) => panic!("not json"),
                    Err(e) => json!({ "error": e.message }),
                }
            }
        };
        let tree = "orgs/org_1/knowledge/tree?path=";
        let first = ask("dev.mini.portal", ws1.clone(), "GET", tree, Some(30_000)).await;
        assert_eq!((first["status"].as_u64(), first["body"]["n"].as_u64(), first.get("cached")), (Some(200), Some(1), None), "{first}");
        let again = ask("dev.mini.portal", ws1.clone(), "GET", tree, Some(30_000)).await;
        assert_eq!((again["body"]["n"].as_u64(), again["cached"].as_bool()), (Some(1), Some(true)), "the same question: from the host");
        assert_eq!(gets.load(AO::SeqCst), 1);
        // without maxAgeMs the portal is always asked, and so is another app, another context or another path
        assert_eq!(ask("dev.mini.portal", ws1.clone(), "GET", tree, None).await["body"]["n"], 2);
        assert_eq!(ask("dev.mini.teamboard", ws1.clone(), "GET", tree, Some(30_000)).await["body"]["n"], 3, "another app");
        let ws2 = Context { workspace: format!("{account}/ws_2"), ..ws1.clone() };
        assert_eq!(ask("dev.mini.portal", ws2, "GET", tree, Some(30_000)).await["body"]["n"], 4, "another workspace");
        assert_eq!(ask("dev.mini.portal", ws1.clone(), "GET", "orgs/org_1/knowledge/tree?path=a", Some(30_000)).await["body"]["n"], 5, "another path");
        // a server error is never kept
        ask("dev.mini.portal", ws1.clone(), "GET", "orgs/org_1/knowledge/broken", Some(30_000)).await;
        assert_eq!(ask("dev.mini.portal", ws1.clone(), "GET", "orgs/org_1/knowledge/broken", Some(30_000)).await["status"], 500);
        assert_eq!(gets.load(AO::SeqCst), 7);
        // a write by any app drops what was kept for the account
        assert_eq!(ask("dev.mini.portal", ws1.clone(), "GET", tree, Some(30_000)).await["cached"], true);
        let wrote = ask("dev.mini.teamboard", ws1.clone(), "POST", "orgs/org_1/knowledge/docs", None).await;
        assert_eq!(wrote["status"], 200, "{wrote}");
        let after = ask("dev.mini.portal", ws1.clone(), "GET", tree, Some(30_000)).await;
        assert_eq!((after["body"]["n"].as_u64(), after.get("cached")), (Some(8), None), "asked again after the write: {after}");
        // a maxAgeMs over a minute is refused, not quietly cut
        let refused = ask("dev.mini.portal", ws1.clone(), "GET", tree, Some(60_001)).await;
        assert!(refused["error"].as_str().unwrap_or_default().contains("maxAgeMs"), "{refused}");
        host.stop().await.unwrap();
    }

    /// A portal that signs anyone in, has one workspace with one project, and echoes what reaches its collab routes.
    async fn echo_portal() -> String {
        use axum::http::Uri;
        let me = || async {
            Json(json!({"user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
                "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_1", "name": "Eng", "role": "member", "projects": [{"id": "prj_1", "name": "P"}]}]}]}))
        };
        let app = Router::new()
            .route("/portal/v1/auth/login", post(|| async { Json(json!({"token": "ptok", "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"}, "device": {"id": "dev_1"}})) }))
            .route("/portal/v1/me", get(me))
            .fallback(|method: Method, uri: Uri, headers: HeaderMap, body: Bytes| async move {
                let path = uri.path_and_query().map(|p| p.to_string()).unwrap_or_default();
                if !path.contains("/collab/") {
                    return StatusCode::NOT_FOUND.into_response();
                }
                if path.ends_with("walkthrough-share-receipt?operationId=unsupported_portal") {
                    return (StatusCode::NOT_FOUND, Json(json!({"error": {"code": "not_found", "message": "No such endpoint."}}))).into_response();
                }
                if path.contains("/readonly/") {
                    return (StatusCode::FORBIDDEN, Json(json!({"error": {"code": "forbidden", "message": "You have read-only access to this room."}}))).into_response();
                }
                let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
                let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                Json(json!({"method": method.as_str(), "path": path, "auth": auth, "body": body})).into_response()
            });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn collab_is_proxied_with_the_app_id_of_the_token() {
        let dir = tempfile::tempdir().unwrap();
        let portal_url = echo_portal().await;
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let base = format!("{}/api/v1", host.url());
        let call = |method: &'static str, path: String, token: String, body: Option<Value>| {
            let url = format!("{base}{path}");
            async move {
                let body = body.map(|b| (serde_json::to_vec(&b).unwrap(), "application/json".to_string()));
                let r = portal::request(method, url, Some(token), body).await.unwrap();
                (r.status, serde_json::from_slice::<Value>(&r.body).unwrap_or(Value::Null))
            }
        };
        let shell = host.shell_token.clone();
        let (status, account) = call("POST", "/accounts".into(), shell.clone(), Some(json!({"portalUrl": portal_url, "email": "ada@acme.test", "password": "x"}))).await;
        assert_eq!(status, 200, "{account}");
        let account = account["id"].as_str().unwrap().to_string();
        let (app, _) = host.state.mint_token(TokenKind::App, Some("dev.acme.board"), None, json!({}), None).unwrap();
        host.state.store.agent_insert(&ExternalAgent { id: "ext_1".into(), name: "Ext".into(), kind: "api".into(), status: "active".into(), created_at: 0, last_seen_at: None }).unwrap();
        let (ext, _) = host.state.mint_token(TokenKind::External, None, Some("ext_1"), json!({}), None).unwrap();

        // an app reaches its own room; the workspace id may carry the account prefix; `since` is passed on
        let (status, v) = call("GET", format!("/collab/workspace/{account}%2Fws_1/main?account={account}&org=org_1&since=4"), app.clone(), None).await;
        assert_eq!(status, 200, "{v}");
        assert_eq!((v["method"].as_str(), v["path"].as_str(), v["auth"].as_str()), (Some("GET"), Some("/portal/v1/orgs/org_1/collab/workspace/ws_1/dev.acme.board/main?since=4"), Some("Bearer ptok")));
        // it cannot name another app
        let (_, v) = call("GET", "/collab/workspace/ws_1/main?app_id=dev.other.app&appId=dev.other.app".into(), app.clone(), None).await;
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/workspace/ws_1/dev.acme.board/main");
        // a room read carries the portal epoch the host last saw (none before it saw one); other calls do not
        assert!(v.get("restoreEpoch").is_none(), "{v}");
        host.state.store.kv_set("core:portalevents", &format!("{account}/org_1"), &json!({"since": 3, "epoch": 77})).unwrap();
        let (_, v) = call("GET", "/collab/workspace/ws_1/main".into(), app.clone(), None).await;
        assert_eq!(v["restoreEpoch"], 77, "{v}");
        // ops and presence, in a project, with the body as sent
        let ops = json!({"session": "s_1", "ops": [{"op": "set", "id": "a", "value": 1}]});
        let (status, v) = call("POST", "/collab/project/prj_1/main/ops".into(), app.clone(), Some(ops.clone())).await;
        assert_eq!((status, v["method"].as_str(), v["path"].as_str()), (200, Some("POST"), Some("/portal/v1/orgs/org_1/collab/project/prj_1/dev.acme.board/main/ops")));
        assert_eq!(v["body"], ops);
        assert!(v.get("restoreEpoch").is_none(), "{v}");
        let (_, v) = call("POST", "/collab/project/prj_1/main/presence".into(), app.clone(), Some(json!({"session": "s_1"}))).await;
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/project/prj_1/dev.acme.board/main/presence");
        let (_, v) = call("DELETE", "/collab/workspace/ws_1/main".into(), app.clone(), None).await;
        assert_eq!((v["method"].as_str(), v["path"].as_str()), (Some("DELETE"), Some("/portal/v1/orgs/org_1/collab/workspace/ws_1/dev.acme.board/main")));
        // the portal's refusal (a viewer, a guest) comes back as it is
        let (status, v) = call("POST", "/collab/workspace/ws_1/readonly/ops".into(), app.clone(), Some(ops.clone())).await;
        assert_eq!((status, v["error"]["code"].as_str()), (403, Some("forbidden")));

        let (canvas, _) = host.state.mint_token(TokenKind::App, Some("dev.mini.canvas"), None, json!({}), None).unwrap();
        let (canvas_runner, _) = host.state.mint_token(TokenKind::AgentRun, Some("dev.mini.canvas"), None, json!({}), None).unwrap();
        let canvas_path = "/collab/workspace/ws_1/canvas-workshop";
        let identity = format!("account={account}&org=org_1");
        let ballot = format!("{canvas_path}/workshop-ballot-receipt?{identity}&workshop=abcdefghijkl&seal=voteclose_demo");
        let (status, v) = call("GET", ballot.clone(), canvas.clone(), None).await;
        assert_eq!(status, 200, "{v}");
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/workspace/ws_1/dev.mini.canvas/canvas-workshop/workshop-ballot-receipt/abcdefghijkl?seal=voteclose_demo");
        assert_eq!(v["auth"], "Bearer ptok");
        for wrong in [canvas_runner, app.clone(), shell.clone()] {
            assert_eq!(call("GET", format!("{ballot}&app_id=dev.mini.canvas"), wrong, None).await.0, 404);
        }
        assert_eq!(call("POST", ballot.clone(), canvas.clone(), Some(json!({}))).await.0, 404);
        assert_eq!(call("GET", ballot.replace("canvas-workshop", "other-room"), canvas.clone(), None).await.0, 404);
        assert_eq!(call("GET", ballot.replace("voteclose_demo", "bad%2Fseal"), canvas.clone(), None).await.0, 400);
        assert_eq!(call("GET", format!("{canvas_path}/workshop-ballot-receipt?workshop=abcdefghijkl&seal=voteclose_demo"), canvas.clone(), None).await.0, 400);
        let close = format!("{canvas_path}/workshop-close?{identity}");
        let fence = json!({"workshopId":"abcdefghijkl","expectedEpoch":5,"expectedHead":4,"expectedWorkshopSeq":1});
        let (status, v) = call("POST", close.clone(), canvas.clone(), Some(fence.clone())).await;
        assert_eq!(status, 200, "{v}");
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/workspace/ws_1/dev.mini.canvas/canvas-workshop/workshop-close");
        assert_eq!(v["body"], fence);
        assert_eq!(call("GET", close, canvas, None).await.0, 404);

        let (notes, _) = host.state.mint_token(TokenKind::App, Some("dev.mini.notes"), None, json!({}), None).unwrap();
        let (notes_runner, _) = host.state.mint_token(TokenKind::AgentRun, Some("dev.mini.notes"), None, json!({}), None).unwrap();
        let brief = "/collab/project/prj_1/notes.brief/notes-brief-initialize-v1";
        let sections = json!({"sections":[{"id":"first","heading":"First","body":"Reviewed text"}]});
        let (status, v) = call("POST", format!("{brief}?{identity}"), notes.clone(), Some(sections.clone())).await;
        assert_eq!(status, 200, "{v}");
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/project/prj_1/dev.mini.notes/notes.brief/notes-brief-initialize-v1");
        assert_eq!(v["body"], sections);
        assert_eq!(v["auth"], "Bearer ptok");
        for wrong in [notes_runner, app.clone(), shell.clone()] {
            assert_eq!(call("POST", format!("{brief}?{identity}&app_id=dev.mini.notes"), wrong, Some(sections.clone())).await.0, 404);
        }
        assert_eq!(call("POST", brief.into(), notes.clone(), Some(sections.clone())).await.0, 400);
        assert_eq!(call("GET", format!("{brief}?{identity}"), notes.clone(), None).await.0, 404);
        assert_eq!(call("POST", format!("{}?{identity}", brief.replace("notes.brief", "another-room")), notes, Some(sections)).await.0, 404);

        let (browser, _) = host.state.mint_token(TokenKind::App, Some("dev.mini.browser"), None, json!({}), None).unwrap();
        let action = "/collab/project/prj_1/walkthrough-review/walkthrough-end";
        let end = json!({"expectedEpoch":5,"expectedHead":4,"started":12,"session":"s_resume"});
        let (status, v) = call("POST", format!("{action}?app_id=dev.other.app"), browser.clone(), Some(end.clone())).await;
        assert_eq!(status, 200, "{v}");
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/project/prj_1/dev.mini.browser/walkthrough-review/walkthrough-end");
        assert_eq!(v["body"], end);
        assert_eq!(call("POST", action.into(), app.clone(), Some(end.clone())).await.0, 404);
        assert_eq!(call("POST", format!("{action}?app_id=dev.mini.browser"), shell.clone(), Some(end.clone())).await.0, 404);
        assert_eq!(call("POST", "/collab/workspace/ws_1/walkthrough-review/walkthrough-end".into(), browser.clone(), Some(end)).await.0, 404);
        let share = json!({"expectedEpoch":5,"expectedHead":4,"started":12,"url":"https://example.test/review","title":"Review"});
        let (status, v) = call("POST", "/collab/project/prj_1/walkthrough-review/walkthrough-share".into(), browser.clone(), Some(share.clone())).await;
        assert_eq!(status, 200, "{v}");
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/project/prj_1/dev.mini.browser/walkthrough-review/walkthrough-share");
        assert_eq!(v["body"], share);
        assert_eq!(call("POST", "/collab/project/prj_1/walkthrough-review/walkthrough-share?app_id=dev.mini.browser".into(), app.clone(), Some(share)).await.0, 404);

        let receipt_path = "/collab/project/prj_1/walkthrough-review/walkthrough-share-receipt";
        let receipt = format!("{receipt_path}?{identity}&operationId=p184_first_exact_step&since=123&title=private");
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let lookup = client.get(format!("{base}{receipt}")).bearer_auth(&browser).send().await.unwrap();
        assert_eq!(lookup.status().as_u16(), 200);
        assert_eq!(lookup.headers()["cache-control"], "private, no-store");
        let forwarded: Value = lookup.json().await.unwrap();
        assert_eq!(forwarded, json!({"method":"GET",
            "path":"/portal/v1/orgs/org_1/collab/project/prj_1/dev.mini.browser/walkthrough-review/walkthrough-share-receipt?operationId=p184_first_exact_step",
            "auth":"Bearer ptok","body":null}));
        let probe = format!("{receipt_path}?{identity}&probe=1&title=private");
        let (status, forwarded) = call("GET", probe.clone(), browser.clone(), None).await;
        assert_eq!(status, 200);
        assert_eq!(forwarded, json!({"method":"GET",
            "path":"/portal/v1/orgs/org_1/collab/project/prj_1/dev.mini.browser/walkthrough-review/walkthrough-share-receipt?probe=1",
            "auth":"Bearer ptok","body":null}));
        assert_eq!(call("GET", format!("{probe}&operationId=p184_first_exact_step"), browser.clone(), None).await.0, 400);
        assert_eq!(call("GET", probe.replace("probe=1", "probe=0"), browser.clone(), None).await.0, 400);
        assert_eq!(call("GET", format!("{probe}&app_id=dev.mini.browser"), app.clone(), None).await.0, 404);
        let (browser_runner, _) = host.state.mint_token(TokenKind::AgentRun, Some("dev.mini.browser"), None, json!({}), None).unwrap();
        for wrong in [browser_runner, app.clone(), shell.clone()] {
            assert_eq!(call("GET", format!("{receipt}&app_id=dev.mini.browser"), wrong, None).await.0, 404);
        }
        for wrong_path in [
            receipt.replace("project/prj_1", "workspace/ws_1"),
            receipt.replace("walkthrough-review", "other-room"),
            receipt.replace("org_1", "org_2"),
            receipt.replace(&account, "missing_account"),
        ] {
            assert_eq!(call("GET", wrong_path, browser.clone(), None).await.0, 404);
        }
        assert_eq!(call("GET", format!("{receipt_path}?operationId=p184_first_exact_step"), browser.clone(), None).await.0, 400);
        assert_eq!(call("GET", receipt.replace("p184_first_exact_step", "bad%2Foperation"), browser.clone(), None).await.0, 400);
        let body_read = client.get(format!("{base}{receipt}")).bearer_auth(&browser)
            .json(&json!({"title":"private"})).send().await.unwrap();
        assert_eq!(body_read.status().as_u16(), 400);
        assert_eq!(call("POST", receipt.clone(), browser.clone(), Some(json!({}))).await.0, 404);
        assert_eq!(call("GET", receipt.replace("p184_first_exact_step", "unsupported_portal"), browser.clone(), None).await.0, 404);

        let remove = json!({"expectedEpoch":5,"expectedHead":4,"started":12,"guestId":"u2"});
        let guest_action = "/collab/project/prj_1/walkthrough-review/walkthrough-remove-guest";
        let (status, v) = call("POST", guest_action.into(), browser.clone(), Some(remove.clone())).await;
        assert_eq!(status, 200, "{v}");
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/project/prj_1/dev.mini.browser/walkthrough-review/walkthrough-remove-guest");
        assert_eq!(v["body"], remove);
        assert_eq!(call("POST", format!("{guest_action}?app_id=dev.mini.browser"), app.clone(), Some(remove)).await.0, 404);

        let presence_action = "/collab/project/prj_1/walkthrough-review/walkthrough-presence";
        let beat = json!({"expectedEpoch":5,"expectedHead":4,"started":12,"session":"s_resume"});
        let (status, v) = call("POST", presence_action.into(), browser.clone(), Some(beat.clone())).await;
        assert_eq!(status, 200, "{v}");
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/project/prj_1/dev.mini.browser/walkthrough-review/walkthrough-presence");
        assert_eq!(v["body"], beat);
        assert_eq!(call("POST", presence_action.into(), app.clone(), Some(beat.clone())).await.0, 404);
        assert_eq!(call("POST", format!("{presence_action}?app_id=dev.mini.browser"), shell.clone(), Some(beat)).await.0, 404);

        for (action, body) in [
            ("walkthrough-invite-candidates", json!({"expectedEpoch":5,"expectedHead":4,"started":12,"query":"Sam"})),
            ("walkthrough-invite", json!({"expectedEpoch":5,"expectedHead":4,"started":12,"guestId":"u2"})),
        ] {
            let path = format!("/collab/project/prj_1/walkthrough-review/{action}");
            let (status, v) = call("POST", path.clone(), browser.clone(), Some(body.clone())).await;
            assert_eq!(status, 200, "{v}");
            assert_eq!(v["path"], format!("/portal/v1/orgs/org_1/collab/project/prj_1/dev.mini.browser/walkthrough-review/{action}"));
            assert_eq!(v["body"], body);
            assert_eq!(call("POST", format!("{path}?app_id=dev.mini.browser"), app.clone(), Some(body)).await.0, 404);
        }

        // the shell names the app
        let (_, v) = call("GET", "/collab/workspace/ws_1/main?app_id=dev.other.app".into(), shell.clone(), None).await;
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/workspace/ws_1/dev.other.app/main");
        assert_eq!(call("GET", "/collab/workspace/ws_1/main".into(), shell.clone(), None).await.0, 400);
        // refused before the portal is asked
        assert_eq!(call("GET", "/collab/workspace/ws_1/main?app_id=x".into(), ext, None).await.0, 403);
        assert_eq!(call("GET", "/collab/workspace/ws_1/main".into(), "nope".into(), None).await.0, 401);
        assert_eq!(call("GET", "/collab/workspace/ws_9/main".into(), app.clone(), None).await.0, 404);
        assert_eq!(call("GET", "/collab/workspace/ws_1/main?org=org_2".into(), app.clone(), None).await.0, 404);
        assert_eq!(call("GET", "/collab/org/org_1/main".into(), app.clone(), None).await.0, 400);
        // what the person keeps for themselves in a workspace; whose it is, only the portal says
        let (_, v) = call("GET", "/collab/person/ws_1/own.main?since=4".into(), app.clone(), None).await;
        assert_eq!(v["path"], "/portal/v1/orgs/org_1/collab/person/ws_1/dev.acme.board/own.main?since=4");
        assert_eq!(call("GET", "/collab/person/ws_9/own.main".into(), app.clone(), None).await.0, 404);
        assert_eq!(call("POST", "/collab/workspace/ws_1/main/nope".into(), app, Some(json!({}))).await.0, 404);
        host.shutdown.shutdown();
    }

    /// The CLI lists and disconnects accounts (a headless server has no window); connecting stays with the shell.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn the_cli_token_lists_and_disconnects_accounts_but_cannot_connect_one() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let base = format!("{}/api/v1", host.url());
        let call = |method: &'static str, path: &str, token: String, body: Option<Value>| {
            let url = format!("{base}{path}");
            async move {
                let body = body.map(|b| (serde_json::to_vec(&b).unwrap(), "application/json".to_string()));
                let r = portal::request(method, url, Some(token), body).await.unwrap();
                (r.status, serde_json::from_slice::<Value>(&r.body).unwrap_or(Value::Null))
            }
        };
        let cli = host.state.cli_token.clone();
        let (app, _) = host.state.mint_token(TokenKind::App, Some("dev.acme.board"), None, json!({}), None).unwrap();

        let (status, v) = call("GET", "/accounts", cli.clone(), None).await;
        assert_eq!((status, &v), (200, &json!([])));
        // an unknown id is the handler's not-found, not the token check's 403
        let (status, v) = call("DELETE", "/accounts/acct_nope", cli.clone(), None).await;
        assert_eq!(status, 404, "{v}");
        // connecting stays with the shell
        let (status, _) = call("POST", "/accounts", cli, Some(json!({"portalUrl": "http://127.0.0.1:1", "email": "a@b.test", "password": "x"}))).await;
        assert_eq!(status, 403);
        // an app gets neither
        assert_eq!(call("GET", "/accounts", app.clone(), None).await.0, 403);
        assert_eq!(call("DELETE", "/accounts/acct_nope", app, None).await.0, 403);
        host.shutdown.shutdown();
    }

    const DAY: i64 = 86_400_000;

    /// `GET /activity/stats` as it was before it moved off the worker: every day filtered every row.
    fn activity_stats_per_day_filter(s: &S, weeks: i64, now: i64) -> Value {
        let today = now.div_euclid(DAY);
        let first = today - weeks * 7 + 1;
        let rows = s.store.activity_day_counts(first * DAY).unwrap();
        let mut days: Vec<Value> = Vec::new();
        let mut totals: serde_json::Map<String, Value> = serde_json::Map::new();
        let mut all = 0i64;
        for d in first..=today {
            let (y, m, dd) = civil(d);
            let mut by = serde_json::Map::new();
            let mut count = 0;
            for (_, kind, n) in rows.iter().filter(|r| r.0 / DAY == d) {
                by.insert(kind.clone(), json!(n));
                count += n;
                let t = totals.get(kind).and_then(|v| v.as_i64()).unwrap_or(0);
                totals.insert(kind.clone(), json!(t + n));
            }
            all += count;
            days.push(json!({ "day": d * DAY, "date": format!("{y:04}-{m:02}-{dd:02}"), "count": count, "byActor": by }));
        }
        let (actions, allowed, denied, runs) = s.store.activity_totals(first * DAY).unwrap();
        json!({
            "weeks": weeks,
            "days": days,
            "totals": { "actions": actions, "allowed": allowed, "denied": denied, "runs": runs, "all": all },
            "byActor": totals,
        })
    }

    /// Activity rows `days_back` days before `now` (negative: after it), by three kinds of actor.
    fn seed_activity(s: &S, now: i64, days_back: &[i64]) {
        let actors = [Actor::User, Actor::System, Actor::App { app_id: "dev.acme.board".into() }];
        for (k, back) in days_back.iter().enumerate() {
            s.store
                .activity_insert(&mini_contract::ActivityEvent {
                    id: new_id("act"),
                    at: now - back * DAY - k as i64 * 1000,
                    actor: actors[k % 3].clone(),
                    app_id: None,
                    kind: if k % 2 == 0 { "action.invoke".into() } else { "decision".into() },
                    action: None,
                    summary: format!("row {k}"),
                    result: if k % 4 == 0 { "denied".into() } else { "ok".into() },
                    detail: json!({}),
                    task: if k % 5 == 0 { Some(format!("t{k}")) } else { None },
                    context: None,
                })
                .unwrap();
        }
    }

    #[test]
    fn activity_stats_answer_what_the_per_day_filter_answered() {
        let dir = tempfile::tempdir().unwrap();
        let s = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        let now = 20_000 * DAY + 12 * 3_600_000;
        for weeks in [1, 2, 20, 104] {
            assert_eq!(activity_stats_blocking(&s, weeks, now, None).unwrap(), activity_stats_per_day_filter(&s, weeks, now), "empty, {weeks} weeks");
        }
        // today (several), the days of the first week and the one before it, long ago, and tomorrow (clock skew)
        seed_activity(&s, now, &[0, 0, 0, 1, 2, 3, 6, 6, 7, 13, 140, 727, 728, 800, -1]);
        for weeks in [1, 2, 20, 104] {
            assert_eq!(activity_stats_blocking(&s, weeks, now, None).unwrap(), activity_stats_per_day_filter(&s, weeks, now), "{weeks} weeks");
        }
        let v = activity_stats_blocking(&s, 1, now, None).unwrap();
        assert_eq!((v["days"].as_array().unwrap().len(), v["totals"]["all"].as_i64()), (7, Some(8)), "{v}");
        assert_eq!(v["days"][6]["count"], 3, "{v}");
        assert!(v.get("local").is_none(), "{v}");

        // On a clock 13 hours ahead it is already tomorrow, 01:00: that day holds the three of an hour ago and before, and starts at its own midnight.
        let ahead = activity_stats_blocking(&s, 1, now, Some(&mini_store::LocalClock::parse("780").unwrap())).unwrap();
        assert_eq!(ahead["local"], true, "{ahead}");
        assert_eq!((&ahead["days"][6]["date"], ahead["days"][6]["day"].as_i64()), (&json!("2024-10-05"), Some(now - 3_600_000)), "{ahead}");
        assert_eq!(ahead["days"][6]["count"], 3, "{ahead}");
    }

    #[test]
    fn activity_windows_take_whole_stretches_and_refuse_the_rest() {
        assert_eq!(activity_windows("5:9,1:2").unwrap(), vec![(5, 9), (1, 2)]);
        for bad in ["", "5", "9:5", "5:5", "-1:5", "a:b", "1:2,", "0:8640000001", "1:2,1:2,1:2,1:2,1:2"] {
            assert!(activity_windows(bad).is_err(), "{bad}");
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn grants_and_activity_stats_are_served_from_the_blocking_pool_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let base = format!("{}/api/v1", host.url());
        let get = |path: &str, token: &str| {
            let (url, token) = (format!("{base}{path}"), token.to_string());
            async move {
                let r = portal::request("GET", url, Some(token), None).await.unwrap();
                (r.status, serde_json::from_slice::<Value>(&r.body).unwrap_or(Value::Null))
            }
        };
        let s = host.state.clone();
        for (id, app) in [("g_1", "dev.acme.board"), ("g_2", "dev.acme.board"), ("g_3", "dev.acme.notes")] {
            s.store
                .grant_insert(&mini_contract::Grant {
                    id: id.into(),
                    app_id: app.into(),
                    capability: "storage.kv".into(),
                    constraints: json!({}),
                    scope: Scope { kind: ScopeKind::User, id: None },
                    decision: RuleDecision::Allow,
                    granted_by: "user".into(),
                    created_at: now_ms(),
                    expires_at: None,
                })
                .unwrap();
        }
        seed_activity(&s, now_ms(), &[0, 0, 1, 9]);
        let shell = host.shell_token.clone();

        let (status, all) = get("/grants", &shell).await;
        assert_eq!(status, 200, "{all}");
        assert_eq!(all, to_value(&s.store.grant_list(None).unwrap()));
        let (_, board) = get("/grants?app=dev.acme.board", &shell).await;
        assert_eq!(board, to_value(&s.store.grant_list(Some("dev.acme.board")).unwrap()));
        assert_eq!(board.as_array().map(Vec::len), Some(2), "{board}");

        let before = activity_stats_per_day_filter(&s, 2, now_ms());
        let (status, stats) = get("/activity/stats?weeks=2", &shell).await;
        let after = activity_stats_per_day_filter(&s, 2, now_ms());
        assert_eq!(status, 200, "{stats}");
        assert!(stats == before || stats == after, "{stats}");
        assert_eq!(get("/activity/stats?weeks=999", &shell).await.1["days"].as_array().map(Vec::len), Some(104 * 7));

        // Two stretches on the person's clock, by the hour, with no word of any event in them.
        let now = now_ms();
        let path = format!("/activity/stats?weeks=1&tz=60&by=hour&windows={}:{},{}:{}", now - DAY / 2, now + 1, now - 100 * DAY, now - 99 * DAY);
        let (status, split) = get(&path, &shell).await;
        assert_eq!(status, 200, "{split}");
        let first = split["windows"][0]["rows"].as_array().unwrap();
        // The very events the log lists for that stretch: the two put in, and what the host noted as it started.
        let listed = get(&format!("/activity?since={}&before={}&limit=1000", now - DAY / 2, now + 1), &shell).await.1.as_array().map(Vec::len).unwrap();
        assert!(listed >= 2, "{split}");
        assert_eq!(first.iter().map(|r| r["count"].as_u64().unwrap() as usize).sum::<usize>(), listed, "{split}");
        assert!(first.iter().all(|r| (0..24).contains(&r["hour"].as_i64().unwrap())), "{split}");
        assert_eq!((&split["windows"][1]["rows"], split["oldest"].is_i64(), &split["local"]), (&json!([]), true, &json!(true)), "{split}");
        assert!(!split.to_string().contains("row "), "{split}");
        for bad in ["/activity/stats?tz=soon", "/activity/stats?windows=2:1"] {
            assert_eq!(get(bad, &shell).await.0, 400, "{bad}");
        }
        assert_eq!(get("/activity?result=denied", &shell).await.1.as_array().map(Vec::len), Some(1));
        assert_eq!(get("/activity?kind=decision&actor=user,system", &shell).await.1.as_array().map(Vec::len), Some(2));

        // still the shell's only: refused before any work is queued
        let (app, _) = s.mint_token(TokenKind::App, Some("dev.acme.board"), None, json!({}), None).unwrap();
        assert_eq!(get("/grants", &app).await.0, 403);
        assert_eq!(get("/activity/stats", &app).await.0, 403);
        assert_eq!(get("/grants", "nope").await.0, 401);
        host.shutdown.shutdown();
    }

    /// Round 259: revoking a grant that an Always made (a Trust line, `grant:<id>`) from an app's settings tells the open
    /// ledger, as every other change to a line does (`trust.changed {line}`); an install grant is no line and says nothing.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn deleting_a_grant_made_from_a_request_emits_trust_changed() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        for (id, by) in [("g_req", dispatch::GRANTED_BY_REQUEST), ("g_install", "user")] {
            s.store
                .grant_insert(&mini_contract::Grant {
                    id: id.into(),
                    app_id: "dev.acme.board".into(),
                    capability: "storage.kv".into(),
                    constraints: json!({}),
                    scope: Scope { kind: ScopeKind::User, id: None },
                    decision: RuleDecision::Allow,
                    granted_by: by.into(),
                    created_at: now_ms(),
                    expires_at: Some(now_ms() + 86_400_000),
                })
                .unwrap();
        }
        let mut rx = s.events.subscribe();
        let shell = host.shell_token.clone();
        for id in ["g_install", "g_req"] {
            let r = portal::request("DELETE", format!("{}/api/v1/grants/{id}", host.url()), Some(shell.clone()), None).await.unwrap();
            assert_eq!(r.status, 200);
        }
        let changed: Vec<Value> = std::iter::from_fn(|| rx.try_recv().ok()).filter(|e| e.kind == "trust.changed").map(|e| Value::Object(e.payload.clone())).collect();
        assert_eq!(changed, vec![json!({ "line": "grant:g_req" })]);
        host.shutdown.shutdown();
    }
}
