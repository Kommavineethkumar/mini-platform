//! Services and background work (docs/design/app-kinds.md § 9.1; change request AK11; DECISIONS D27; CONTRACT § 3.15).
//!
//! A package with a `background` block (`mini_contract::background`) gets its **triggers** evaluated here while Mini is alive: with
//! windows open, or with none when background Mini is on (AK20); never when Mini is quit. One host task sleeps until the earliest
//! due trigger (or an event, or a change) and then:
//!
//! * `startup` fires **once per launch** (and once when work first becomes runnable in this launch, for example after the person
//!   turns it on);
//! * `schedule` uses the grammar and the next-run arithmetic of `schedule.rs` (`parse_spec`, `next_after`), in this computer's own
//!   time unless the trigger names `tzOffsetMinutes`; there is no catch-up for runs missed while Mini was closed;
//! * `interval` counts seconds from the moment the work became runnable;
//! * `event:<type>` listens to the host event bus through the allowlist (`events_allowlist.rs`): only declared fields, only events
//!   the package may see.
//!
//! **Consent.** A third-party package does nothing until the person turns it on (Settings, Running, or the install review); a
//! first-party package follows its manifest default (`autoStart`, on unless it says false). Org policy `services.allowThirdParty:
//! false` blocks third-party work for the whole org. The person's choice is stored in kv `core:bgwork`.
//!
//! **Runs** go through the normal dispatcher as `Actor::App` (rules and approvals apply; a run that needs a decision ends as
//! `pending`, it never waits), under a claim that narrows the worker to `background.capabilities`, with the time limit of
//! `background.budget`. Overlapping runs of one trigger are skipped. The worker's cost is measured with the same machinery as the
//! widget runtime (`RunStats`): the first overrun slows the work down to `widgets::budget::THROTTLED_REFRESH_SEC`, the
//! `PAUSE_AFTER_OVERRUNS`-th in a row **pauses** it with a reason ("Paused: used too much") until the person presses Resume.
//! `FAILURES_PAUSE` failed runs in a row pause it too.
//!
//! **Global pause.** "Pause background work" (`background.rs`) makes every trigger skip its turn; nothing queues.
//!
//! HTTP (shell or CLI as the person): `GET /api/v1/running` (every service, background task and widget with state, last and next
//! run, trigger, CPU, memory and time used), `POST /api/v1/running/{app}/enable | disable | pause | resume | run`, and
//! `POST /api/v1/running/{app}/time {trigger, at}`, which the app may also call for its own work. An app token:
//! `POST /api/v1/app-events {name, data?}` emits the allowlisted event `app.event` back to that app only.
//! Events: `running.changed {appId}`.
//!
//! Activity rows: `background.run` (`result` `ok` | `pending` | `denied` | `error`), `background.paused`, `background.skipped`.

use crate::auth::Caller;
use crate::error::{err, ApiResult};
use crate::state::{HostState, S};
use crate::surfaces::{with_claim, Claim};
use crate::{apps, dispatch, policy, schedule};
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::background::{BackgroundBlock, BackgroundTrigger, Limits};
use mini_contract::events_allowlist::{self, Incoming};
use mini_contract::widgets::budget as widget_budget;
use mini_contract::{now_ms, Actor, Context, ErrorCode, Event, InstalledApp, InvokeRequest, InvokeResponse, MiniError, MiniResult, RunStats, SurfaceDef};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;
use tokio::task::{AbortHandle, JoinHandle};

pub const NAMESPACE: &str = "core:bgwork";
/// Failed runs in a row that pause the work.
pub const FAILURES_PAUSE: u32 = 5;
/// The host wakes at least this often to look for changes (ms); with nothing to wait for it sleeps this long.
const HEARTBEAT_MS: i64 = 300_000;
/// How soon before its time a trigger counts as due (ms).
const DUE_SLACK_MS: i64 = 1_000;

// ---------------------------------------------------------------- what is kept

/// The person's choices and the history that must survive a restart. One row per package id in kv `core:bgwork`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// The person's decision. `None`: follow the default (first-party: `autoStart`, others: off).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    /// Where it runs: the context the person turned it on in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context: Option<Context>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paused: Option<Paused>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_trigger: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_ms: Option<u64>,
    #[serde(default)]
    pub runs: u64,
    #[serde(default)]
    pub consecutive_failures: u32,
    #[serde(default)]
    pub total_overruns: u32,
    /// Daily times the person moved, by trigger id.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub times: HashMap<String, Moved>,
}

/// A daily trigger at another time than the manifest's. `was` is the manifest's time when it was moved: a new version that names
/// another time wins.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Moved {
    pub at: String,
    pub was: String,
}

/// Why the work is paused. `by`: `person`, `budget` (used too much) or `failures`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Paused {
    pub by: String,
    pub reason: String,
    /// For `budget`: what the last run did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub at: i64,
}

#[cfg(test)]
thread_local!(static LOADS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) });

