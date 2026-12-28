//! The lightweight widget runtime (docs/design/app-kinds.md § 7.6; change request AK19; DECISIONS D23, D29; CONTRACT § 3.7).
//!
//! Widgets are **data, not frames**. The shell (sidebar block, later the top bar and the tray) and the Dashboard draw the
//! `WidgetData` this module returns; no app frame is loaded for a widget, so an app with twenty widgets costs zero frames and
//! widgets keep their data when the app's own views are closed.
//!
//! What lives here:
//!
//! * **Feeding.** `widgets[].source` (the app's worker action, another app's `none` action, a `kv` key, or an https GET to a
//!   declared host; default: the widget's own `action`), a read soon after an action of the app that changed something
//!   ([`Hub::touched`]), `mini.widgets.update` push (`ctx.widgets.update` in a worker,
//!   `POST /api/v1/widgets/update` for a frame), refresh intervals driven by one host task, and on-demand `force` reads.
//! * **Interest.** `POST /api/v1/widgets/watch` says which widgets are on screen, per holder (the sidebar, the Dashboard).
//!   Only watched widgets refresh and accept a push, so a hidden placement costs nothing; the shell watches nothing while Mini
//!   is locked or in the background.
//! * **Budgets** (`mini_contract::widgets::budget`): per refresh 50 ms of worker CPU, 5 s wall, 50 KB payload; 4 widget runs in
//!   flight across the host; per app 2 % of one core over a minute and 16 MB of heap. An overrun is measured, the widget is
//!   throttled to a 5-minute refresh, and the third overrun in a row **pauses** it ("Paused: used too much") until the person
//!   presses Resume. A pushed value above the cap is rejected; a push faster than every 5 s is dropped. What the first call of
//!   an app version spends on compiling its worker is not in the measure (`mini-runtime`, `execute`): that is not the widget's.
//! * **States.** `ok`, `stale` (older than two refresh periods), `error` (last data kept, with the error text), `paused`, and
//!   `off` (app missing or turned off; the placement keeps its position).
//! * **The `surface` claim.** A worker run for a widget runs as the app under a [`WidgetClaim`]: it may use only the
//!   capabilities in the widget's `needs`.
//! * **Costs.** `GET /api/v1/widgets/usage` feeds Settings > Diagnostics (the nearest "running" view today).
//!
//! HTTP (shell or CLI; apps with `actions.invoke` for reads): `POST /widgets/read`, `/widgets/detail`, `/widgets/watch`;
//! shell only: `/widgets/resume`, `GET /widgets/usage`; any app token: `/widgets/update` (its own widgets only).
//! Events: `widget.changed {key, appId, widget}`.
//!
//! Presentation levels (AK9, `mini_contract::redaction`): this module returns the full data to the shell, which passes it
//! through [`REDACTION_HOOK`]'s one call before drawing. A widget's output is never redacted here because the host does not know
//! who is looking (locked, presenting); the shell does.

use crate::auth::Caller;
use crate::error::{err, forbidden, ApiResult};
use crate::state::{HostState, S};
use crate::{apps, dispatch, env};
use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::widgets::{budget, validate_payload};
use mini_contract::{
    now_ms, Actor, BoxFuture, CapOutput, Context, ErrorCode, Event, Handler, HostEnv, InstalledApp, InvokeRequest, InvokeResponse, MiniError, MiniResult,
    RunStats, SideEffect, WidgetClaim, WidgetDef, WIDGET_MIN_REFRESH_SEC,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;

/// Where the shell passes widget output through the presentation-level function (`redactWidgetOutput`, AK9) before drawing.
/// Named here so a reader of this module can find the one place that decides what is seen; the host returns full data.
pub const REDACTION_HOOK: &str = "ui/shell/src/state/widgetAudience.ts: audienceFilter";

/// Why a widget ran.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    Due,
    Force,
    Resume,
}

/// What one run produced, before the budgets look at it.
pub struct Outcome {
    pub result: Result<Value, MiniError>,
    pub stats: RunStats,
    pub wall_ms: u64,
    pub timed_out: bool,
}

/// One widget instance the host keeps data for: (context, app, widget, input).
#[derive(Debug, Clone)]
pub struct Entry {
    pub key: String,
    pub ctx: Context,
    pub app_id: String,
    pub widget: String,
    pub input: Value,
    pub data: Option<Value>,
    /// When `data` was stored (host time, ms).
    pub updated_at: i64,
    pub error: Option<String>,
    pub next_due: i64,
    pub throttled: bool,
    pub overruns: u32,
    pub total_overruns: u32,
    pub paused: Option<String>,
    pub overrun_reason: Option<String>,
    pub in_flight: bool,
    pub runs: u64,
    pub errors: u64,
    pub pushes: u64,
    pub cpu_last_ms: f64,
    pub cpu_avg_ms: f64,
    pub cpu_max_ms: f64,
    pub heap_last: u64,
    pub bytes_last: usize,
    pub last_run_at: i64,
    pub last_force_at: i64,
    pub last_push_at: i64,
    /// The app changed something while this was being read: read it once more.
    pub touched: bool,
    /// When a holder last had it on screen, as of the last [`Hub::watch`] (0: never).
    seen_at: i64,
}

/// An entry nobody shows is dropped after this long without being shown, run or pushed to; it comes back with no data.
const IDLE_DROP_MS: i64 = 10 * 60 * 1000;

impl Entry {
    fn new(key: String, ctx: Context, app_id: &str, widget: &str, input: Value) -> Self {
        Entry {
            key, ctx, app_id: app_id.into(), widget: widget.into(), input, data: None, updated_at: 0, error: None, next_due: 0, throttled: false, overruns: 0,
            total_overruns: 0, paused: None, overrun_reason: None, in_flight: false, runs: 0, errors: 0, pushes: 0, cpu_last_ms: 0.0, cpu_avg_ms: 0.0, cpu_max_ms: 0.0,
            heap_last: 0, bytes_last: 0, last_run_at: 0, last_force_at: 0, last_push_at: 0, touched: false, seen_at: 0,
        }
    }

    /// The least time between two reads that an app's own changes ask for. It grows with what a read costs, so a burst of changes
    /// keeps each widget near half a percent of a core, well inside its app's budget.
    fn touch_gap_ms(&self) -> i64 {
        ((self.cpu_avg_ms * 200.0) as i64).clamp(1_000, 10_000)
    }

    /// The app changed something: read again now, or as soon as the gap since the last read allows. A throttled widget keeps its pace.
    fn touch(&mut self, now: i64) -> bool {
        if self.paused.is_some() || self.throttled || self.data.is_none() {
            return false;
        }
        if self.in_flight {
            self.touched = true;
            return false;
        }
        let at = now.max(self.last_run_at + self.touch_gap_ms());
        let sooner = at < self.next_due;
        self.next_due = self.next_due.min(at);
        sooner
    }

    /// A read ended: one that a change overtook is followed by another.
    fn settle_touch(&mut self, now: i64) {
        if std::mem::take(&mut self.touched) {
            self.touch(now);
        }
    }

    /// Seconds between refreshes right now: the declared period, or the throttled one after an overrun.
    pub fn effective_refresh_sec(&self, declared: u32) -> u32 {
        let d = declared.max(WIDGET_MIN_REFRESH_SEC);
        if self.throttled {
            d.max(budget::THROTTLED_REFRESH_SEC)
        } else {
            d
        }
    }

