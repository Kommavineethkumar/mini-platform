//! Surfaces at run time (AK7; docs/design/app-kinds.md § 6.2; CONTRACT § 3.15).
//!
//! What `mini-contract/src/surfaces.rs` declares, this module applies:
//!
//! * **The person's picker.** For each app, which of its surfaces are on and where a status surface sits, kept in the core
//!   setting `surfaces.<appId>` (`{<surfaceId>: {on, placement}}`). Until the person chooses, `defaultOn` decides.
//!   `GET /api/v1/surfaces` lists them with the choice applied; `PUT /api/v1/apps/{id}/surfaces/{surface}` changes one and
//!   emits `surfaces.changed`. A surface that is off costs nothing: no token, no call, and its cached data is dropped.
//! * **Status data.** `POST /api/v1/surfaces/{app}/{surface}/status` (shell token) runs the status surface's action under that
//!   surface's claim and answers validated `StatusData` (one line of at most 24 characters, an optional 0 to 1 progress, a
//!   tint, a few menu items). It refuses while the surface is off, and answers from a short cache when asked faster than half
//!   the surface's `refreshSec`.
//! * **Surface tokens.** `POST /api/v1/apps/{id}/token {surface}` mints an app token whose `meta.surface` names a surface that
//!   is on. Its holder gets only what that surface lists in `needs`: capability calls are narrowed ([`check_call`]), the
//!   worker calls of an action it invokes are narrowed too ([`narrow`], through a task-local claim), and every route outside
//!   capabilities, actions and events is refused ([`guard_route`]).
//!
//! A surface only ever has less than its app: `needs` is checked against the app's own declaration at install, and the app's
//! own declaration and the person's grant are still checked after the narrowing.

use crate::auth::Caller;
use crate::error::{err, forbidden, ApiResult};
use crate::state::{HostState, S};
use crate::{apps, dispatch};
use axum::extract::{Path, State};
use axum::http::request::Parts;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use mini_contract::surfaces::{denied_message, surface_allows, SurfaceDef, STATUS_TEXT_MAX};
use mini_contract::{
    Actor, BoxFuture, CapOutput, Context, ErrorCode, Event, HostEnv, InstalledApp, InvokeRequest, InvokeResponse, MiniError, MiniResult,
};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const SETTING_PREFIX: &str = "surfaces.";

fn setting_key(app_id: &str) -> String {
    format!("{SETTING_PREFIX}{app_id}")
}

// ---------------------------------------------------------------- the person's choice

/// The raw choice record of an app: `{<surfaceId>: {on?, placement?}}`.
fn choices(state: &HostState, app_id: &str) -> Map<String, Value> {
    state.setting_cached(&setting_key(app_id)).ok().flatten().and_then(|v| v.as_object().cloned()).unwrap_or_default()
}

/// Is the surface on? The person's switch, else the app's `defaultOn`.
pub fn is_on(def: &SurfaceDef, choice: Option<&Value>) -> bool {
    choice.and_then(|c| c.get("on")).and_then(Value::as_bool).unwrap_or(def.default_on)
}

/// Where a status surface sits: the person's choice if the surface offers it, else its first placement.
pub fn placement_of(def: &SurfaceDef, choice: Option<&Value>) -> Option<String> {
    if def.kind != "status" {
        return None;
    }
    let offered = def.placements();
    let chosen = choice.and_then(|c| c.get("placement")).and_then(Value::as_str).filter(|p| offered.iter().any(|o| o == p));
    Some(chosen.map(String::from).unwrap_or_else(|| offered[0].clone()))
}

fn info(def: &SurfaceDef, choice: Option<&Value>) -> Value {
    json!({
        "id": def.id, "type": def.kind, "title": def.title, "description": def.description,
        "view": def.view, "section": def.section,
        "privacy": def.privacy.clone().unwrap_or_else(|| "private".into()),
        "refreshSec": def.refresh_secs(),
        "placements": if def.kind == "status" { json!(def.placements()) } else { json!([]) },
        "placement": placement_of(def, choice),
        "on": is_on(def, choice), "defaultOn": def.default_on,
        "placed": def.is_placed_by_shell(),
        "needs": def.needs,
    })
}

