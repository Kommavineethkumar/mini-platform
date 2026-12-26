//! Proactive top-bar activities: the trigger engine (docs/design/app-kinds.md § 7.5, AK18; CONTRACT § 3.11 "Proactive activities").
//!
//! An app declares `topbar.activities[]` with `triggers[]`; **the host evaluates them**, so the app need not be open and none of its
//! code decides anything. This module follows the host's event stream, turns an event the allowlist knows
//! ([`mini_contract::events_allowlist`]: the app's own `app.event`, its `schedule.fired`, and the host events third-party code may
//! see) into a [`TriggerEvent`], asks the pure decision in `mini_contract::topbar_activities` and, when it says start, emits an
//! ordinary `island.activity` event. The shell's registry and both presenters (the Island app and the built-in island) then show it
//! like any Live Activity; a press comes back through § 3.11. Nothing here keeps state the shell needs: a restarted host loses only
//! its rate-limit memory.
//!
//! What the person and the organisation control (read at every decision, never cached):
//!
//! * Do Not Disturb, core settings `dnd.enabled` and `dnd.until` (only `urgent` passes);
//! * per app, core setting `topbar.alerts` = `{ "<appId>": { muted?, urgent?, off?: ["<activity>/<trigger>"] } }`: mute, "allow urgent
//!   alerts", and per-trigger switches;
//! * consent: an install-review line (`topbar.alerts`, stored as a grant) for third-party apps; bundled first-party apps start on;
//! * org policy `topbar.proactive` (`false` or `"off"` turns every proactive alert off in the organisation's workspaces).
//!
//! HTTP (shell and CLI): `GET /api/v1/proactive` lists each app's activities, switches and the counters of what was dropped.
//! Limits and the order of checks are in `mini_contract::topbar_activities`; this file only supplies the facts.

use crate::auth::Caller;
use crate::error::ApiResult;
use crate::state::S;
use crate::{apps, policy};
use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use mini_contract::events_allowlist::{self, EventScope, Incoming};
use mini_contract::topbar_activities::{self as ta, ActivityDecl, Gate, Ledger, Source, TriggerEvent, Verdict, CONSENT_ID};
use mini_contract::{now_ms, Context, Event, InstalledApp, RuleDecision};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

/// Do Not Disturb is Mini's one switch for the person: `dnd.enabled` (bool) and `dnd.until` (ms, optional end), the same two
/// settings the native notifications read (`delivery::mini_dnd`). While it is on only `urgent` gets through.
pub const SETTING_DND: &str = crate::delivery::MINI_DND_ENABLED;
pub const SETTING_DND_UNTIL: &str = crate::delivery::MINI_DND_UNTIL;
pub const SETTING_ALERTS: &str = "topbar.alerts";

/// The engine's memory: rate limits, what is live, and what was dropped. In memory only.
#[derive(Default)]
pub struct Hub {
    ledger: Mutex<Ledger>,
}

impl Hub {
    pub fn lock(&self) -> std::sync::MutexGuard<'_, Ledger> {
        self.ledger.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// `app -> reason -> count` of what was dropped (the app's diagnostics).
    pub fn dropped(&self) -> Value {
        self.lock().dropped_json()
    }
}

// ---------------------------------------------------------------- what the person chose

/// One app's switches from the core setting `topbar.alerts`.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct AppPrefs {
    pub muted: bool,
    pub urgent: bool,
    /// `<activity>/<trigger>` keys the person switched off.
    pub off: HashSet<String>,
}

pub fn dnd(state: &S) -> bool {
    dnd_active(state, now_ms())
}

/// **The** question "is Mini's Do Not Disturb on at `now`?" for everything in the host that holds things back: top-bar alerts (here),
/// native notifications (`delivery.rs` asks `delivery::mini_dnd`, which this calls, so there is one reader of `dnd.enabled` and
/// `dnd.until`) and the widget-suggestion gate. On when `dnd.enabled` is true, or `dnd.until` is still ahead.
pub fn dnd_active(state: &crate::state::HostState, now: i64) -> bool {
    crate::delivery::mini_dnd(state, now)
}

