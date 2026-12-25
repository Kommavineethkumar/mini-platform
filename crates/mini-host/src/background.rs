//! Background Mini (change request AK20; docs/design/app-kinds.md § 9.1a; DECISIONS D27, D32).
//!
//! With **Keep Mini running in the background** on, the desktop leaves the process (and an icon in the menu bar,
//! notification area or tray) alive when the last window closes. The host never stops: routines (`schedule`),
//! services (`host.service`), widget feeds and island activities run whether or not a window exists. What this module
//! owns is the part around that:
//!
//! * the two core settings, `background.keepRunning` and `background.startAtLogin` (both default off), and the org
//!   policy `background.allow` (default allowed; `false` locks **both** off, whatever the person chose);
//! * the facts only the desktop knows (is there a tray at all, what the login item's status is), reported with
//!   [`Background::report_platform`] and read by Settings so it can disable a toggle and say why;
//! * "Pause background work": routines skip their turns and `host.service` helpers are stopped and refused until the
//!   pause ends (in memory only, so quitting Mini always ends it);
//! * the glance model for the icon menu ([`Glance`]): counts only, never titles, messages or app content, and nothing
//!   at all while Mini is locked;
//! * a request from a second launch to show a window ([`Background::request_open`]).
//!
//! Only the desktop role does anything with it; `mini serve` reports `supported: false`.
//!
//! HTTP: `GET /api/v1/background` (shell or CLI), `POST /api/v1/background/open {activationToken?}`, `POST /api/v1/background/pause
//! {minutes?}` and `POST /api/v1/background/resume` (shell or CLI). The two settings are written with
//! `PUT /api/v1/settings` like every core setting, and refused here while the org or the desktop says no.

use crate::auth::Caller;
use crate::error::{err, ApiResult};
use crate::policy;
use crate::service::Services;
use crate::state::{HostState, S};
use axum::extract::{Extension, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{now_ms, Context, ErrorCode, Event, MiniError, MiniResult};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast;

/// Core setting: keep the process alive after the last window closes.
pub const KEEP_SETTING: &str = "background.keepRunning";
/// Core setting: start Mini when the person logs in to the computer.
pub const LOGIN_SETTING: &str = "background.startAtLogin";
/// Core setting: show Mini's live activity at the MacBook notch (the island window). Default off. It only exists while
/// Mini runs and keeps nothing alive, so the organization's background rule does not govern it.
pub const ISLAND_SETTING: &str = "island.notch";
/// Org policy key (area `background`).
pub const POLICY_KEY: &str = "background.allow";
/// `detail.reason` of the refusals below.
pub const REASON_LOCKED: &str = "background_locked";

/// Host event: a count in the [`Glance`] may have moved. A helper started or exited (`what: "service"`), a schedule was set,
/// removed, switched on or off (`"schedule"`), or background work was switched on, off, paused or resumed (`"work"`).
/// Host-wide, and it names no app. The desktop's snapshot watcher reads on it instead of on activity-log wording.
pub const CHANGED_EVENT: &str = "background.changed";

/// Emit [`CHANGED_EVENT`].
pub fn announce_changed(state: &HostState, what: &str) {
    state.emit(Event::new(CHANGED_EVENT, json!({ "what": what })));
}
pub const REASON_NO_TRAY: &str = "background_no_tray";
pub const REASON_NOT_DESKTOP: &str = "background_not_desktop";
/// How long "Pause background work" lasts when nobody says.
pub const DEFAULT_PAUSE_MINUTES: i64 = 60;
/// The longest pause (a day): an open-ended pause would be the process hiding.
pub const MAX_PAUSE_MINUTES: i64 = 24 * 60;
/// Counting stops here ("99+" in the icon menu).
pub const COUNT_CAP: usize = 99;

/// State shared by the host and the desktop. Lives in `HostState`.
pub struct Shared {
    paused_until: AtomicI64,
    platform: Mutex<Value>,
    open: broadcast::Sender<()>,
}

impl Default for Shared {
    fn default() -> Self {
        Shared { paused_until: AtomicI64::new(0), platform: Mutex::new(Value::Null), open: broadcast::channel(8).0 }
    }
}

/// What is really in force: the person's choices, minus what the organization forbids.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Prefs {
    /// Closing the last window keeps Mini (and its icon) alive.
    pub keep_running: bool,
    /// Mini is registered to start when the person logs in.
    pub start_at_login: bool,
    /// `background.allow`: false means both are locked off.
    pub allowed: bool,
    /// `island.notch`: the notch island is wanted (the desktop decides whether this computer can draw it).
    pub island: bool,
}

/// Pure: stored choices and the organization's say become what applies. A locked-off setting reads as off.
pub fn effective_prefs(keep: bool, login: bool, allowed: bool) -> Prefs {
    Prefs { keep_running: keep && allowed, start_at_login: login && allowed, allowed, island: false }
}