/// Every enabled app of the current context that declares surfaces: `[{appId, name, surfaces}]`.
pub fn list_json(state: &HostState) -> MiniResult<Vec<Value>> {
    let ctx = state.current_context()?;
    let mut out = Vec::new();
    for app in apps::visible_apps(state, &ctx)? {
        if !app.enabled || app.manifest.surfaces.is_empty() {
            continue;
        }
        let ch = choices(state, &app.id);
        let surfaces: Vec<Value> = app.manifest.surfaces.iter().map(|d| info(d, ch.get(&d.id))).collect();
        out.push(json!({ "appId": app.id, "name": app.manifest.name, "surfaces": surfaces }));
    }
    Ok(out)
}

fn enabled_app(state: &HostState, app_id: &str) -> MiniResult<InstalledApp> {
    let app = apps::find_app(state, app_id)?.ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    if !app.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", app.manifest.name)));
    }
    Ok(app)
}

fn surface_of<'a>(app: &'a InstalledApp, surface: &str) -> MiniResult<&'a SurfaceDef> {
    app.manifest.surface(surface).ok_or_else(|| MiniError::not_found(format!("{} has no surface called {surface}.", app.manifest.name)))
}

fn off_error(app: &InstalledApp, def: &SurfaceDef) -> MiniError {
    MiniError::new(ErrorCode::Conflict, format!("The {} surface of {} is turned off.", def.title, app.manifest.name)).with_detail(json!({ "reason": "surface_off", "surface": def.id }))
}

// ---------------------------------------------------------------- routes

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/surfaces", get(list))
        .route("/api/v1/apps/{id}/surfaces/{surface}", put(set))
        .route("/api/v1/surfaces/{app}/{surface}/status", post(status))
        .with_state(state)
}

async fn list(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let rows = tokio::task::spawn_blocking(move || list_json(&s))
        .await
        .map_err(|e| err(ErrorCode::Internal, format!("Surfaces list failed: {e}")))??;
    Ok(Json(Value::Array(rows)))
}

/// `PUT /api/v1/apps/{id}/surfaces/{surface}` `{on?: bool, placement?: string}`: the person's switch and placement.
async fn set(State(s): State<S>, c: Caller, Path((id, surface)): Path<(String, String)>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let app = apps::find_app(&s, &id)?.ok_or_else(|| err(ErrorCode::NotFound, "That app is not installed."))?;
    let def = surface_of(&app, &surface)?.clone();
    let mut all = choices(&s, &app.id);
    let mut mine = all.get(&def.id).and_then(Value::as_object).cloned().unwrap_or_default();
    if let Some(on) = body.get("on") {
        let Some(on) = on.as_bool() else { return Err(err(ErrorCode::InvalidInput, "on must be true or false.")) };
        mine.insert("on".into(), json!(on));
    }
    if let Some(p) = body.get("placement") {
        if !p.is_null() {
            let ok = def.kind == "status" && p.as_str().is_some_and(|p| def.placements().iter().any(|o| o == p));
            if !ok {
                return Err(err(ErrorCode::InvalidInput, format!("{} cannot be placed at {p}; it offers: {}.", def.title, def.placements().join(", "))));
            }
            mine.insert("placement".into(), p.clone());
        } else {
            mine.remove("placement");
        }
    }
    let choice = Value::Object(mine);
    all.insert(def.id.clone(), choice.clone());
    s.store.setting_set(&setting_key(&app.id), &Value::Object(all))?;
    let on = is_on(&def, Some(&choice));
    if !on {
        // A surface that is off keeps nothing: the next time it is turned on it looks afresh.
        forget(&app.id, &def.id);
    }
    s.emit(Event::new("surfaces.changed", json!({ "appId": app.id, "surface": def.id, "on": on })));
    Ok(Json(info(&def, Some(&choice))))
}

// ---------------------------------------------------------------- status data

struct Cached {
    at: Instant,
    data: Value,
}
type CacheMap = Mutex<HashMap<(String, String), Cached>>;

fn cache() -> &'static CacheMap {
    static C: OnceLock<CacheMap> = OnceLock::new();
    C.get_or_init(Default::default)
}