fn load(state: &HostState, app_id: &str) -> Saved {
    #[cfg(test)]
    LOADS.with(|c| c.set(c.get() + 1));
    state.store.kv_get(NAMESPACE, app_id).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn save(state: &HostState, app_id: &str, s: &Saved) {
    if let Ok(v) = serde_json::to_value(s) {
        if let Err(e) = state.store.kv_set(NAMESPACE, app_id, &v) {
            tracing::warn!(app = app_id, error = %e, "could not save the state of background work");
        }
    }
}

/// What the host keeps in memory per trigger.
#[derive(Default)]
struct Tr {
    next_at: Option<i64>,
    startup_done: bool,
    running: bool,
    /// The person started the run that is going on: a pause that was there before does not end it.
    manual: bool,
    abort: Option<AbortHandle>,
    last_at: Option<i64>,
    last_status: Option<String>,
    last_ms: u64,
    runs: u64,
    skipped: u64,
    dropped: u64,
    last_event_at: i64,
}

/// What the last runs cost (the same quantities the widget runtime keeps).
#[derive(Default, Clone)]
struct Usage {
    cpu_last_ms: f64,
    cpu_avg_ms: f64,
    cpu_max_ms: f64,
    heap_last: u64,
    heap_max: u64,
    wall_last_ms: u64,
    runs: u64,
    overruns: u32,
    throttled: bool,
    overrun_reason: Option<String>,
}

struct Rt {
    version: String,
    active: bool,
    trig: HashMap<String, Tr>,
    usage: Usage,
}

struct Watcher {
    app: String,
    trigger: String,
    event: String,
}

#[derive(Default)]
struct Inner {
    svcs: HashMap<String, Rt>,
    watchers: Vec<Watcher>,
}

/// In-memory state of all background work. Lives in `HostState`.
#[derive(Default)]
pub struct Hub {
    inner: Mutex<Inner>,
    wake: Notify,
}

impl Hub {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// Ask the loop to look again now (something changed).
    pub fn poke(&self) {
        self.wake.notify_one();
    }
}

// ---------------------------------------------------------------- stats from the dispatcher

tokio::task_local! {
    static STATS: Arc<Mutex<RunStats>>;
}

/// Called by the dispatcher after a worker call: when a background run is being measured, hand it the cost.
pub(crate) fn record_stats(s: RunStats) {
    let _ = STATS.try_with(|m| {
        if let Ok(mut g) = m.lock() {
            *g = s;
        }
    });
}

// ---------------------------------------------------------------- pure rules

/// Is this package Mini's own, bundled? (Asks `apps::is_first_party_source`; the publisher id alone proves nothing.)
pub fn first_party(app: &InstalledApp) -> bool {
    apps::is_first_party(app)
}

/// The same question for a package that is not installed yet (the install review). The one rule is `apps::is_first_party_source`:
/// where the package came from, never what it calls itself.
pub fn first_party_source(_m: &mini_contract::Manifest, source: &str) -> bool {
    apps::is_first_party_source(source)
}

/// The default when the person has not decided: first-party work follows `autoStart` (on unless it says false), the rest is off.
pub fn default_enabled(app: &InstalledApp, block: &BackgroundBlock) -> bool {
    first_party(app) && block.auto_start != Some(false)
}

/// The sentence for a run that went over its budget, or `None`. Same quantities and wording style as the widget runtime.
pub fn judge(limits: &Limits, stats: RunStats, timed_out: bool) -> Option<String> {
    let cpu_ms = stats.cpu_micros as f64 / 1000.0;
    if timed_out {
        Some(format!("took longer than {} s", limits.time_ms.div_ceil(1000)))
    } else if cpu_ms > limits.cpu_ms as f64 {
        Some(format!("used {:.0} ms of processor time in one run (the limit is {} ms)", cpu_ms, limits.cpu_ms))
    } else if stats.heap_bytes > limits.memory_bytes {
        Some(format!("held {} MB of memory (the limit is {} MB)", stats.heap_bytes.div_ceil(1024 * 1024), limits.memory_bytes / (1024 * 1024)))
    } else {
        None
    }
}

impl Usage {
    /// Fold one run in. Returns `true` when this run is the one that pauses the work (the `PAUSE_AFTER_OVERRUNS`-th overrun in a row).
    fn apply(&mut self, stats: RunStats, wall_ms: u64, over: Option<String>) -> bool {
        self.runs += 1;
        let cpu = stats.cpu_micros as f64 / 1000.0;
        self.cpu_last_ms = cpu;
        self.cpu_avg_ms = if self.runs == 1 { cpu } else { self.cpu_avg_ms * 0.7 + cpu * 0.3 };
        self.cpu_max_ms = self.cpu_max_ms.max(cpu);
        self.heap_last = stats.heap_bytes;
        self.heap_max = self.heap_max.max(stats.heap_bytes);
        self.wall_last_ms = wall_ms;
        match over {
            Some(r) => {
                self.overruns += 1;
                self.throttled = true;
                self.overrun_reason = Some(r);
                self.overruns >= widget_budget::PAUSE_AFTER_OVERRUNS
            }
            None => {
                self.overruns = 0;
                self.throttled = false;
                self.overrun_reason = None;
                false
            }
        }
    }
    fn reset(&mut self) {
        self.overruns = 0;
        self.throttled = false;
        self.overrun_reason = None;
    }
}

fn paused_by_budget(detail: &str, at: i64) -> Paused {
    Paused { by: "budget".into(), reason: widget_budget::PAUSED_REASON.into(), detail: Some(format!("The last run {detail}.")), at }
}

// ---------------------------------------------------------------- finding the work

struct Work {
    app: InstalledApp,
    ctx: Context,
    block: BackgroundBlock,
    saved: Saved,
}

/// Why background work is not running right now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Idle {
    /// The package is turned off in the Library.
    AppOff,
    /// The organization blocks third-party services.
    Blocked,
    /// Not turned on yet (or turned off).
    Off,
    /// Paused by the person, by the budget or by repeated failures.
    Paused,
    /// "Pause background work" is on.
    AllPaused,
    /// Mini is locked.
    Locked,
}

fn blocked_by_org(state: &HostState, w: &Work) -> bool {
    !first_party(&w.app) && !policy::services_third_party_allowed(&policy::effective(state, &w.ctx))
}

fn idle_reason(state: &HostState, w: &Work) -> Option<Idle> {
    if !w.app.enabled {
        return Some(Idle::AppOff);
    }
    if blocked_by_org(state, w) {
        return Some(Idle::Blocked);
    }
    if !w.saved.enabled.unwrap_or_else(|| default_enabled(&w.app, &w.block)) {
        return Some(Idle::Off);
    }
    if w.saved.paused.is_some() {
        return Some(Idle::Paused);
    }
    if crate::background::paused(state) {
        return Some(Idle::AllPaused);
    }
    if !state.protection.is_unlocked() {
        return Some(Idle::Locked);
    }
    None
}

fn work_for(state: &HostState, app: &InstalledApp, current: &Context) -> Option<Work> {
    let saved = load(state, &app.id);
    let block = with_times(app.manifest.background.clone()?, &saved);
    let ctx = saved
        .context
        .clone()
        .and_then(|c| dispatch::known_context(state, &c).ok().flatten())
        .unwrap_or_else(|| current.clone());
    // The install that runs in that context (a disabled copy never hides a working one).
    let mut app = apps::visible_app(state, &ctx, &app.id).ok().flatten().unwrap_or_else(|| app.clone());
    app.enabled &= apps::host_compatible(&app);
    Some(Work { app, ctx, block, saved })
}

/// Every package with a `background` block, one entry per id.
fn discover(state: &HostState) -> Vec<Work> {
    let Ok(current) = state.current_context() else { return Vec::new() };
    let Ok(all) = state.cached_apps() else { return Vec::new() };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for a in all.iter().filter(|a| a.manifest.background.is_some()) {
        if seen.insert(a.id.clone()) {
            if let Some(w) = work_for(state, a, &current) {
                out.push(w);
            }
        }
    }
    out
}

/// One app's work: the same entry `discover` would give for `app_id` (the first install with a `background` block), but only
/// that app's saved settings and context are read. The app list itself is the host's cache, keyed on the app revision, so an
/// install, update or removal is seen on the next call.
fn find_work(state: &HostState, app_id: &str) -> MiniResult<Work> {
    let none = || MiniError::not_found("That app has no background work.");
    let current = state.current_context().map_err(|_| none())?;
    let all = state.cached_apps().map_err(|_| none())?;
    let first = all.iter().find(|a| a.id == app_id && a.manifest.background.is_some()).ok_or_else(none)?;
    work_for(state, first, &current).ok_or_else(none)
}

/// `HH:MM` when the trigger is a schedule at one time of day.
fn daily_of(t: &BackgroundTrigger) -> Option<String> {
    match schedule::parse_spec(t.schedule.as_ref()?).ok()? {
        schedule::Spec::Daily { at, .. } if t.type_name() == "schedule" => Some(at),
        _ => None,
    }
}

/// The block with the times the person moved. Everything after this (the next run, what a row says) reads the moved time.
fn with_times(mut block: BackgroundBlock, saved: &Saved) -> BackgroundBlock {
    for t in &mut block.triggers {
        let Some(m) = saved.times.get(&t.id).filter(|m| daily_of(t).as_ref() == Some(&m.was)) else { continue };
        if let Some(s) = t.schedule.as_mut().and_then(Value::as_object_mut) {
            s.insert("daily".into(), json!(m.at));
        }
    }
    block
}

fn schedule_args(t: &BackgroundTrigger) -> Option<Value> {
    t.schedule.clone()
}

/// Minutes east of UTC on this computer at the instant `at_ms`.
fn local_offset_minutes(at_ms: i64) -> i32 {
    jiff::Timestamp::from_millisecond(at_ms).map(|t| jiff::tz::TimeZone::system().to_offset(t).seconds() / 60).unwrap_or(0)
}

/// The next run of a trigger that names no offset: `daily` and `cron` mean the time on this computer's clock. A manifest is the
/// same file on every computer, so it cannot know the offset; and the offset is read for the run's own day, so 08:30 stays 08:30
/// after a daylight-saving change.
fn next_local(spec: &schedule::Spec, now: i64, offset_at: impl Fn(i64) -> i32) -> Option<i64> {
    let off = offset_at(now);
    let first = schedule::next_after(spec, off, now)?;
    let there = offset_at(first);
    if there == off {
        return Some(first);
    }
    // The clock changes between now and then, so `first` is off by the size of the change. The right time is that close to it: looking
    // from now with the later offset would also find today's run, which has been.
    let change = i64::from((there - off).abs()) * 60_000 + 60_000;
    schedule::next_after(spec, there, now.max(first - change))
}