    /// Fold one run into the entry. `app_cpu_ms` is the app's worker CPU over the last minute including this run.
    pub fn apply(&mut self, now: i64, declared_refresh: u32, o: Outcome, app_cpu_ms: f64) -> bool {
        self.in_flight = false;
        self.runs += 1;
        self.last_run_at = now;
        let cpu_ms = o.stats.cpu_micros as f64 / 1000.0;
        self.cpu_last_ms = cpu_ms;
        self.cpu_avg_ms = if self.runs == 1 { cpu_ms } else { self.cpu_avg_ms * 0.7 + cpu_ms * 0.3 };
        self.cpu_max_ms = self.cpu_max_ms.max(cpu_ms);
        self.heap_last = o.stats.heap_bytes;
        let mut changed = match o.result {
            Ok(data) => {
                let changed = self.data.as_ref() != Some(&data) || self.error.is_some();
                self.bytes_last = serde_json::to_string(&data).map(|s| s.len()).unwrap_or(0);
                self.data = Some(data);
                self.updated_at = now;
                self.error = None;
                changed
            }
            Err(e) => {
                self.errors += 1;
                let changed = self.error.as_deref() != Some(e.message.as_str());
                self.error = Some(e.message);
                changed
            }
        };
        // Budgets (§ 7.6 "Budget"): CPU of the run, heap above idle, the app's minute, the wall clock.
        let reason = if o.timed_out {
            Some(format!("took longer than {} s", budget::TIMEOUT_MS / 1000))
        } else if cpu_ms > budget::CPU_MS_PER_REFRESH as f64 {
            Some(format!("used {:.0} ms of processor time in one refresh (the limit is {} ms)", cpu_ms, budget::CPU_MS_PER_REFRESH))
        } else if o.stats.heap_bytes > budget::APP_MEM_BYTES {
            Some(format!("held {} MB of memory (the limit is {} MB)", o.stats.heap_bytes / (1024 * 1024), budget::APP_MEM_BYTES / (1024 * 1024)))
        } else if app_cpu_ms * 1000.0 / budget::APP_CPU_WINDOW_MS as f64 > budget::APP_CPU_PERMILLE as f64 {
            Some(format!("its app used {:.0} ms of processor time in the last minute (the limit is {} %)", app_cpu_ms, budget::APP_CPU_PERMILLE / 10))
        } else {
            None
        };
        match reason {
            Some(r) => {
                self.overruns += 1;
                self.total_overruns += 1;
                self.throttled = true;
                self.overrun_reason = Some(r);
                if self.overruns >= budget::PAUSE_AFTER_OVERRUNS {
                    self.paused = Some(budget::PAUSED_REASON.into());
                }
                changed = true;
            }
            None => {
                if self.overruns > 0 || self.throttled {
                    changed = true;
                }
                self.overruns = 0;
                self.throttled = false;
                self.overrun_reason = None;
            }
        }
        let eff = self.effective_refresh_sec(declared_refresh) as i64;
        // After an error try again sooner than a long period, but never hammer.
        let wait = if self.error.is_some() && !self.throttled {
            eff.clamp(30, 120)
        } else {
            eff
        };
        self.next_due = now + wait * 1000;
        self.settle_touch(now);
        changed
    }

    pub fn resume(&mut self, now: i64) {
        self.paused = None;
        self.overruns = 0;
        self.throttled = false;
        self.overrun_reason = None;
        self.next_due = now;
    }
}

#[derive(Default)]
struct Inner {
    entries: HashMap<String, Entry>,
    /// holder → entry keys on screen.
    holders: HashMap<String, HashSet<String>>,
    /// app → (at, cpu micros) of its widget runs in the last minute.
    app_cpu: HashMap<String, VecDeque<(i64, u64)>>,
    /// "ctx|app/widget" → time of the last accepted push.
    pushes: HashMap<String, i64>,
}

/// Lives in `HostState`.
pub struct Hub {
    inner: Mutex<Inner>,
    flight: Arc<Semaphore>,
    skew: AtomicI64,
    /// Wakes the refresh loop when interest, a deadline or an in-flight run changes, so it never polls.
    wake: tokio::sync::Notify,
}

impl Default for Hub {
    fn default() -> Self {
        Hub { inner: Mutex::new(Inner::default()), flight: Arc::new(Semaphore::new(budget::IN_FLIGHT_MAX)), skew: AtomicI64::new(0), wake: tokio::sync::Notify::new() }
    }
}

fn ctx_key(c: &Context) -> String {
    format!("{}|{}|{}|{}", c.account.as_deref().unwrap_or(""), c.org.as_deref().unwrap_or(""), c.workspace, c.project.as_deref().unwrap_or(""))
}

/// The id the shell and the Dashboard use for one widget instance.
pub fn short_key(app: &str, widget: &str, input: &Value) -> String {
    format!("{app}/{widget}/{}", &dispatch::input_hash(input)[..8])
}

fn norm_input(v: Option<&Value>) -> Value {
    match v {
        Some(Value::Object(m)) if !m.is_empty() => Value::Object(m.clone()),
        _ => json!({}),
    }
}

impl Hub {
    /// Host time. Tests move it with [`Hub::skew`] to see a widget go stale without waiting.
    pub fn now(&self) -> i64 {
        now_ms() + self.skew.load(Ordering::Relaxed)
    }
    #[doc(hidden)]
    pub fn skew(&self, ms: i64) {
        self.skew.fetch_add(ms, Ordering::Relaxed);
        self.poke();
    }
    /// Tell the refresh loop to look again. A wake with no waiter is kept for the next wait.
    fn poke(&self) {
        self.wake.notify_one();
    }

    /// An action of `app_id` that changes something succeeded: what its widgets on screen say may be old. They are read again soon
    /// instead of at their next period, which for a list of tasks is minutes away. What is not on screen costs nothing now, but is due,
    /// so it is read when it is shown rather than showing what was true before the change.
    pub fn touched(&self, app_id: &str) {
        self.bring_forward(|e| e.app_id == app_id);
    }

    /// The Portal of this account answers again: what its widgets read while it did not may be a copy, or nothing.
    pub fn back_online(&self, account: &str) {
        self.bring_forward(|e| e.ctx.account.as_deref() == Some(account));
    }

    fn bring_forward(&self, about: impl Fn(&Entry) -> bool) {
        let sooner = {
            let mut inner = self.lock();
            let now = self.now();
            let Inner { entries, holders, .. } = &mut *inner;
            let shown: HashSet<&String> = holders.values().flatten().collect();
            entries.iter_mut().filter(|(_, e)| about(e)).fold(false, |any, (k, e)| (e.touch(now) && shown.contains(k)) || any)
        };
        if sooner {
            self.poke();
        }
    }

    /// When the loop has to look next: `None` while nothing is on screen (sleep until poked),
    /// `Some(at)` for the earliest visible, runnable entry (host time, ms).
    fn next_wake(&self) -> Option<i64> {
        let inner = self.lock();
        if inner.holders.is_empty() {
            return None;
        }
        let now = self.now();
        Self::shown(&inner)
            .into_iter()
            .filter_map(|k| inner.entries.get(k))
            .filter(|e| e.paused.is_none() && !e.in_flight)
            .map(|e| if e.data.is_none() { now } else { e.next_due })
            .min()
    }