fn forget(app_id: &str, surface: &str) {
    cache().lock().unwrap().remove(&(app_id.to_string(), surface.to_string()));
}

/// The least time between two runs of a status action: half its refresh span, and never under a second.
fn floor_of(def: &SurfaceDef) -> Duration {
    Duration::from_millis((def.refresh_secs() as u64 * 500).max(1000))
}

async fn status(State(s): State<S>, c: Caller, Path((app_id, surface)): Path<(String, String)>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let app = enabled_app(&s, &app_id)?;
    let def = surface_of(&app, &surface)?.clone();
    if def.kind != "status" {
        return Err(err(ErrorCode::InvalidInput, format!("{} is not a status surface.", def.title)));
    }
    if !is_on(&def, choices(&s, &app.id).get(&def.id)) {
        forget(&app.id, &def.id);
        return Err(off_error(&app, &def).into());
    }
    let key = (app.id.clone(), def.id.clone());
    if let Some(hit) = cache().lock().unwrap().get(&key).filter(|h| h.at.elapsed() < floor_of(&def)) {
        return Ok(Json(json!({ "appId": app.id, "surface": def.id, "cached": true, "data": hit.data })));
    }
    let action = def.action.clone().unwrap_or_default();
    let claim = Claim::new(&app, &def);
    let req = InvokeRequest { action, input: json!({}), context: None, task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
    let resp = with_claim(claim, dispatch::invoke(&s, Actor::App { app_id: app.id.clone() }, req)).await?;
    let output = match resp {
        InvokeResponse::Ok { output, .. } => output,
        InvokeResponse::Denied { error, .. } => return Err(error.into()),
        InvokeResponse::Pending { .. } => return Err(err(ErrorCode::Conflict, "The status of this surface waits for an approval. Open the app to answer it.")),
    };
    let data = status_data(&output, &app).map_err(|m| err(ErrorCode::InvalidInput, format!("{} answered a status the shell cannot draw: {m}", app.manifest.name)))?;
    // The surface may have been turned off while the action ran: do not keep (or hand out) its answer then.
    if !is_on(&def, choices(&s, &app.id).get(&def.id)) {
        return Err(off_error(&app, &def).into());
    }
    cache().lock().unwrap().insert(key, Cached { at: Instant::now(), data: data.clone() });
    Ok(Json(json!({ "appId": app.id, "surface": def.id, "cached": false, "data": data })))
}

/// Validate and clean what a status action returned. Unknown keys are dropped; anything the shell could not draw is an error
/// (a sentence for the app's author), never a silent truncation.
pub fn status_data(v: &Value, app: &InstalledApp) -> Result<Value, String> {
    let o = v.as_object().ok_or("it must be an object")?;
    let text = o.get("text").and_then(Value::as_str).ok_or("text is required")?.trim().to_string();
    if text.is_empty() || text.chars().count() > STATUS_TEXT_MAX {
        return Err(format!("text must be 1 to {STATUS_TEXT_MAX} characters"));
    }
    let mut out = Map::new();
    out.insert("text".into(), json!(text));
    if let Some(i) = o.get("icon").filter(|i| !i.is_null()) {
        let i = i.as_str().filter(|i| !i.is_empty() && i.len() <= 40 && i.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')).ok_or("icon must be an icon name such as cpu")?;
        out.insert("icon".into(), json!(i));
    }
    if let Some(t) = o.get("tooltip").filter(|t| !t.is_null()) {
        let t = t.as_str().filter(|t| t.chars().count() <= 120).ok_or("tooltip must be at most 120 characters")?;
        out.insert("tooltip".into(), json!(t));
    }
    if let Some(p) = o.get("progress").filter(|p| !p.is_null()) {
        let p = p.as_f64().filter(|p| p.is_finite() && (0.0..=1.0).contains(p)).ok_or("progress must be a number from 0 to 1")?;
        out.insert("progress".into(), json!((p * 1000.0).round() / 1000.0));
    }
    if let Some(t) = o.get("tint").filter(|t| !t.is_null()) {
        let t = t.as_str().filter(|t| matches!(*t, "accent" | "ok" | "warn" | "danger")).ok_or("tint must be accent, ok, warn or danger")?;
        out.insert("tint".into(), json!(t));
    }
    if let Some(m) = o.get("menu").filter(|m| !m.is_null()) {
        let items = m.as_array().filter(|a| a.len() <= 5).ok_or("menu must be a list of at most 5 items")?;
        let mut clean = Vec::new();
        for it in items {
            let id = it.get("id").and_then(Value::as_str).filter(|x| !x.is_empty() && x.len() <= 40).ok_or("each menu item needs an id")?;
            let label = it.get("label").and_then(Value::as_str).filter(|x| !x.trim().is_empty() && x.chars().count() <= 40).ok_or("each menu item needs a label of at most 40 characters")?;
            let view = it.get("view").and_then(Value::as_str).filter(|v| app.manifest.views.iter().any(|x| x.id == *v)).ok_or("each menu item opens one of the app's views: name it in view")?;
            clean.push(json!({ "id": id, "label": label.trim(), "view": view }));
        }
        out.insert("menu".into(), Value::Array(clean));
    }
    Ok(Value::Object(out))
}

// ---------------------------------------------------------------- claims and narrowing

/// A surface's claim on a call: who, and what the surface lists.
#[derive(Clone)]
pub struct Claim {
    pub app_id: String,
    pub app_name: String,
    pub surface: SurfaceDef,
}

impl Claim {
    pub fn new(app: &InstalledApp, def: &SurfaceDef) -> Self {
        Claim { app_id: app.id.clone(), app_name: app.manifest.name.clone(), surface: def.clone() }
    }

    /// `Ok` when the surface lists `capability` (and the field or `manage` flag the call uses); else the `forbidden` error.
    pub fn check(&self, capability: &str, op: &str, args: &Value) -> MiniResult<()> {
        // A helper started in the workspace folder reaches its files, so the surface must list `host.fs` as well.
        if crate::service::asks_workspace(capability, op, args) {
            self.check("host.fs", "stat", &Value::Null)?;
        }
        surface_allows(&self.surface, capability, op, args).map_err(|d| {
            MiniError::forbidden(denied_message(&self.app_name, &self.surface, capability, &d))
                .with_detail(json!({ "reason": d.reason(), "surface": self.surface.id, "capability": capability }))
        })
    }
}

tokio::task_local! {
    static CLAIM: Option<Claim>;
}

/// Run `f` so that the worker calls of any action it invokes are narrowed to `claim`.
pub async fn with_claim<F: std::future::Future>(claim: Claim, f: F) -> F::Output {
    CLAIM.scope(Some(claim), f).await
}

/// The id of the surface a background run travels under (`bgwork.rs`).
pub const BACKGROUND: &str = "background";

/// Whether an action runs under its own app's permissions although the call comes from a claim: a **background run** reading from
/// another app (CONTRACT § 3.15 "Reading another app"). `target` is the app the action belongs to, `reads_only` its declared
/// `sideEffect: "none"`. The caller was already held to its claim (`actions.invoke` listed) and to the actions its manifest names.
pub fn reads_another_app_in_background(target: &str, reads_only: bool) -> bool {
    reads_only && current_claim().is_some_and(|c| c.surface.id == BACKGROUND && c.app_id != target)
}

/// Run `f` with no claim: see [`reads_another_app_in_background`].
pub async fn without_claim<F: std::future::Future>(f: F) -> F::Output {
    CLAIM.scope(None, f).await
}

/// The claim of the call being served, if it runs under one.
pub fn current_claim() -> Option<Claim> {
    CLAIM.try_with(|c| c.clone()).ok().flatten()
}

/// The claim of a surface token, from the installed manifest (never from what the token holder says).
pub fn claim_of(state: &HostState, caller: &Caller) -> MiniResult<Option<Claim>> {
    Ok(claim_with_install(state, caller)?.map(|(claim, _)| claim))
}

fn claim_with_install(state: &HostState, caller: &Caller) -> MiniResult<Option<(Claim, InstalledApp)>> {
    let Some(surface) = caller.surface.as_deref() else { return Ok(None) };
    let app_id = caller.app_id.as_deref().ok_or_else(|| MiniError::forbidden("A surface token belongs to an app."))?;
    let app = match caller.view_authority.as_ref() {
        Some(view) => view.app(state, app_id)?,
        None => enabled_app(state, app_id)?,
    };
    let def = surface_of(&app, surface)?;
    if !is_on(def, choices(state, &app.id).get(&def.id)) {
        return Err(off_error(&app, def));
    }
    Ok(Some((Claim::new(&app, def), app)))
}

/// `POST /cap/{capability}/{op}` with a surface token: the surface must list what the call uses.
pub fn check_call(state: &HostState, caller: &Caller, capability: &str, op: &str, args: &Value) -> MiniResult<()> {
    match claim_of(state, caller)? {
        Some(c) => c.check(capability, op, args),
        None => Ok(()),
    }
}

/// `POST /actions/invoke` with a surface token: an action of the app itself, or of another app only when the surface lists
/// `actions.invoke`. Returns the claim to run the action under, so its worker calls are narrowed too.
pub fn claim_for_invoke(state: &HostState, caller: &Caller, action: &str) -> MiniResult<Option<Claim>> {
    let Some((claim, app)) = claim_with_install(state, caller)? else { return Ok(None) };
    if app.manifest.action(action).is_none() {
        claim.check("actions.invoke", "invoke", &Value::Null)?;
    }
    Ok(Some(claim))
}

/// Routes a surface token may reach: capabilities (narrowed), actions, events, the host status, the policy, its own settings
/// (read) and request waits. Everything else needs the app's full token or the shell.
pub fn route_allowed(path: &str, method: &str, app_id: &str) -> bool {
    let p = path.trim_end_matches('/');
    p.starts_with("/api/v1/cap/")
        || matches!(p, "/api/v1/actions/invoke" | "/api/v1/actions/ui-result" | "/api/v1/events" | "/api/v1/status" | "/api/v1/policy")
        || (p.starts_with("/api/v1/requests/") && p.ends_with("/wait"))
        || (method == "GET" && p == format!("/api/v1/apps/{app_id}/settings"))
}

/// Refuse a surface token on a route outside [`route_allowed`]. Called by the `Caller` extractor.
pub fn guard_route(caller: &Caller, parts: &Parts) -> Result<(), crate::error::ApiError> {
    if caller.surface.is_none() {
        return Ok(());
    }
    let app = caller.app_id.as_deref().unwrap_or_default();
    // Under `nest("/api/v1", ..)` the request's own path has the prefix stripped; put it back for the one allowlist.
    let raw = parts.uri.path();
    let path = if raw.starts_with("/api/v1/") { raw.to_string() } else { format!("/api/v1{raw}") };
    if route_allowed(&path, parts.method.as_str(), app) {
        Ok(())
    } else {
        Err(forbidden("This token belongs to one surface of an app: it can use that surface's capabilities, actions and events, nothing else."))
    }
}

/// `POST /apps/{id}/token {surface}`: the `meta.surface` claim, only for a surface the app declares and the person has on.
pub fn token_claim(state: &HostState, app: &InstalledApp, body: &Value) -> MiniResult<Option<String>> {
    let Some(sid) = body.get("surface").and_then(Value::as_str) else { return Ok(None) };
    let def = surface_of(app, sid)?;
    if !is_on(def, choices(state, &app.id).get(&def.id)) {
        return Err(off_error(app, def));
    }
    Ok(Some(def.id.clone()))
}

/// Wrap `env` so the capability calls of a worker running under a claim are narrowed to it. Without a claim, `env` itself.
pub fn narrow(env: Arc<dyn HostEnv>) -> Arc<dyn HostEnv> {
    match current_claim() {
        Some(claim) => Arc::new(NarrowedEnv { inner: env, claim }),
        None => env,
    }
}

struct NarrowedEnv {
    inner: Arc<dyn HostEnv>,
    claim: Claim,
}

impl HostEnv for NarrowedEnv {
    fn profile_dir(&self) -> std::path::PathBuf {
        self.inner.profile_dir()
    }
    fn workspace_folder(&self, context: &Context) -> Option<std::path::PathBuf> {
        self.inner.workspace_folder(context)
    }
    fn personal_workspace_unbound(&self, context: &Context) -> bool {
        self.inner.personal_workspace_unbound(context)
    }
    fn downloads_dir(&self) -> Option<std::path::PathBuf> {
        self.inner.downloads_dir()
    }
    fn emit(&self, event: Event) {
        self.inner.emit(event)
    }
    fn log_activity(&self, event: mini_contract::ActivityEvent) {
        self.inner.log_activity(event)
    }
    fn kv_get(&self, namespace: &str, key: &str) -> MiniResult<Option<Value>> {
        self.inner.kv_get(namespace, key)
    }
    fn kv_set(&self, namespace: &str, key: &str, value: &Value) -> MiniResult<()> {
        self.inner.kv_set(namespace, key, value)
    }
    fn kv_compare_exchange(&self, namespace: &str, key: &str, expected: Option<&Value>, value: Option<&Value>) -> MiniResult<bool> {
        self.inner.kv_compare_exchange(namespace, key, expected, value)
    }
    fn kv_delete(&self, namespace: &str, key: &str) -> MiniResult<()> {
        self.inner.kv_delete(namespace, key)
    }
    fn kv_list(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<String>> {
        self.inner.kv_list(namespace, prefix)
    }
    fn vault_secret(&self, item_id: &str, field: &str) -> MiniResult<String> {
        self.inner.vault_secret(item_id, field)
    }
    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        // A worker under a claim calls other actions only if the surface lists `actions.invoke`; the claim follows into them.
        let gate = self.claim.check("actions.invoke", "invoke", &Value::Null);
        let (inner, claim) = (self.inner.clone(), self.claim.clone());
        Box::pin(async move {
            gate?;
            with_claim(claim, inner.invoke(actor, request)).await
        })
    }
    fn cap(&self, actor: Actor, app_id: String, context: Context, capability: String, op: String, args: Value) -> BoxFuture<'static, MiniResult<CapOutput>> {
        match self.claim.check(&capability, &op, &args) {
            Ok(()) => self.inner.cap(actor, app_id, context, capability, op, args),
            Err(e) => Box::pin(async move { Err(e) }),
        }
    }
    fn ask(&self, request: mini_contract::ApprovalRequest, wait_ms: u64) -> BoxFuture<'static, MiniResult<mini_contract::ApprovalRequest>> {
        self.inner.ask(request, wait_ms)
    }
    fn app_settings(&self, app_id: &str, context: &Context) -> MiniResult<Value> {
        self.inner.app_settings(app_id, context)
    }
    fn person_country(&self) -> Option<String> {
        self.inner.person_country()
    }
    fn org_policy(&self, context: &Context) -> Value {
        self.inner.org_policy(context)
    }
    fn widget_push(&self, app_id: &str, context: &Context, widget: &str, input: &Value, data: Value) -> MiniResult<Value> {
        self.inner.widget_push(app_id, context, widget, input, data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn def(json: Value) -> SurfaceDef {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn the_persons_switch_beats_default_on() {
        let d = def(json!({ "id": "s", "type": "status", "title": "S", "action": "a.b.v1", "defaultOn": true, "placement": ["sidebar-footer", "topbar"] }));
        assert!(is_on(&d, None));
        assert!(!is_on(&d, Some(&json!({ "on": false }))));
        let off = def(json!({ "id": "s", "type": "status", "title": "S", "action": "a.b.v1" }));
        assert!(!is_on(&off, None));
        assert!(is_on(&off, Some(&json!({ "on": true }))));
        assert_eq!(placement_of(&d, None).as_deref(), Some("sidebar-footer"));
        assert_eq!(placement_of(&d, Some(&json!({ "placement": "topbar" }))).as_deref(), Some("topbar"));
        assert_eq!(placement_of(&d, Some(&json!({ "placement": "nowhere" }))).as_deref(), Some("sidebar-footer"));
        assert_eq!(placement_of(&def(json!({ "id": "p", "type": "settings-page", "title": "P", "view": "v" })), None), None);
    }

    #[test]
    fn surface_tokens_reach_only_capabilities_actions_and_events() {
        let id = "dev.t.a";
        for p in ["/api/v1/cap/host.metrics/snapshot", "/api/v1/actions/invoke", "/api/v1/events", "/api/v1/status", "/api/v1/requests/req_1/wait"] {
            assert!(route_allowed(p, "POST", id), "{p}");
        }
        assert!(route_allowed("/api/v1/apps/dev.t.a/settings", "GET", id));
        for (p, m) in [
            ("/api/v1/apps/dev.t.a/settings", "PUT"), ("/api/v1/apps/dev.t.b/settings", "GET"), ("/api/v1/grants", "GET"), ("/api/v1/surfaces", "GET"),
            ("/api/v1/apps/dev.t.a/token", "POST"), ("/api/v1/service/dev.t.a/x/y", "POST"), ("/api/v1/ws/pty/1", "GET"), ("/api/v1/settings", "PUT"),
        ] {
            assert!(!route_allowed(p, m, id), "{m} {p}");
        }
    }

    #[test]
    fn status_data_is_one_short_line_and_nothing_else_leaks() {
        let app: InstalledApp = serde_json::from_value(json!({
            "id": "dev.t.a", "version": "1.0.0", "scope": { "kind": "user" }, "enabled": true, "required": false, "source": "file", "sha256": "x", "installedAt": 0, "dir": "/tmp/x",
            "manifest": { "schema": "mini.app/v1", "id": "dev.t.a", "name": "A", "version": "1.0.0", "publisher": { "id": "t", "name": "T" },
                          "entry": { "ui": "ui/index.html" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }] }
        }))
        .unwrap();
        let ok = status_data(&json!({ "text": " CPU 12% ", "icon": "cpu", "progress": 0.1234567, "tint": "ok", "secret": "dropped",
                                      "menu": [{ "id": "o", "label": "Open", "view": "main", "extra": 1 }] }), &app).unwrap();
        assert_eq!(ok, json!({ "text": "CPU 12%", "icon": "cpu", "progress": 0.123, "tint": "ok", "menu": [{ "id": "o", "label": "Open", "view": "main" }] }));
        for (bad, why) in [
            (json!({}), "text is required"), (json!({ "text": "" }), "1 to 24"), (json!({ "text": "x".repeat(25) }), "1 to 24"),
            (json!({ "text": "a", "progress": 2 }), "0 to 1"), (json!({ "text": "a", "tint": "pink" }), "tint"),
            (json!({ "text": "a", "icon": "Bad Icon" }), "icon"), (json!("text"), "object"),
            (json!({ "text": "a", "menu": [{ "id": "o", "label": "Open", "view": "nope" }] }), "view"),
        ] {
            let e = status_data(&bad, &app).unwrap_err();
            assert!(e.contains(why), "{bad}: {e}");
        }
    }

    #[test]
    fn a_surface_starts_a_helper_in_the_workspace_only_when_it_lists_host_fs() {
        let claim = |needs: Value| Claim {
            app_id: "dev.t.a".into(),
            app_name: "A".into(),
            surface: def(json!({ "id": "s", "type": "status", "title": "S", "action": "a.b.v1", "needs": needs })),
        };
        let (plain, workspace) = (json!({ "id": "ls", "command": "x" }), json!({ "id": "ls", "command": "x", "workspace": true }));
        assert!(claim(json!(["host.service"])).check("host.service", "start", &plain).is_ok());
        let e = claim(json!(["host.service"])).check("host.service", "start", &workspace).unwrap_err();
        assert_eq!((e.code, &e.detail.unwrap()["capability"]), (ErrorCode::Forbidden, &json!("host.fs")));
        assert!(claim(json!(["host.service", "host.fs"])).check("host.service", "start", &workspace).is_ok());
    }

    #[test]
    fn a_status_action_cannot_be_run_faster_than_half_its_refresh() {
        let d = def(json!({ "id": "s", "type": "status", "title": "S", "action": "a.b.v1", "refreshSec": 5 }));
        assert_eq!(floor_of(&d), Duration::from_millis(2500));
        let fast = def(json!({ "id": "s", "type": "status", "title": "S", "action": "a.b.v1", "refreshSec": 2 }));
        assert_eq!(floor_of(&fast), Duration::from_millis(1000));
    }
}