/// The time a waiting trigger should run at, now that the clock says `now`. The computer may have moved to another time zone, or its
/// clock may have been put right, since `at` was worked out.
fn still_due(t: &BackgroundTrigger, at: i64, now: i64) -> i64 {
    // The slack: a run that started a moment early is not due again.
    let Some(fresh) = next_for(t, now + DUE_SLACK_MS) else { return at };
    let by_the_clock = matches!(schedule_args(t).and_then(|a| schedule::parse_spec(&a).ok()), Some(schedule::Spec::Daily { .. } | schedule::Spec::Cron { .. }));
    if by_the_clock { fresh } else { at.min(fresh) }
}

fn next_for(t: &BackgroundTrigger, now: i64) -> Option<i64> {
    match t.type_name() {
        "schedule" => {
            let args = schedule_args(t)?;
            let spec = schedule::parse_spec(&args).ok()?;
            match args.get("tzOffsetMinutes").and_then(Value::as_i64) {
                Some(tz) => schedule::next_after(&spec, tz as i32, now),
                None => next_local(&spec, now, local_offset_minutes),
            }
        }
        "interval" => t.every_sec.map(|s| now + s as i64 * 1000),
        _ => None,
    }
}

fn describe_trigger(t: &BackgroundTrigger) -> String {
    match t.type_name() {
        "startup" => "When Mini starts".into(),
        "schedule" => schedule_args(t).and_then(|a| schedule::parse_spec(&a).ok()).map(|s| schedule::describe(&s)).unwrap_or_else(|| "On a schedule".into()),
        "interval" => {
            let s = t.every_sec.unwrap_or(0);
            match s {
                s if s % 3600 == 0 && s > 0 => format!("Every {} hour{}", s / 3600, if s == 3600 { "" } else { "s" }),
                s if s % 60 == 0 && s > 0 => format!("Every {} minute{}", s / 60, if s == 60 { "" } else { "s" }),
                s => format!("Every {s} seconds"),
            }
        }
        "event" => match t.event_type() {
            Some("app.event") => "When the app sends itself an event".into(),
            Some("schedule.fired") => "When one of its schedules runs".into(),
            Some("schedule.paused") => "When one of its schedules is paused".into(),
            Some("service.exited") => "When one of its helpers stops".into(),
            Some("fs.changed") => "When a file it watches changes".into(),
            Some("sidebar.changed") => "When its sidebar entries change".into(),
            Some("session.unlocked") => "When you unlock Mini".into(),
            Some("network.online") => "When the computer goes back online".into(),
            Some("download.finished") => "When a download finishes".into(),
            _ => "When something happens".into(),
        },
        _ => t.on.clone(),
    }
}

// ---------------------------------------------------------------- reconcile and tick

/// Bring the in-memory state in line with what is installed, chosen and allowed. Returns the work found.
fn reconcile(state: &HostState, now: i64) -> Vec<Work> {
    let works = discover(state);
    let mut inner = state.bgwork.lock();
    inner.svcs.retain(|id, rt| {
        let keep = works.iter().any(|w| &w.app.id == id);
        if !keep {
            for t in rt.trig.values() {
                if let Some(a) = &t.abort {
                    a.abort();
                }
            }
        }
        keep
    });
    let mut watchers = Vec::new();
    for w in &works {
        let idle = idle_reason(state, w);
        let rt = inner.svcs.entry(w.app.id.clone()).or_insert_with(|| Rt { version: w.app.version.clone(), active: false, trig: HashMap::new(), usage: Usage::default() });
        // A new version may have different triggers: keep what carries over (including "startup already fired this launch").
        if rt.version != w.app.version {
            rt.version = w.app.version.clone();
            rt.trig.retain(|id, _| w.block.trigger(id).is_some());
            rt.active = false;
        }
        for t in &w.block.triggers {
            rt.trig.entry(t.id.clone()).or_default();
        }
        rt.trig.retain(|id, _| w.block.trigger(id).is_some());
        let runnable = idle.is_none();
        if runnable && !rt.active {
            for t in &w.block.triggers {
                if let Some(tr) = rt.trig.get_mut(&t.id) {
                    tr.next_at = next_for(t, now);
                }
            }
        }
        if !runnable {
            // Pausing or turning off ends what is running. The global pause and the lock let a run in flight finish.
            let stop_runs = matches!(idle, Some(Idle::AppOff | Idle::Blocked | Idle::Off | Idle::Paused));
            for tr in rt.trig.values_mut() {
                tr.next_at = None;
                if stop_runs && !(tr.manual && matches!(idle, Some(Idle::Paused))) {
                    if let Some(a) = tr.abort.take() {
                        a.abort();
                    }
                }
            }
        }
        rt.active = runnable;
        if runnable {
            for t in &w.block.triggers {
                if let Some(e) = t.event_type() {
                    watchers.push(Watcher { app: w.app.id.clone(), trigger: t.id.clone(), event: e.to_string() });
                }
            }
        }
    }
    inner.watchers = watchers;
    works
}