    /// Visible, runnable entries whose time has come.
    fn due_keys(&self) -> Vec<String> {
        let inner = self.lock();
        if inner.entries.is_empty() || inner.holders.is_empty() {
            return Vec::new();
        }
        let now = self.now();
        Self::shown(&inner)
            .into_iter()
            .filter(|k| inner.entries.get(*k).is_some_and(|e| e.paused.is_none() && !e.in_flight && (e.data.is_none() || now >= e.next_due)))
            .cloned()
            .collect()
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn visible(inner: &Inner, ek: &str) -> bool {
        inner.holders.values().any(|s| s.contains(ek))
    }

    /// Every entry key some holder shows, once (a scan walks these, not every entry against every holder).
    fn shown(inner: &Inner) -> HashSet<&String> {
        inner.holders.values().flatten().collect()
    }

    /// Stamp what is on screen as seen, and drop entries nobody has shown, run or pushed to for [`IDLE_DROP_MS`] (closed
    /// contexts, old inputs, uninstalled apps) and push stamps past the rate limit. In-flight and paused entries stay.
    fn prune(inner: &mut Inner, now: i64) {
        let Inner { entries, holders, pushes, .. } = inner;
        let shown: HashSet<&String> = holders.values().flatten().collect();
        entries.retain(|k, e| {
            if shown.contains(k) {
                e.seen_at = now;
                return true;
            }
            e.in_flight || e.paused.is_some() || now - e.seen_at.max(e.last_run_at).max(e.last_push_at) < IDLE_DROP_MS
        });
        pushes.retain(|_, at| now - *at < budget::PUSH_MIN_INTERVAL_MS);
    }

    /// Replace what `holder` has on screen. Returns the keys that just became visible and have nothing fresh.
    pub fn watch(&self, holder: &str, ctx: &Context, items: &[(String, String, Value)]) -> Vec<String> {
        let mut inner = self.lock();
        let now = self.now();
        // Before the holder's set changes, so what it hides now counts as seen now.
        Self::prune(&mut inner, now);
        let mut set = HashSet::new();
        let mut kick = Vec::new();
        for (app, widget, input) in items {
            let ek = format!("{}#{}", ctx_key(ctx), short_key(app, widget, input));
            let fresh = {
                let e = inner.entries.entry(ek.clone()).or_insert_with(|| Entry::new(short_key(app, widget, input), ctx.clone(), app, widget, input.clone()));
                e.paused.is_none() && !e.in_flight && (e.data.is_none() || now >= e.next_due)
            };
            if fresh && !Self::visible(&inner, &ek) {
                kick.push(ek.clone());
            }
            set.insert(ek);
        }
        if set.is_empty() {
            inner.holders.remove(holder);
        } else {
            inner.holders.insert(holder.to_string(), set);
        }
        drop(inner);
        self.poke();
        kick
    }

    pub fn snapshot(&self, ek: &str, declared_refresh: u32, off: Option<&str>) -> Value {
        let inner = self.lock();
        match inner.entries.get(ek) {
            Some(e) => state_json(e, declared_refresh, off, self.now(), Self::visible(&inner, ek)),
            None => json!({ "status": "off", "reason": off.unwrap_or("unknown") }),
        }
    }

    /// Resume a paused widget. Returns its entry key.
    pub fn resume(&self, ctx: &Context, app: &str, widget: &str, input: &Value) -> Option<String> {
        let mut inner = self.lock();
        let ek = format!("{}#{}", ctx_key(ctx), short_key(app, widget, input));
        let now = self.now();
        let out = inner.entries.get_mut(&ek).map(|e| {
            e.resume(now);
            ek.clone()
        });
        drop(inner);
        self.poke();
        out
    }

    /// Per-app worker CPU (ms) in the last minute after adding `micros` now.
    fn charge_app(inner: &mut Inner, app: &str, now: i64, micros: u64) -> f64 {
        let q = inner.app_cpu.entry(app.to_string()).or_default();
        q.push_back((now, micros));
        while q.front().is_some_and(|(at, _)| now - at > budget::APP_CPU_WINDOW_MS) {
            q.pop_front();
        }
        q.iter().map(|(_, m)| *m).sum::<u64>() as f64 / 1000.0
    }

    /// The rows Settings shows: what each widget costs and why it is slowed or paused.
    pub fn usage(&self, state: &HostState) -> Value {
        let inner = self.lock();
        let now = self.now();
        let mut rows = Vec::new();
        let mut apps_seen: HashMap<String, f64> = HashMap::new();
        for (ek, e) in inner.entries.iter() {
            let (name, title, declared) = match apps::visible_app(state, &e.ctx, &e.app_id).ok().flatten() {
                Some(a) => {
                    let w = a.manifest.widget(&e.widget);
                    (a.manifest.name.clone(), w.map(|w| w.title.clone()).unwrap_or_else(|| e.widget.clone()), w.and_then(|w| w.refresh_sec).unwrap_or(300))
                }
                None => (e.app_id.clone(), e.widget.clone(), 300),
            };
            let mut v = state_json(e, declared, None, now, Self::visible(&inner, ek));
            v["appName"] = json!(name);
            v["title"] = json!(title);
            v["runs"] = json!(e.runs);
            v["errors"] = json!(e.errors);
            v["pushes"] = json!(e.pushes);
            v["cpuLastMs"] = json!(round1(e.cpu_last_ms));
            v["cpuAvgMs"] = json!(round1(e.cpu_avg_ms));
            v["cpuMaxMs"] = json!(round1(e.cpu_max_ms));
            v["heapBytes"] = json!(e.heap_last);
            v["bytes"] = json!(e.bytes_last);
            v["totalOverruns"] = json!(e.total_overruns);
            v["lastRunAt"] = json!(e.last_run_at);
            apps_seen.entry(e.app_id.clone()).or_insert(0.0);
            rows.push(v);
        }
        rows.sort_by(|a, b| (a["appName"].as_str(), a["title"].as_str()).cmp(&(b["appName"].as_str(), b["title"].as_str())));
        let apps_json: Vec<Value> = apps_seen
            .keys()
            .map(|a| {
                let ms: f64 = inner.app_cpu.get(a).map(|q| q.iter().filter(|(at, _)| now - at <= budget::APP_CPU_WINDOW_MS).map(|(_, m)| *m).sum::<u64>() as f64 / 1000.0).unwrap_or(0.0);
                json!({ "appId": a, "cpuMsLastMinute": round1(ms), "cpuPercent": round1(ms / budget::APP_CPU_WINDOW_MS as f64 * 100.0), "limitPercent": budget::APP_CPU_PERMILLE as f64 / 10.0 })
            })
            .collect();
        json!({
            "widgets": rows, "apps": apps_json,
            "limits": { "cpuMsPerRefresh": budget::CPU_MS_PER_REFRESH, "payloadBytes": budget::PAYLOAD_MAX_BYTES, "inFlight": budget::IN_FLIGHT_MAX, "timeoutMs": budget::TIMEOUT_MS,
                        "appCpuPercent": budget::APP_CPU_PERMILLE as f64 / 10.0, "appMemoryBytes": budget::APP_MEM_BYTES, "throttledRefreshSec": budget::THROTTLED_REFRESH_SEC,
                        "pauseAfterOverruns": budget::PAUSE_AFTER_OVERRUNS, "renderMs": budget::RENDER_MS },
        })
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// The JSON the shell draws from. `status` is one of `ok`, `stale`, `error`, `paused`, `off`.
pub fn state_json(e: &Entry, declared_refresh: u32, off: Option<&str>, now: i64, visible: bool) -> Value {
    let eff = e.effective_refresh_sec(declared_refresh);
    let stale = e.data.is_some() && e.updated_at > 0 && now - e.updated_at > (eff.min(declared_refresh.max(WIDGET_MIN_REFRESH_SEC)) as i64) * 1000 * budget::STALE_AFTER_PERIODS as i64;
    let status = if off.is_some() {
        "off"
    } else if e.paused.is_some() {
        "paused"
    } else if e.error.is_some() {
        "error"
    } else if stale {
        "stale"
    } else if e.data.is_none() {
        "loading"
    } else {
        "ok"
    };
    let mut v = json!({
        "key": e.key, "appId": e.app_id, "widget": e.widget, "status": status, "data": e.data, "updatedAt": if e.updated_at > 0 { json!(e.updated_at) } else { Value::Null },
        "refreshSec": declared_refresh.max(WIDGET_MIN_REFRESH_SEC), "effectiveRefreshSec": eff, "throttled": e.throttled, "visible": visible,
    });
    if let Some(r) = off {
        v["reason"] = json!(r);
    }
    if let Some(p) = &e.paused {
        v["reason"] = json!(p);
        v["pausedBecause"] = json!(e.overrun_reason);
    } else if e.throttled {
        v["throttledBecause"] = json!(e.overrun_reason);
    }
    if let Some(x) = &e.error {
        v["error"] = json!(x);
    }
    v
}

// ---------------------------------------------------------------- the surface claim

/// The environment a widget's worker run gets: the host's, narrowed by the widget's `needs` (§ 6.2 per-surface permissions).
struct SurfaceEnv {
    inner: Arc<dyn HostEnv>,
    claim: WidgetClaim,
}

impl HostEnv for SurfaceEnv {
    fn profile_dir(&self) -> std::path::PathBuf {
        self.inner.profile_dir()
    }
    fn workspace_folder(&self, c: &Context) -> Option<std::path::PathBuf> {
        self.inner.workspace_folder(c)
    }
    fn personal_workspace_unbound(&self, c: &Context) -> bool {
        self.inner.personal_workspace_unbound(c)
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
    fn kv_get(&self, ns: &str, key: &str) -> MiniResult<Option<Value>> {
        self.inner.kv_get(ns, key)
    }
    fn kv_set(&self, ns: &str, key: &str, value: &Value) -> MiniResult<()> {
        self.inner.kv_set(ns, key, value)
    }
    fn kv_compare_exchange(&self, ns: &str, key: &str, expected: Option<&Value>, value: Option<&Value>) -> MiniResult<bool> {
        self.inner.kv_compare_exchange(ns, key, expected, value)
    }
    fn kv_delete(&self, ns: &str, key: &str) -> MiniResult<()> {
        self.inner.kv_delete(ns, key)
    }
    fn kv_list(&self, ns: &str, prefix: &str) -> MiniResult<Vec<String>> {
        self.inner.kv_list(ns, prefix)
    }
    fn vault_secret(&self, item: &str, field: &str) -> MiniResult<String> {
        self.inner.vault_secret(item, field)
    }
    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        if !self.claim.allows("actions.invoke") {
            return Box::pin(async { Err(not_in_needs("actions.invoke")) });
        }
        self.inner.invoke(actor, request)
    }
    fn cap(&self, actor: Actor, app_id: String, context: Context, capability: String, op: String, args: Value) -> BoxFuture<'static, MiniResult<CapOutput>> {
        if !self.claim.allows(&capability) {
            return Box::pin(async move { Err(not_in_needs(&capability)) });
        }
        self.inner.cap(actor, app_id, context, capability, op, args)
    }
    fn ask(&self, request: mini_contract::ApprovalRequest, wait_ms: u64) -> BoxFuture<'static, MiniResult<mini_contract::ApprovalRequest>> {
        self.inner.ask(request, wait_ms)
    }
    fn app_settings(&self, app_id: &str, c: &Context) -> MiniResult<Value> {
        self.inner.app_settings(app_id, c)
    }
    fn person_country(&self) -> Option<String> {
        self.inner.person_country()
    }
    fn org_policy(&self, c: &Context) -> Value {
        self.inner.org_policy(c)
    }
    fn widget_push(&self, app_id: &str, c: &Context, widget: &str, input: &Value, data: Value) -> MiniResult<Value> {
        self.inner.widget_push(app_id, c, widget, input, data)
    }
}

fn not_in_needs(cap: &str) -> MiniError {
    MiniError::forbidden(format!("This widget did not ask for {cap}. A widget can use only the capabilities in its \"needs\", fewer than its app has."))
        .with_detail(json!({ "reason": "outside_widget_needs", "capability": cap }))
}

// ---------------------------------------------------------------- running a widget

fn find_widget(app: &InstalledApp, id: &str) -> MiniResult<WidgetDef> {
    app.manifest.widget(id).cloned().ok_or_else(|| MiniError::not_found(format!("{} has no widget {id}", app.manifest.name)))
}

fn merged_input(base: Option<&Value>, own: &Value) -> Value {
    let mut out = match base {
        Some(Value::Object(m)) => m.clone(),
        _ => serde_json::Map::new(),
    };
    if let Value::Object(m) = own {
        for (k, v) in m {
            out.insert(k.clone(), v.clone());
        }
    }
    Value::Object(out)
}

/// Does this write to an app's own storage change what a small live view of an app made in Builder shows? Its page saves with no action,
/// so nothing else says so. Such an app keeps each record under `tb:` (apps/builder/src/core/app/records.ts `RECORD_PREFIX`) and the summary
/// it writes itself under `ls:app:widget`. Any other write (a draft, where a list was scrolled to) wakes nothing.
pub(crate) fn writes_records(args: &Value) -> bool {
    let is = |k: &str| k.starts_with("tb:") || k == "ls:app:widget";
    args["key"].as_str().is_some_and(is)
        || args["entries"].as_object().is_some_and(|m| m.keys().any(|k| is(k)))
        || args["keys"].as_array().is_some_and(|a| a.iter().filter_map(Value::as_str).any(is))
}

/// Is this one of the rooms an app made in Builder keeps the records in that a team shares: `<key>.t-<table>`, or who may see them?
pub(crate) fn holds_records(room: &str) -> bool {
    room.split_once('.').is_some_and(|(_, what)| what.starts_with("t-") || what == "sharing")
}

/// Run one action as a widget feed: the app's own worker under the claim when it can, else through the dispatcher.
async fn run_action(state: &S, app: &InstalledApp, def: &WidgetDef, action_app: Option<&str>, action: &str, input: Value, ctx: &Context) -> (MiniResult<Value>, RunStats) {
    let actor = Actor::App { app_id: app.id.clone() };
    let own = action_app.is_none();
    if own {
        let Some(adef) = app.manifest.action(action) else { return (Err(MiniError::not_found(format!("{action} is not an action of {}", app.manifest.name))), RunStats::default()) };
        if adef.side_effect != SideEffect::None {
            return (Err(MiniError::invalid(format!("{action} is not a read-only action, so it cannot feed a widget"))), RunStats::default());
        }
        if adef.handler == Handler::Worker {
            if let Some(worker) = state.worker.clone() {
                // Deny rules apply to a widget's read like any other (never asked, never waited for).
                match dispatch::evaluate(state, &actor, action, SideEffect::None, None, ctx) {
                    Ok(dispatch::Verdict::Allow) => {}
                    Ok(dispatch::Verdict::Deny(e)) => return (Err(e), RunStats::default()),
                    Ok(dispatch::Verdict::Ask) => return (Err(MiniError::new(ErrorCode::DeniedByRule, "A rule asks before this widget may read. Open the app and allow it.")), RunStats::default()),
                    Err(e) => return (Err(e), RunStats::default()),
                }
                let base: Arc<dyn HostEnv> = env::host_env(state);
                let env: Arc<dyn HostEnv> = Arc::new(SurfaceEnv { inner: base, claim: WidgetClaim::new(def) });
                return match worker.run_measured(app.clone(), action.to_string(), input, actor, ctx.clone(), None, env).await {
                    Ok((v, s)) => (Ok(v), s),
                    Err(e) => (Err(e), RunStats::default()),
                };
            }
        }
    }
    // Another app's action, or one handled by the app's own view: the dispatcher decides, and nothing waits for a person.
    let target = action_app.map(|a| format!("{a}: ")).unwrap_or_default();
    let req = InvokeRequest { action: action.to_string(), input, context: Some(ctx.clone()), task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
    match dispatch::invoke(state, actor, req).await {
        Ok(InvokeResponse::Ok { output, .. }) => (Ok(output), RunStats::default()),
        Ok(InvokeResponse::Pending { .. }) => (Err(MiniError::new(ErrorCode::DeniedByRule, format!("{target}{action} needs a decision before a widget may read it."))), RunStats::default()),
        Ok(InvokeResponse::Denied { error, .. }) => (Err(error), RunStats::default()),
        Err(e) => (Err(e), RunStats::default()),
    }
}

/// Fetch the data for one widget instance from its source.
async fn fetch(state: &S, app: &InstalledApp, def: &WidgetDef, ctx: &Context, own_input: &Value) -> (MiniResult<Value>, RunStats) {
    let src = def.ext.source.clone();
    match src {
        Some(s) if s.kv.is_some() => {
            let key = s.kv.clone().unwrap_or_default();
            let ns = format!("app:{}:{}", app.id, ctx.workspace);
            (state.store.kv_get(&ns, &key).and_then(|v| v.ok_or_else(|| MiniError::not_found("Nothing has been stored for this widget yet."))), RunStats::default())
        }
        Some(s) if s.url.is_some() => {
            let url = s.url.clone().unwrap_or_default();
            let args = json!({ "url": url, "method": "GET", "headers": { "accept": "application/json" } });
            let r = crate::caps::call(state, Actor::App { app_id: app.id.clone() }, app.id.clone(), Some(ctx.clone()), "net.fetch", "request", args).await;
            let out = match r {
                Ok(CapOutput::Json(v)) => v,
                Ok(_) => return (Err(MiniError::internal("net.fetch answered with a stream")), RunStats::default()),
                Err(e) => return (Err(e), RunStats::default()),
            };
            if out["status"].as_u64().is_some_and(|s| !(200..300).contains(&s)) {
                return (Err(MiniError::new(ErrorCode::UpstreamError, format!("{url} answered {}", out["status"]))), RunStats::default());
            }
            let body = out["body"].as_str().unwrap_or("");
            (serde_json::from_str::<Value>(body).map_err(|_| MiniError::new(ErrorCode::UpstreamError, "The address did not answer with widget data (JSON).")), RunStats::default())
        }
        Some(s) if s.action.is_some() => {
            let action = s.action.clone().unwrap_or_default();
            run_action(state, app, def, s.app.as_deref(), &action, merged_input(s.input.as_ref(), own_input), ctx).await
        }
        _ => run_action(state, app, def, None, &def.action, own_input.clone(), ctx).await,
    }
}

/// Run a widget now and store the result. Returns whether anything the shell shows changed.
async fn refresh(state: &S, ek: &str, why: Why) -> Option<Value> {
    let out = refresh_once(state, ek, why).await;
    // Whatever happened, the entry's deadline or in-flight flag may have moved.
    state.widgets.poke();
    out
}

async fn refresh_once(state: &S, ek: &str, why: Why) -> Option<Value> {
    let hub = &state.widgets;
    let (ctx, app_id, widget_id, input, refresh_started_at) = {
        let mut inner = hub.lock();
        let e = inner.entries.get_mut(ek)?;
        let now = hub.now();
        if e.in_flight || (e.paused.is_some() && why != Why::Resume) {
            return None;
        }
        if why == Why::Force && now - e.last_force_at < 1000 {
            return None;
        }
        if why == Why::Force {
            e.last_force_at = now;
        }
        e.in_flight = true;
        (e.ctx.clone(), e.app_id.clone(), e.widget.clone(), e.input.clone(), now)
    };
    let outcome_app = apps::visible_app(state, &ctx, &app_id).ok().flatten().filter(|a| a.enabled);
    let (outcome, declared) = match outcome_app {
        None => (Outcome { result: Err(MiniError::not_found("This widget's app is not available.")), stats: RunStats::default(), wall_ms: 0, timed_out: false }, 300),
        Some(app) => match find_widget(&app, &widget_id) {
            Err(e) => (Outcome { result: Err(e), stats: RunStats::default(), wall_ms: 0, timed_out: false }, 300),
            Ok(def) => {
                let declared = def.refresh_sec.unwrap_or(300);
                let permit = tokio::time::timeout(Duration::from_millis(budget::TIMEOUT_MS), hub.flight.clone().acquire_owned()).await;
                let o = match permit {
                    Ok(Ok(_p)) => {
                        let t = Instant::now();
                        let r = tokio::time::timeout(Duration::from_millis(budget::TIMEOUT_MS), fetch(state, &app, &def, &ctx, &input)).await;
                        let wall_ms = t.elapsed().as_millis() as u64;
                        match r {
                            Ok((res, stats)) => {
                                let res = res.and_then(|v| validate_payload(&v).map(|_| v));
                                Outcome { result: res, stats, wall_ms, timed_out: false }
                            }
                            Err(_) => Outcome { result: Err(MiniError::new(ErrorCode::Timeout, format!("The widget took longer than {} s.", budget::TIMEOUT_MS / 1000))), stats: RunStats::default(), wall_ms, timed_out: true },
                        }
                    }
                    _ => Outcome { result: Err(MiniError::new(ErrorCode::Conflict, "Too many widgets are refreshing at once. It will try again.")), stats: RunStats::default(), wall_ms: 0, timed_out: false },
                };
                (o, declared)
            }
        },
    };
    let (changed, snap) = {
        let mut inner = hub.lock();
        let now = hub.now();
        let app_ms = Hub::charge_app(&mut inner, &app_id, now, outcome.stats.cpu_micros);
        let vis = Hub::visible(&inner, ek);
        let e = inner.entries.get_mut(ek)?;
        if e.last_push_at >= refresh_started_at {
            e.in_flight = false;
            e.settle_touch(now);
            return None;
        }
        let was_paused = e.paused.is_some();
        let changed = e.apply(now, declared, outcome, app_ms);
        if e.paused.is_some() && !was_paused {
            tracing::warn!(app = %e.app_id, widget = %e.widget, "widget paused for using too much");
        }
        (changed, state_json(e, declared, None, now, vis))
    };
    if changed {
        state.emit(Event::new("widget.changed", json!({ "key": snap["key"], "appId": app_id, "widget": widget_id })));
    }
    Some(snap)
}

// ---------------------------------------------------------------- public operations

impl Hub {
    /// Waits for a widget's first data while another caller's run of it is under way, so a reader never gets an empty answer for a
    /// widget that is about to have one. Gives up after the time one run may take.
    async fn first_data(&self, ek: &str) {
        let until = tokio::time::Instant::now() + Duration::from_millis(budget::TIMEOUT_MS);
        while self.lock().entries.get(ek).is_some_and(|e| e.in_flight && e.data.is_none()) && tokio::time::Instant::now() < until {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
}

/// `POST /widgets/read`: the widget's state, running it first when it is due (or `force`).
pub async fn read(state: &S, ctx: &Context, app_id: &str, widget_id: &str, input: &Value, force: bool) -> MiniResult<Value> {
    let input = norm_input(Some(input));
    let ek = format!("{}#{}", ctx_key(ctx), short_key(app_id, widget_id, &input));
    let hub = &state.widgets;
    let app = apps::visible_app(state, ctx, app_id)?;
    let (off, declared) = match &app {
        None => (Some("not_installed"), 300),
        Some(a) if !a.enabled => (Some("disabled"), 300),
        Some(a) => match a.manifest.widget(widget_id) {
            None => (Some("no_widget"), 300),
            Some(w) => (None, w.refresh_sec.unwrap_or(300)),
        },
    };
    {
        let mut inner = hub.lock();
        inner.entries.entry(ek.clone()).or_insert_with(|| Entry::new(short_key(app_id, widget_id, &input), ctx.clone(), app_id, widget_id, input.clone()));
    }
    if off.is_none() {
        let due = {
            let inner = hub.lock();
            let e = &inner.entries[&ek];
            e.paused.is_none() && !e.in_flight && (force || e.data.is_none() || hub.now() >= e.next_due)
        };
        if due {
            refresh(state, &ek, if force { Why::Force } else { Why::Due }).await;
        } else {
            hub.first_data(&ek).await;
        }
    }
    Ok(hub.snapshot(&ek, declared, off))
}

/// `POST /widgets/detail`: run the widget's `detailAction` once (a sheet the shell draws) under the same budgets.
pub async fn detail(state: &S, ctx: &Context, app_id: &str, widget_id: &str, input: &Value) -> MiniResult<Value> {
    let app = apps::visible_app(state, ctx, app_id)?.filter(|a| a.enabled).ok_or_else(|| MiniError::not_found("That app is not available."))?;
    let def = find_widget(&app, widget_id)?;
    let action = def.ext.detail_action.clone().ok_or_else(|| MiniError::invalid("This widget has no detail."))?;
    let permit = tokio::time::timeout(Duration::from_millis(budget::TIMEOUT_MS), state.widgets.flight.clone().acquire_owned()).await;
    let Ok(Ok(_p)) = permit else { return Err(MiniError::new(ErrorCode::Conflict, "Too many widgets are refreshing at once. Try again in a moment.")) };
    let act = merged_input(def.ext.source.as_ref().and_then(|s| s.input.as_ref()), &norm_input(Some(input)));
    let started = Instant::now();
    let r = tokio::time::timeout(Duration::from_millis(budget::TIMEOUT_MS), run_action(state, &app, &def, None, &action, act, ctx)).await;
    let (res, stats) = r.map_err(|_| MiniError::new(ErrorCode::Timeout, format!("The detail took longer than {} s.", budget::TIMEOUT_MS / 1000)))?;
    {
        let mut inner = state.widgets.lock();
        let now = state.widgets.now();
        Hub::charge_app(&mut inner, app_id, now, stats.cpu_micros);
    }
    let data = res?;
    validate_payload(&data)?;
    Ok(json!({ "data": data, "wallMs": started.elapsed().as_millis() as u64 }))
}

/// `ctx.widgets.update` / `POST /widgets/update`: the app pushes new data for one of its own widgets.
pub fn push(state: &HostState, ctx: &Context, app_id: &str, widget_id: &str, input: Option<&Value>, data: Value) -> MiniResult<Value> {
    let app = apps::visible_app(state, ctx, app_id)?.filter(|a| a.enabled).ok_or_else(|| MiniError::forbidden("That app is not available."))?;
    find_widget(&app, widget_id)?;
    let hub = &state.widgets;
    validate_payload(&data)?;
    let now = hub.now();
    let mut inner = hub.lock();
    let prefix = format!("{}#{app_id}/{widget_id}/", ctx_key(ctx));
    let want = input.map(|i| format!("{}#{}", ctx_key(ctx), short_key(app_id, widget_id, &norm_input(Some(i)))));
    let keys: Vec<String> = inner.entries.keys().filter(|k| k.starts_with(&prefix) && want.as_ref().is_none_or(|w| w == *k)).cloned().collect();
    let visible: Vec<String> = keys.into_iter().filter(|k| Hub::visible(&inner, k)).collect();
    if visible.is_empty() {
        return Ok(json!({ "accepted": false, "reason": "hidden" }));
    }
    let pk = format!("{}|{app_id}/{widget_id}", ctx_key(ctx));
    if inner.pushes.get(&pk).is_some_and(|at| now - at < budget::PUSH_MIN_INTERVAL_MS) {
        return Ok(json!({ "accepted": false, "reason": "rate_limited", "retryAfterMs": budget::PUSH_MIN_INTERVAL_MS }));
    }
    inner.pushes.insert(pk, now);
    let bytes = serde_json::to_string(&data).map(|s| s.len()).unwrap_or(0);
    let mut keys_out = Vec::new();
    for k in visible {
        if let Some(e) = inner.entries.get_mut(&k) {
            if e.paused.is_some() {
                continue;
            }
            e.data = Some(data.clone());
            e.updated_at = now;
            e.error = None;
            e.pushes += 1;
            e.bytes_last = bytes;
            e.last_push_at = now;
            // A push counts as a fresh read: the next pull waits a full period.
            e.next_due = now + (e.effective_refresh_sec(app.manifest.widget(widget_id).and_then(|w| w.refresh_sec).unwrap_or(300)) as i64) * 1000;
            keys_out.push(e.key.clone());
        }
    }
    drop(inner);
    state.widgets.poke();
    for k in keys_out {
        state.emit(Event::new("widget.changed", json!({ "key": k, "appId": app_id, "widget": widget_id })));
    }
    Ok(json!({ "accepted": true }))
}

/// The refresh loop. Event-driven: it sleeps until the earliest visible widget is due, or until the hub is
/// poked (interest changed, a run finished, a push or resume moved a deadline). Nothing on screen = no wakeups.
pub fn spawn(state: S, mut stop: tokio::sync::watch::Receiver<bool>) {
    tokio::spawn(async move {
        loop {
            for ek in state.widgets.due_keys() {
                let st = state.clone();
                tokio::spawn(async move {
                    refresh(&st, &ek, Why::Due).await;
                });
            }
            let sleep = state.widgets.next_wake().map(|at| Duration::from_millis((at - state.widgets.now()).clamp(0, 24 * 3600 * 1000) as u64));
            tokio::select! {
                _ = state.widgets.wake.notified() => {}
                _ = async {
                    match sleep {
                        // A due entry was just spawned and is not in flight yet: give it a beat instead of spinning.
                        Some(d) => tokio::time::sleep(d.max(Duration::from_millis(50))).await,
                        None => std::future::pending::<()>().await,
                    }
                } => {}
                _ = stop.changed() => break,
            }
        }
    });
}

// ---------------------------------------------------------------- HTTP

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadBody {
    app: String,
    widget: String,
    #[serde(default)]
    input: Option<Value>,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    context: Option<Context>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WatchBody {
    holder: String,
    #[serde(default)]
    keys: Vec<WatchKey>,
    #[serde(default)]
    context: Option<Context>,
}

#[derive(Deserialize)]
struct WatchKey {
    app: String,
    widget: String,
    #[serde(default)]
    input: Option<Value>,
}

#[derive(Deserialize)]
struct UpdateBody {
    widget: String,
    #[serde(default)]
    input: Option<Value>,
    data: Value,
}

/// The shell and the CLI, or an app with `actions.invoke` (the Dashboard), may read widgets.
fn gate(s: &S, c: &Caller) -> ApiResult<()> {
    if c.is_user() {
        return Ok(());
    }
    let own = c.app_id.clone().ok_or_else(|| forbidden("Only the shell and apps may read widgets."))?;
    let app = apps::find_app(s, &own)?.ok_or_else(|| forbidden("App not installed."))?;
    dispatch::grant_constraints(s, &app, "actions.invoke")?;
    Ok(())
}

fn ctx_of(s: &S, given: Option<Context>) -> ApiResult<Context> {
    Ok(match given {
        Some(c) if !c.workspace.is_empty() => c,
        _ => s.current_context()?,
    })
}

async fn http_read(State(s): State<S>, c: Caller, crate::api::JsonBody(b): crate::api::JsonBody<ReadBody>) -> ApiResult<Json<Value>> {
    gate(&s, &c)?;
    let ctx = ctx_of(&s, b.context)?;
    Ok(Json(read(&s, &ctx, &b.app, &b.widget, &norm_input(b.input.as_ref()), b.force).await?))
}

async fn http_detail(State(s): State<S>, c: Caller, crate::api::JsonBody(b): crate::api::JsonBody<ReadBody>) -> ApiResult<Json<Value>> {
    gate(&s, &c)?;
    let ctx = ctx_of(&s, b.context)?;
    Ok(Json(detail(&s, &ctx, &b.app, &b.widget, &norm_input(b.input.as_ref())).await?))
}

async fn http_watch(State(s): State<S>, c: Caller, crate::api::JsonBody(b): crate::api::JsonBody<WatchBody>) -> ApiResult<Json<Value>> {
    gate(&s, &c)?;
    if b.keys.len() > 100 {
        return Err(err(ErrorCode::InvalidInput, "Watch at most 100 widgets at a time."));
    }
    let ctx = ctx_of(&s, b.context)?;
    // A holder name is the caller's own: an app cannot clear the shell's list.
    let holder = format!("{}:{}", c.app_id.as_deref().unwrap_or("shell"), b.holder.chars().take(60).collect::<String>());
    let items: Vec<(String, String, Value)> = b.keys.iter().map(|k| (k.app.clone(), k.widget.clone(), norm_input(k.input.as_ref()))).collect();
    let kick = s.widgets.watch(&holder, &ctx, &items);
    for ek in kick {
        let st = s.clone();
        tokio::spawn(async move {
            refresh(&st, &ek, Why::Due).await;
        });
    }
    Ok(Json(json!({ "watching": items.len() })))
}

async fn http_resume(State(s): State<S>, c: Caller, crate::api::JsonBody(b): crate::api::JsonBody<ReadBody>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let ctx = ctx_of(&s, b.context)?;
    let input = norm_input(b.input.as_ref());
    let ek = s.widgets.resume(&ctx, &b.app, &b.widget, &input).ok_or_else(|| err(ErrorCode::NotFound, "That widget is not running."))?;
    refresh(&s, &ek, Why::Resume).await;
    Ok(Json(read(&s, &ctx, &b.app, &b.widget, &input, false).await?))
}

async fn http_update(State(s): State<S>, c: Caller, crate::api::JsonBody(b): crate::api::JsonBody<UpdateBody>) -> ApiResult<Json<Value>> {
    let own = c.app_id.clone().ok_or_else(|| forbidden("Only an app can push data for its own widgets."))?;
    let ctx = s.current_context()?;
    Ok(Json(push(&s, &ctx, &own, &b.widget, b.input.as_ref(), b.data)?))
}

async fn http_usage(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(s.widgets.usage(&s)))
}

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/widgets/read", post(http_read))
        .route("/api/v1/widgets/detail", post(http_detail))
        .route("/api/v1/widgets/watch", post(http_watch))
        .route("/api/v1/widgets/resume", post(http_resume))
        .route("/api/v1/widgets/update", post(http_update))
        .route("/api/v1/widgets/usage", get(http_usage))
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry() -> Entry {
        Entry::new("a/w/00000000".into(), Context::default(), "a", "w", json!({}))
    }
    fn ok(cpu_ms: u64, heap: u64) -> Outcome {
        Outcome { result: Ok(json!({"kind": "metric", "value": 1})), stats: RunStats { cpu_micros: cpu_ms * 1000, heap_bytes: heap }, wall_ms: cpu_ms, timed_out: false }
    }

    #[test]
    fn a_slow_run_throttles_then_the_third_overrun_pauses() {
        let mut e = entry();
        let mut now = 1_000_000;
        assert!(!e.throttled);
        e.apply(now, 60, ok(10, 0), 10.0);
        assert!(!e.throttled && e.paused.is_none());
        assert_eq!(e.effective_refresh_sec(60), 60);
        now += 1000;
        e.apply(now, 60, ok(200, 0), 200.0);
        assert!(e.throttled, "one overrun throttles");
        assert_eq!(e.effective_refresh_sec(60), 300, "to the 5-minute refresh");
        assert_eq!(e.next_due, now + 300_000);
        assert!(e.paused.is_none());
        e.apply(now + 1, 60, ok(200, 0), 400.0);
        assert!(e.paused.is_none());
        e.apply(now + 2, 60, ok(200, 0), 600.0);
        assert_eq!(e.paused.as_deref(), Some(budget::PAUSED_REASON));
        assert_eq!(e.total_overruns, 3);
        assert!(e.overrun_reason.as_ref().unwrap().contains("200 ms"));
        e.resume(now + 3);
        assert!(e.paused.is_none() && !e.throttled && e.overruns == 0);
    }

    #[test]
    fn a_clean_run_lifts_the_throttle_and_memory_and_timeouts_count() {
        let mut e = entry();
        e.apply(1, 60, ok(80, 0), 80.0);
        assert!(e.throttled);
        e.apply(2, 60, ok(5, 0), 85.0);
        assert!(!e.throttled && e.overruns == 0, "recovered");
        e.apply(3, 60, ok(1, 20 * 1024 * 1024), 86.0);
        assert!(e.throttled && e.overrun_reason.as_ref().unwrap().contains("memory"));
        let mut e2 = entry();
        e2.apply(1, 60, Outcome { result: Err(MiniError::new(ErrorCode::Timeout, "slow")), stats: RunStats::default(), wall_ms: 5000, timed_out: true }, 0.0);
        assert!(e2.throttled && e2.error.as_deref() == Some("slow") && e2.data.is_none());
        let mut e3 = entry();
        e3.apply(1, 60, ok(10, 0), 1300.0);
        assert!(e3.throttled && e3.overrun_reason.as_ref().unwrap().contains("its app"), "the app's minute: 2 % of 60 s is 1200 ms");
    }

    #[test]
    fn errors_keep_the_last_data_and_retry_soon() {
        let mut e = entry();
        e.apply(1000, 600, ok(1, 0), 1.0);
        e.apply(2000, 600, Outcome { result: Err(MiniError::internal("boom")), stats: RunStats::default(), wall_ms: 1, timed_out: false }, 1.0);
        assert!(e.data.is_some(), "the last good data stays");
        assert_eq!(e.error.as_deref(), Some("boom"));
        assert_eq!(e.next_due, 2000 + 120_000, "retry in at most two minutes, not a full 10-minute period");
        let v = state_json(&e, 600, None, 2500, true);
        assert_eq!(v["status"], "error");
        assert_eq!(v["data"]["value"], 1);
    }

    #[test]
    fn state_names() {
        let mut e = entry();
        assert_eq!(state_json(&e, 60, None, 0, true)["status"], "loading");
        e.apply(10_000, 60, ok(1, 0), 1.0);
        assert_eq!(state_json(&e, 60, None, 11_000, true)["status"], "ok");
        assert_eq!(state_json(&e, 60, None, 10_000 + 121_000, true)["status"], "stale", "older than two refresh periods");
        assert_eq!(state_json(&e, 60, Some("disabled"), 11_000, true)["status"], "off");
        e.paused = Some("Paused: used too much".into());
        let v = state_json(&e, 60, None, 11_000, true);
        assert_eq!((v["status"].as_str(), v["reason"].as_str()), (Some("paused"), Some("Paused: used too much")));
    }

    #[test]
    fn watch_makes_entries_visible_and_clearing_hides_them() {
        let hub = Hub::default();
        let ctx = Context { workspace: "local:w".into(), ..Default::default() };
        let kick = hub.watch("shell:sidebar", &ctx, &[("a".into(), "w".into(), json!({}))]);
        assert_eq!(kick.len(), 1, "a widget that is not loaded yet is refreshed when it appears");
        let ek = kick[0].clone();
        assert!(Hub::visible(&hub.lock(), &ek));
        assert!(hub.watch("shell:sidebar", &ctx, &[("a".into(), "w".into(), json!({}))]).is_empty(), "already visible: no second kick");
        hub.watch("shell:sidebar", &ctx, &[]);
        assert!(!Hub::visible(&hub.lock(), &ek), "nothing watched: hidden");
    }

    /// The Dashboard reads a widget it just added while the host's own first run of it is still going: it waits for that run's data.
    #[tokio::test]
    async fn a_read_waits_for_the_first_data_of_a_run_that_is_under_way() {
        let hub = Arc::new(Hub::default());
        let ek = hub.watch("dash", &Context::default(), &[("a".to_string(), "w".to_string(), json!({}))]).remove(0);
        hub.lock().entries.get_mut(&ek).unwrap().in_flight = true;
        let (run, key) = (hub.clone(), ek.clone());
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(60)).await;
            let mut inner = run.lock();
            let e = inner.entries.get_mut(&key).unwrap();
            e.data = Some(json!({ "n": 1 }));
            e.in_flight = false;
        });
        hub.first_data(&ek).await;
        assert_eq!(hub.lock().entries[&ek].data, Some(json!({ "n": 1 })));
        // Nothing under way, or data already there: no wait.
        hub.lock().entries.get_mut(&ek).unwrap().in_flight = true;
        tokio::time::timeout(Duration::from_millis(15), hub.first_data(&ek)).await.expect("no wait when there is data");
    }