/// The checks `PUT /api/v1/settings` makes on the two keys: `dnd.enabled` is a switch, `dnd.until` a time; `topbar.alerts` is an object per app id
/// (`{muted?: bool, urgent?: bool, off?: ["activity/trigger", ...]}`), small enough to read on every event.
pub fn validate_setting(key: &str, v: &Value) -> Result<(), crate::error::ApiError> {
    use mini_contract::{ErrorCode, MiniError};
    let bad = |m: &str| Err(crate::error::ApiError(MiniError::new(ErrorCode::InvalidInput, m.to_string())));
    if v.is_null() {
        return Ok(());
    }
    if key == SETTING_DND {
        return if v.is_boolean() { Ok(()) } else { bad("dnd.enabled must be true or false.") };
    }
    if key == SETTING_DND_UNTIL {
        return if v.as_i64().is_some_and(|t| t > 0) { Ok(()) } else { bad("dnd.until is a time in milliseconds since 1970.") };
    }
    if key == crate::delivery::MINI_DND_THROUGH {
        let ok = v.as_array().is_some_and(|l| l.len() <= 200 && l.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 200)));
        return if ok { Ok(()) } else { bad("dnd.through is a list of app ids.") };
    }
    let Some(map) = v.as_object() else { return bad("topbar.alerts must be an object with one entry per app.") };
    if map.len() > 200 || v.to_string().len() > 64 * 1024 {
        return bad("topbar.alerts is too large.");
    }
    for (app, p) in map {
        let Some(o) = p.as_object() else { return bad("Each app's alert choices must be an object.") };
        if app.len() > 100 {
            return bad("An app id is too long.");
        }
        for (k, val) in o {
            let ok = match k.as_str() {
                "muted" | "urgent" => val.is_boolean(),
                "off" => val.as_array().is_some_and(|l| l.len() <= 64 && l.iter().all(|x| x.as_str().is_some_and(|t| t.len() <= 140))),
                _ => false,
            };
            if !ok {
                return bad("An app's alert choices are muted, urgent (true or false) and off (a list of activity/trigger).");
            }
        }
    }
    Ok(())
}

pub fn prefs_of(alerts: &Value, app_id: &str) -> AppPrefs {
    let Some(o) = alerts.get(app_id).and_then(Value::as_object) else { return AppPrefs::default() };
    AppPrefs {
        muted: o.get("muted").and_then(Value::as_bool) == Some(true),
        urgent: o.get("urgent").and_then(Value::as_bool) == Some(true),
        off: o.get("off").and_then(Value::as_array).into_iter().flatten().filter_map(|v| v.as_str().map(String::from)).collect(),
    }
}

fn alerts(state: &S) -> Value {
    state.store.setting_get(SETTING_ALERTS).ok().flatten().filter(Value::is_object).unwrap_or_else(|| json!({}))
}

/// Did the person (install review) or Mini (a bundled app) allow this app to show alerts?
pub fn consent(state: &S, app: &InstalledApp) -> bool {
    let row = state.store.grant_list(Some(&app.id)).ok().and_then(|g| g.into_iter().find(|g| g.capability == CONSENT_ID && g.scope == app.scope));
    match row {
        Some(g) => g.decision == RuleDecision::Allow,
        None => apps::is_first_party(app),
    }
}

fn gate_for(state: &S, app: &InstalledApp, ctx: &Context, a: &ActivityDecl, trig_id: &str, prefs: &AppPrefs, dnd_on: bool) -> Gate {
    let first = apps::is_first_party(app);
    Gate {
        policy_off: !policy::proactive_allowed(&policy::effective(state, ctx)),
        dnd: dnd_on,
        muted: prefs.muted,
        trigger_off: prefs.off.contains(&format!("{}/{}", a.id, trig_id)),
        consent: consent(state, app),
        urgent_ok: first || prefs.urgent,
    }
}