/// Fire everything due at `now`. Returns the spawned runs (tests await them).
pub fn tick(state: &S, now: i64) -> Vec<JoinHandle<()>> {
    let works = reconcile(state, now);
    let mut due: Vec<(usize, String, Why)> = Vec::new();
    {
        let mut inner = state.bgwork.lock();
        for (i, w) in works.iter().enumerate() {
            let Some(rt) = inner.svcs.get_mut(&w.app.id).filter(|r| r.active) else { continue };
            for t in &w.block.triggers {
                let Some(tr) = rt.trig.get_mut(&t.id) else { continue };
                match t.type_name() {
                    "startup" if !tr.startup_done => {
                        tr.startup_done = true;
                        due.push((i, t.id.clone(), Why::Startup));
                    }
                    "schedule" | "interval" => {
                        if let Some(at) = tr.next_at.filter(|n| *n > now + DUE_SLACK_MS) {
                            tr.next_at = Some(still_due(t, at, now));
                        }
                        if let Some(at) = tr.next_at.filter(|n| *n <= now + DUE_SLACK_MS) {
                            // Move on before running, so a slow run never fires it twice.
                            tr.next_at = match t.type_name() {
                                "interval" => next_for(t, now),
                                _ => next_for(t, now.max(at)),
                            };
                            due.push((i, t.id.clone(), if t.type_name() == "interval" { Why::Interval } else { Why::Schedule }));
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    let mut handles = Vec::new();
    for (i, tid, why) in due {
        if let Ok(h) = begin(state, &works[i], &tid, why) {
            handles.push(h);
        }
    }
    handles
}

/// The next time the loop needs to wake for time (ms from `now`), at most the heartbeat.
fn next_wake(state: &HostState, now: i64) -> i64 {
    let inner = state.bgwork.lock();
    let next = inner.svcs.values().filter(|r| r.active).flat_map(|r| r.trig.values()).filter_map(|t| t.next_at).min();
    next.map(|n| (n - now).clamp(200, HEARTBEAT_MS)).unwrap_or(HEARTBEAT_MS)
}

/// One host event: fire the event triggers it matches.
fn on_event(state: &S, ev: &Event) -> Vec<JoinHandle<()>> {
    let Some(incoming) = events_allowlist::from_host_event(ev) else { return Vec::new() };
    let hits: Vec<(String, String, Value)> = {
        let inner = state.bgwork.lock();
        inner
            .watchers
            .iter()
            .filter(|w| w.event == incoming.spec.id)
            .filter_map(|w| incoming.for_app(&w.app).map(|p| (w.app.clone(), w.trigger.clone(), p)))
            .collect()
    };
    let mut handles = Vec::new();
    for (app, tid, payload) in hits {
        let Ok(w) = find_work(state, &app) else { continue };
        if idle_reason(state, &w).is_some() {
            continue;
        }
        if let Ok(h) = begin(state, &w, &tid, Why::Event(incoming.clone(), payload)) {
            handles.push(h);
        }
    }
    handles
}

/// Host events that can change what is installed, allowed or locked.
fn changes_state(kind: &str) -> bool {
    matches!(kind, "apps.changed" | "context.changed" | "contexts.changed" | "portal.status" | "settings.changed" | "dataProtection.changed" | "catalog.changed")
}

/// The one host task (started by `Host::serve`).
pub fn spawn(state: S, mut stop: tokio::sync::watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut events = state.events.subscribe();
        loop {
            let now = now_ms();
            for h in tick(&state, now) {
                drop(h);
            }
            let wait = next_wake(&state, now_ms());
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_millis(wait as u64)) => {}
                _ = state.bgwork.wake.notified() => {}
                _ = stop.changed() => break,
                ev = events.recv() => match ev {
                    Ok(ev) => {
                        // Run the matching triggers first; a change to what is installed or allowed is picked up by the next tick.
                        let _ = on_event(&state, &ev);
                        if !changes_state(&ev.kind) {
                            // Nothing to reconcile: wait again without ticking.
                            loop {
                                let wait = next_wake(&state, now_ms());
                                tokio::select! {
                                    _ = tokio::time::sleep(Duration::from_millis(wait as u64)) => break,
                                    _ = state.bgwork.wake.notified() => break,
                                    _ = stop.changed() => return,
                                    ev = events.recv() => match ev {
                                        Ok(ev) => {
                                            let _ = on_event(&state, &ev);
                                            if changes_state(&ev.kind) { break; }
                                        }
                                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => break,
                                        Err(_) => return,
                                    },
                                }
                            }
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(_) => break,
                },
            }
            if *stop.borrow() {
                break;
            }
        }
    });
}

// ---------------------------------------------------------------- running one trigger

/// Why a run starts.
#[derive(Clone)]
enum Why {
    Startup,
    Schedule,
    Interval,
    Event(Incoming, Value),
    Manual,
}

impl Why {
    fn name(&self) -> &'static str {
        match self {
            Why::Startup => "startup",
            Why::Schedule => "schedule",
            Why::Interval => "interval",
            Why::Event(..) => "event",
            Why::Manual => "manual",
        }
    }
}

/// Why a trigger did not start a run.
#[derive(Debug, PartialEq, Eq)]
pub enum Skip {
    /// The previous run of this trigger is still going.
    Overlap,
    /// The work is slowed down after an overrun and its next slot has not come.
    Throttled,
    /// The event came sooner than `minIntervalSec` after the last one.
    TooSoon,
    NoTrigger,
}

/// Marks a trigger as not running when the run ends, however it ends (finished, failed, cancelled).
struct RunGuard {
    state: S,
    app: String,
    trigger: String,
}

impl Drop for RunGuard {
    fn drop(&mut self) {
        let mut inner = self.state.bgwork.lock();
        if let Some(t) = inner.svcs.get_mut(&self.app).and_then(|r| r.trig.get_mut(&self.trigger)) {
            t.running = false;
            t.manual = false;
            t.abort = None;
        }
        drop(inner);
        self.state.emit(Event::new("running.changed", json!({ "appId": self.app })));
    }
}

fn begin(state: &S, w: &Work, tid: &str, why: Why) -> Result<JoinHandle<()>, Skip> {
    let Some(trigger) = w.block.trigger(tid).cloned() else { return Err(Skip::NoTrigger) };
    let now = now_ms();
    let manual = matches!(why, Why::Manual);
    {
        let mut inner = state.bgwork.lock();
        let Some(rt) = inner.svcs.get_mut(&w.app.id) else { return Err(Skip::NoTrigger) };
        let throttled = rt.usage.throttled;
        let tr = rt.trig.entry(tid.to_string()).or_default();
        if tr.running {
            tr.skipped += 1;
            drop(inner);
            state.log(
                &Actor::App { app_id: w.app.id.clone() },
                Some(&w.app.id),
                "background.skipped",
                Some(&trigger.action),
                format!("Skipped {}: the previous run is still going", trigger.id),
                "error",
                json!({ "trigger": trigger.id, "on": trigger.on, "skipped": true, "reason": "overlap" }),
                None,
                Some(&w.ctx),
            );
            state.emit(Event::new("running.changed", json!({ "appId": w.app.id })));
            return Err(Skip::Overlap);
        }
        if throttled && !manual && w.saved.last_at.is_some_and(|l| now - l < widget_budget::THROTTLED_REFRESH_SEC as i64 * 1000) {
            tr.skipped += 1;
            return Err(Skip::Throttled);
        }
        if let Why::Event(..) = &why {
            let gap = trigger.min_interval_sec.unwrap_or(mini_contract::background::EVENT_DEFAULT_INTERVAL_SEC) as i64 * 1000;
            if now - tr.last_event_at < gap {
                tr.dropped += 1;
                return Err(Skip::TooSoon);
            }
            tr.last_event_at = now;
        }
        tr.running = true;
        tr.manual = manual;
    }
    state.emit(Event::new("running.changed", json!({ "appId": w.app.id })));
    let st = state.clone();
    let (app, ctx, block) = (w.app.clone(), w.ctx.clone(), w.block.clone());
    let guard = RunGuard { state: state.clone(), app: app.id.clone(), trigger: trigger.id.clone() };
    let handle = tokio::spawn(async move {
        let _guard = guard;
        run_once(&st, app, ctx, block, trigger, why).await;
    });
    if let Some(tr) = state.bgwork.lock().svcs.get_mut(&w.app.id).and_then(|r| r.trig.get_mut(tid)) {
        if tr.running {
            tr.abort = Some(handle.abort_handle());
        }
    }
    Ok(handle)
}

fn background_surface(needs: Vec<String>) -> SurfaceDef {
    SurfaceDef {
        id: crate::surfaces::BACKGROUND.into(),
        kind: "activity".into(),
        title: "Background work".into(),
        description: None,
        view: None,
        action: None,
        widget: None,
        placement: vec![],
        default_on: false,
        refresh_sec: None,
        privacy: None,
        needs,
        section: None,
        sizes: vec![],
        relevance: None,
    }
}

fn input_for(t: &BackgroundTrigger, why: &Why) -> Value {
    let mut input = t.input.clone().filter(Value::is_object).unwrap_or_else(|| json!({}));
    if let Why::Event(i, payload) = why {
        input["event"] = json!({ "type": i.spec.id, "payload": payload, "at": i.at });
    }
    input
}

async fn run_once(state: &S, app: InstalledApp, ctx: Context, block: BackgroundBlock, trigger: BackgroundTrigger, why: Why) {
    let actor = Actor::App { app_id: app.id.clone() };
    let limits = block.limits();
    let claim = Claim::new(&app, &background_surface(block.needs(&app.manifest)));
    let req = InvokeRequest { action: trigger.action.clone(), input: input_for(&trigger, &why), context: Some(ctx.clone()), task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
    let sink = Arc::new(Mutex::new(RunStats::default()));
    let started = now_ms();
    let t0 = std::time::Instant::now();
    let res = STATS
        .scope(sink.clone(), async { tokio::time::timeout(Duration::from_millis(limits.time_ms), with_claim(claim, dispatch::invoke(state, actor.clone(), req))).await })
        .await;
    let wall_ms = t0.elapsed().as_millis() as u64;
    let stats = sink.lock().map(|g| *g).unwrap_or_default();
    let (status, invocation, error, request, timed_out) = match &res {
        Ok(Ok(InvokeResponse::Ok { invocation, .. })) => ("ok", Some(invocation.clone()), None, None, false),
        Ok(Ok(InvokeResponse::Pending { request, invocation, .. })) => ("pending", Some(invocation.clone()), None, Some(request.clone()), false),
        Ok(Ok(InvokeResponse::Denied { error, invocation })) => ("denied", Some(invocation.clone()), Some(error.message.clone()), None, false),
        Ok(Err(e)) => ("error", None, Some(e.message.clone()), None, false),
        Err(_) => ("error", None, Some(format!("{} took longer than {} s and was stopped.", trigger.action, limits.time_ms.div_ceil(1000))), None, true),
    };
    let over = judge(&limits, stats, timed_out);
    let mut paused_now: Option<Paused> = None;
    {
        let mut inner = state.bgwork.lock();
        if let Some(rt) = inner.svcs.get_mut(&app.id) {
            let pause = rt.usage.apply(stats, wall_ms, over.clone());
            if let Some(tr) = rt.trig.get_mut(&trigger.id) {
                tr.last_at = Some(started);
                tr.last_status = Some(status.into());
                tr.last_ms = wall_ms;
                tr.runs += 1;
            }
            if pause {
                paused_now = Some(paused_by_budget(over.as_deref().unwrap_or("used too much"), now_ms()));
            }
        }
    }
    // The person's decisions may have changed while it ran: read again before writing.
    let mut saved = load(state, &app.id);
    saved.last_at = Some(started);
    saved.last_status = Some(status.into());
    saved.last_error = error.clone();
    saved.last_trigger = Some(trigger.id.clone());
    saved.last_ms = Some(wall_ms);
    saved.runs += 1;
    if over.is_some() {
        saved.total_overruns += 1;
    }
    match status {
        "error" | "denied" => saved.consecutive_failures += 1,
        "ok" => saved.consecutive_failures = 0,
        _ => {}
    }
    if paused_now.is_none() && saved.consecutive_failures >= FAILURES_PAUSE {
        paused_now = Some(Paused {
            by: "failures".into(),
            reason: format!("Paused after {FAILURES_PAUSE} failed runs in a row"),
            detail: error.clone(),
            at: now_ms(),
        });
    }
    if saved.paused.is_none() {
        saved.paused = paused_now.clone();
    }
    save(state, &app.id, &saved);
    let summary = match status {
        "ok" => format!("{} ran {} ({})", app.manifest.name, trigger.id, describe_trigger(&trigger)),
        "pending" => format!("{}: {} is waiting for your answer", app.manifest.name, trigger.id),
        "denied" => format!("{}: {} was blocked", app.manifest.name, trigger.id),
        _ => format!("{}: {} failed", app.manifest.name, trigger.id),
    };
    state.log(
        &actor,
        Some(&app.id),
        "background.run",
        Some(&trigger.action),
        summary,
        status,
        json!({
            "trigger": trigger.id, "on": trigger.on, "why": why.name(), "durationMs": wall_ms, "cpuMs": (stats.cpu_micros as f64 / 100.0).round() / 10.0,
            "heapBytes": stats.heap_bytes, "invocation": invocation, "error": error, "request": request, "overBudget": over,
        }),
        None,
        Some(&ctx),
    );
    if let Some(p) = &paused_now {
        tracing::warn!(app = %app.id, reason = %p.reason, "background work paused");
        state.log(
            &actor,
            Some(&app.id),
            "background.paused",
            Some(&trigger.action),
            format!("Paused {}: {}", app.manifest.name, p.reason.to_lowercase()),
            "error",
            json!({ "by": p.by, "reason": p.reason, "detail": p.detail }),
            None,
            Some(&ctx),
        );
        // Turn the timers off and cancel the other runs; Resume turns them on again.
        let _ = reconcile(state, now_ms());
        crate::background::announce_changed(state, "work");
    }
    state.emit(Event::new("running.changed", json!({ "appId": app.id })));
}

// ---------------------------------------------------------------- what the person can do

fn parts(state: &HostState, app_id: &str) -> MiniResult<Work> {
    find_work(state, app_id)
}

/// The person switched the work on or off, paused or resumed it: the row (`running.changed`) and the counts
/// (`background.changed`) moved.
fn changed(state: &S, app_id: &str) {
    state.emit(Event::new("running.changed", json!({ "appId": app_id })));
    crate::background::announce_changed(state, "work");
    state.bgwork.poke();
}

/// Turn the work on or off. Turning a third-party package on is the person's consent; an org that blocks third-party services refuses.
pub fn set_enabled(state: &S, app_id: &str, enabled: bool) -> MiniResult<Value> {
    let current = state.current_context()?;
    let mut w = parts(state, app_id)?;
    if enabled && blocked_by_org(state, &w) {
        return Err(MiniError::new(ErrorCode::DeniedByRule, "Your organisation does not allow services from outside Mini, so this one cannot be turned on.")
            .with_detail(json!({ "reason": "services_blocked", "policy": "services.allowThirdParty" })));
    }
    if enabled && !w.app.enabled {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{} is turned off in the Library. Turn the app on first.", w.app.manifest.name)).with_detail(json!({ "reason": "app_off" })));
    }
    w.saved.enabled = Some(enabled);
    if enabled && w.saved.context.is_none() {
        w.saved.context = Some(current);
    }
    save(state, app_id, &w.saved);
    state.log(&Actor::User, Some(app_id), if enabled { "background.enabled" } else { "background.disabled" }, None, format!("{} {} background work for {}", "You turned", if enabled { "on" } else { "off" }, w.app.manifest.name), "ok", json!({}), None, Some(&w.ctx));
    // Fire what is due right away (a `startup` trigger runs now), without waiting for the loop.
    for h in tick(state, now_ms()) {
        drop(h);
    }
    changed(state, app_id);
    row_of(state, app_id)
}

pub fn pause(state: &S, app_id: &str) -> MiniResult<Value> {
    let mut w = parts(state, app_id)?;
    if w.saved.paused.is_none() {
        w.saved.paused = Some(Paused { by: "person".into(), reason: "Paused by you".into(), detail: None, at: now_ms() });
        save(state, app_id, &w.saved);
    }
    // Pressing Pause ends what is running, also a run the person started.
    if let Some(rt) = state.bgwork.lock().svcs.get_mut(app_id) {
        rt.trig.values_mut().for_each(|tr| tr.manual = false);
    }
    let _ = reconcile(state, now_ms());
    changed(state, app_id);
    row_of(state, app_id)
}

/// Resume work that was paused by the person, by the budget or by failures. Clears the overrun count and the slow-down.
pub fn resume(state: &S, app_id: &str) -> MiniResult<Value> {
    let mut w = parts(state, app_id)?;
    w.saved.paused = None;
    w.saved.consecutive_failures = 0;
    save(state, app_id, &w.saved);
    if let Some(rt) = state.bgwork.lock().svcs.get_mut(app_id) {
        rt.usage.reset();
    }
    for h in tick(state, now_ms()) {
        drop(h);
    }
    changed(state, app_id);
    row_of(state, app_id)
}

/// Move the time of a daily trigger (`at`: `HH:MM`), or put the manifest's own back (`None`). Its days stay. Nothing else about the
/// work can be changed this way, and it runs no more often: once on each of its days.
pub fn set_time(state: &S, app_id: &str, trigger: &str, at: Option<&str>) -> MiniResult<Value> {
    let mut w = parts(state, app_id)?;
    let own = w.app.manifest.background.as_ref().and_then(|b| b.trigger(trigger)).ok_or_else(|| MiniError::not_found(format!("{} has no trigger {trigger}.", w.app.manifest.name)))?;
    let was = daily_of(own).ok_or_else(|| MiniError::invalid("Only work that runs at a time of day can be moved to another time.").with_detail(json!({ "reason": "not_daily" })))?;
    let at = match at {
        Some(at) => match schedule::parse_spec(&json!({ "daily": at }))? {
            schedule::Spec::Daily { at, .. } => at,
            _ => was.clone(),
        },
        None => was.clone(),
    };
    if at == was {
        w.saved.times.remove(trigger);
    } else {
        w.saved.times.insert(trigger.to_string(), Moved { at: at.clone(), was: was.clone() });
    }
    save(state, app_id, &w.saved);
    let next = w.app.manifest.background.clone().map(|b| with_times(b, &w.saved)).as_ref().and_then(|b| b.trigger(trigger)).and_then(|t| next_for(t, now_ms()));
    if let Some(rt) = state.bgwork.lock().svcs.get_mut(app_id).filter(|rt| rt.active) {
        if let Some(tr) = rt.trig.get_mut(trigger) {
            tr.next_at = next;
        }
    }
    state.bgwork.poke();
    changed(state, app_id);
    Ok(json!({ "trigger": trigger, "at": at, "was": was }))
}

/// Run a trigger now (`trigger` or, by default, the first one that is not an event). The work must be on; a pause by the budget or
/// the person does not stop a manual run (it is how you try again), the global pause does. Returns the row and, with `wait`, the
/// outcome once the run has finished.
pub async fn run_now(state: &S, app_id: &str, trigger: Option<&str>, wait: bool) -> MiniResult<Value> {
    let _ = reconcile(state, now_ms());
    let w = parts(state, app_id)?;
    let on = w.saved.enabled.unwrap_or_else(|| default_enabled(&w.app, &w.block));
    if !w.app.enabled || blocked_by_org(state, &w) || !on {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{} is not turned on. Turn it on in Settings › Advanced › Background tasks first.", w.app.manifest.name)).with_detail(json!({ "reason": "service_off" })));
    }
    if crate::background::paused(state) {
        return Err(MiniError::new(ErrorCode::Conflict, "Background work is paused. Resume it first.").with_detail(json!({ "reason": "background_paused" })));
    }
    let t = match trigger {
        Some(id) => w.block.trigger(id).ok_or_else(|| MiniError::not_found(format!("{} has no trigger {id}.", w.app.manifest.name)))?,
        None => w.block.triggers.iter().find(|t| t.type_name() != "event").or(w.block.triggers.first()).ok_or_else(|| MiniError::not_found("That app has no triggers."))?,
    };
    // A manual run needs the in-memory slot even when the work is paused.
    {
        let mut inner = state.bgwork.lock();
        let rt = inner.svcs.entry(app_id.to_string()).or_insert_with(|| Rt { version: w.app.version.clone(), active: false, trig: HashMap::new(), usage: Usage::default() });
        rt.trig.entry(t.id.clone()).or_default();
    }
    let tid = t.id.clone();
    let mut out = json!({});
    match begin(state, &w, &tid, Why::Manual) {
        Ok(h) => {
            out["started"] = json!(true);
            if wait {
                let _ = h.await;
                out["finished"] = json!(true);
            }
        }
        Err(s) => {
            out["started"] = json!(false);
            out["skipped"] = json!(true);
            out["reason"] = json!(match s {
                Skip::Overlap => "already_running",
                Skip::Throttled => "slowed_down",
                Skip::TooSoon => "too_soon",
                Skip::NoTrigger => "no_trigger",
            });
        }
    }
    out["row"] = row_of(state, app_id)?;
    Ok(out)
}

// ---------------------------------------------------------------- the Running page

fn state_of(idle: &Option<Idle>, saved: &Saved, running: bool) -> (&'static str, String) {
    match idle {
        Some(Idle::AppOff) => ("off", "The app is turned off".into()),
        Some(Idle::Blocked) => ("blocked", "Blocked by your organisation".into()),
        Some(Idle::Off) => ("off", "Off".into()),
        Some(Idle::Paused) => ("paused", saved.paused.as_ref().map(|p| p.reason.clone()).unwrap_or_else(|| "Paused".into())),
        Some(Idle::AllPaused) => ("paused", "All background work is paused".into()),
        Some(Idle::Locked) => ("waiting", "Waiting for you to unlock Mini".into()),
        None if running => ("running", "Running now".into()),
        None if matches!(saved.last_status.as_deref(), Some("error" | "denied")) => ("error", saved.last_error.clone().unwrap_or_else(|| "The last run failed".into())),
        None => ("enabled", "Waiting for its next trigger".into()),
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn row(state: &HostState, w: &Work) -> Value {
    let inner = state.bgwork.lock();
    let rt = inner.svcs.get(&w.app.id);
    let idle = idle_reason(state, w);
    let running = rt.is_some_and(|r| r.trig.values().any(|t| t.running));
    let (st, text) = state_of(&idle, &w.saved, running);
    let limits = w.block.limits();
    let usage = rt.map(|r| r.usage.clone()).unwrap_or_default();
    let triggers: Vec<Value> = w
        .block
        .triggers
        .iter()
        .map(|t| {
            let tr = rt.and_then(|r| r.trig.get(&t.id));
            json!({
                "id": t.id, "on": t.on, "type": t.type_name(), "action": t.action, "describe": describe_trigger(t),
                "nextAt": tr.and_then(|x| x.next_at), "lastAt": tr.and_then(|x| x.last_at), "lastStatus": tr.and_then(|x| x.last_status.clone()),
                "lastMs": tr.map(|x| x.last_ms), "runs": tr.map_or(0, |x| x.runs), "skipped": tr.map_or(0, |x| x.skipped), "dropped": tr.map_or(0, |x| x.dropped),
                "running": tr.is_some_and(|x| x.running),
            })
        })
        .collect();
    let next_at = triggers.iter().filter_map(|t| t["nextAt"].as_i64()).min();
    let skipped: u64 = triggers.iter().filter_map(|t| t["skipped"].as_u64()).sum();
    let fp = first_party(&w.app);
    let enabled = w.saved.enabled.unwrap_or_else(|| default_enabled(&w.app, &w.block));
    json!({
        "id": format!("service:{}", w.app.id), "kind": if w.app.manifest.effective_kind() == mini_contract::AppKind::Service { "service" } else { "app" },
        "appId": w.app.id, "name": w.app.manifest.name, "icon": w.app.manifest.icon, "publisher": w.app.manifest.publisher.name, "firstParty": fp,
        "state": st, "stateText": text, "enabled": enabled, "defaultEnabled": default_enabled(&w.app, &w.block),
        "blocked": matches!(idle, Some(Idle::Blocked)), "appOff": !w.app.enabled,
        "pausedBy": w.saved.paused.as_ref().map(|p| p.by.clone()), "pausedReason": w.saved.paused.as_ref().map(|p| p.reason.clone()),
        "pausedDetail": w.saved.paused.as_ref().and_then(|p| p.detail.clone()),
        "lastAt": w.saved.last_at, "lastStatus": w.saved.last_status, "lastError": w.saved.last_error, "lastTrigger": w.saved.last_trigger, "lastMs": w.saved.last_ms,
        "nextAt": next_at, "runs": w.saved.runs, "skipped": skipped, "consecutiveFailures": w.saved.consecutive_failures,
        "triggers": triggers,
        "usage": {
            "cpuLastMs": round1(usage.cpu_last_ms), "cpuAvgMs": round1(usage.cpu_avg_ms), "cpuMaxMs": round1(usage.cpu_max_ms),
            "heapBytes": usage.heap_last, "heapMaxBytes": usage.heap_max, "timeLastMs": usage.wall_last_ms,
            "overruns": usage.overruns, "totalOverruns": w.saved.total_overruns, "throttled": usage.throttled, "overrunReason": usage.overrun_reason,
            "limits": { "timeMs": limits.time_ms, "cpuMs": limits.cpu_ms, "memoryBytes": limits.memory_bytes },
        },
        "review": w.app.manifest.background_review_lines(fp),
    })
}

fn row_of(state: &HostState, app_id: &str) -> MiniResult<Value> {
    Ok(row(state, &find_work(state, app_id)?))
}

/// `GET /api/v1/running` body (also used by tests and the shell's badge).
pub fn list_json(state: &HostState) -> Value {
    let mut rows: Vec<Value> = discover(state).iter().map(|w| row(state, w)).collect();
    let rank = |r: &Value| match r["state"].as_str() {
        Some("error") => 0,
        Some("paused") => 1,
        Some("running") => 2,
        Some("enabled") => 3,
        Some("waiting") => 4,
        Some("blocked") => 5,
        _ => 6,
    };
    rows.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| a["name"].as_str().cmp(&b["name"].as_str())));
    let ctx = state.current_context().ok();
    let eff = ctx.as_ref().map(|c| policy::effective(state, c)).unwrap_or_default();
    json!({
        "items": rows,
        "pausedUntil": state.background.paused_until(),
        "policy": { "allowThirdParty": policy::services_third_party_allowed(&eff) },
        "limits": {
            "failuresPause": FAILURES_PAUSE, "pauseAfterOverruns": widget_budget::PAUSE_AFTER_OVERRUNS,
            "throttledRefreshSec": widget_budget::THROTTLED_REFRESH_SEC,
        },
    })
}

/// How many pieces of background work are switched on and not paused (the icon menu's count).
pub fn active_count(state: &HostState) -> usize {
    discover(state).iter().filter(|w| matches!(idle_reason(state, w), None | Some(Idle::AllPaused) | Some(Idle::Locked))).count()
}

// ---------------------------------------------------------------- HTTP

async fn http_list(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let st = s.clone();
    let v = tokio::task::spawn_blocking(move || list_json(&st)).await.map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
    Ok(Json(v))
}

async fn http_enable(State(s): State<S>, c: Caller, Path(app): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(set_enabled(&s, &app, true)?))
}

async fn http_disable(State(s): State<S>, c: Caller, Path(app): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(set_enabled(&s, &app, false)?))
}

async fn http_pause(State(s): State<S>, c: Caller, Path(app): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(pause(&s, &app)?))
}

async fn http_resume(State(s): State<S>, c: Caller, Path(app): Path<String>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(resume(&s, &app)?))
}