    /// Leak: entries of closed contexts and old inputs, and old push stamps, go once idle; what is shown, in flight or
    /// paused stays; a dropped widget comes back with no data.
    #[test]
    fn hidden_idle_entries_and_old_push_stamps_are_dropped() {
        let hub = Hub::default();
        let item = |i: usize| ("a".to_string(), "w".to_string(), json!({ "page": i }));
        for c in 0..20 {
            let ctx = Context { workspace: format!("local:w{c}"), ..Default::default() };
            hub.watch("shell:sidebar", &ctx, &(0..10).map(item).collect::<Vec<_>>());
            hub.lock().pushes.insert(format!("ctx{c}|a/w"), hub.now());
        }
        let live = Context { workspace: "local:live".into(), ..Default::default() };
        let shown = hub.watch("shell:sidebar", &live, &[item(0)]).remove(0);
        let busy = hub.watch("dash", &live, &[item(1)]).remove(0);
        let paused = hub.watch("dash", &live, &[item(2)]).remove(0);
        hub.watch("dash", &live, &[]);
        {
            let mut inner = hub.lock();
            inner.entries.get_mut(&shown).unwrap().data = Some(json!({ "n": 1 }));
            inner.entries.get_mut(&busy).unwrap().in_flight = true;
            inner.entries.get_mut(&paused).unwrap().paused = Some("over budget".into());
        }
        assert_eq!(hub.lock().entries.len(), 203);
        hub.skew(IDLE_DROP_MS - 1000);
        hub.watch("shell:other", &live, &[]);
        assert_eq!(hub.lock().entries.len(), 203, "not idle long enough yet");
        hub.skew(2000);
        hub.watch("shell:other", &live, &[]);
        let inner = hub.lock();
        let mut left: Vec<&String> = inner.entries.keys().collect();
        left.sort();
        let mut want = vec![&shown, &busy, &paused];
        want.sort();
        assert_eq!(left, want);
        assert!(inner.pushes.is_empty(), "push stamps past the rate limit are dropped");
        assert_eq!(Hub::shown(&inner).len(), 1, "the scan walks only what is on screen");
        drop(inner);
        let back = hub.watch("dash", &Context { workspace: "local:w3".into(), ..Default::default() }, &[item(4)]);
        assert_eq!(back.len(), 1, "a dropped widget is due again");
        assert!(hub.lock().entries[&back[0]].data.is_none(), "and has no data yet");
    }