// ---------------------------------------------------------------- events in, activities out

/// The engine's view of an allowlisted event: where it came from, its name and the object templates and `when` read.
pub fn trigger_event(i: &Incoming) -> TriggerEvent {
    match i.spec.id {
        "app.event" => TriggerEvent {
            source: Source::App,
            name: i.payload.get("name").and_then(Value::as_str).unwrap_or_default().to_string(),
            data: i.payload.get("data").filter(|d| d.is_object()).cloned().unwrap_or_else(|| json!({})),
        },
        "schedule.fired" => TriggerEvent { source: Source::Schedule, name: i.payload.get("id").and_then(Value::as_str).unwrap_or_default().to_string(), data: i.payload.clone() },
        other => TriggerEvent { source: Source::Host, name: other.to_string(), data: i.payload.clone() },
    }
}

fn emit(state: &S, app_id: &str, body: Value) {
    let mut payload = json!({ "v": 1, "appId": app_id });
    if let (Some(p), Some(b)) = (payload.as_object_mut(), body.as_object()) {
        p.extend(b.clone());
    }
    state.emit(Event::new("island.activity", payload).for_app(app_id));
}

/// Run one event through every app it concerns. Pure decisions come from `mini_contract::topbar_activities`.
pub fn handle_event(state: &S, ev: &Event) {
    let Some(incoming) = events_allowlist::from_host_event(ev) else { return };
    let Ok(ctx) = state.current_context() else { return };
    // Own-app events concern one app; host events concern every app that listens to them.
    let candidates: Vec<InstalledApp> = match (incoming.spec.scope, incoming.about.as_deref()) {
        (EventScope::OwnApp, Some(id)) => apps::visible_app(state, &ctx, id).ok().flatten().into_iter().collect(),
        (EventScope::OwnApp, None) => return,
        (EventScope::Host, _) => apps::visible_apps(state, &ctx).unwrap_or_default(),
    };
    let te = trigger_event(&incoming);
    let now = now_ms();
    for app in candidates.into_iter().filter(|a| a.enabled && incoming.for_app(&a.id).is_some()) {
        run_app(state, &ctx, &app, &te, now);
    }
}

fn run_app(state: &S, ctx: &Context, app: &InstalledApp, te: &TriggerEvent, now: i64) {
    let acts = app.manifest.proactive_activities();
    if acts.is_empty() {
        return;
    }
    let prefs = prefs_of(&alerts(state), &app.id);
    let dnd_on = dnd(state) && !crate::delivery::dnd_through(state).contains(&app.id);
    for a in &acts {
        for t in a.triggers.iter().filter(|t| ta::matches(t, te)) {
            let gate = gate_for(state, app, ctx, a, &t.id, &prefs, dnd_on);
            let verdict = ta::decide(&mut state.proactive.lock(), now, &app.id, a, t, &te.data, &gate);
            match verdict {
                Verdict::Start { activity } => {
                    let id = activity["id"].as_str().unwrap_or_default().to_string();
                    emit(state, &app.id, json!({ "op": "start", "id": id, "activity": activity }));
                }
                Verdict::Coalesce { id, patch } => emit(state, &app.id, json!({ "op": "update", "id": id, "patch": patch })),
                Verdict::Drop { reason } => tracing::debug!(app = %app.id, activity = %a.id, reason, "proactive activity dropped"),
            }
        }
    }
}

/// Ends the instances whose time is up. Returns when the next one expires.
pub fn sweep(state: &S, now: i64) -> Option<i64> {
    let (gone, next) = {
        let mut l = state.proactive.lock();
        (l.sweep(now), l.next_expiry())
    };
    for key in gone {
        if let Some((app, id)) = key.split_once('/') {
            emit(state, app, json!({ "op": "end", "id": id, "final": {}, "dismissAfterMs": 0 }));
        }
    }
    next
}