async fn http_run(State(s): State<S>, c: Caller, Path(app): Path<String>, crate::api::JsonBody(b): crate::api::JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let wait = b.get("wait").and_then(Value::as_bool).unwrap_or(false);
    Ok(Json(run_now(&s, &app, b.get("trigger").and_then(Value::as_str), wait).await?))
}

/// `POST /api/v1/running/{app}/time {trigger, at}`: the person, or the app itself for its own work (its page shows the times).
async fn http_time(State(s): State<S>, c: Caller, Path(app): Path<String>, crate::api::JsonBody(b): crate::api::JsonBody<Value>) -> ApiResult<Json<Value>> {
    if !matches!(&c.actor, Actor::App { app_id } if app_id == &app) {
        c.need_sc()?;
    }
    let at = match b.get("at") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_str().ok_or_else(|| err(ErrorCode::InvalidInput, "at is a time like 08:30, or null for the app's own time"))?),
    };
    let trigger = b.get("trigger").and_then(Value::as_str).ok_or_else(|| err(ErrorCode::InvalidInput, "trigger is needed"))?;
    Ok(Json(set_time(&s, &app, trigger, at)?))
}

/// `POST /api/v1/app-events {name, data?}` with an app token: emit the allowlisted event `app.event` to that app only.
async fn http_app_event(State(s): State<S>, c: Caller, crate::api::JsonBody(b): crate::api::JsonBody<Value>) -> ApiResult<Json<Value>> {
    let app = match (&c.actor, &c.app_id) {
        (Actor::App { app_id }, _) => app_id.clone(),
        _ => return Err(err(ErrorCode::Forbidden, "Only an app can send itself an event.")),
    };
    let name = b.get("name").and_then(Value::as_str).unwrap_or_default();
    if name.is_empty() || name.len() > 64 || !name.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | ':' | '-')) {
        return Err(err(ErrorCode::InvalidInput, "name is 1 to 64 characters of letters, digits and . _ : -"));
    }
    let mut payload = Map::new();
    payload.insert("name".into(), json!(name));
    if let Some(d) = b.get("data").filter(|d| !d.is_null()) {
        if !d.is_object() || d.to_string().len() > 4096 {
            return Err(err(ErrorCode::InvalidInput, "data is an object of at most 4 KB"));
        }
        payload.insert("data".into(), d.clone());
    }
    s.emit(Event::new("app.event", Value::Object(payload)).for_app(&app));
    Ok(Json(json!({ "sent": true })))
}

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/running", get(http_list))
        .route("/api/v1/running/{app}/enable", post(http_enable))
        .route("/api/v1/running/{app}/disable", post(http_disable))
        .route("/api/v1/running/{app}/pause", post(http_pause))
        .route("/api/v1/running/{app}/resume", post(http_resume))
        .route("/api/v1/running/{app}/run", post(http_run))
        .route("/api/v1/running/{app}/time", post(http_time))
        .route("/api/v1/app-events", post(http_app_event))
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::background::Limits;

    fn limits() -> Limits {
        Limits { time_ms: 5_000, cpu_ms: 100, memory_bytes: 8 * 1024 * 1024 }
    }

    #[test]
    fn judge_names_what_went_over() {
        let ok = RunStats { cpu_micros: 50_000, heap_bytes: 1024 };
        assert_eq!(judge(&limits(), ok, false), None);
        let cpu = judge(&limits(), RunStats { cpu_micros: 400_000, heap_bytes: 1024 }, false).unwrap();
        assert!(cpu.contains("400 ms of processor time") && cpu.contains("the limit is 100 ms"), "{cpu}");
        let mem = judge(&limits(), RunStats { cpu_micros: 1, heap_bytes: 20 * 1024 * 1024 }, false).unwrap();
        assert!(mem.contains("20 MB of memory") && mem.contains("the limit is 8 MB"), "{mem}");
        assert_eq!(judge(&limits(), ok, true).unwrap(), "took longer than 5 s");
    }

    #[test]
    fn the_third_overrun_in_a_row_pauses_and_a_clean_run_lifts_the_slow_down() {
        let mut u = Usage::default();
        let hot = RunStats { cpu_micros: 400_000, heap_bytes: 0 };
        let cool = RunStats { cpu_micros: 1_000, heap_bytes: 0 };
        assert!(!u.apply(hot, 10, Some("a".into())) && u.throttled);
        assert!(!u.apply(hot, 10, Some("a".into())));
        assert!(u.apply(hot, 10, Some("a".into())), "the third overrun pauses");
        assert_eq!(u.overruns, widget_budget::PAUSE_AFTER_OVERRUNS);
        let mut v = Usage::default();
        v.apply(hot, 10, Some("a".into()));
        assert!(!v.apply(cool, 10, None) && !v.throttled && v.overruns == 0, "a clean run lifts it");
        u.reset();
        assert!(!u.throttled && u.overruns == 0);
        assert!(u.cpu_max_ms >= 400.0, "history stays");
    }

    #[test]
    fn the_pause_reason_is_the_widget_one_with_what_happened() {
        let p = paused_by_budget("used 400 ms of processor time in one run (the limit is 100 ms)", 5);
        assert_eq!(p.reason, "Paused: used too much");
        assert!(p.detail.unwrap().starts_with("The last run used 400 ms"));
        assert_eq!(p.by, "budget");
    }

    #[test]
    fn a_time_with_no_offset_is_this_computers_time_and_keeps_it_over_a_clock_change() {
        let daily = schedule::parse_spec(&json!({ "daily": "08:30" })).unwrap();
        let t = |s: &str| s.parse::<jiff::Timestamp>().unwrap().as_millisecond();
        // India, no clock changes: 08:30 there is 03:00 UTC.
        assert_eq!(next_local(&daily, t("2026-12-24T01:00:00Z"), |_| 330), Some(t("2026-12-24T03:00:00Z")));
        assert_eq!(next_local(&daily, t("2026-12-24T03:00:00Z"), |_| 330), Some(t("2026-12-25T03:00:00Z")));
        // New York goes from UTC-5 to UTC-4 on 8 March 2026 at 07:00 UTC, and back on 1 November at 06:00 UTC.
        let ny = |at: i64| if at >= t("2026-03-08T07:00:00Z") && at < t("2026-11-01T06:00:00Z") { -240 } else { -300 };
        assert_eq!(next_local(&daily, t("2026-03-07T20:00:00Z"), ny), Some(t("2026-03-08T12:30:00Z")), "08:30 in summer time");
        assert_eq!(next_local(&daily, t("2026-10-31T20:00:00Z"), ny), Some(t("2026-11-01T13:30:00Z")), "08:30 in winter time");
        // Right after a run, on the day before the change: tomorrow, not the same day again an hour later.
        assert_eq!(next_local(&daily, t("2026-10-31T12:30:00Z"), ny), Some(t("2026-11-01T13:30:00Z")));
        assert_eq!(next_local(&daily, t("2026-03-07T13:30:00Z"), ny), Some(t("2026-03-08T12:30:00Z")));
        let monthly = schedule::parse_spec(&json!({ "cron": "30 8 1 * *" })).unwrap();
        assert_eq!(next_local(&monthly, t("2026-10-01T12:30:00Z"), ny), Some(t("2026-11-01T13:30:00Z")));
        // An offset in the manifest is still taken as written.
        let fixed = BackgroundTrigger { id: "a".into(), on: "schedule".into(), action: "a.b.v1".into(), schedule: Some(json!({ "daily": "08:30", "tzOffsetMinutes": 0 })), ..Default::default() };
        assert_eq!(next_for(&fixed, t("2026-12-24T01:00:00Z")), Some(t("2026-12-24T08:30:00Z")));
    }

    #[test]
    fn a_time_worked_out_under_another_clock_is_worked_out_again() {
        let t = |s: &str| s.parse::<jiff::Timestamp>().unwrap().as_millisecond();
        let trigger = |on: &str, schedule: Option<Value>, every: Option<u32>| BackgroundTrigger { id: "a".into(), on: on.into(), action: "a.b.v1".into(), schedule, every_sec: every, ..Default::default() };
        let now = t("2026-12-24T01:00:00Z");
        // Worked out while the clock was ten days ahead.
        let every = trigger("interval", None, Some(60));
        assert_eq!(still_due(&every, now + 864_000_000, now), now + DUE_SLACK_MS + 60_000);
        assert_eq!(still_due(&every, now + 20_000, now), now + 20_000, "a time that is near stays");
        let hourly = trigger("schedule", Some(json!({ "every": "1h" })), None);
        assert!(still_due(&hourly, now + 864_000_000, now) <= now + 3_660_000);
        // Worked out in another time zone: it follows this computer's clock.
        let daily = trigger("schedule", Some(json!({ "daily": "08:30" })), None);
        assert_eq!(Some(still_due(&daily, now + 5_000_000, now)), next_for(&daily, now));
        // The run that started half a second early is not found again.
        let due = next_for(&daily, now).unwrap();
        assert!(still_due(&daily, due + 86_400_000, due - 500) > due);
    }

    #[test]
    fn states_read_in_plain_words() {
        let mut s = Saved::default();
        assert_eq!(state_of(&None, &s, false).0, "enabled");
        assert_eq!(state_of(&None, &s, true).0, "running");
        assert_eq!(state_of(&Some(Idle::Off), &s, false).0, "off");
        assert_eq!(state_of(&Some(Idle::Blocked), &s, false).1, "Blocked by your organisation");
        s.paused = Some(Paused { by: "budget".into(), reason: "Paused: used too much".into(), detail: None, at: 0 });
        assert_eq!(state_of(&Some(Idle::Paused), &s, false), ("paused", "Paused: used too much".to_string()));
        s.last_status = Some("error".into());
        s.last_error = Some("boom".into());
        assert_eq!(state_of(&None, &s, false), ("error", "boom".to_string()));
        assert_eq!(state_of(&Some(Idle::AllPaused), &s, false).0, "paused");
    }

    fn bg_app(id: &str, background: bool) -> InstalledApp {
        let manifest = mini_contract::Manifest {
            schema: "mini.app/v1".into(),
            id: id.into(),
            name: format!("App {id}"),
            version: "1.0.0".into(),
            publisher: mini_contract::Publisher { id: "com.test".into(), name: "Somebody".into() },
            description: "x".repeat(200),
            background: background.then(BackgroundBlock::default),
            ..Default::default()
        };
        InstalledApp {
            id: id.into(),
            version: "1.0.0".into(),
            manifest: manifest.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "file".into(),
            sha256: "0".repeat(64),
            installed_at: now_ms(),
            dir: std::env::temp_dir().join("mini-bgwork-test-not-used"),
        }
    }

    fn loads<R>(f: impl FnOnce() -> R) -> (R, u32) {
        LOADS.with(|c| c.set(0));
        let out = f();
        (out, LOADS.with(|c| c.get()))
    }

    #[test]
    fn finding_one_apps_work_reads_only_that_app_and_sees_installs_and_removals() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        for i in 0..20 {
            state.store.app_upsert(&bg_app(&format!("com.test.a{i:02}"), true)).unwrap();
        }
        state.store.app_upsert(&bg_app("com.test.plain", false)).unwrap();
        let (all, n) = loads(|| discover(&state));
        assert_eq!((all.len(), n), (20, 20), "the full list still reads every app");

        let (w, n) = loads(|| find_work(&state, "com.test.a07"));
        assert_eq!(w.unwrap().app.id, "com.test.a07");
        assert_eq!(n, 1, "one app's settings, not every app's");
        let (w, n) = loads(|| find_work(&state, "com.test.plain"));
        assert!(w.is_err() && n == 0, "an app without a background block has no work");
        assert!(find_work(&state, "com.test.nope").is_err());

        // The app list is keyed on the store's app revision: a new install is found and a removed one is gone at once.
        state.store.app_upsert(&bg_app("com.test.late", true)).unwrap();
        assert_eq!(find_work(&state, "com.test.late").unwrap().app.id, "com.test.late");
        state.store.app_delete("com.test.a07", &mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None }).unwrap();
        assert!(find_work(&state, "com.test.a07").is_err());
        // Same answer as the full list for every id.
        for w in discover(&state) {
            assert_eq!(find_work(&state, &w.app.id).unwrap().app.id, w.app.id);
        }
    }

    /// Before: the desktop's counts followed a pause or resume through `running.changed`, which also fires on every run.
    #[tokio::test]
    async fn pausing_and_resuming_work_announce_background_changed() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        state.store.app_upsert(&bg_app("com.test.w", true)).unwrap();
        let mut rx = state.events.subscribe();
        pause(&state, "com.test.w").unwrap();
        resume(&state, "com.test.w").unwrap();
        let seen: Vec<Value> = std::iter::from_fn(|| rx.try_recv().ok())
            .filter(|ev| ev.kind == crate::background::CHANGED_EVENT)
            .map(|ev| Value::Object(ev.payload.clone()))
            .collect();
        assert_eq!(seen, [json!({ "what": "work" }), json!({ "what": "work" })]);
    }
}