    #[test]
    fn the_loop_sleeps_forever_with_nothing_on_screen_and_until_the_earliest_due_entry_otherwise() {
        let hub = Hub::default();
        assert_eq!(hub.next_wake(), None, "no holders: no timer at all");
        let ctx = Context { workspace: "local:w".into(), ..Default::default() };
        let ek = hub.watch("shell:sidebar", &ctx, &[("a".into(), "w".into(), json!({}))]).remove(0);
        let now = hub.now();
        assert!(hub.next_wake().is_some_and(|at| at <= hub.now() && at >= now), "never loaded: due now");
        assert_eq!(hub.due_keys(), vec![ek.clone()]);
        {
            let mut inner = hub.lock();
            let e = inner.entries.get_mut(&ek).unwrap();
            e.data = Some(json!({}));
            e.next_due = now + 60_000;
        }
        assert_eq!(hub.next_wake(), Some(now + 60_000), "loaded: wake exactly at the deadline");
        assert!(hub.due_keys().is_empty());
        hub.lock().entries.get_mut(&ek).unwrap().in_flight = true;
        assert_eq!(hub.next_wake(), None, "in flight: the finishing run pokes the loop");
        hub.lock().entries.get_mut(&ek).unwrap().in_flight = false;
        hub.watch("shell:sidebar", &ctx, &[]);
        assert_eq!(hub.next_wake(), None, "hidden again: no timer");
    }