/// The raw stored choice (what the person toggled), without the organization's say.
pub fn stored(state: &HostState, key: &str) -> bool {
    state.setting_cached(key).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(false)
}

/// May background Mini be on in `ctx`? (`background.allow`.)
pub fn allowed_in(state: &HostState, ctx: &Context) -> bool {
    policy::background_allowed(&policy::effective(state, ctx))
}

/// The same for the active context. Without a context nothing is enforced.
pub fn allowed(state: &HostState) -> bool {
    state.current_context().map(|c| allowed_in(state, &c)).unwrap_or(true)
}

pub fn prefs(state: &HostState) -> Prefs {
    Prefs { island: stored(state, ISLAND_SETTING), ..effective_prefs(stored(state, KEEP_SETTING), stored(state, LOGIN_SETTING), allowed(state)) }
}

/// The refusal for turning a setting on. `allowed`: the org's say. `tray`: `None` when the desktop has not said anything
/// (or the host is not the desktop), `Some(Ok)` when there is an icon to show, `Some(Err(why))` when there is none.
pub fn refusal(allowed: bool, desktop: bool, tray: Option<&Result<(), String>>, key: &str) -> Option<MiniError> {
    if !allowed {
        return Some(
            MiniError::new(ErrorCode::DeniedByRule, "Your organisation has turned off background Mini, so Mini cannot keep running or start at login.")
                .with_detail(json!({ "reason": REASON_LOCKED, "policy": POLICY_KEY })),
        );
    }
    if !desktop {
        return Some(MiniError::new(ErrorCode::UnsupportedRole, "Background Mini belongs to the Mini desktop app; this Mini runs without a window.").with_detail(json!({ "reason": REASON_NOT_DESKTOP })));
    }
    // Keeping Mini alive without any icon would hide the process; start-at-login has no icon of its own to need.
    if key == KEEP_SETTING {
        if let Some(Err(why)) = tray {
            return Some(MiniError::new(ErrorCode::UnsupportedRole, why.clone()).with_detail(json!({ "reason": REASON_NO_TRAY })));
        }
    }
    None
}

/// Validate a write of one of the two settings (core settings PUT). `null` and `false` always work; `true` is refused while
/// the org locks it, off the desktop, and (for keep running) when this desktop shows no icon.
pub fn validate_setting(state: &HostState, key: &str, v: &Value) -> MiniResult<()> {
    match v {
        Value::Null | Value::Bool(false) => Ok(()),
        Value::Bool(true) => {
            let tray = state.background.tray_status();
            match refusal(allowed(state), state.role == "desktop", tray.as_ref(), key) {
                Some(e) => Err(e),
                None => Ok(()),
            }
        }
        _ => Err(MiniError::invalid(format!("{key} must be true or false."))),
    }
}

/// Validate a write of `island.notch`: a switch, nothing else. Turning it on is never refused; a computer that cannot
/// draw the island simply shows none.
pub fn validate_island(v: &Value) -> MiniResult<()> {
    match v {
        Value::Null | Value::Bool(_) => Ok(()),
        _ => Err(MiniError::invalid(format!("{ISLAND_SETTING} must be true or false."))),
    }
}

impl Shared {
    /// `Some(Ok(()))` icon available, `Some(Err(reason))` none, `None` not reported.
    pub fn tray_status(&self) -> Option<Result<(), String>> {
        let p = self.platform.lock().unwrap_or_else(|e| e.into_inner());
        let tray = p.get("tray")?;
        if tray.get("available").and_then(Value::as_bool)? {
            Some(Ok(()))
        } else {
            Some(Err(tray.get("reason").and_then(Value::as_str).unwrap_or("This desktop shows no tray icon, so Mini cannot keep running in the background here.").to_string()))
        }
    }
    /// The unix-ms instant routines and helpers are paused until, if they are.
    pub fn paused_until(&self) -> Option<i64> {
        let t = self.paused_until.load(Ordering::Relaxed);
        (t > now_ms()).then_some(t)
    }
}

/// Are routines and helpers paused now? ("Pause background work".)
pub fn paused(state: &HostState) -> bool {
    state.background.paused_until().is_some()
}

// ---------------------------------------------------------------- the glance model

/// Everything the icon menu may know. Counts only: no app names, no titles, no text from any app.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Glance {
    /// Mini's data is locked (idle lock, or the keyring has not opened): the menu shows nothing but Open and Quit.
    pub locked: bool,
    /// Requests waiting for the person (capped at [`COUNT_CAP`]).
    pub pending_approvals: usize,
    /// `host.service` helpers running now.
    pub services: usize,
    /// Routines (schedules) switched on.
    pub routines: usize,
    /// Background work is paused until this instant.
    pub paused_until: Option<i64>,
}

