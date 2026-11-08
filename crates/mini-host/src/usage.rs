//! Local usage counters for Mini's own widget suggestions (AK10, docs/design/app-kinds.md § 7.3 B, DECISIONS D29 and D32).
//!
//! "Mini (usage)" suggestions come from counts kept **on this device**: how often an app was opened and how often one of its
//! actions was pressed. That is all that is stored: an app id, an action id and a number per day, for the last
//! [`limits::USAGE_DAYS`] days. Never a title, a page, a document, a query or any content; never sent to an agent, a model
//! or the network (nothing in this module can: it has no client and its only reader is `GET /api/v1/usage`).
//!
//! * The core setting `dashboard.suggestions.usage` (default on) switches it off. Off means nothing is counted and
//!   whatever was counted is deleted ([`on_settings_saved`], called when the setting is saved), so the switch is also the
//!   "clear the counters" button; `DELETE /api/v1/usage` clears without switching off.
//! * The org policy `dashboard.proactive: off` makes `GET /api/v1/usage` answer `proactive: false`; the shell then shows no
//!   suggestion of any kind (an app's as well as Mini's own).
//!
//! HTTP (shell token only): `POST /api/v1/usage/record {app, action?}`, `GET /api/v1/usage`, `DELETE /api/v1/usage`.
//! Thresholds, ledger and limits are in `ui/shell/src/state/suggestionsModel.ts`; the shared numbers are
//! `mini_contract::suggestions::limits`.