    #[test]
    fn an_apps_own_change_brings_its_widgets_on_screen_forward() {
        let hub = Hub::default();
        let ctx = Context { workspace: "local:w".into(), ..Default::default() };
        let ok = || Outcome { result: Ok(json!({ "kind": "empty" })), stats: RunStats::default(), wall_ms: 1, timed_out: false };
        hub.watch("menubar", &ctx, &[("a".into(), "w".into(), json!({})), ("b".into(), "w".into(), json!({}))]);
        let now = hub.now();
        for e in hub.lock().entries.values_mut() {
            e.apply(now, 300, ok(), 0.0);
        }
        assert!(hub.due_keys().is_empty());
        hub.touched("a");
        assert!(hub.due_keys().is_empty(), "read a moment ago: it waits for the gap");
        hub.skew(1_500);
        let due = hub.due_keys();
        assert_eq!(due.len(), 1, "only the app that changed");
        assert!(due[0].contains("#a/w/"));
        // A change while it is being read: read once more after it.
        {
            let mut inner = hub.lock();
            inner.entries.get_mut(&due[0]).unwrap().in_flight = true;
        }
        hub.touched("a");
        let now = hub.now();
        {
            let mut inner = hub.lock();
            let e = inner.entries.get_mut(&due[0]).unwrap();
            e.apply(now, 300, ok(), 0.0);
            assert_eq!(e.next_due, now + 1_000);
            // One that costs more is asked less often, and a throttled one keeps its own pace.
            e.cpu_avg_ms = 25.0;
            e.next_due = now + 300_000;
            e.touch(now);
            assert_eq!(e.next_due, now + 5_000);
            e.throttled = true;
            e.next_due = now + 300_000;
            assert!(!e.touch(now));
            assert_eq!(e.next_due, now + 300_000);
        }
        hub.watch("menubar", &ctx, &[]);
        hub.skew(400_000);
        hub.touched("b");
        assert!(hub.due_keys().is_empty(), "nothing on screen, nothing read");
        // Shown again after a change it did not see: read at once, not at its next period.
        let now = hub.now();
        for e in hub.lock().entries.values_mut() {
            e.throttled = false;
            e.apply(now, 300, ok(), 0.0);
        }
        hub.skew(20_000);
        hub.touched("a");
        hub.watch("menubar", &ctx, &[("a".into(), "w".into(), json!({})), ("b".into(), "w".into(), json!({}))]);
        let due = hub.due_keys();
        assert_eq!(due.len(), 1, "only the app that changed while its widget was hidden");
        assert!(due[0].contains("#a/w/"));
    }