/// An app stopped, was turned off or removed: the shell drops its activities; the engine forgets them.
fn forget_app(state: &S, app_id: &str) {
    let mut l = state.proactive.lock();
    let prefix = format!("{app_id}/");
    for k in l.live_keys().into_iter().filter(|k| k.starts_with(&prefix)) {
        l.forget(&k);
    }
}

/// Follows the host's events until the host stops.
pub fn spawn(state: S, mut stop: tokio::sync::watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut rx = state.events.subscribe();
        loop {
            let wait = match state.proactive.lock().next_expiry() {
                Some(at) => Duration::from_millis((at - now_ms()).clamp(0, 3_600_000) as u64 + 5),
                None => Duration::from_secs(3600),
            };
            tokio::select! {
                got = rx.recv() => match got {
                    Ok(ev) => {
                        if ev.kind == "apps.changed" && matches!(ev.payload.get("change").and_then(Value::as_str), Some("stopped" | "disabled" | "uninstalled")) {
                            if let Some(id) = ev.payload.get("appId").and_then(Value::as_str) { forget_app(&state, id); }
                        } else {
                            handle_event(&state, &ev);
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                },
                _ = tokio::time::sleep(wait) => { sweep(&state, now_ms()); }
                _ = stop.changed() => break,
            }
        }
    });
}

// ---------------------------------------------------------------- HTTP

fn on_string(t: &ta::TriggerDecl) -> String {
    match t.source {
        Source::App => format!("app:{}", t.name),
        Source::Schedule => format!("schedule:{}", t.name),
        Source::Host => format!("host:{}", t.name),
    }
}

/// What Settings shows: Do Not Disturb, the organisation's switch, and for each app with activities its consent, switches, triggers
/// and the counters of what was dropped.
pub fn overview(state: &S) -> ApiResult<Value> {
    let ctx = state.current_context()?;
    let eff = policy::effective(state, &ctx);
    let all_alerts = alerts(state);
    let dropped = state.proactive.dropped();
    let live = state.proactive.lock().live_keys();
    let mut rows = Vec::new();
    for app in apps::visible_apps(state, &ctx)? {
        let acts = app.manifest.proactive_activities();
        if acts.is_empty() {
            continue;
        }
        let prefs = prefs_of(&all_alerts, &app.id);
        let first = apps::is_first_party(&app);
        let prefix = format!("{}/", app.id);
        rows.push(json!({
            "appId": app.id, "name": app.manifest.name, "enabled": app.enabled, "firstParty": first,
            "consent": consent(state, &app), "muted": prefs.muted,
            "urgent": { "allowed": first || prefs.urgent, "builtIn": first },
            "live": live.iter().filter(|k| k.starts_with(&prefix)).count(),
            "dropped": dropped.get(&app.id).cloned().unwrap_or_else(|| json!({})),
            "activities": acts.iter().map(|a| json!({
                "id": a.id, "title": a.title, "kind": a.kind, "priority": a.priority, "privacy": a.privacy, "expiresSec": a.expires_sec,
                "triggers": a.triggers.iter().map(|t| json!({
                    "id": t.id, "key": a.trigger_key(t), "on": on_string(t), "when": t.when.as_ref().map(|w| format!("{}{}{}", w.field, if w.negate { "!=" } else { "=" }, w.value)),
                    "minIntervalSec": t.min_interval_sec, "off": prefs.off.contains(&a.trigger_key(t)),
                })).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
        }));
    }
    Ok(json!({ "dnd": dnd(state), "policy": { "allowed": policy::proactive_allowed(&eff) }, "apps": rows }))
}

async fn http_overview(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(overview(&s)?))
}

pub fn router(state: S) -> Router {
    Router::new().route("/api/v1/proactive", get(http_overview)).with_state(state)
}