use crate::auth::Caller;
use crate::api::JsonBody;
use crate::error::{err, ApiResult};
use crate::policy;
use crate::state::{HostState, S};
use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::suggestions::limits;
use mini_contract::{now_ms, ErrorCode, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

/// Core setting: Mini's own usage suggestions (default on). Turning it off stops counting and clears the counters.
pub const SETTING: &str = "dashboard.suggestions.usage";
const NAMESPACE: &str = "core:usage";
const KEY: &str = "counters";
const DAY_MS: i64 = 86_400_000;
/// Distinct counters kept per day (an upper bound so a misbehaving shell cannot grow the row without limit).
const MAX_KEYS_PER_DAY: usize = 400;
const MAX_ID: usize = 120;

/// Is usage counting on? An absent setting is on; only an explicit `false` turns it off.
pub fn enabled(state: &HostState) -> bool {
    state.store.setting_get(SETTING).ok().flatten().and_then(|v| v.as_bool()) != Some(false)
}

fn id_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= MAX_ID && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn day_of(ms: i64) -> i64 {
    ms.div_euclid(DAY_MS)
}

/// `{"<day>": {"o": {app: n}, "a": {"app|action": n}}}`.
fn load(state: &HostState) -> Map<String, Value> {
    state.store.kv_get(NAMESPACE, KEY).ok().flatten().and_then(|v| v.get("days").and_then(Value::as_object).cloned()).unwrap_or_default()
}

fn save(state: &HostState, days: Map<String, Value>) -> MiniResult<()> {
    if days.is_empty() {
        state.store.kv_delete(NAMESPACE, KEY)?;
    } else {
        state.store.kv_set(NAMESPACE, KEY, &json!({ "days": days }))?;
    }
    Ok(())
}

/// Count one use. Returns false (and stores nothing) while usage suggestions are off.
pub fn record(state: &HostState, app: &str, action: Option<&str>, at: i64) -> MiniResult<bool> {
    if !id_ok(app) || action.is_some_and(|a| !id_ok(a)) {
        return Err(mini_contract::MiniError::invalid("app and action must be ids of letters, digits, dots, dashes and underscores"));
    }
    if !enabled(state) {
        return Ok(false);
    }
    let today = day_of(at);
    let mut days = load(state);
    days.retain(|d, _| d.parse::<i64>().is_ok_and(|d| d > today - limits::USAGE_DAYS && d <= today + 1));
    let day = days.entry(today.to_string()).or_insert_with(|| json!({ "o": {}, "a": {} }));
    let (bucket, key) = match action {
        None => ("o", app.to_string()),
        Some(a) => ("a", format!("{app}|{a}")),
    };
    let total: usize = ["o", "a"].iter().map(|b| day[*b].as_object().map_or(0, Map::len)).sum();
    let map = day[bucket].as_object_mut().expect("bucket is an object");
    if !map.contains_key(&key) && total >= MAX_KEYS_PER_DAY {
        return Ok(false);
    }
    let n = map.get(&key).and_then(Value::as_u64).unwrap_or(0);
    map.insert(key, json!(n + 1));
    save(state, days)?;
    Ok(true)
}

/// The counters of the last `limits::USAGE_WINDOW_DAYS` days, most opened first: `[{app, opens, actions: [{action, count}]}]`.
/// Empty while usage suggestions are off.
pub fn summary(state: &HostState, now: i64) -> Vec<Value> {
    if !enabled(state) {
        return Vec::new();
    }
    let from = day_of(now) - limits::USAGE_WINDOW_DAYS + 1;
    let mut opens: BTreeMap<String, u64> = BTreeMap::new();
    let mut acts: BTreeMap<String, BTreeMap<String, u64>> = BTreeMap::new();
    for (d, v) in load(state) {
        if !d.parse::<i64>().is_ok_and(|d| d >= from) {
            continue;
        }
        for (app, n) in v["o"].as_object().into_iter().flatten() {
            *opens.entry(app.clone()).or_default() += n.as_u64().unwrap_or(0);
        }
        for (k, n) in v["a"].as_object().into_iter().flatten() {
            if let Some((app, action)) = k.split_once('|') {
                *acts.entry(app.to_string()).or_default().entry(action.to_string()).or_default() += n.as_u64().unwrap_or(0);
            }
        }
    }
    let mut apps: Vec<String> = opens.keys().chain(acts.keys()).cloned().collect();
    apps.sort();
    apps.dedup();
    let mut out: Vec<Value> = apps
        .into_iter()
        .map(|app| {
            let mut actions: Vec<(String, u64)> = acts.remove(&app).map(|m| m.into_iter().collect()).unwrap_or_default();
            actions.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            json!({ "app": app, "opens": opens.get(&app).copied().unwrap_or(0), "actions": actions.into_iter().map(|(action, count)| json!({ "action": action, "count": count })).collect::<Vec<_>>() })
        })
        .collect();
    out.sort_by(|a, b| b["opens"].as_u64().cmp(&a["opens"].as_u64()).then(a["app"].as_str().cmp(&b["app"].as_str())));
    out
}

/// Delete every counter.
pub fn clear(state: &HostState) -> MiniResult<()> {
    state.store.kv_delete(NAMESPACE, KEY)?;
    Ok(())
}

/// Called when core settings are saved: switching `dashboard.suggestions.usage` off deletes what was counted.
pub fn on_settings_saved(state: &HostState, saved: &Map<String, Value>) {
    if saved.get(SETTING).and_then(Value::as_bool) == Some(false) {
        let _ = clear(state);
    }
}

/// The org's say: `dashboard.proactive` for the active context (true outside an org).
pub fn proactive(state: &HostState) -> bool {
    state.current_context().map(|c| policy::dashboard_proactive(&policy::effective(state, &c))).unwrap_or(true)
}

pub fn router(state: S) -> Router {
    Router::new().route("/api/v1/usage", get(status).delete(clear_all)).route("/api/v1/usage/record", post(record_one)).with_state(state)
}

async fn status(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    Ok(Json(json!({
        "enabled": enabled(&s), "proactive": proactive(&s),
        // Mini's Do Not Disturb, from the one reader of `dnd.enabled` / `dnd.until` (proactive::dnd_active): no suggestion is shown or taken in.
        "focus": crate::proactive::dnd_active(&s, now_ms()),
        "windowDays": limits::USAGE_WINDOW_DAYS, "apps": summary(&s, now_ms()),
    })))
}

async fn record_one(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let app = b.get("app").and_then(Value::as_str).ok_or_else(|| err(ErrorCode::InvalidInput, "app is required."))?;
    let action = b.get("action").and_then(Value::as_str);
    Ok(Json(json!({ "recorded": record(&s, app, action, now_ms())? })))
}

async fn clear_all(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    clear(&s)?;
    Ok(Json(json!({ "cleared": true })))
}