/// What the desktop keeps and compares: the effective settings and the glance.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Snapshot {
    pub prefs: Prefs,
    pub glance: Glance,
}

/// The handle the desktop (and tests) use. Cheap to clone.
#[derive(Clone)]
pub struct Background {
    state: S,
    services: Arc<Services>,
}

impl Background {
    pub(crate) fn new(state: S, services: Arc<Services>) -> Self {
        Background { state, services }
    }

    pub fn prefs(&self) -> Prefs {
        prefs(&self.state)
    }

    pub fn glance(&self) -> Glance {
        let locked = !self.state.protection.is_unlocked();
        if locked {
            // Locked means locked: not even counts.
            return Glance { locked: true, paused_until: self.state.background.paused_until(), ..Default::default() };
        }
        let pending_approvals = self.state.store.request_count_pending().map(|n| n.min(COUNT_CAP)).unwrap_or(0);
        Glance {
            locked: false,
            pending_approvals,
            services: self.services.running_count().min(COUNT_CAP),
            routines: (crate::schedule::enabled_count(&self.state) + crate::bgwork::active_count(&self.state)).min(COUNT_CAP), // AK11: services and background tasks that are on count too
            paused_until: self.state.background.paused_until(),
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        Snapshot { prefs: self.prefs(), glance: self.glance() }
    }

    /// Host events (`settings.changed`, `request.*`, `apps.changed` …): the desktop re-reads the snapshot when one arrives.
    pub fn events(&self) -> broadcast::Receiver<Arc<Event>> {
        self.state.events.subscribe()
    }

    /// Requests from a second launch (or the CLI) to show a window.
    pub fn open_requests(&self) -> broadcast::Receiver<()> {
        self.state.background.open.subscribe()
    }

    /// Ask the desktop to show a window, as if the icon had been clicked.
    pub fn request_open(&self) {
        let _ = self.state.background.open.send(());
    }

    /// A `mini://` link the operating system gave the desktop (links.rs): held for the shell, and a window is asked
    /// for. `false` when the text is not carried at all.
    pub fn open_link(&self, url: &str) -> bool {
        crate::links::arrived(&self.state, self, url)
    }

    /// The desktop says what this computer can do (`{os, tray: {available, reason?, name}, login: {supported, status, note?}, dock?}`).
    /// Settings shows it; `keep running` is refused while `tray.available` is false. Emits `settings.changed` so open Settings pages refresh.
    pub fn report_platform(&self, platform: Value) {
        let changed = {
            let mut p = self.state.background.platform.lock().unwrap_or_else(|e| e.into_inner());
            let changed = *p != platform;
            *p = platform;
            changed
        };
        if changed {
            self.state.emit(Event::new("settings.changed", json!({ "keys": ["background.platform"] })));
        }
    }

    /// Pause routines and stop and refuse helpers for `minutes` (clamped to a day). Returns when the pause ends.
    pub async fn pause(&self, minutes: i64) -> i64 {
        self.pause_ms(minutes.clamp(1, MAX_PAUSE_MINUTES) * 60_000).await
    }

    /// The same for `ms` milliseconds, unclamped: for tests that watch a pause run out.
    #[doc(hidden)]
    pub async fn pause_ms(&self, ms: i64) -> i64 {
        let until = now_ms() + ms.max(1);
        self.state.background.paused_until.store(until, Ordering::Relaxed);
        for app in self.services.app_ids() {
            self.services.stop_app(&app).await;
        }
        self.state.emit(Event::new("settings.changed", json!({ "keys": ["background.pausedUntil"] })));
        tracing::info!(until, "background work paused");
        until
    }

    pub fn resume(&self) {
        self.state.background.paused_until.store(0, Ordering::Relaxed);
        self.state.emit(Event::new("settings.changed", json!({ "keys": ["background.pausedUntil"] })));
        tracing::info!("background work resumed");
    }
}

/// `GET /api/v1/background` body: what Settings shows.
pub fn status_json(state: &HostState) -> Value {
    let p = prefs(state);
    let platform = state.background.platform.lock().unwrap_or_else(|e| e.into_inner()).clone();
    json!({
        "supported": state.role == "desktop",
        "keepRunning": p.keep_running,
        "startAtLogin": p.start_at_login,
        "island": p.island,
        "allowed": p.allowed,
        "locked": !p.allowed,
        "pausedUntil": state.background.paused_until(),
        "platform": platform,
    })
}

// ---------------------------------------------------------------- HTTP

pub fn router(state: S, bg: Background) -> Router {
    Router::new()
        .route("/api/v1/background", get(status))
        .route("/api/v1/background/open", post(open))
        .route("/api/v1/background/pause", post(pause))
        .route("/api/v1/background/resume", post(resume))
        .layer(Extension(bg))
        .with_state(state)
}

async fn status(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(status_json(&s)))
}