    #[test]
    fn a_portal_that_answers_again_brings_its_own_accounts_widgets_forward() {
        let hub = Hub::default();
        let of = |account: &str| Context { workspace: format!("{account}/w"), account: Some(account.into()), ..Default::default() };
        hub.watch("one", &of("acct_a"), &[("a".into(), "w".into(), json!({}))]);
        hub.watch("two", &of("acct_b"), &[("a".into(), "w".into(), json!({}))]);
        hub.watch("three", &Context { workspace: "local:w".into(), ..Default::default() }, &[("a".into(), "w".into(), json!({}))]);
        let now = hub.now();
        for e in hub.lock().entries.values_mut() {
            e.apply(now, 300, Outcome { result: Ok(json!({ "kind": "metric", "value": 1 })), stats: RunStats::default(), wall_ms: 1, timed_out: false }, 0.0);
        }
        hub.skew(20_000);
        assert!(hub.due_keys().is_empty());
        hub.back_online("acct_a");
        let due = hub.due_keys();
        assert_eq!(due.len(), 1, "{due:?}");
        assert!(due[0].starts_with("acct_a|"));
    }

    #[test]
    fn only_a_made_apps_records_bring_its_view_forward() {
        for args in [json!({ "key": "tb:leads:a" }), json!({ "entries": { "x": 1, "tb:leads:a": {} } }), json!({ "keys": ["tb:leads:a"] }), json!({ "key": "ls:app:widget" })] {
            assert!(writes_records(&args), "{args}");
        }
        for args in [json!({}), json!({ "key": "tbl" }), json!({ "entries": { "ls:draft": 1 } }), json!({ "keys": [] }), json!({ "key": "draft", "value": "tb:leads" })] {
            assert!(!writes_records(&args), "{args}");
        }
        assert!(holds_records("k3y9.t-leads") && holds_records("k3y9.sharing"));
        assert!(!holds_records("board") && !holds_records("k3y9.comments") && !holds_records("t-leads"));
    }

    #[tokio::test]
    async fn interest_changes_and_resumes_wake_the_loop() {
        let hub = Hub::default();
        let ctx = Context { workspace: "local:w".into(), ..Default::default() };
        let wait = || tokio::time::timeout(Duration::from_millis(200), hub.wake.notified());
        assert!(wait().await.is_err(), "idle hub: nothing wakes the loop");
        hub.watch("shell:sidebar", &ctx, &[("a".into(), "w".into(), json!({}))]);
        assert!(wait().await.is_ok(), "watch pokes");
        hub.resume(&ctx, "a", "w", &json!({}));
        assert!(wait().await.is_ok(), "resume pokes");
        assert!(wait().await.is_err(), "one poke, one wake");
    }
}