/// `{activationToken?}`: what the desktop gave the second launch for the click that started it (Linux).
async fn open(Extension(bg): Extension<Background>, c: Caller, body: Option<Json<Value>>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    offer_activation(body.as_ref().map(|b| &b.0));
    bg.request_open();
    Ok(Json(json!({ "ok": true })))
}

/// Keep the token of a second launch for the window it asks for.
pub(crate) fn offer_activation(body: Option<&Value>) {
    if let Some(token) = body.and_then(|b| b.get("activationToken")).and_then(Value::as_str) {
        crate::linux_desktop::offer_activation(token);
    }
}

async fn pause(State(s): State<S>, Extension(bg): Extension<Background>, c: Caller, body: Option<Json<Value>>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    if s.role != "desktop" {
        return Err(err(ErrorCode::UnsupportedRole, "Background Mini belongs to the Mini desktop app."));
    }
    let minutes = body.as_ref().and_then(|b| b.get("minutes")).and_then(Value::as_i64).unwrap_or(DEFAULT_PAUSE_MINUTES);
    if minutes < 1 {
        return Err(err(ErrorCode::InvalidInput, "minutes must be at least 1."));
    }
    let until = bg.pause(minutes).await;
    Ok(Json(json!({ "pausedUntil": until })))
}

async fn resume(State(_s): State<S>, Extension(bg): Extension<Background>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    bg.resume();
    Ok(Json(json!({ "pausedUntil": null })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn island_setting_is_a_switch() {
        assert!(validate_island(&json!(true)).is_ok());
        assert!(validate_island(&json!(false)).is_ok());
        assert!(validate_island(&Value::Null).is_ok());
        for bad in [json!("on"), json!(1), json!({}), json!([true])] {
            assert_eq!(validate_island(&bad).unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
        }
    }

    #[test]
    fn a_locked_org_reads_both_settings_as_off() {
        assert_eq!(effective_prefs(true, true, true), Prefs { keep_running: true, start_at_login: true, allowed: true, island: false });
        assert_eq!(effective_prefs(true, true, false), Prefs { keep_running: false, start_at_login: false, allowed: false, island: false });
        assert_eq!(effective_prefs(false, true, true), Prefs { keep_running: false, start_at_login: true, allowed: true, island: false });
        assert_eq!(effective_prefs(false, false, true), Prefs { keep_running: false, start_at_login: false, allowed: true, island: false });
    }

    #[test]
    fn turning_a_setting_on_is_refused_where_it_cannot_work() {
        let ok = Ok(());
        let none = Err("no tray".to_string());
        // fine
        assert!(refusal(true, true, Some(&ok), KEEP_SETTING).is_none());
        assert!(refusal(true, true, None, KEEP_SETTING).is_none(), "nothing reported yet: the desktop has not said no");
        assert!(refusal(true, true, Some(&ok), LOGIN_SETTING).is_none());
        // the organization
        let e = refusal(false, true, Some(&ok), KEEP_SETTING).unwrap();
        assert_eq!(e.code, ErrorCode::DeniedByRule);
        assert_eq!(e.detail.as_ref().unwrap()["reason"], REASON_LOCKED);
        assert_eq!(refusal(false, true, Some(&ok), LOGIN_SETTING).unwrap().detail.unwrap()["reason"], REASON_LOCKED);
        // not the desktop
        assert_eq!(refusal(true, false, None, KEEP_SETTING).unwrap().detail.unwrap()["reason"], REASON_NOT_DESKTOP);
        // no tray: only "keep running" needs an icon
        let e = refusal(true, true, Some(&none), KEEP_SETTING).unwrap();
        assert_eq!(e.message, "no tray");
        assert_eq!(e.detail.unwrap()["reason"], REASON_NO_TRAY);
        assert!(refusal(true, true, Some(&none), LOGIN_SETTING).is_none());
    }

    #[test]
    fn the_pause_ends_by_itself() {
        let s = Shared::default();
        assert_eq!(s.paused_until(), None);
        s.paused_until.store(now_ms() + 60_000, Ordering::Relaxed);
        assert!(s.paused_until().is_some());
        s.paused_until.store(now_ms() - 1, Ordering::Relaxed);
        assert_eq!(s.paused_until(), None, "a pause in the past is no pause");
    }

    #[test]
    fn the_tray_report_is_read_back() {
        let s = Shared::default();
        assert!(s.tray_status().is_none());
        *s.platform.lock().unwrap() = json!({"tray": {"available": true, "name": "menu bar"}});
        assert_eq!(s.tray_status(), Some(Ok(())));
        *s.platform.lock().unwrap() = json!({"tray": {"available": false, "reason": "GNOME shows no tray."}});
        assert_eq!(s.tray_status(), Some(Err("GNOME shows no tray.".to_string())));
    }
}
