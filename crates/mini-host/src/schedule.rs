//! Host scheduler: the `schedule` capability (CONTRACT § 3, HOST_API § Capabilities).
//!
//! An app schedules one of its **own worker actions** to run every N minutes/hours, daily at a time
//! (optionally on some weekdays), or on a small cron expression. Entries live in the host's SQLite
//! kv under the namespace `core:schedule`, keyed per app × workspace. While Mini runs, one tokio
//! task wakes at each minute boundary (never more than once a minute). When idle it reads a single
//! kv row (the earliest due time) and goes back to sleep; with nothing scheduled it does not wake at
//! all until a `set`. Due entries are invoked through the normal dispatcher as `Actor::App { app_id }`
//! in the context they were created in, so rules and approvals apply, and every run is written to
//! the activity log (`schedule.run`).
//!
//! Routines (Wave 7): `set` takes an optional `pauseAfterFailures` (N consecutive failed runs switch the entry off, with a
//! reason and a `schedule.paused` event), `run` fires an entry now through the same overlap guard as the minute tick (a run
//! still going is skipped), and the capability accepts the app's own worker acting for a user, an agent or an external agent
//! (a routine an agent creates is still the app's own: it fires as the app, under the person's rules).
//!
//! Missed runs (Mini was closed or the Mac asleep): when the host starts it ticks once at once, and a run whose time passed by
//! more than two minutes is a *missed* window, not normal jitter. An entry that catches up (`catchUp`; by default daily, weekday,
//! cron and hourly-or-slower entries do, shorter intervals do not) fires **once** now if the window is at most 18 hours old;
//! otherwise the stale run is skipped (and logged) and the entry moves on to its next future time. Never a burst of the runs
//! that were missed.
//!
//! Durable schedules (`missed` set on `set`; the Agent's bot schedules use them): every window that comes due is first written
//! to the entry's `queued` list, in the same atomic write that moves `nextAt` on, and only then run; it leaves the list once its
//! run has returned. A window is not lost to a pause, nor to a crash or a restart within two minutes; one left waiting across a
//! longer stop is a missed window, kept as the policy below says, and none older than 18 hours ever runs (`prune_queued`).
//! The host never runs a window twice for one due time on purpose: the action gets `input.scheduledFor` (the window, unix ms),
//! so a run the host had to start again after a crash is the same firing to the app (the Agent keys its idempotency and its
//! "waits for your Start" queue on it). Windows that passed while
//! Mini was closed, the Mac slept, or **background work was paused** are *missed*, and the entry's policy decides what is kept
//! of them: `skip` (none), `once` (the newest, the default) or `each` (the newest `missedCap`, default 10), each no older than
//! the 18-hour bound above. While the pause lasts nothing runs: what is kept waits in `queued` and runs, in order, once it ends
//! (Resume, or its time running out). Runs of one entry never overlap: a window that comes while one runs waits behind it,
//! and the list never holds more than the policy keeps (one for `skip` and `once`, `missedCap` for `each`) besides the run going
//! on. Setting an entry again with the same times keeps its `nextAt` and what it has queued, so an app may re-register freely.
//! Durable calendars also keep one maintenance wake to renew the slot list. It waits behind real occurrences and has its own
//! persisted timestamp, independent of their admission and missed-run policy.
//!
//! Folders (`when` on `set`, docs/design/recipes-when.md): an entry that runs when a file arrives instead of at a time. It has no
//! `nextAt`, so the minute loop never sees it; `schedule/watching.rs` follows its folder and fires it through the same path.
//!
//! On hold: an entry belongs to the app, not to one version of it. While the version installed here does not have the entry's
//! action (the person rolled back to an earlier one), while the app may not use `schedule` or while it is turned off, a run that
//! comes due is passed over ([`on_hold`]): nothing runs and nothing is logged, because nothing went wrong. It is worked out each
//! time and never stored, so an update, the permission or turning the app on makes it run again; `list` says why it waits.
//!
//! Times: `daily` and `cron` are evaluated in local time given as `tzOffsetMinutes` (minutes east of
//! UTC, e.g. 330 for India); the UI sends its current offset on every `set`. Daylight-saving changes
//! move a run by an hour until the app sets the schedule again.

use crate::state::{HostState, S};
use crate::{apps, dispatch};
use mini_contract::{
    now_ms, Actor, BoxFuture, CapCall, CapOutput, Capability, Context, ErrorCode, Event, Handler, InstalledApp, InvokeRequest, InvokeResponse,
    MiniError, MiniResult, SideEffect,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use tokio::task::JoinHandle;
use std::time::Duration;

mod arrivals;
mod watching;

pub use watching::Watching;

pub const CAPABILITY: &str = "schedule";
pub const OPS: &[&str] = &["set", "list", "remove", "run"];
const NAMESPACE: &str = "core:schedule";
/// kv key holding `{at}`: the earliest `nextAt` of any enabled entry (absent = nothing scheduled).
const NEXT_KEY: &str = "~next";
const SEP: char = '\u{1f}';
const MAX_PER_APP: usize = 50;
const MAX_INPUT_BYTES: usize = 64 * 1024;
const MAX_EVERY_MINUTES: i64 = 7 * 24 * 60;
/// How long a run waits for a person to decide on a request its action raised.
const FIRE_WAIT_MS: u64 = 10 * 60_000;
const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
/// A due time older than this is a missed window (Mini was closed or the Mac slept), not minute-boundary jitter.
const MISSED_AFTER_MS: i64 = 2 * MINUTE;
/// The oldest missed window that is still worth running once on wake or start-up.
pub const MAX_CATCH_UP_AGE_MS: i64 = 18 * 60 * 60 * 1000;
/// Most consecutive failures `pauseAfterFailures` may ask for.
const MAX_PAUSE_AFTER: u64 = 100;
/// `missed: each` keeps this many missed windows unless `missedCap` says otherwise, and never more than the most.
pub const DEFAULT_MISSED_CAP: u32 = 10;
const MAX_MISSED_CAP: u64 = 100;

// ---------------------------------------------------------------- model

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Spec {
    /// Every N minutes (1 … 7 days).
    Every { minutes: i64 },
    /// At `HH:MM` local time; `days` (0 = Sunday … 6) empty means every day.
    Daily { at: String, #[serde(default)] days: Vec<u8> },
    /// Cron-lite: `minute hour day-of-month month day-of-week` with `*`, lists, ranges and `/step`.
    Cron { expr: String },
    /// App-calculated UTC occurrences, with a maintenance wake when the list is exhausted.
    Calendar {
        slots: Vec<i64>,
        // Kept in the persisted cron spec. Calendar-only records predate that fallback.
        #[serde(skip)]
        fallback_cron: Option<String>,
    },
    /// Not a time: when a file arrives in a folder (`set` with `when`). An older host does not know the kind and skips the row.
    Arrives {
        folder: String,
        #[serde(default, rename = "match", skip_serializing_if = "Option::is_none")]
        pattern: Option<String>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Wake {
    Occurrence(i64),
    CalendarRefresh(i64),
}

impl Wake {
    /// Only the unqueued cursor is interpreted against the calendar that produced it.
    fn from_cursor(spec: &Spec, at: i64) -> Self {
        match spec {
            Spec::Calendar { slots, .. } if !slots.contains(&at) => Self::CalendarRefresh(at),
            _ => Self::Occurrence(at),
        }
    }
}

/// Calendar entries persist one coalesced maintenance wake alongside the numeric occurrence queue.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CalendarQueue {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    refresh_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub app_id: String,
    pub context: Context,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub spec: Spec,
    #[serde(default)]
    pub tz_offset_minutes: i32,
    /// Run once when a window was missed while Mini was closed or the Mac slept. `None` = the default for the kind of schedule
    /// ([`Entry::effective_catch_up`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catch_up: Option<bool>,
    pub action: String,
    #[serde(default)]
    pub input: Value,
    pub enabled: bool,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub next_at: Option<i64>,
    #[serde(default)]
    pub last_at: Option<i64>,
    #[serde(default)]
    pub last_status: Option<String>,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub last_invocation: Option<String>,
    #[serde(default)]
    pub runs: u64,
    /// Switch the entry off after this many failed runs in a row (`error` or `denied`; skipped and pending runs do not count).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pause_after_failures: Option<u32>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub consecutive_failures: u32,
    /// Why the host switched the entry off (absent when it is on, or when the app turned it off).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paused_reason: Option<String>,
    /// A durable entry's policy for missed windows (none: the legacy `catchUp` rule, nothing queued).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub missed: Option<Missed>,
    /// How many missed windows `missed: each` keeps (default [`DEFAULT_MISSED_CAP`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub missed_cap: Option<u32>,
    /// Real occurrences that came due and have not finished running (unix ms, oldest first).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub queued: Vec<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    calendar_queue: Option<CalendarQueue>,
}

/// What a durable schedule keeps of the windows it missed (Mini closed, the Mac asleep, background work paused).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Missed {
    /// None of them: the entry moves on to its next time.
    Skip,
    /// The newest, once.
    Once,
    /// Each, the newest `missedCap` of them.
    Each,
}

impl Missed {
    fn parse(v: &str) -> Option<Missed> {
        match v {
            "skip" => Some(Missed::Skip),
            "once" | "run_once" => Some(Missed::Once),
            "each" => Some(Missed::Each),
            _ => None,
        }
    }
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

impl Entry {
    /// The most windows a durable entry keeps waiting (besides the one running): missed ones by its policy, and one that came
    /// on time while another ran.
    fn queue_bound(&self) -> usize {
        match self.missed {
            Some(Missed::Each) => self.missed_cap.unwrap_or(DEFAULT_MISSED_CAP).max(1) as usize,
            _ => 1,
        }
    }
    /// How many of the windows missed in one look a durable entry keeps.
    fn missed_keep(&self) -> usize {
        match self.missed {
            Some(Missed::Skip) | None => 0,
            Some(Missed::Once) => 1,
            Some(Missed::Each) => self.queue_bound(),
        }
    }
    /// Does a missed window run once on wake? An explicit `catchUp` wins; otherwise daily, weekday and cron entries and intervals of an
    /// hour or more do, and shorter intervals do not (they are back on schedule within minutes anyway).
    pub fn effective_catch_up(&self) -> bool {
        self.catch_up.unwrap_or(match &self.spec {
            Spec::Daily { .. } | Spec::Cron { .. } | Spec::Calendar { .. } => true,
            Spec::Every { minutes } => *minutes >= 60,
            Spec::Arrives { .. } => false,
        })
    }
    fn key(&self) -> String {
        entry_key(&self.app_id, &self.context.workspace, &self.id)
    }
    fn queued_wake(&self) -> Option<Wake> {
        self.queued.first().copied().map(Wake::Occurrence).or_else(|| {
            self.calendar_queue.as_ref()?.refresh_at.map(Wake::CalendarRefresh)
        })
    }
    /// The host switches the entry off, keeping why.
    fn switch_off(&mut self, why: String) {
        self.enabled = false;
        self.next_at = None;
        self.queued.clear();
        self.calendar_queue = None;
        self.paused_reason = Some(why);
    }
    /// The JSON apps see: the entry plus a plain-words `describe`.
    pub fn view(&self) -> Value {
        let mut v = serde_json::to_value(self).unwrap_or(Value::Null);
        if let Some(fields) = v.as_object_mut() {
            fields.remove("calendarQueue");
        }
        v["describe"] = Value::String(describe(&self.spec));
        v["workspace"] = Value::String(self.context.workspace.clone());
        v
    }
}

/// The same entry as far as the app and its runs can tell (what `set` decides; not its run history).
fn same_entry(a: &Entry, b: &Entry) -> bool {
    a.context == b.context
        && a.label == b.label
        && a.spec == b.spec
        && a.tz_offset_minutes == b.tz_offset_minutes
        && a.catch_up == b.catch_up
        && a.action == b.action
        && a.input == b.input
        && a.enabled == b.enabled
        && a.next_at == b.next_at
        && a.pause_after_failures == b.pause_after_failures
        && a.consecutive_failures == b.consecutive_failures
        && a.paused_reason == b.paused_reason
        && a.missed == b.missed
        && a.missed_cap == b.missed_cap
        && a.queued == b.queued
        && a.calendar_queue == b.calendar_queue
}

fn entry_key(app: &str, workspace: &str, id: &str) -> String {
    format!("e{SEP}{app}{SEP}{workspace}{SEP}{id}")
}
fn scope_prefix(app: &str, workspace: &str) -> String {
    format!("e{SEP}{app}{SEP}{workspace}{SEP}")
}

pub fn describe(spec: &Spec) -> String {
    match spec {
        Spec::Every { minutes } if *minutes % (24 * 60) == 0 => plural(minutes / (24 * 60), "day"),
        Spec::Every { minutes } if *minutes % 60 == 0 => plural(minutes / 60, "hour"),
        Spec::Every { minutes } => plural(*minutes, "minute"),
        Spec::Daily { at, days } => {
            let mut d = days.clone();
            d.sort_unstable();
            d.dedup();
            match d.as_slice() {
                [] => format!("Daily at {at}"),
                [1, 2, 3, 4, 5] => format!("Weekdays at {at}"),
                [0, 6] => format!("Weekends at {at}"),
                _ => {
                    const N: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
                    format!("{} at {at}", d.iter().map(|x| N[*x as usize % 7]).collect::<Vec<_>>().join(", "))
                }
            }
        }
        Spec::Cron { expr } => monthly(expr).or_else(|| hourly(expr)).unwrap_or_else(|| format!("Cron {expr}")),
        Spec::Calendar { .. } => "Calendar schedule".into(),
        Spec::Arrives { folder, pattern } => watching::describe(folder, pattern.as_deref()),
    }
}

/// A cron line that names one time on a day of every month, in words.
fn monthly(expr: &str) -> Option<String> {
    let [m, h, day, "*", "*"] = expr.split(' ').collect::<Vec<_>>()[..] else { return None };
    let (m, h) = (m.parse::<u8>().ok()?, h.parse::<u8>().ok()?);
    let days = match day.split_once('-') {
        Some((a, b)) => format!("days {} to {}", a.parse::<u8>().ok()?, b.parse::<u8>().ok()?),
        None => format!("day {}", day.parse::<u8>().ok()?),
    };
    Some(format!("Every month on {days} at {h:02}:{m:02}"))
}

/// A cron line that repeats within some hours of the day (`*/15 9-17 * * *`, `0 9-18/2 * * 1,2,3,4,5`), in words.
fn hourly(expr: &str) -> Option<String> {
    let [m, h, "*", "*", days] = expr.split(' ').collect::<Vec<_>>()[..] else { return None };
    let (hours, step) = match h.split_once('/') {
        Some((r, s)) => (r, s.parse::<i64>().ok()?),
        None => (h, 1),
    };
    let (from, to) = hours.split_once('-')?;
    let (from, to) = (from.parse::<u8>().ok()?, to.parse::<u8>().ok()?);
    let (every, until) = match m.strip_prefix("*/") {
        Some(n) if step == 1 => (plural(n.parse().ok()?, "minute"), to + 1),
        None if m == "0" => (plural(step, "hour"), to),
        _ => return None,
    };
    let days: Vec<u8> = if days == "*" { Vec::new() } else { days.split(',').map(|d| d.parse().ok().filter(|n| *n < 7)).collect::<Option<_>>()? };
    // The words `Daily` uses for the same days, without its time.
    let on = match describe(&Spec::Daily { at: String::new(), days }).trim_end_matches(" at ") {
        "Daily" => String::new(),
        d => format!(", {}", if d.starts_with("Week") { d.to_lowercase() } else { d.to_string() }),
    };
    let between = if from == 0 && to == 23 { String::new() } else { format!(" from {from:02}:00 to {until:02}:00") };
    Some(format!("{every}{between}{on}"))
}

fn plural(n: i64, unit: &str) -> String {
    if n == 1 {
        format!("Every {unit}")
    } else {
        format!("Every {n} {unit}s")
    }
}

// ---------------------------------------------------------------- runs in flight

// A claimed entry protects the exact real occurrence in flight, if it has one.
type Running = Arc<Mutex<HashMap<String, Option<i64>>>>;

/// Entries whose run is going, per host. The minute tick and `run` share it so a run never overlaps itself, and the
/// scheduler and the capability (which are built apart) find the same set through the state they both hold.
fn running_for(state: &S) -> Running {
    type Registry = Mutex<Vec<(Weak<HostState>, Running)>>;
    static REG: OnceLock<Registry> = OnceLock::new();
    let mut reg = REG.get_or_init(|| Mutex::new(Vec::new())).lock().unwrap();
    reg.retain(|(w, _)| w.strong_count() > 0);
    if let Some((_, r)) = reg.iter().find(|(w, _)| w.upgrade().is_some_and(|x| Arc::ptr_eq(&x, state))) {
        return r.clone();
    }
    let r: Running = Arc::new(Mutex::new(HashMap::new()));
    reg.push((Arc::downgrade(state), r.clone()));
    r
}

/// Per host: how many times something became scheduled ([`reindex`]), and the wake-up of the minute loop parked while
/// nothing is. The loop notes `n` before it looks and parks only if it has not moved, so a `set` in between is never missed.
#[derive(Default)]
struct Changes {
    n: AtomicU64,
    wake: tokio::sync::Notify,
}

fn changes_for(state: &HostState) -> Arc<Changes> {
    type Reg = Mutex<Vec<(Weak<mini_store::Store>, Arc<Changes>)>>;
    static REG: OnceLock<Reg> = OnceLock::new();
    let mut reg = REG.get_or_init(Reg::default).lock().unwrap();
    reg.retain(|(w, _)| w.strong_count() > 0);
    if let Some((_, c)) = reg.iter().find(|(w, _)| std::ptr::eq(w.as_ptr(), Arc::as_ptr(&state.store))) {
        return c.clone();
    }
    let c = Arc::new(Changes::default());
    reg.push((Arc::downgrade(&state.store), c.clone()));
    c
}

// ---------------------------------------------------------------- parsing `set` args

fn parse_every(v: &Value) -> MiniResult<i64> {
    let minutes = match v {
        Value::Number(n) => n.as_i64().ok_or_else(|| MiniError::invalid("every must be a whole number of minutes"))?,
        Value::String(s) => {
            let s = s.trim().to_ascii_lowercase();
            let (num, unit) = s.split_at(s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len()));
            let n: i64 = num.parse().map_err(|_| MiniError::invalid("every looks like 15m, 2h or 1d"))?;
            match unit.trim() {
                "" | "m" | "min" | "mins" | "minute" | "minutes" => n,
                "h" | "hour" | "hours" => n.saturating_mul(60),
                "d" | "day" | "days" => n.saturating_mul(24 * 60),
                _ => return Err(MiniError::invalid("every looks like 15m, 2h or 1d")),
            }
        }
        Value::Object(o) => {
            let m = o.get("minutes").and_then(|x| x.as_i64()).unwrap_or(0);
            let h = o.get("hours").and_then(|x| x.as_i64()).unwrap_or(0);
            m.saturating_add(h.saturating_mul(60))
        }
        _ => return Err(MiniError::invalid("every looks like 15m, 2h or 1d")),
    };
    if !(1..=MAX_EVERY_MINUTES).contains(&minutes) {
        return Err(MiniError::invalid("every must be between 1 minute and 7 days"));
    }
    Ok(minutes)
}

fn parse_hhmm(s: &str) -> MiniResult<(u32, u32)> {
    let bad = || MiniError::invalid("daily must be a time like 08:30");
    let (h, m) = s.trim().split_once(':').ok_or_else(bad)?;
    let h: u32 = h.parse().map_err(|_| bad())?;
    let m: u32 = m.parse().map_err(|_| bad())?;
    if h > 23 || m > 59 {
        return Err(bad());
    }
    Ok((h, m))
}

/// What `set` waits for: a time ([`parse_spec`]), or a file (`when`).
fn parse_set_spec(args: &Value) -> MiniResult<Spec> {
    let Some(when) = args.get("when").filter(|v| !v.is_null()) else { return parse_spec(args) };
    if ["every", "daily", "cron"].iter().any(|k| args.get(k).is_some_and(|v| !v.is_null())) {
        return Err(MiniError::invalid("Give exactly one of every, daily, cron or when."));
    }
    watching::parse_when(when)
}

/// The time of a schedule: exactly one of `every`, `daily` (+ `days`/`weekdays`), `cron`.
pub fn parse_spec(args: &Value) -> MiniResult<Spec> {
    let every = args.get("every").filter(|v| !v.is_null());
    let daily = args.get("daily").filter(|v| !v.is_null());
    let cron = args.get("cron").filter(|v| !v.is_null());
    if [every.is_some(), daily.is_some(), cron.is_some()].iter().filter(|x| **x).count() != 1 {
        return Err(MiniError::invalid("Give exactly one of every, daily or cron."));
    }
    if let Some(v) = every {
        return Ok(Spec::Every { minutes: parse_every(v)? });
    }
    if let Some(v) = daily {
        let at = v.as_str().ok_or_else(|| MiniError::invalid("daily must be a time like 08:30"))?;
        let (h, m) = parse_hhmm(at)?;
        let mut days: Vec<u8> = Vec::new();
        if args.get("weekdays").and_then(|w| w.as_bool()) == Some(true) {
            days = vec![1, 2, 3, 4, 5];
        }
        if let Some(list) = args.get("days").and_then(|d| d.as_array()) {
            for d in list {
                let n = d.as_u64().filter(|n| *n <= 7).ok_or_else(|| MiniError::invalid("days are 0 (Sunday) to 6 (Saturday)"))?;
                days.push((n % 7) as u8);
            }
        }
        days.sort_unstable();
        days.dedup();
        if days.len() == 7 {
            days.clear();
        }
        return Ok(Spec::Daily { at: format!("{h:02}:{m:02}"), days });
    }
    let expr = cron.and_then(|c| c.as_str()).ok_or_else(|| MiniError::invalid("cron must be a string"))?;
    let expr = expr.split_whitespace().collect::<Vec<_>>().join(" ");
    Cron::parse(&expr)?;
    if let Some(raw) = args.get("calendarSlots") {
        let invalid = || MiniError::invalid("calendarSlots needs 1 to 32 increasing UTC timestamps on minute boundaries.");
        let slots = raw.as_array().filter(|list| (1..=32).contains(&list.len())).ok_or_else(invalid)?;
        let slots: Vec<i64> = slots.iter().map(|slot| {
            slot.as_i64().filter(|ms| *ms > 0 && *ms < 253_402_300_800_000 && ms % MINUTE == 0).ok_or_else(invalid)
        }).collect::<MiniResult<_>>()?;
        if slots.windows(2).any(|pair| pair[0] >= pair[1]) {
            return Err(invalid());
        }
        let fallback_cron = match args.get("calendarFallbackCron") {
            Some(raw) => {
                let expr = raw.as_str().ok_or_else(|| MiniError::invalid("calendarFallbackCron must be a string"))?
                    .split_whitespace().collect::<Vec<_>>().join(" ");
                Cron::parse(&expr)?;
                expr
            }
            None => expr,
        };
        return Ok(Spec::Calendar { slots, fallback_cron: Some(fallback_cron) });
    }
    Ok(Spec::Cron { expr })
}

// ---------------------------------------------------------------- cron-lite and next run

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cron {
    minutes: u64,
    hours: u32,
    dom: u32,
    months: u16,
    dow: u8,
    dom_any: bool,
    dow_any: bool,
}

fn field(s: &str, lo: u32, hi: u32, what: &str) -> MiniResult<(u64, bool)> {
    let bad = || MiniError::invalid(format!("cron {what} field {s:?} is not valid ({lo}–{hi}, *, lists, ranges, /step)"));
    let mut bits = 0u64;
    for part in s.split(',') {
        let (range, step) = match part.split_once('/') {
            Some((r, st)) => (r, st.parse::<u32>().ok().filter(|x| *x > 0).ok_or_else(bad)?),
            None => (part, 1),
        };
        let (a, b) = if range == "*" {
            (lo, hi)
        } else if let Some((x, y)) = range.split_once('-') {
            (x.parse().map_err(|_| bad())?, y.parse().map_err(|_| bad())?)
        } else {
            let x: u32 = range.parse().map_err(|_| bad())?;
            (x, if step > 1 { hi } else { x })
        };
        if a < lo || b > hi || a > b {
            return Err(bad());
        }
        let mut i = a;
        while i <= b {
            bits |= 1 << i;
            i += step;
        }
    }
    Ok((bits, s == "*"))
}

impl Cron {
    pub fn parse(expr: &str) -> MiniResult<Cron> {
        let f: Vec<&str> = expr.split_whitespace().collect();
        if f.len() != 5 {
            return Err(MiniError::invalid("cron needs five fields: minute hour day-of-month month day-of-week"));
        }
        let (minutes, _) = field(f[0], 0, 59, "minute")?;
        let (hours, _) = field(f[1], 0, 23, "hour")?;
        let (dom, dom_any) = field(f[2], 1, 31, "day-of-month")?;
        let (months, _) = field(f[3], 1, 12, "month")?;
        let (mut dow, dow_any) = field(f[4], 0, 7, "day-of-week")?;
        if dow & (1 << 7) != 0 {
            dow |= 1; // 7 is Sunday too
        }
        Ok(Cron { minutes, hours: hours as u32, dom: dom as u32, months: months as u16, dow: (dow & 0x7f) as u8, dom_any, dow_any })
    }

    fn from_daily(at: &str, days: &[u8]) -> MiniResult<Cron> {
        let (h, m) = parse_hhmm(at)?;
        let dow = if days.is_empty() { 0x7f } else { days.iter().fold(0u8, |a, d| a | (1 << (d % 7))) };
        Ok(Cron { minutes: 1 << m, hours: 1 << h, dom: u32::MAX, months: u16::MAX, dow, dom_any: true, dow_any: days.is_empty() })
    }

    fn day_matches(&self, mday: u32, wday: u32) -> bool {
        let d = self.dom & (1 << mday) != 0;
        let w = self.dow & (1 << wday) != 0;
        // Standard cron: when both are restricted, either one matching is enough.
        match (self.dom_any, self.dow_any) {
            (true, true) => true,
            (true, false) => w,
            (false, true) => d,
            (false, false) => d || w,
        }
    }

    /// First matching local minute strictly after `after` (minutes since the epoch, local time).
    fn next_local_minute(&self, after: i64) -> Option<i64> {
        let mut t = after + 1;
        // 29 February is up to eight years away (1896 to 1904, 2096 to 2104). Days and months that do not match are passed in one step.
        let limit = after + (8 * 366 + 1) * 24 * 60;
        while t <= limit {
            let days = t.div_euclid(1440);
            let (_, month, mday) = civil_from_days(days);
            let wday = (days + 4).rem_euclid(7) as u32; // 1970-01-01 was a Thursday
            if self.months & (1 << month) == 0 || !self.day_matches(mday, wday) {
                t = (days + 1) * 1440;
                continue;
            }
            let mod_ = t.rem_euclid(1440);
            let (h, m) = ((mod_ / 60) as u32, (mod_ % 60) as u32);
            if self.hours & (1 << h) == 0 {
                t = days * 1440 + (h as i64 + 1) * 60;
                continue;
            }
            if self.minutes & (1 << m) == 0 {
                t += 1;
                continue;
            }
            return Some(t);
        }
        None
    }
}

use mini_contract::civil_from_days;

/// The first run strictly after `from` (unix ms), on a minute boundary.
pub fn next_after(spec: &Spec, tz_offset_minutes: i32, from: i64) -> Option<i64> {
    match spec {
        Spec::Every { minutes } => Some(from.div_euclid(MINUTE) * MINUTE + minutes * MINUTE),
        Spec::Daily { at, days } => next_cron(&Cron::from_daily(at, days).ok()?, tz_offset_minutes, from),
        Spec::Cron { expr } => next_cron(&Cron::parse(expr).ok()?, tz_offset_minutes, from),
        Spec::Calendar { slots, .. } => {
            let last = *slots.last()?;
            slots.iter().copied().find(|slot| *slot > from).or_else(|| {
                // Keep waking the owner if Mini was asleep beyond its last precomputed date.
                Some(last + (from.saturating_sub(last) / HOUR + 1) * HOUR)
            })
        }
        Spec::Arrives { .. } => None,
    }
}

fn next_cron(c: &Cron, off: i32, from: i64) -> Option<i64> {
    let local = from.div_euclid(MINUTE) + off as i64;
    c.next_local_minute(local).map(|t| (t - off as i64) * MINUTE)
}

// ---------------------------------------------------------------- storage

/// Older Hosts read the cron spec and its next real run. The calendar cursor can also point
/// at a maintenance wake, so it has its own field in the optional metadata.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredCalendar {
    slots: Vec<i64>,
    next_at: Option<i64>,
}

#[cfg(test)]
thread_local!(static DB_CALLS: std::cell::Cell<(u32, u32)> = const { std::cell::Cell::new((0, 0)) });

/// Counts one store round trip (`write` or a read) made on this thread; the tests measure the tick's queries with it.
#[inline(always)]
fn db(write: bool) {
    #[cfg(test)]
    DB_CALLS.with(|c| {
        let (r, w) = c.get();
        c.set(if write { (r, w + 1) } else { (r + 1, w) });
    });
    #[cfg(not(test))]
    let _ = write;
}

fn load(state: &HostState, key: &str) -> MiniResult<Option<Entry>> {
    db(false);
    Ok(state.store.kv_get(NAMESPACE, key)?.and_then(decode_entry))
}

fn decode_entry(mut raw: Value) -> Option<Entry> {
    let calendar = raw.as_object_mut()?.remove("calendar");
    let mut e: Entry = serde_json::from_value(raw).ok()?;
    if let (Some(calendar), Spec::Cron { expr }) = (calendar, &e.spec) {
        if let Ok(StoredCalendar { slots, next_at }) = serde_json::from_value(calendar) {
            e.spec = Spec::Calendar { slots, fallback_cron: Some(expr.clone()) };
            e.next_at = next_at;
        }
    }
    if let (Spec::Calendar { slots, .. }, None, Some(_)) = (&e.spec, &e.calendar_queue, e.missed) {
        let mut queue = CalendarQueue::default();
        // Old rows had no kind. Recover wakes on the saved horizon's hourly cadence and keep
        // other timestamps as occurrences, including slots already rotated out by the app.
        if let Some(&last) = slots.last() {
            e.queued.retain(|&at| {
                if at > last && (at - last) % HOUR == 0 {
                    queue.refresh_at = queue.refresh_at.max(Some(at));
                    false
                } else {
                    true
                }
            });
        }
        e.calendar_queue = Some(queue);
    }
    Some(e)
}

fn encode_entry(e: &Entry) -> MiniResult<Value> {
    let mut raw = serde_json::to_value(e).map_err(|err| MiniError::internal(err.to_string()))?;
    if let Spec::Calendar { slots, fallback_cron: Some(expr) } = &e.spec {
        raw["spec"] = json!({ "kind": "cron", "expr": expr });
        raw["calendar"] = json!({ "slots": slots, "nextAt": e.next_at });
        if e.next_at.is_some_and(|at| matches!(Wake::from_cursor(&e.spec, at), Wake::CalendarRefresh(_))) {
            // The horizon was consumed. Start the fallback after the last real slot, never at
            // the synthetic cursor with its maintenance marker stripped by an older Host.
            raw["nextAt"] = json!(slots.last().and_then(|&last| {
                next_cron(&Cron::parse(expr).ok()?, e.tz_offset_minutes, last)
            }));
        }
    }
    Ok(raw)
}

fn save(state: &HostState, e: &Entry) -> MiniResult<()> {
    db(true);
    state.store.kv_set(NAMESPACE, &e.key(), &encode_entry(e)?)
}

/// Read-modify-write one entry atomically (compare-and-swap on the stored value, retried): a concurrent `set` or tick that wrote a
/// newer entry in between is never overwritten with a stale copy. `None` when the entry is gone. `f` may run more than once.
fn update<R>(state: &HostState, key: &str, mut f: impl FnMut(&mut Entry) -> R) -> MiniResult<Option<R>> {
    for _ in 0..16 {
        db(false);
        let Some(raw) = state.store.kv_get(NAMESPACE, key)? else { return Ok(None) };
        let Some(mut e) = decode_entry(raw.clone()) else { return Ok(None) };
        let out = f(&mut e);
        let new = encode_entry(&e)?;
        db(true);
        if state.store.kv_compare_exchange(NAMESPACE, key, Some(&raw), Some(&new))? {
            return Ok(Some(out));
        }
    }
    Err(MiniError::internal("the schedule entry kept changing; its run result was not recorded"))
}

fn all_keys(state: &HostState, prefix: &str) -> MiniResult<Vec<String>> {
    db(false);
    state.store.kv_list(NAMESPACE, prefix)
}

/// Every entry whose key starts with `prefix`, in key order, in one store query (rows that do not decode are skipped, as
/// [`load`] skips them).
fn load_all(state: &HostState, prefix: &str) -> MiniResult<Vec<(String, Entry)>> {
    db(false);
    Ok(state.store.kv_get_prefix(NAMESPACE, prefix)?.into_iter().filter_map(|(k, v)| Some((k, decode_entry(v)?))).collect())
}

/// Recompute the earliest due time over every entry, and whether any durable entry has windows waiting to run (the idle tick
/// reads only this). When something is scheduled, the minute loop parked for want of routines is woken ([`Changes`]).
fn reindex(state: &HostState) -> MiniResult<(Option<i64>, bool)> {
    let mut min: Option<i64> = None;
    let mut queued = false;
    for (_, e) in load_all(state, "e")? {
        if e.enabled {
            if let Some(n) = e.next_at {
                min = Some(min.map_or(n, |m| m.min(n)));
            }
            queued |= e.queued_wake().is_some();
        }
    }
    db(true);
    match (min, queued) {
        (None, false) => {
            state.store.kv_delete(NAMESPACE, NEXT_KEY)?;
        }
        _ => {
            state.store.kv_set(NAMESPACE, NEXT_KEY, &json!({ "at": min, "queued": queued }))?;
            let changes = changes_for(state);
            changes.n.fetch_add(1, Ordering::SeqCst);
            changes.wake.notify_waiters();
        }
    }
    Ok((min, queued))
}

/// The earliest due time, and whether windows wait to run.
fn next_due(state: &HostState) -> MiniResult<(Option<i64>, bool)> {
    db(false);
    let v = state.store.kv_get(NAMESPACE, NEXT_KEY)?;
    Ok((v.as_ref().and_then(|v| v["at"].as_i64()), v.as_ref().is_some_and(|v| v["queued"] == true)))
}

/// How many routines are switched on and can run (the icon menu of background Mini shows only this count).
pub fn enabled_count(state: &HostState) -> usize {
    load_all(state, "e").map(|all| all.iter().filter(|(_, e)| e.enabled && on_hold(state, e).is_none()).count()).unwrap_or(0)
}

/// Why an entry of an app that is installed here cannot run now, for programs and for people.
struct Hold {
    reason: &'static str,
    text: String,
}

/// See "On hold" in the module's notes. `None` too for an app or a workspace that is gone: [`fire`] removes those entries.
fn on_hold(state: &HostState, e: &Entry) -> Option<Hold> {
    let ctx = dispatch::known_context(state, &e.context).ok()??;
    let app = apps::visible_app_arc(state, &ctx, &e.app_id).ok()??;
    let name = &app.manifest.name;
    if !app.enabled {
        return Some(Hold { reason: "app_off", text: format!("{name} is turned off. It starts again when {name} is turned on.") });
    }
    if !app.manifest.action(&e.action).is_some_and(|a| a.handler == Handler::Worker) {
        return Some(Hold { reason: "not_in_this_version", text: format!("This version of {name} does not have it. It starts again when {name} is updated.") });
    }
    if dispatch::grant_constraints(state, &app, CAPABILITY).is_err() {
        return Some(Hold { reason: "not_allowed", text: format!("{name} is not allowed to do things on a schedule. It starts again when you allow that.") });
    }
    None
}

/// [`Entry::view`] as `list` answers it: an entry on hold has no next time and says why.
fn listed(state: &HostState, e: &Entry) -> Value {
    let mut v = e.view();
    if let Some(hold) = e.enabled.then(|| on_hold(state, e)).flatten() {
        v["nextAt"] = Value::Null;
        v["onHold"] = json!({ "reason": hold.reason, "text": hold.text });
    }
    v
}

/// Entries were set, removed or switched on or off: the counts, and the folders to watch, may differ.
fn announce(state: &HostState) {
    state.watching.changed();
    crate::background::announce_changed(state, "schedule");
}

/// Remove every schedule of `app_id`, in every workspace, when its data is deleted (uninstall with "delete data"), so a
/// removed app no longer counts as a routine and a reinstall does not revive its old schedules. Returns how many went.
pub fn forget_app(state: &HostState, app_id: &str) -> MiniResult<usize> {
    let keys: Vec<String> = load_all(state, &format!("e{SEP}{app_id}{SEP}"))?
        .into_iter()
        .filter(|(_, e)| e.app_id == app_id)
        .map(|(k, _)| k)
        .collect();
    if keys.is_empty() {
        return Ok(0);
    }
    let removed = state.store.kv_delete_many(NAMESPACE, &keys)?;
    reindex(state)?;
    announce(state);
    Ok(removed)
}

// ---------------------------------------------------------------- ops

fn str_arg<'a>(args: &'a Value, k: &str) -> Option<&'a str> {
    args.get(k).and_then(|v| v.as_str())
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':'))
}

/// Run one op for `app_id` in `ctx`. The caller must already be the app itself (`Actor::App`).
/// (`run` needs the capability path, see `ScheduleCap`; here it is refused with a clear error.)
pub fn handle(state: &HostState, app_id: &str, ctx: &Context, op: &str, args: &Value) -> MiniResult<Value> {
    handle_inner(state, None, &Actor::App { app_id: app_id.into() }, app_id, ctx, op, args).map(|(v, _)| v)
}

/// The ops for `app_id`, done on behalf of `actor` (the app itself, or a person, agent or external agent calling one of the
/// app's own actions that schedules). The entry belongs to the app either way and fires as the app. `me` is the shared
/// state, needed to start a run (`run`); the run's handle comes back so a caller can wait for it.
fn handle_inner(state: &HostState, me: Option<&S>, actor: &Actor, app_id: &str, ctx: &Context, op: &str, args: &Value) -> MiniResult<(Value, Option<JoinHandle<()>>)> {
    let app = apps::visible_app(state, ctx, app_id)?.ok_or_else(|| MiniError::forbidden("This app is not installed here."))?;
    if !app.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", app.manifest.name)));
    }
    match op {
        "list" => {
            let mut list: Vec<Entry> = load_all(state, &scope_prefix(app_id, &ctx.workspace))?.into_iter().map(|(_, e)| e).collect();
            list.sort_by_key(|e| (e.next_at.unwrap_or(i64::MAX), e.created_at));
            Ok((json!({ "schedules": list.iter().map(|e| listed(state, e)).collect::<Vec<_>>() }), None))
        }
        "remove" => {
            let id = str_arg(args, "id").filter(|i| valid_id(i)).ok_or_else(|| MiniError::invalid("id is required"))?;
            let removed = state.store.kv_delete(NAMESPACE, &entry_key(app_id, &ctx.workspace, id))?;
            reindex(state)?;
            if removed {
                announce(state);
                state.log(actor, Some(app_id), "schedule.removed", None, format!("{} removed a schedule ({id})", app.manifest.name), "ok", json!({ "schedule": id }), None, Some(ctx));
            }
            Ok((json!({ "removed": removed }), None))
        }
        "run" => {
            let id = str_arg(args, "id").filter(|i| valid_id(i)).ok_or_else(|| MiniError::invalid("id is required"))?;
            let Some(me) = me else {
                return Err(MiniError::invalid("run is available through the schedule capability only."));
            };
            let e = load(state, &entry_key(app_id, &ctx.workspace, id))?.ok_or_else(|| MiniError::not_found(format!("There is no schedule {id}.")))?;
            if let Some(hold) = on_hold(state, &e) {
                return Err(MiniError::new(ErrorCode::Conflict, hold.text).with_detail(json!({ "reason": hold.reason })));
            }
            let key = e.key();
            let Some(busy) = Busy::claim(&running_for(me), key) else {
                state.log(actor, Some(app_id), "schedule.run", Some(&e.action), format!("Skipped running {} now: the previous run is still going", title_of(&e)), "error", json!({ "schedule": e.id, "skipped": true, "manual": true }), None, Some(ctx));
                return Ok((json!({ "started": false, "skipped": true, "reason": "already_running", "schedule": e.view() }), None));
            };
            let view = e.view();
            let st = me.clone();
            let handle = tokio::spawn(async move {
                let (key, waits_for_files) = (e.key(), matches!(e.spec, Spec::Arrives { .. }));
                let answer = fire(&st, e, Wake::Occurrence(now_ms()), true, None).await;
                if waits_for_files {
                    watching::ended(&st, key, answer, busy).await;
                }
            });
            Ok((json!({ "started": true, "schedule": view }), Some(handle)))
        }
        "set" => {
            let id = str_arg(args, "id").ok_or_else(|| MiniError::invalid("id is required"))?;
            if !valid_id(id) {
                return Err(MiniError::invalid("id is 1–64 characters of letters, digits, . _ - :"));
            }
            let action = str_arg(args, "action").ok_or_else(|| MiniError::invalid("action is required"))?;
            let def = app
                .manifest
                .action(action)
                .ok_or_else(|| MiniError::invalid(format!("{} does not declare {action}; apps schedule only their own actions.", app.manifest.name)))?;
            if def.handler != Handler::Worker {
                return Err(MiniError::invalid(format!("{action} runs in a view; only worker actions can run on a schedule.")));
            }
            let input = args.get("input").cloned().unwrap_or_else(|| json!({}));
            if !input.is_object() {
                return Err(MiniError::invalid("input must be an object"));
            }
            if serde_json::to_vec(&input).map(|b| b.len()).unwrap_or(usize::MAX) > MAX_INPUT_BYTES {
                return Err(MiniError::invalid("input is larger than 64 KB"));
            }
            let spec = parse_set_spec(args)?;
            let arrives = matches!(spec, Spec::Arrives { .. });
            if arrives && def.input["properties"]["event"]["type"] != "object" {
                return Err(MiniError::invalid(format!("{action} cannot run when a file arrives: it must declare the event object input.")));
            }
            if matches!(spec, Spec::Calendar { .. }) && def.input["properties"]["calendarRefresh"]["type"] != "boolean" {
                return Err(MiniError::invalid("A calendar action must declare the calendarRefresh boolean input."));
            }
            let tz = match args.get("tzOffsetMinutes") {
                None | Some(Value::Null) => 0,
                Some(v) => v.as_i64().filter(|x| (-840..=840).contains(x)).ok_or_else(|| MiniError::invalid("tzOffsetMinutes is -840 to 840"))? as i32,
            };
            let label = match args.get("label") {
                None | Some(Value::Null) => None,
                Some(v) => Some(v.as_str().map(|s| s.trim().chars().take(120).collect::<String>()).ok_or_else(|| MiniError::invalid("label must be a string"))?),
            }
            .filter(|s| !s.is_empty());
            let enabled = args.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
            let key = entry_key(app_id, &ctx.workspace, id);
            let mut was_arrives = false;
            if let Spec::Arrives { folder, .. } = &spec {
                let me = me.ok_or_else(|| MiniError::invalid("when is available through the schedule capability only."))?;
                watching::check_set(me, &app, ctx, id, folder, enabled, load(state, &key)?.as_ref())?;
            }
            // Re-registering a calendar can race a tick admitting its last occurrence.
            let mut saved = None;
            for _ in 0..16 {
                let raw = state.store.kv_get(NAMESPACE, &key)?;
                let existing = raw.clone().and_then(decode_entry);
                was_arrives = existing.as_ref().is_some_and(|x| matches!(x.spec, Spec::Arrives { .. }));
                // `catchUp`: absent keeps what the entry had (none = the default for its kind of schedule).
                let catch_up = match args.get("catchUp") {
                    None => existing.as_ref().and_then(|x| x.catch_up),
                    Some(Value::Null) => None,
                    Some(Value::Bool(b)) => Some(*b),
                    Some(_) => return Err(MiniError::invalid("catchUp must be true, false or null")),
                };
                // `pauseAfterFailures`: N consecutive failed runs switch the entry off. Absent keeps what it had; null or 0 turns it off.
                let pause_after_failures = match args.get("pauseAfterFailures") {
                    None => existing.as_ref().and_then(|x| x.pause_after_failures),
                    Some(Value::Null) => None,
                    Some(v) => match v.as_u64() {
                        Some(0) => None,
                        Some(n) if n <= MAX_PAUSE_AFTER => Some(n as u32),
                        _ => return Err(MiniError::invalid(format!("pauseAfterFailures is a number from 1 to {MAX_PAUSE_AFTER} (0 turns it off)"))),
                    },
                };
                // `missed` (skip, once, each) makes the entry durable; absent keeps what it had, null makes it a plain one again.
                let missed = match args.get("missed") {
                    None => existing.as_ref().and_then(|x| x.missed),
                    Some(Value::Null) => None,
                    Some(v) => Some(v.as_str().and_then(Missed::parse).ok_or_else(|| MiniError::invalid("missed is skip, once or each"))?),
                }
                // Nothing that waits for a file has a time to miss.
                .filter(|_| !arrives);
                let missed_cap = match args.get("missedCap") {
                    None => existing.as_ref().and_then(|x| x.missed_cap),
                    Some(Value::Null) => None,
                    Some(v) => Some(v.as_u64().filter(|n| (1..=MAX_MISSED_CAP).contains(n)).ok_or_else(|| MiniError::invalid(format!("missedCap is a number from 1 to {MAX_MISSED_CAP}")))? as u32),
                };
                if existing.is_none() && all_keys(state, &scope_prefix(app_id, &ctx.workspace))?.len() >= MAX_PER_APP {
                    return Err(MiniError::invalid(format!("An app can keep at most {MAX_PER_APP} schedules per workspace.")));
                }
                let now = now_ms();
                let next_at = if enabled { kept_next(existing.as_ref(), &spec, tz, missed.is_some(), now).or_else(|| next_after(&spec, tz, now)) } else { None };
                if enabled && next_at.is_none() && !arrives {
                    return Err(MiniError::invalid("That schedule never runs."));
                }
                let queued = match (existing.as_ref(), missed.is_some() && enabled) {
                    (Some(x), true) => x.queued.clone(),
                    _ => Vec::new(),
                };
                let calendar_queue = (missed.is_some() && matches!(spec, Spec::Calendar { .. })).then(|| {
                    existing.as_ref().filter(|_| enabled).and_then(|x| x.calendar_queue.clone()).unwrap_or_default()
                });
                let e = Entry {
                    id: id.into(),
                    app_id: app_id.into(),
                    context: ctx.clone(),
                    label: label.clone(),
                    spec: spec.clone(),
                    tz_offset_minutes: tz,
                    catch_up,
                    action: action.into(),
                    input: input.clone(),
                    enabled,
                    created_at: existing.as_ref().map_or(now, |x| x.created_at),
                    updated_at: now,
                    next_at,
                    last_at: existing.as_ref().and_then(|x| x.last_at),
                    last_status: existing.as_ref().and_then(|x| x.last_status.clone()),
                    last_error: existing.as_ref().and_then(|x| x.last_error.clone()),
                    last_invocation: existing.as_ref().and_then(|x| x.last_invocation.clone()),
                    runs: existing.as_ref().map_or(0, |x| x.runs),
                    // Setting a schedule starts a fresh count and clears the reason it was switched off.
                    pause_after_failures,
                    consecutive_failures: 0,
                    paused_reason: None,
                    missed,
                    missed_cap,
                    queued,
                    calendar_queue,
                };
                // A durable entry, or one that waits for files, set again unchanged: nothing is written, so an app that registers
                // its schedules again and again leaves no trail.
                if (e.missed.is_some() || arrives) && existing.as_ref().is_some_and(|x| same_entry(x, &e)) {
                    return Ok((json!({ "schedule": existing.map(|x| x.view()).unwrap_or(Value::Null), "unchanged": true }), None));
                }
                let value = encode_entry(&e)?;
                if state.store.kv_compare_exchange(NAMESPACE, &key, raw.as_ref(), Some(&value))? {
                    saved = Some(e);
                    break;
                }
            }
            let e = saved.ok_or_else(|| MiniError::internal("The schedule kept changing while it was being set."))?;
            reindex(state)?;
            // The folder is looked at before `set` answers, so a file that comes right after it is new.
            if let Some(me) = me.filter(|_| arrives || was_arrives) {
                watching::sync(me);
            }
            announce(state);
            state.log(
                actor,
                Some(app_id),
                "schedule.set",
                Some(action),
                format!("{} scheduled {} ({})", app.manifest.name, e.label.as_deref().unwrap_or(&def.title), describe(&e.spec)),
                "ok",
                json!({ "schedule": id, "enabled": enabled, "nextAt": e.next_at, "by": actor.kind_str() }),
                None,
                Some(ctx),
            );
            Ok((json!({ "schedule": e.view() }), None))
        }
        other => Err(MiniError::not_found(format!("schedule has no operation {other}."))),
    }
}

/// The next run an entry set again (and on) with the same times keeps: its own (and a durable one what it has queued), so
/// setting it again never pushes a run out or drops one. A plain entry whose time already passed starts afresh, as it always
/// has, and so does one due later than its first time after now (a clock that jumped ahead and was put right).
fn kept_next(existing: Option<&Entry>, spec: &Spec, tz: i32, durable: bool, now: i64) -> Option<i64> {
    let same_times = existing.filter(|x| {
        x.enabled && x.tz_offset_minutes == tz && match (&x.spec, spec) {
            (Spec::Calendar { slots: a, .. }, Spec::Calendar { slots: b, .. }) => a == b,
            (a, b) => a == b,
        }
    });
    let first = next_after(spec, tz, now + 1_000);
    same_times.and_then(|x| x.next_at).filter(|n| (*n > now || durable) && first.is_some_and(|f| *n <= f))
}

/// An entry due later than its first time after `now` (its next run, one second ahead as the tick looks) was moved on by a
/// clock that has since gone back: it is due at its first time after `now` again. False when it was on its own time.
fn realign(e: &mut Entry, now: i64) -> bool {
    let (true, Some(n)) = (e.enabled, e.next_at) else { return false };
    if next_after(&e.spec, e.tz_offset_minutes, now + 1_000).is_some_and(|f| n <= f) {
        return false;
    }
    e.next_at = next_after(&e.spec, e.tz_offset_minutes, now);
    true
}

/// The HTTP path (`POST /api/v1/cap/schedule/{op}` with an app token). Only the app itself may
/// schedule (agents and other apps may not); the context is the app's active context.
pub fn app_call(state: &HostState, actor: &Actor, op: &str, args: &Value) -> MiniResult<Value> {
    let Actor::App { app_id } = actor else {
        return Err(MiniError::forbidden("Only the app itself can manage its schedules."));
    };
    let ctx = dispatch::effective_context(state, actor, None)?;
    handle(state, app_id, &ctx, op, args)
}

/// Whose schedules a capability call manages: always those of the app whose code makes the call (`app_id`, set by the host
/// from the worker or view that called, never from the arguments), whoever it acts for. A person, the agent, an external
/// agent, and since CHANGE_REQUESTS runs-RN4 another app the person uses (Notes asking Recipes to schedule a recipe note,
/// the Agent asking Recipes for a heartbeat routine): the entry is the callee's own, kept with its other schedules and
/// fired as the callee, so the caller gains nothing it could not already ask the callee for. An app acting for itself
/// with no named app is itself. Anything else (no app behind the call) is refused.
fn owner(actor: &Actor, app_id: Option<&str>) -> MiniResult<String> {
    match (actor, app_id) {
        (_, Some(app)) if !app.is_empty() => Ok(app.to_string()),
        (Actor::App { app_id }, None) if !app_id.is_empty() => Ok(app_id.clone()),
        _ => Err(MiniError::forbidden("Only the app itself can manage its schedules.")),
    }
}

/// The same ops as a capability provider, used once `schedule` is a contract capability (then
/// `caps::call` checks the declaration and routes workers here too). The app's worker may call it while running an action
/// for any actor (a person, the agent, an external agent, another app): the entry is the app's own and fires as the app.
#[derive(Default)]
pub struct ScheduleCap {
    state: OnceLock<Weak<HostState>>,
}

impl ScheduleCap {
    pub fn bind(&self, state: &S) {
        let _ = self.state.set(Arc::downgrade(state));
    }
}

impl Capability for ScheduleCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }
    fn ops(&self) -> &'static [&'static str] {
        OPS
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "list" => SideEffect::None,
            _ => SideEffect::Local,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let state = self.state.get().and_then(Weak::upgrade);
        Box::pin(async move {
            let state = state.ok_or_else(|| MiniError::internal("the scheduler is not running"))?;
            let app_id = owner(&call.actor, call.app_id.as_deref())?;
            let waits_for_files = call.op == "set" && call.args.get("when").is_some_and(|w| !w.is_null());
            let (mut out, handle) = if waits_for_files {
                // It reads the folder, which may be on a slow drive.
                let (state, actor, app_id, context, args) = (state.clone(), call.actor.clone(), app_id.clone(), call.context.clone(), call.args.clone());
                tokio::task::spawn_blocking(move || handle_inner(&state, Some(&state), &actor, &app_id, &context, "set", &args))
                    .await
                    .map_err(|e| MiniError::internal(format!("background task failed: {e}")))??
            } else {
                handle_inner(&state, Some(&state), &call.actor, &app_id, &call.context, &call.op, &call.args)?
            };
            // `wait: true` returns once the run has finished, with the entry as the run left it.
            if let (Some(h), true) = (handle, call.args.get("wait").and_then(|w| w.as_bool()) == Some(true)) {
                let _ = h.await;
                out["finished"] = Value::Bool(true);
                if let Some(id) = str_arg(&call.args, "id") {
                    if let Ok(Some(e)) = load(&state, &entry_key(&app_id, &call.context.workspace, id)) {
                        out["schedule"] = e.view();
                    }
                }
            }
            Ok(CapOutput::Json(out))
        })
    }
}

// ---------------------------------------------------------------- the loop

/// The ticking side. Cheap to clone; one per running host.
#[derive(Clone)]
pub struct Scheduler {
    state: S,
    running: Running,
    /// When this host started (unix ms): a durable entry's windows due before it were missed while Mini was closed.
    started: i64,
}

impl Scheduler {
    pub fn new(state: S) -> Self {
        let running = running_for(&state);
        Self { state, running, started: now_ms() }
    }

    /// One task, woken at each minute boundary until `stop` turns true.
    pub fn spawn(&self, stop: tokio::sync::watch::Receiver<bool>) {
        watching::spawn(self.state.clone(), self.running.clone(), stop.clone());
        let me = self.clone();
        tokio::spawn(async move {
            if let Err(e) = reindex(&me.state) {
                tracing::warn!(error = %e, "scheduler: could not read schedules");
            }
            // Catch up on windows missed while Mini was closed (a morning check-in the Mac slept through) as soon as it opens,
            // instead of waiting for the next minute boundary. `reindex` keeps each entry's stored `nextAt`, so they are still seen.
            tokio::task::yield_now().await;
            // A clock put right while Mini was closed, or while it ran (the wall clock seen going back): an entry moved on by
            // the clock that was ahead is due at its first time after now again, not when that clock would have reached it.
            let mut seen = now_ms();
            me.realign_all(seen);
            let changes = changes_for(&me.state);
            let freed = crate::give_back::from_the_start();
            let first = me.tick_for_loop(&changes, seen, &freed);
            let events = me.state.events.subscribe();
            // Wake just after each minute boundary (never more than once a minute), and when a pause ends (Resume): what
            // durable schedules kept for it runs then, not at the next minute. With nothing scheduled, sleep until a `set`.
            let resumed = me.clone();
            let wake_for = move |ev: &Event| pause_changed(ev) && !crate::background::paused(&resumed.state);
            ticker(MINUTE, 200, events, stop, wake_for, &changes, first, || {
                let now = now_ms();
                if now < seen - MISSED_AFTER_MS {
                    me.realign_all(now);
                }
                seen = now;
                me.tick_for_loop(&changes, now, &freed)
            })
            .await;
        });
    }

    /// [`realign`] every entry at `now` that needs it, each in its own atomic write (one a tick or a `set` changed meanwhile is
    /// left as it is). One query finds them; only those are read again and written.
    fn realign_all(&self, now: i64) {
        let run = || -> MiniResult<usize> {
            let mut moved = 0;
            for (k, mut e) in load_all(&self.state, "e")? {
                if !realign(&mut e, now) {
                    continue;
                }
                if let Some(Some(e)) = update(&self.state, &k, |cur| realign(cur, now).then(|| cur.clone()))? {
                    moved += 1;
                    self.state.log(&Actor::App { app_id: e.app_id.clone() }, Some(&e.app_id), "schedule.realigned", Some(&e.action), format!("Moved the next run of {} back to its time: the clock was put right", title_of(&e)), "ok", json!({ "schedule": e.id, "nextAt": e.next_at }), None, Some(&e.context));
                }
            }
            if moved > 0 {
                reindex(&self.state)?;
            }
            Ok(moved)
        };
        if let Err(e) = run() {
            tracing::warn!(error = %e, "scheduler: could not check schedules against the clock");
        }
    }

    /// Fire everything due at `now`. Returns the spawned runs (tests await them).
    pub fn tick(&self, now: i64) -> Vec<tokio::task::JoinHandle<()>> {
        self.tick_inner(now).map(|(h, _)| h).unwrap_or_else(|e| {
            tracing::warn!(error = %e, "scheduler tick failed");
            Vec::new()
        })
    }

    /// The minute loop's tick: `Some(n)` when nothing is scheduled any more, `n` being the [`Changes`] count seen before
    /// looking (the loop parks only if it has not moved since). An error never parks: the next minute tries again.
    fn tick_for_loop(&self, changes: &Changes, now: i64, freed: &Mutex<crate::give_back::GiveBack>) -> Option<u64> {
        let seen = changes.n.load(Ordering::SeqCst);
        match self.tick_inner(now) {
            Ok((runs, idle)) => {
                crate::give_back::after_a_minute(freed, !runs.is_empty());
                idle.then_some(seen)
            }
            Err(e) => {
                tracing::warn!(error = %e, "scheduler tick failed");
                None
            }
        }
    }

    /// The runs started, and whether nothing at all is scheduled (no enabled entry has a next time or a waiting window).
    fn tick_inner(&self, now: i64) -> MiniResult<(Vec<tokio::task::JoinHandle<()>>, bool)> {
        // "Pause background work" (background.rs): due routines skip this turn and move on; they do not pile up for later. A
        // durable entry keeps what its policy keeps of them, to run when the pause ends.
        let paused = crate::background::paused(&self.state);
        // Idle path: one kv read.
        match next_due(&self.state)? {
            (Some(at), _) if at <= now + 1_000 => {}
            (_, true) if !paused => {}
            (None, false) => return Ok((Vec::new(), true)),
            _ => return Ok((Vec::new(), false)),
        }
        let mut handles = Vec::new();
        // One query reads every entry; only one that is due is read again (below, or by `update` in `tick_durable`) before it is
        // written, so a `set` made since this read is never overwritten with the older copy.
        for (k, seen) in load_all(&self.state, "e")? {
            if seen.missed.is_some() {
                if let Some(h) = self.tick_durable(&k, seen, now, paused)? {
                    handles.push(h);
                }
                continue;
            }
            if !seen.next_at.is_some_and(|n| seen.enabled && n <= now + 1_000) {
                continue;
            }
            let Some(mut e) = load(&self.state, &k)? else { continue };
            if e.missed.is_some() {
                if let Some(h) = self.tick_durable(&k, e, now, paused)? {
                    handles.push(h);
                }
                continue;
            }
            let Some(due) = e.next_at.filter(|n| e.enabled && *n <= now + 1_000) else { continue };
            let wake = Wake::from_cursor(&e.spec, due);
            // A window that passed while Mini was closed or the Mac slept: run it once if the entry catches up and it is not
            // stale; otherwise skip it. Either way the entry moves strictly past `now`, so it can never fire twice for it.
            if now - due > MISSED_AFTER_MS && (!e.effective_catch_up() || now - due > MAX_CATCH_UP_AGE_MS) {
                e.next_at = next_after(&e.spec, e.tz_offset_minutes, (now + 1_000).max(due));
                save(&self.state, &e)?;
                let why = if e.effective_catch_up() { "it is more than 18 hours old" } else { "this schedule does not catch up" };
                self.state.log(&Actor::App { app_id: e.app_id.clone() }, Some(&e.app_id), "schedule.missed", Some(&e.action), format!("Skipped a missed run of {}: {why}", title_of(&e)), "ok", json!({ "schedule": e.id, "scheduledFor": due, "reason": why }), None, Some(&e.context));
                continue;
            }
            // Move on before running, so a crash or a slow run never fires it twice.
            // (past the `+1_000` lookahead too: a catch-up run at :59.900 must not come due again at :00.200.)
            e.next_at = next_after(&e.spec, e.tz_offset_minutes, (now + 1_000).max(due));
            save(&self.state, &e)?;
            if paused {
                continue;
            }
            let Some(busy) = Busy::claim(&self.running, k) else {
                self.state.log(&Actor::App { app_id: e.app_id.clone() }, Some(&e.app_id), "schedule.run", Some(&e.action), format!("Skipped {}: the previous run is still going", title_of(&e)), "error", json!({ "schedule": e.id, "skipped": true, "scheduledFor": due }), None, Some(&e.context));
                continue;
            };
            let state = self.state.clone();
            handles.push(tokio::spawn(async move {
                let _busy = busy;
                fire(&state, e, wake, false, None).await;
            }));
        }
        let (min, queued) = reindex(&self.state)?;
        Ok((handles, min.is_none() && !queued))
    }

    /// A durable entry's turn: what came due is written to its `queued` list in the same atomic write that moves `nextAt` on,
    /// kept as its policy says when it was missed (or comes while background work is paused); then, unless paused, what waits
    /// is run, one window at a time.
    /// `e` is the entry as the tick read it; what is written is read again ([`update`]).
    fn tick_durable(&self, key: &str, e: Entry, now: i64, paused: bool) -> MiniResult<Option<JoinHandle<()>>> {
        if !e.enabled {
            return Ok(None);
        }
        let mut waits = e.queued_wake().is_some();
        if e.next_at.is_some_and(|n| n <= now + 1_000) {
            let news = {
                let running = self.running.lock().unwrap();
                let occurrence = running.get(key).copied().flatten();
                let recorded = update(&self.state, key, |cur| (record_due(cur, now, paused, occurrence), cur.enabled && cur.queued_wake().is_some()))?;
                waits = recorded.as_ref().is_some_and(|r| r.1);
                recorded.map(|r| r.0).unwrap_or_default()
            };
            let ctx = &e.context;
            let actor = Actor::App { app_id: e.app_id.clone() };
            if news.dropped > 0 || news.stale {
                let why = if news.stale { "missed runs older than 18 hours are not made up" } else { match e.missed {
                    Some(Missed::Skip) => "this schedule skips missed runs",
                    Some(Missed::Once) => "this schedule makes up a missed run once",
                    _ => "this schedule makes up at most its cap of missed runs",
                } };
                self.state.log(&actor, Some(&e.app_id), "schedule.missed", Some(&e.action), format!("Skipped {} missed run{} of {}: {why}", news.dropped.max(1), if news.dropped > 1 { "s" } else { "" }, title_of(&e)), "ok", json!({ "schedule": e.id, "skipped": news.dropped, "stale": news.stale, "reason": why }), None, Some(ctx));
            }
            if paused && news.held > 0 {
                self.state.log(&actor, Some(&e.app_id), "schedule.held", Some(&e.action), format!("Kept a run of {} for when background work resumes", title_of(&e)), "ok", json!({ "schedule": e.id, "held": news.held }), None, Some(ctx));
            }
        }
        if paused {
            return Ok(None);
        }
        Ok(if waits { self.drain(key.to_string()) } else { None })
    }

    /// Run a durable entry's queued windows in order, each once, until none waits, background work is paused or the app is off.
    /// A window leaves the list only once its run has returned: a crash or a quit in between runs it again on the next start,
    /// with the same `scheduledFor`, if the entry's policy keeps it (it was missed while Mini was closed) and it is not older
    /// than 18 hours ([`prune_queued`], before each run).
    fn drain(&self, key: String) -> Option<JoinHandle<()>> {
        let busy = Busy::claim(&self.running, key.clone())?;
        let state = self.state.clone();
        let started = self.started;
        Some(tokio::spawn(async move {
            loop {
                if crate::background::paused(&state) {
                    break;
                }
                let (e, pruned, wake) = {
                    let mut running = busy.0.lock().unwrap();
                    let Ok(Some(pruned)) = update(&state, &key, |cur| prune_queued(cur, now_ms(), started)) else { break };
                    let Ok(Some(e)) = load(&state, &key) else { break };
                    let wake = e.queued_wake();
                    *running.get_mut(&key).unwrap() = match wake {
                        Some(Wake::Occurrence(at)) => Some(at),
                        _ => None,
                    };
                    (e, pruned, wake)
                };
                if pruned.dropped > 0 {
                    let why = if pruned.stale { "missed runs older than 18 hours are not made up" } else { "this schedule's policy keeps no more of the runs missed while Mini was closed" };
                    state.log(&Actor::App { app_id: e.app_id.clone() }, Some(&e.app_id), "schedule.missed", Some(&e.action), format!("Skipped {} waiting run{} of {}: {why}", pruned.dropped, if pruned.dropped > 1 { "s" } else { "" }, title_of(&e)), "ok", json!({ "schedule": e.id, "skipped": pruned.dropped, "stale": pruned.stale, "reason": why }), None, Some(&e.context));
                }
                let Some(wake) = wake else { break };
                // Off, or its app turned off: what waits is kept for when it is on again (an app that is gone is dropped by `fire`).
                if !e.enabled || app_off(&state, &e) {
                    break;
                }
                fire(&state, e, wake, false, None).await;
                if update(&state, &key, |cur| match wake {
                    Wake::Occurrence(at) => cur.queued.retain(|x| *x != at),
                    Wake::CalendarRefresh(at) => {
                        if let Some(queue) = cur.calendar_queue.as_mut().filter(|q| q.refresh_at == Some(at)) {
                            queue.refresh_at = None;
                        }
                    }
                }).is_err() {
                    break;
                }
            }
            let _ = reindex(&state);
        }))
    }
}

/// The scheduler's wake-ups: `lag` ms after each `period` boundary of the wall clock, and at once for an event `wake_for` picks.
/// The next boundary is fixed before waiting and kept through every event that wakes the loop in between, so a busy host
/// (an event every few ms) never pushes a tick out. Returns when `stop` turns true or the event channel closes.
///
/// `tick` (and `park`, the start) answers `Some(n)` when nothing is scheduled: the loop then sleeps without a timer until
/// `changes` moves past `n` (a `set`), and goes back to the boundaries from there, so a new routine still first runs at the
/// boundary after its time. While anything is scheduled it keeps the one-minute boundaries: timers run on the monotonic
/// clock, which stops while the Mac sleeps, and due times are wall-clock, so a longer sleep could start a run late.
#[allow(clippy::too_many_arguments)]
async fn ticker(
    period: i64,
    lag: i64,
    mut events: tokio::sync::broadcast::Receiver<Arc<Event>>,
    mut stop: tokio::sync::watch::Receiver<bool>,
    mut wake_for: impl FnMut(&Event) -> bool,
    changes: &Changes,
    mut park: Option<u64>,
    mut tick: impl FnMut() -> Option<u64>,
) {
    loop {
        if let Some(seen) = park.take() {
            let changed = changes.wake.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            if changes.n.load(Ordering::SeqCst) == seen {
                tokio::select! {
                    _ = &mut changed => {}
                    ev = events.recv() => match ev {
                        Ok(ev) if wake_for(&ev) => park = tick(),
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
                        _ => park = Some(seen),
                    },
                    _ = stop.changed() => return,
                }
                if park.is_some() {
                    continue;
                }
            }
        }
        let now = now_ms();
        let deadline = tokio::time::Instant::now() + Duration::from_millis((period - now.rem_euclid(period) + lag) as u64);
        let due = tokio::time::sleep_until(deadline);
        tokio::pin!(due);
        loop {
            tokio::select! {
                _ = &mut due => break,
                ev = events.recv() => match ev {
                    Ok(ev) if wake_for(&ev) => {
                        tick();
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
                    _ => {}
                },
                _ = stop.changed() => return,
            }
        }
        if *stop.borrow() {
            return;
        }
        park = tick();
    }
}

/// What one look at a durable entry recorded.
#[derive(Default)]
struct Recorded {
    /// Missed windows not kept (the policy, or a full list).
    dropped: usize,
    /// Some window was older than the 18-hour bound.
    stale: bool,
    /// Windows kept while background work is paused.
    held: usize,
}

/// Move a durable entry past `now`, adding what came due to its `queued` list: on-time windows, and what its policy keeps of
/// the missed ones (late by more than [`MISSED_AFTER_MS`], or due while paused), none older than [`MAX_CATCH_UP_AGE_MS`]. The
/// list keeps at most [`Entry::queue_bound`] windows waiting, the newest, besides the one `running`. Safe to repeat: a window
/// already listed is listed once.
fn record_due(e: &mut Entry, now: i64, paused: bool, running: Option<i64>) -> Recorded {
    let mut out = Recorded::default();
    let Some(first) = e.next_at.filter(|n| e.enabled && e.missed.is_some() && *n <= now + 1_000) else { return out };
    let oldest = now - MAX_CATCH_UP_AGE_MS;
    // windows older than the bound are not looked at one by one (a minute schedule closed for a month is 43 200 of them)
    let mut w = if first < oldest {
        out.stale = matches!(Wake::from_cursor(&e.spec, first), Wake::Occurrence(_));
        next_after(&e.spec, e.tz_offset_minutes, oldest - 1)
    } else {
        Some(first)
    };
    let keep = e.missed_keep();
    let mut missed: std::collections::VecDeque<i64> = std::collections::VecDeque::new();
    let mut fresh: Vec<i64> = Vec::new();
    let mut looked = 0;
    while let Some(x) = w.filter(|x| *x <= now + 1_000) {
        looked += 1;
        if looked > 5_000 {
            break;
        }
        if let Wake::CalendarRefresh(at) = Wake::from_cursor(&e.spec, x) {
            let queue = e.calendar_queue.get_or_insert_with(CalendarQueue::default);
            queue.refresh_at = queue.refresh_at.max(Some(at));
        } else if paused || now - x > MISSED_AFTER_MS {
            missed.push_back(x);
            if missed.len() > keep {
                missed.pop_front();
                out.dropped += 1;
            }
        } else {
            fresh.push(x);
        }
        w = next_after(&e.spec, e.tz_offset_minutes, x);
    }
    if paused {
        out.held = missed.len();
    }
    // the window after the last one looked at keeps an interval's phase; past the look limit, the first one after now
    e.next_at = w.filter(|x| *x > now + 1_000).or_else(|| next_after(&e.spec, e.tz_offset_minutes, (now + 1_000).max(first)));
    let mut queued: Vec<i64> = e.queued.iter().copied().chain(missed).chain(fresh).collect();
    queued.sort_unstable();
    queued.dedup();
    // The in-flight real occurrence is protected. Keep the newest real rows waiting behind it.
    let mut remaining = e.queue_bound();
    queued.reverse();
    let before = queued.len();
    queued.retain(|at| {
        if Some(*at) == running {
            true
        } else if remaining > 0 {
            remaining -= 1;
            true
        } else {
            false
        }
    });
    queued.reverse();
    out.dropped += before - queued.len();
    e.queued = queued;
    out
}

/// Before a durable entry's next queued window runs: windows older than [`MAX_CATCH_UP_AGE_MS`] are dropped (a pause that
/// lasted a day, an app turned off for longer), and of the windows that came due before this host started (`started`) and are
/// late by more than [`MISSED_AFTER_MS`], left from before a quit or a crash, only what the entry's policy keeps of missed
/// windows stays (none for `skip`, the newest for `once`, the newest `missedCap` for `each`). Windows queued while this host
/// runs (on time, behind a run going on) are kept. Safe to repeat.
fn prune_queued(e: &mut Entry, now: i64, started: i64) -> Recorded {
    let mut out = Recorded::default();
    let before = e.queued.len();
    e.queued.retain(|w| now - *w <= MAX_CATCH_UP_AGE_MS);
    if let Some(queue) = e.calendar_queue.as_mut() {
        queue.refresh_at = queue.refresh_at.filter(|at| now - *at <= MAX_CATCH_UP_AGE_MS);
    }
    out.stale = e.queued.len() < before;
    let left_over: Vec<i64> = e.queued.iter().copied().filter(|w| *w < started && now - *w > MISSED_AFTER_MS).collect();
    let keep = e.missed_keep();
    if left_over.len() > keep {
        let drop: HashSet<i64> = left_over[..left_over.len() - keep].iter().copied().collect();
        e.queued.retain(|w| !drop.contains(w));
    }
    out.dropped = before - e.queued.len();
    out
}

/// The entry's app is installed where it was set but turned off: its queued windows wait.
fn app_off(state: &S, e: &Entry) -> bool {
    match dispatch::known_context(state, &e.context) {
        Ok(Some(ctx)) => matches!(apps::visible_app(state, &ctx, &e.app_id), Ok(Some(app)) if !app.enabled),
        _ => false,
    }
}

/// A host event saying "Pause background work" changed (a pause that ends by Resume, or a new one).
fn pause_changed(e: &Event) -> bool {
    e.kind == "settings.changed" && e.payload["keys"].as_array().is_some_and(|k| k.iter().any(|k| k == "background.pausedUntil"))
}

/// Marks an entry as running until dropped, so a failed or cancelled run never leaves it stuck.
struct Busy(Running, String);

impl Busy {
    fn claim(running: &Running, key: String) -> Option<Self> {
        let mut entries = running.lock().unwrap();
        let std::collections::hash_map::Entry::Vacant(slot) = entries.entry(key.clone()) else { return None };
        slot.insert(None);
        Some(Self(running.clone(), key))
    }
}

impl Drop for Busy {
    fn drop(&mut self) {
        if let Ok(mut set) = self.0.lock() {
            set.remove(&self.1);
        }
    }
}

fn title_of(e: &Entry) -> String {
    e.label.clone().unwrap_or_else(|| e.action.clone())
}

/// Why an entry cannot run now.
enum NotHere {
    /// What it ran in is gone for good, so the entry goes too.
    Gone(&'static str),
    /// It could not be read. That says nothing about what is there: the entry stays for the next time.
    Unknown(String),
}

/// The entry's context as it is now and its app there, or why not.
fn visible(state: &HostState, e: &Entry) -> Result<(Context, InstalledApp), NotHere> {
    let unknown = |e: MiniError| NotHere::Unknown(e.message);
    let ctx = dispatch::known_context(state, &e.context).map_err(unknown)?.ok_or(NotHere::Gone("the workspace no longer exists"))?;
    match apps::visible_app(state, &ctx, &e.app_id).map_err(unknown)? {
        Some(app) => Ok((ctx, app)),
        None if state.store.apps_unreadable().map_err(unknown)?.contains(&e.app_id) => Err(NotHere::Unknown("the app's record cannot be read".into())),
        None => Err(NotHere::Gone("the app is no longer installed in this workspace")),
    }
}

fn remove_gone(state: &HostState, e: &Entry, why: &str) {
    let _ = state.store.kv_delete(NAMESPACE, &e.key());
    let _ = reindex(state);
    announce(state);
    state.log(&Actor::App { app_id: e.app_id.clone() }, Some(&e.app_id), "schedule.removed", Some(&e.action), format!("Removed the schedule for {}: {why}", title_of(e)), "error", json!({ "schedule": e.id }), None, Some(&e.context));
}

/// The host switched `e` off: tell the person (activity) and its app. `more` goes into the activity detail.
fn announce_paused(state: &HostState, e: &Entry, why: &str, summary: String, more: Value) {
    let _ = reindex(state);
    announce(state);
    let mut detail = json!({ "schedule": e.id, "label": e.label, "reason": why });
    if let (Some(d), Value::Object(more)) = (detail.as_object_mut(), more) {
        d.extend(more);
    }
    state.log(&Actor::App { app_id: e.app_id.clone() }, Some(&e.app_id), "schedule.paused", Some(&e.action), summary, "error", detail, None, Some(&e.context));
    state.emit(Event::new("schedule.paused", json!({ "id": e.id, "reason": why, "failures": e.consecutive_failures })).for_app(&e.app_id));
}

/// Run an entry once and give back what its action answered, if it did. `event` is what started it, when that was not a time.
/// `manual` is a `run` (not the minute tick): it does not move `nextAt`, and failures do not switch off an entry that is already off.
async fn fire(state: &S, e: Entry, wake: Wake, manual: bool, event: Option<Value>) -> Option<Value> {
    let (due, refresh) = match wake {
        Wake::Occurrence(at) => (at, false),
        Wake::CalendarRefresh(at) => (at, true),
    };
    let actor = Actor::App { app_id: e.app_id.clone() };
    let key = e.key();
    // The app or the workspace may be gone: drop the schedule instead of running it elsewhere.
    match visible(state, &e) {
        Ok(_) => {}
        Err(NotHere::Gone(why)) => {
            remove_gone(state, &e, why);
            return None;
        }
        Err(NotHere::Unknown(why)) => {
            tracing::warn!(app = %e.app_id, schedule = %e.id, error = %why, "a schedule was not run: its app or workspace could not be read");
            return None;
        }
    }
    if on_hold(state, &e).is_some() {
        return None;
    }
    let started = now_ms();
    let mut input = e.input.clone();
    if refresh && !apps::visible_app(state, &e.context, &e.app_id).ok().flatten()
        .is_some_and(|app| app.manifest.action(&e.action).is_some_and(|def| def.input["properties"]["calendarRefresh"]["type"] == "boolean"))
    {
        return None; // A downgraded app must not treat a maintenance wake as a routine run.
    }
    let calendar = matches!(e.spec, Spec::Calendar { .. });
    if !manual && (e.missed.is_some() || calendar || refresh) {
        if let Some(args) = input.as_object_mut() {
            args.insert("scheduledFor".into(), json!(due));
            if refresh {
                args.insert("calendarRefresh".into(), json!(true));
            } else if calendar {
                args.remove("calendarRefresh");
            }
        }
    }
    let files = event.as_ref().and_then(|ev| ev["count"].as_u64());
    if matches!(e.spec, Spec::Arrives { .. }) {
        if let Some(args) = input.as_object_mut() {
            // Only the host says what happened: Run now has no event, whatever the entry's own input holds.
            args.remove("event");
            args.extend(event.map(|ev| ("event".to_string(), ev)));
        }
    }
    let req = InvokeRequest { action: e.action.clone(), input, context: Some(e.context.clone()), task: None, wait_ms: FIRE_WAIT_MS, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
    let res = dispatch::invoke(state, actor.clone(), req).await;
    let (status, invocation, error, request) = match &res {
        Ok(InvokeResponse::Ok { invocation, .. }) => ("ok", Some(invocation.clone()), None, None),
        Ok(InvokeResponse::Pending { request, invocation, .. }) => ("pending", Some(invocation.clone()), None, Some(request.clone())),
        Ok(InvokeResponse::Denied { error, invocation }) => ("denied", Some(invocation.clone()), Some(error.message.clone()), None),
        Err(err) => ("error", None, Some(err.message.clone()), None),
    };
    let ms = now_ms() - started;
    let what = if manual { "Run now of" } else if files.is_some() { "Run of" } else { "Scheduled run of" };
    let summary = match status {
        "ok" => format!("{what} {} ({}) finished", title_of(&e), describe(&e.spec)),
        "pending" => format!("{what} {} is waiting for your answer", title_of(&e)),
        "denied" => format!("{what} {} was blocked", title_of(&e)),
        _ => format!("{what} {} failed", title_of(&e)),
    };
    // A round that found nothing to do is logged once an hour: one a minute would grow the log by megabytes a day.
    let idle_again = match &res {
        Ok(InvokeResponse::Ok { output, .. }) if !manual && output["nothingToDo"] == true => apps::visible_app(state, &e.context, &e.app_id)
            .ok()
            .flatten()
            .and_then(|app| app.manifest.action(&e.action).map(|def| dispatch::idle_round_again(state, &format!("schedule {}", e.id), &e.app_id, def, &e.context, output)))
            .unwrap_or(false),
        _ => false,
    };
    if !idle_again {
        state.log(
            &actor,
            Some(&e.app_id),
            "schedule.run",
            Some(&e.action),
            summary,
            status,
            {
                let mut detail = json!({ "schedule": e.id, "label": e.label, "scheduledFor": due, "durationMs": ms, "invocation": invocation, "error": error, "request": request, "manual": manual });
                if let Some(n) = files {
                    detail["files"] = json!(n); // how many, never which
                }
                detail
            },
            None,
            Some(&e.context),
        );
    }
    state.emit(Event::new("schedule.fired", json!({ "id": e.id, "status": status, "at": due })).for_app(&e.app_id));
    let answer = match res {
        Ok(InvokeResponse::Ok { output, .. }) => Some(output),
        _ => None,
    };
    if refresh {
        return answer; // Maintenance cannot reset the routine's health or pause a waiting occurrence.
    }
    // Re-read: the app may have changed or removed it while it ran. Only the run's own fields change, atomically, so a newer
    // `nextAt` or edit written while the run was going is kept.
    let failed = matches!(status, "error" | "denied");
    let recorded = update(state, &key, |cur| {
        cur.last_at = Some(started);
        cur.last_status = Some(status.into());
        cur.last_error = error.clone();
        cur.last_invocation = invocation.clone();
        cur.runs += 1;
        // Repeated failures switch a routine off instead of failing every time until someone notices.
        if failed {
            cur.consecutive_failures = cur.consecutive_failures.saturating_add(1);
        } else if status == "ok" {
            cur.consecutive_failures = 0;
        }
        let mut paused = None;
        if failed && cur.enabled {
            if let Some(n) = cur.pause_after_failures.filter(|n| cur.consecutive_failures >= *n) {
                let why = format!("Paused after {n} failed run{} in a row{}", if n == 1 { "" } else { "s" }, error.as_deref().map(|m| format!(": {m}")).unwrap_or_default());
                cur.switch_off(why.clone());
                paused = Some((cur.clone(), why, n));
            }
        }
        paused
    });
    if let Ok(Some(Some((cur, why, n)))) = recorded {
        announce_paused(state, &cur, &why, format!("Paused {}: {n} failed runs in a row", title_of(&cur)), json!({ "failures": n }));
    }
    answer
}

#[cfg(test)]
mod tests {
    use super::*;

    /// runs-RN4: a worker answering another app manages its own app's schedules, as it already did for a person or an agent;
    /// the owner is always the app whose code calls, never the caller it acts for.
    #[test]
    fn a_worker_answering_another_app_manages_its_own_schedules() {
        let notes = Actor::App { app_id: "dev.mini.notes".into() };
        assert_eq!(owner(&notes, Some("dev.mini.recipes")).unwrap(), "dev.mini.recipes", "Recipes' worker, called by Notes");
        assert_eq!(owner(&notes, Some("dev.mini.notes")).unwrap(), "dev.mini.notes", "Notes for itself");
        assert_eq!(owner(&notes, None).unwrap(), "dev.mini.notes");
        let agent = Actor::Agent { run_id: "run_1".into(), app_id: "dev.mini.agent".into() };
        assert_eq!(owner(&agent, Some("dev.mini.recipes")).unwrap(), "dev.mini.recipes");
        assert_eq!(owner(&agent, None).unwrap_err().code, mini_contract::ErrorCode::Forbidden, "no app behind the call");
        assert_eq!(owner(&notes, Some("")).unwrap_err().code, mini_contract::ErrorCode::Forbidden);
    }

    // 2026-11-02 is a Monday. 00:00 UTC in ms:
    const MON: i64 = 1_793_577_600_000;

    #[test]
    fn civil_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(MON / 86_400_000), (2026, 11, 2));
        assert_eq!((MON / 86_400_000 + 4).rem_euclid(7), 1);
    }

    #[test]
    fn catch_up_defaults_by_kind_and_an_explicit_value_wins() {
        let entry = |spec: Spec, catch_up: Option<bool>| Entry {
            id: "x".into(), app_id: "a".into(), context: Context::default(), label: None, spec, tz_offset_minutes: 0, catch_up, action: "a.b.v1".into(),
            input: json!({}), enabled: true, created_at: 0, updated_at: 0, next_at: None, last_at: None, last_status: None, last_error: None,
            last_invocation: None, runs: 0, pause_after_failures: None, consecutive_failures: 0, paused_reason: None,
            missed: None, missed_cap: None, queued: Vec::new(), calendar_queue: None,
        };
        let daily = Spec::Daily { at: "08:30".into(), days: vec![1, 2, 3, 4, 5] };
        let cron = Spec::Cron { expr: "*/5 * * * *".into() };
        assert!(entry(daily.clone(), None).effective_catch_up());
        assert!(entry(cron, None).effective_catch_up());
        assert!(entry(Spec::Every { minutes: 60 }, None).effective_catch_up(), "hourly and slower catch up");
        assert!(!entry(Spec::Every { minutes: 59 }, None).effective_catch_up(), "shorter intervals do not");
        assert!(entry(Spec::Every { minutes: 5 }, Some(true)).effective_catch_up());
        assert!(!entry(daily, Some(false)).effective_catch_up());
    }

    #[test]
    fn an_entry_that_waits_for_files_has_no_time_and_survives_the_store() {
        let spec = parse_set_spec(&json!({ "when": { "folder": " ${workspace}/In box ", "match": " *.pdf, *.csv " } })).unwrap();
        assert_eq!(serde_json::to_value(&spec).unwrap(), json!({ "kind": "arrives", "folder": "${workspace}/In box", "match": "*.pdf, *.csv" }));
        assert_eq!(describe(&spec), "When a file arrives in In box (*.pdf, *.csv)");
        for (folder, words) in [("${workspace}", "the workspace folder"), ("${workspace}/", "the workspace folder"), ("~", "your home folder"), ("~/Desktop/", "Desktop"), ("Invoices", "Invoices"), ("/", "/")] {
            let spec = parse_set_spec(&json!({ "when": { "folder": folder, "match": "" }, "every": null })).unwrap();
            assert_eq!(describe(&spec), format!("When a file arrives in {words}"));
        }
        assert_eq!((next_after(&spec, 0, MON), kept_next(None, &spec, 0, false, MON)), (None, None));
        let mut e = Entry { spec, missed: None, next_at: None, ..durable(Missed::Once, None, MON) };
        assert!(!e.effective_catch_up() && !realign(&mut e, MON));
        let back = decode_entry(encode_entry(&e).unwrap()).unwrap();
        assert!(same_entry(&back, &e));
        // the times a background trigger or a bot schedule may have do not include it
        assert!(parse_spec(&json!({ "when": { "folder": "In" } })).is_err());
    }

    fn durable(missed: Missed, cap: Option<u32>, next_at: i64) -> Entry {
        Entry {
            id: "x".into(), app_id: "a".into(), context: Context::default(), label: None, spec: Spec::Every { minutes: 60 }, tz_offset_minutes: 0, catch_up: None,
            action: "a.b.v1".into(), input: json!({}), enabled: true, created_at: 0, updated_at: 0, next_at: Some(next_at), last_at: None, last_status: None,
            last_error: None, last_invocation: None, runs: 0, pause_after_failures: None, consecutive_failures: 0, paused_reason: None,
            missed: Some(missed), missed_cap: cap, queued: Vec::new(), calendar_queue: None,
        }
    }

    #[test]
    fn a_durable_entry_keeps_what_its_policy_says_of_missed_windows() {
        const H: i64 = 60 * MINUTE;
        // three hourly windows passed while Mini was closed (MON, +1 h, +2 h); it opens at +2 h 30
        let now = MON + 2 * H + 30 * MINUTE;
        for (policy, cap, want) in [(Missed::Skip, None, vec![]), (Missed::Once, None, vec![MON + 2 * H]), (Missed::Each, Some(2), vec![MON + H, MON + 2 * H]), (Missed::Each, None, vec![MON, MON + H, MON + 2 * H])] {
            let mut e = durable(policy, cap, MON);
            let r = record_due(&mut e, now, false, None);
            assert_eq!(e.queued, want, "{policy:?} {cap:?}");
            assert_eq!(r.dropped, 3 - want.len());
            assert_eq!(e.next_at, Some(MON + 3 * H), "moved past now");
            // a second look in the same minute records nothing more
            let again = record_due(&mut e, now + 1_000, false, None);
            assert_eq!((e.queued.clone(), again.dropped), (want, 0));
        }
    }

    #[test]
    fn a_window_due_on_time_is_queued_and_one_while_paused_is_held_by_the_policy() {
        let mut e = durable(Missed::Once, None, MON);
        record_due(&mut e, MON + 500, false, None);
        assert_eq!(e.queued, vec![MON], "on time");
        // paused through the next two windows: one is kept (the newest) besides the run going on
        record_due(&mut e, MON + 60 * MINUTE + 500, true, Some(MON));
        let r = record_due(&mut e, MON + 120 * MINUTE + 500, true, Some(MON));
        assert_eq!(e.queued, vec![MON, MON + 120 * MINUTE]);
        assert_eq!((r.held, r.dropped), (1, 1));
        // skip keeps nothing missed or paused, and only one on-time window behind a run
        let mut s = durable(Missed::Skip, None, MON);
        record_due(&mut s, MON + 500, true, None);
        assert!(s.queued.is_empty());
        // a window older than 18 hours is never made up
        let mut old = durable(Missed::Each, Some(50), MON);
        let r = record_due(&mut old, MON + 40 * 60 * MINUTE, false, None);
        assert!(r.stale);
        assert!(old.queued.iter().all(|w| *w >= MON + 22 * 60 * MINUTE), "{:?}", old.queued);
        assert_eq!(old.queued.len(), 18);
    }

    #[test]
    fn a_clock_that_jumped_forward_and_back_does_not_leave_an_entry_waiting_for_the_far_future() {
        const H: i64 = 60 * MINUTE;
        const YEAR: i64 = 365 * 24 * H;
        // an hourly entry; the clock jumps a year ahead and the host looks there, so the entry moves on to a time a year out
        let mut e = durable(Missed::Once, None, MON + H);
        record_due(&mut e, MON + YEAR + 30 * MINUTE, false, None);
        assert!(e.next_at.unwrap() > MON + YEAR);
        // the clock is put right: set again with the same times, it is due at its first time after now, not a year out
        let back = MON + 10 * MINUTE;
        assert_eq!(kept_next(Some(&e), &e.spec, 0, true, back), None);
        // the host's own look (at start-up, or when it sees the clock go back) moves it back as well, once
        assert!(realign(&mut e, back));
        assert_eq!(e.next_at, next_after(&e.spec, 0, back));
        assert!(!realign(&mut e, back + 1_000));
        // an entry on its own time is left alone, also in the last second of a minute (the tick looks a second ahead)
        let mut on_time = durable(Missed::Once, None, MON + H);
        record_due(&mut on_time, MON + H - 500, false, None);
        assert_eq!(on_time.next_at, Some(MON + 2 * H));
        assert_eq!(kept_next(Some(&on_time), &on_time.spec, 0, true, MON + H - 500), Some(MON + 2 * H));
        assert!(!realign(&mut on_time, MON + H - 500));
    }

    #[test]
    fn a_waiting_window_older_than_18_hours_or_left_over_beyond_the_policy_is_dropped_before_it_runs() {
        const H: i64 = 60 * MINUTE;
        let started = MON + 30 * H;
        // left from before this host started: one 20 hours old, two late by an hour and 40 minutes
        for (policy, cap, want) in [(Missed::Skip, None, vec![]), (Missed::Once, None, vec![started - 40 * MINUTE]), (Missed::Each, Some(5), vec![started - H, started - 40 * MINUTE])] {
            let mut e = durable(policy, cap, started + H);
            e.queued = vec![started - 20 * H, started - H, started - 40 * MINUTE];
            let r = prune_queued(&mut e, started + 1_000, started);
            assert_eq!(e.queued, want, "{policy:?}");
            assert!(r.stale);
            assert_eq!(r.dropped, 3 - want.len());
            // a second look drops nothing more
            assert_eq!(prune_queued(&mut e, started + 2_000, started).dropped, 0);
        }
        // queued while this host runs: kept whatever the policy (a window waiting behind a run), until it is 18 hours old
        let mut e = durable(Missed::Skip, None, started + H);
        e.queued = vec![started + 10 * MINUTE];
        assert_eq!(prune_queued(&mut e, started + 30 * MINUTE, started).dropped, 0);
        assert_eq!(e.queued, vec![started + 10 * MINUTE]);
        let r = prune_queued(&mut e, started + 10 * MINUTE + MAX_CATCH_UP_AGE_MS + 1, started);
        assert!(r.stale && e.queued.is_empty());
        // a window late by less than two minutes (Mini restarted at once) is redelivered, even under skip
        let mut e = durable(Missed::Skip, None, started + H);
        e.queued = vec![started - MINUTE];
        assert_eq!(prune_queued(&mut e, started + 1_000, started).dropped, 0);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_steady_stream_of_host_events_does_not_stop_the_ticks() {
        let (tx, events) = tokio::sync::broadcast::channel::<Arc<Event>>(64);
        let (stop_tx, stop) = tokio::sync::watch::channel(false);
        let ticks = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = ticks.clone();
        // a "minute" of 400 ms, woken 200 ms past each boundary; an event every 100 ms, none of which asks for a tick
        let looping = tokio::spawn(async move {
            ticker(400, 200, events, stop, |_| false, &Changes::default(), None, move || {
                counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                None
            })
            .await
        });
        let noisy = tokio::spawn(async move {
            for _ in 0..30 {
                let _ = tx.send(Arc::new(Event::new("storage.changed", json!({}))));
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            tx
        });
        let _tx = noisy.await.unwrap();
        let _ = stop_tx.send(true);
        looping.await.unwrap();
        // 3 s of 400 ms periods (about 7 boundaries): they tick, the events only woke the loop in between. Before the deadline was
        // kept across wake-ups, none did; the bound leaves room for a loaded machine.
        let n = ticks.load(std::sync::atomic::Ordering::SeqCst);
        assert!(n >= 3, "only {n} ticks in 3 s of 400 ms periods under a steady stream of events");
    }

    /// "Uninstalled" takes a schedule away for good, so nothing less may look like it.
    #[test]
    fn a_schedule_waits_for_an_app_whose_record_cannot_be_read_and_goes_with_one_that_was_removed() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None };
        apps::begin_install(state, apps::local_package_bytes("dev.mini.notes").unwrap(), scope, "local", false, true).unwrap();
        let mut e = durable(Missed::Once, None, MON);
        (e.app_id, e.context) = ("dev.mini.notes".into(), state.current_context().unwrap());
        assert!(visible(state, &e).is_ok());
        let sql = |sql: &str| {
            rusqlite::Connection::open(dir.path().join("mini.db")).unwrap().execute(sql, []).unwrap();
            state.store.invalidate_app_cache();
        };
        sql("UPDATE apps SET manifest_json = '{}' WHERE id = 'dev.mini.notes'");
        assert!(matches!(visible(state, &e), Err(NotHere::Unknown(_))));
        sql("DELETE FROM apps WHERE id = 'dev.mini.notes'");
        assert!(matches!(visible(state, &e), Err(NotHere::Gone(_))));
    }

    #[test]
    fn a_leap_day_comes_again_and_a_day_that_never_comes_is_none() {
        let at = |s: &str| s.parse::<jiff::Timestamp>().unwrap().as_millisecond();
        let leap = Spec::Cron { expr: "0 9 29 2 *".into() };
        assert_eq!(next_after(&leap, 0, at("2028-02-29T09:00:00Z")), Some(at("2032-02-29T09:00:00Z")));
        assert_eq!(next_after(&Spec::Cron { expr: "0 9 30 2 *".into() }, 0, MON), None);
    }

    #[test]
    fn every_rounds_to_minutes() {
        let s = Spec::Every { minutes: 5 };
        assert_eq!(next_after(&s, 0, MON + 30_000), Some(MON + 5 * MINUTE));
        assert_eq!(next_after(&s, 0, MON + 5 * MINUTE), Some(MON + 10 * MINUTE));
    }

    #[test]
    fn daily_and_weekdays_in_local_time() {
        let s = parse_spec(&json!({ "daily": "8:30", "weekdays": true })).unwrap();
        assert_eq!(s, Spec::Daily { at: "08:30".into(), days: vec![1, 2, 3, 4, 5] });
        assert_eq!(describe(&s), "Weekdays at 08:30");
        // India (+5:30): Monday 08:30 local = Monday 03:00 UTC.
        assert_eq!(next_after(&s, 330, MON), Some(MON + 3 * 60 * MINUTE));
        // From Friday 04:00 UTC, the next one is Monday.
        let fri = MON + 4 * 86_400_000 + 4 * 60 * MINUTE;
        assert_eq!(next_after(&s, 330, fri), Some(MON + 7 * 86_400_000 + 3 * 60 * MINUTE));
    }

    #[test]
    fn calendar_keeps_future_slots_without_worker_completion() {
        let first = 1_766_560_200_000;
        let second = first + 25 * 60 * MINUTE;
        let spec = parse_spec(&json!({"cron": "0 9 1 7 *", "calendarSlots": [first, second]})).unwrap();
        assert_eq!(next_after(&spec, 0, first - 1), Some(first));
        assert_eq!(next_after(&spec, 0, first + 1_000), Some(second));
        assert_eq!(next_after(&spec, 0, second), Some(second + 60 * MINUTE));
        assert_eq!(spec, Spec::Calendar { slots: vec![first, second], fallback_cron: Some("0 9 1 7 *".into()) });
        assert!(parse_spec(&json!({"cron": "0 9 1 7 *", "calendarSlots": [second, first]})).is_err());
        assert!(parse_spec(&json!({"cron": "0 9 1 7 *", "calendarSlots": [first], "calendarFallbackCron": "bad"})).is_err());
    }

    #[test]
    fn persisted_calendar_has_a_baseline_readable_cron_and_occurrence_cursor() {
        #[derive(Deserialize)]
        #[serde(tag = "kind", rename_all = "camelCase")]
        enum BaselineSpec {
            Cron { expr: String },
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct BaselineEntry {
            spec: BaselineSpec,
            next_at: Option<i64>,
            queued: Vec<i64>,
        }

        let last = MON + 9 * HOUR;
        let refresh = last + HOUR;
        let mut e = durable(Missed::Once, None, last);
        e.spec = parse_spec(&json!({
            "cron": "0 9 2 11 *", "calendarSlots": [last], "calendarFallbackCron": "0 9 * * 1-5",
        })).unwrap();
        e.queued = vec![last - 24 * HOUR];
        e.calendar_queue = Some(CalendarQueue::default());
        let baseline: BaselineEntry = serde_json::from_value(encode_entry(&e).unwrap()).unwrap();
        assert_eq!(baseline.next_at, Some(last));

        e.next_at = Some(refresh);
        e.calendar_queue.as_mut().unwrap().refresh_at = Some(refresh);
        let raw = encode_entry(&e).unwrap();
        let baseline: BaselineEntry = serde_json::from_value(raw.clone()).unwrap();
        let BaselineSpec::Cron { expr } = baseline.spec;
        assert_eq!(expr, "0 9 * * 1-5");
        assert_eq!(baseline.next_at, Some(last + 24 * HOUR));
        assert_eq!(baseline.queued, e.queued);
        assert_eq!(e.view()["spec"], json!({ "kind": "calendar", "slots": [last] }));
        assert!(same_entry(&decode_entry(raw.clone()).unwrap(), &e));

        // An old Host that writes the row back drops the optional fields. The new Host
        // still reads the remaining cron and real queue when the profile returns.
        let mut rewritten = raw;
        let fields = rewritten.as_object_mut().unwrap();
        fields.remove("calendar");
        fields.remove("calendarQueue");
        let restored = decode_entry(rewritten).unwrap();
        assert_eq!(restored.spec, Spec::Cron { expr });
        assert_eq!(restored.next_at, Some(last + 24 * HOUR));
        assert_eq!(restored.queued, e.queued);

        e.enabled = false;
        e.next_at = None;
        let baseline: BaselineEntry = serde_json::from_value(encode_entry(&e).unwrap()).unwrap();
        assert_eq!(baseline.next_at, None);
    }

    #[test]
    fn calendar_only_rows_gain_a_fallback_when_registered_again() {
        let mut legacy = durable(Missed::Once, None, MON);
        legacy.spec = Spec::Calendar { slots: vec![MON], fallback_cron: None };
        let raw = encode_entry(&legacy).unwrap();
        assert_eq!(raw["spec"], json!({ "kind": "calendar", "slots": [MON] }));
        assert!(raw.get("calendar").is_none());

        let mut e = decode_entry(raw).unwrap();
        let spec = parse_spec(&json!({
            "cron": "0 0 2 11 *", "calendarSlots": [MON], "calendarFallbackCron": "0 0 * * *",
        })).unwrap();
        assert_ne!(e.spec, spec);
        assert_eq!(kept_next(Some(&e), &spec, 0, true, MON + MINUTE), Some(MON));
        e.spec = spec;
        let raw = encode_entry(&e).unwrap();
        assert_eq!(raw["spec"], json!({ "kind": "cron", "expr": "0 0 * * *" }));
        assert_eq!(raw["nextAt"], MON);
        assert!(same_entry(&decode_entry(raw).unwrap(), &e));
    }

    #[test]
    fn calendar_catch_up_keeps_real_occurrences_under_each_missed_policy() {
        let last = MON + MINUTE;
        let refresh = last + 3 * HOUR;
        let now = refresh + 5 * MINUTE;
        for (policy, want) in [
            (Missed::Skip, vec![]),
            (Missed::Once, vec![last]),
            (Missed::Each, vec![MON, last]),
        ] {
            let mut e = durable(policy, Some(2), MON);
            e.spec = Spec::Calendar { slots: vec![MON, last], fallback_cron: None };
            let recorded = record_due(&mut e, now, false, None);
            assert_eq!(recorded.dropped, 2 - want.len());
            assert_eq!(e.queued, want);
            assert_eq!(e.next_at, Some(refresh + HOUR));
            assert_eq!(prune_queued(&mut e, now, now).dropped, 0);
            assert_eq!(e.calendar_queue.unwrap().refresh_at, Some(refresh));
        }
    }

    #[test]
    fn legacy_calendar_queue_recovers_hourly_refresh_without_losing_rotated_out_slots() {
        let mut legacy = durable(Missed::Once, None, MON + 2 * HOUR);
        legacy.spec = Spec::Calendar { slots: vec![MON], fallback_cron: None };
        legacy.queued = vec![MON - MINUTE, MON + HOUR];
        let mut e = decode_entry(serde_json::to_value(legacy).unwrap()).unwrap();
        assert_eq!(e.queued, vec![MON - MINUTE]);
        assert_eq!(e.queued_wake(), Some(Wake::Occurrence(MON - MINUTE)));
        assert_eq!(e.view()["queued"], json!([MON - MINUTE]));
        assert!(e.view().get("calendarQueue").is_none());
        e.queued.clear();
        assert_eq!(e.queued_wake(), Some(Wake::CalendarRefresh(MON + HOUR)));
    }

    #[test]
    fn cron_lite() {
        let c = Cron::parse("*/15 9-17 * * 1-5").unwrap();
        let s = Spec::Cron { expr: "*/15 9-17 * * 1-5".into() };
        assert_eq!(next_after(&s, 0, MON), Some(MON + 9 * 60 * MINUTE));
        assert_eq!(next_after(&s, 0, MON + 9 * 60 * MINUTE), Some(MON + (9 * 60 + 15) * MINUTE));
        assert!(c.day_matches(2, 1));
        assert!(!c.day_matches(1, 0));
        // Sunday as 7; day-of-month OR day-of-week when both are given.
        assert_eq!(Cron::parse("0 0 * * 7").unwrap().dow, 1);
        let both = Cron::parse("0 0 1 * 1").unwrap();
        assert!(both.day_matches(1, 3) && both.day_matches(9, 1) && !both.day_matches(9, 2));
        for bad in ["* * * *", "60 * * * *", "* 24 * * *", "*/0 * * * *", "a * * * *", "5-1 * * * *"] {
            assert!(Cron::parse(bad).is_err(), "{bad}");
        }
        // Feb 30 never exists: no next run.
        assert_eq!(next_after(&Spec::Cron { expr: "0 0 30 2 *".into() }, 0, MON), None);
    }

    #[test]
    fn spec_args() {
        assert_eq!(parse_spec(&json!({ "every": "2h" })).unwrap(), Spec::Every { minutes: 120 });
        assert_eq!(parse_spec(&json!({ "every": 1 })).unwrap(), Spec::Every { minutes: 1 });
        assert_eq!(describe(&Spec::Every { minutes: 1 }), "Every minute");
        let cron = |expr: &str| describe(&Spec::Cron { expr: expr.into() });
        assert_eq!(cron("5 9 1 * *"), "Every month on day 1 at 09:05");
        assert_eq!(cron("0 18 28-31 * *"), "Every month on days 28 to 31 at 18:00");
        assert_eq!(cron("0 9-18 * * 1,2,3,4,5"), "Every hour from 09:00 to 18:00, weekdays");
        assert_eq!(cron("*/15 9-17 * * *"), "Every 15 minutes from 09:00 to 18:00");
        assert_eq!(cron("0 0-23/3 * * 1"), "Every 3 hours, Mon");
        assert_eq!(cron("5 9-18 * * *"), "Cron 5 9-18 * * *");
        assert_eq!(cron("0 9 1 1 *"), "Cron 0 9 1 1 *");
        assert_eq!(cron("*/5 9 1 * *"), "Cron */5 9 1 * *");
        assert_eq!(describe(&Spec::Every { minutes: 120 }), "Every 2 hours");
        assert!(parse_spec(&json!({ "every": 0 })).is_err());
        assert!(parse_spec(&json!({ "every": "8d" })).is_err());
        assert!(parse_spec(&json!({})).is_err());
        assert!(parse_spec(&json!({ "every": 5, "daily": "08:00" })).is_err());
        assert!(parse_spec(&json!({ "daily": "25:00" })).is_err());
        assert!(parse_spec(&json!({ "daily": "08:00", "days": [9] })).is_err());
    }

    // ------------------------------------------------------------ store round trips and firing times

    fn test_host() -> (tempfile::TempDir, S) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        (dir, state)
    }

    fn db_calls<R>(f: impl FnOnce() -> R) -> (R, (u32, u32)) {
        DB_CALLS.with(|c| c.set((0, 0)));
        let out = f();
        (out, DB_CALLS.with(|c| c.get()))
    }

    // Monday 09:00 UTC, 200 ms past the minute: where the minute tick lands.
    const T0: i64 = MON + 9 * HOUR + 200;

    fn mixed(i: usize) -> Entry {
        let (spec, tz, next_at, missed, enabled, catch_up) = match i {
            0..=19 => {
                let minutes = [1, 5, 15, 30, 60, 90, 120, 240][i % 8];
                (Spec::Every { minutes }, 0, Some(T0 + (i as i64 * 7 % 50 - 10) * MINUTE), None, true, i.is_multiple_of(3).then_some(false))
            }
            20..=29 => {
                let spec = Spec::Daily { at: format!("{:02}:{:02}", i % 24, (i * 7) % 60), days: if i.is_multiple_of(2) { vec![1, 2, 3, 4, 5] } else { vec![] } };
                let tz = if i.is_multiple_of(3) { 330 } else { 0 };
                let next = next_after(&spec, tz, T0 - 20 * HOUR);
                (spec, tz, next, None, true, None)
            }
            30..=39 => {
                let spec = Spec::Cron { expr: ["*/10 * * * *", "0 * * * *", "30 9 * * 1-5", "15 */2 * * *", "0 0 * * *"][i % 5].into() };
                let next = next_after(&spec, 0, T0 - 3 * HOUR);
                (spec, 0, next, None, true, None)
            }
            40..=44 => {
                let missed = [Missed::Once, Missed::Each, Missed::Skip][i % 3];
                (Spec::Every { minutes: if i.is_multiple_of(2) { 60 } else { 30 } }, 0, Some(T0 - (i as i64 - 40) * HOUR), Some(missed), true, None)
            }
            _ => (Spec::Every { minutes: 5 }, 0, Some(T0), None, false, None),
        };
        Entry {
            id: format!("r{i:02}"), app_id: "a".into(), context: Context::default(), label: None, spec, tz_offset_minutes: tz, catch_up,
            action: "a.b.v1".into(), input: json!({}), enabled, created_at: 0, updated_at: 0, next_at, last_at: None, last_status: None,
            last_error: None, last_invocation: None, runs: 0, pause_after_failures: None, consecutive_failures: 0, paused_reason: None,
            missed, missed_cap: (i == 43).then_some(3), queued: Vec::new(), calendar_queue: None,
        }
    }

    fn seed(state: &S, n: usize, f: impl Fn(usize) -> Entry) {
        for i in 0..n {
            save(state, &f(i)).unwrap();
        }
        reindex(state).unwrap();
    }

    /// Everything the scheduler keeps, one line per kv row, in key order.
    fn snapshot(state: &S) -> String {
        state.store.kv_get_prefix(NAMESPACE, "").unwrap().into_iter().map(|(k, v)| format!("{k}={v}\n")).collect()
    }

    fn fnv(s: &str) -> u64 {
        s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3))
    }

    /// 50 mixed routines (intervals, daily, weekday, cron, durable under each missed policy, switched off), ticked every
    /// minute for four hours, after a 10-hour gap and after a 30-hour gap: which tick started runs and every row afterwards.
    #[tokio::test]
    async fn fifty_mixed_routines_come_due_at_the_same_ticks() {
        let (_dir, state) = test_host();
        seed(&state, 50, mixed);
        let sched = Scheduler::new(state.clone());
        let mut instants: Vec<i64> = (0..240).map(|m| T0 + m * MINUTE).collect();
        instants.extend((0..30).map(|m| T0 + 10 * HOUR + m * MINUTE));
        instants.extend((0..5).map(|m| T0 + 40 * HOUR + m * MINUTE));
        let mut fired = Vec::new();
        let mut trace = String::new();
        for &at in &instants {
            let n = sched.tick(at).len();
            if n > 0 {
                fired.push(((at - T0) / MINUTE, n));
            }
            trace.push_str(&snapshot(&state));
        }
        // Recorded with the scheduler as it was before ticks read every entry in one query (one `kv_get` per entry):
        // the same ticks start the same runs, and every row (`nextAt`, `queued`, `~next`) is the same after each tick.
        let expected = [(0, 19), (1, 2), (2, 1), (3, 1), (4, 1), (5, 1), (9, 1), (10, 1), (11, 1), (16, 1), (17, 1), (18, 1), (23, 1), (24, 1), (25, 1), (30, 2), (31, 1), (32, 1), (38, 1), (39, 1)];
        assert_eq!(fired, expected);
        assert_eq!(fnv(&trace), 0x2ab4_4b8e_171a_9fed, "rows after each tick");
    }

    /// `realign_all` writes only the entries `realign` moves, and leaves every entry as realigning each one did.
    #[tokio::test]
    async fn realign_all_moves_the_same_entries_as_realigning_each() {
        let (_dir, state) = test_host();
        seed(&state, 50, mixed);
        let at = T0 - 2 * HOUR; // the clock put back two hours
        let mut expected: Vec<(String, Option<i64>)> = load_all(&state, "e").unwrap().into_iter().map(|(k, mut e)| {
            realign(&mut e, at);
            (k, e.next_at)
        }).collect();
        let moved = expected.iter().zip(load_all(&state, "e").unwrap()).filter(|(x, (_, e))| x.1 != e.next_at).count() as u32;
        let (_, calls) = db_calls(|| Scheduler::new(state.clone()).realign_all(at));
        let got: Vec<(String, Option<i64>)> = load_all(&state, "e").unwrap().into_iter().map(|(k, e)| (k, e.next_at)).collect();
        expected.sort();
        assert_eq!(got, expected);
        assert!(moved > 0);
        assert_eq!(calls, (1 + moved + 1, moved + 1), "one query, then a read and a write per moved entry, then the index");
    }

    /// Store round trips of the scheduler's synchronous paths with 50 routines (spawned runs are not counted).
    #[tokio::test]
    async fn store_round_trips_with_fifty_routines() {
        let plain = |i: usize| Entry { missed: None, enabled: true, next_at: Some(T0 + (60 + i as i64) * MINUTE), ..mixed(i % 20) };
        let (_dir, state) = test_host();
        seed(&state, 50, |i| Entry { id: format!("p{i:02}"), ..plain(i) });
        let sched = Scheduler::new(state.clone());
        let (_, idle) = db_calls(|| sched.tick(T0));
        let (_, due) = db_calls(|| sched.tick(T0 + 60 * MINUTE));
        let (_, count) = db_calls(|| enabled_count(&state));
        let (_, realign) = db_calls(|| sched.realign_all(T0 + 61 * MINUTE));
        let (_, index) = db_calls(|| reindex(&state));
        let (_dir2, state2) = test_host();
        seed(&state2, 50, |i| Entry { id: format!("d{i:02}"), missed: Some(Missed::Once), ..plain(i) });
        let sched2 = Scheduler::new(state2.clone());
        let (_, durable) = db_calls(|| sched2.tick(T0 + 60 * MINUTE));
        eprintln!("ROUNDTRIPS (reads, writes): idle tick {idle:?}, tick with 1 due {due:?}, tick with 1 durable due {durable:?}, enabled_count {count:?}, realign_all {realign:?}, reindex {index:?}");
        // Before: idle (1, 0), due (103, 2), durable due (204, 2), enabled_count (51, 0), realign_all (124, 51), reindex (51, 1).
        assert_eq!(idle, (1, 0));
        assert_eq!(due, (4, 2), "~next, all entries, the due one again, the index; its move and the index written");
        assert_eq!(durable, (4, 2), "~next, all entries, the due one's compare-and-swap, the index");
        assert_eq!(count, (1, 0));
        assert_eq!(index, (1, 1));
        assert!(realign.0 < 30 && realign.1 < 30, "{realign:?}");
    }

    fn counting(ticks: &Arc<std::sync::atomic::AtomicUsize>, answer: Option<u64>) -> impl FnMut() -> Option<u64> {
        let ticks = ticks.clone();
        move || {
            ticks.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            answer
        }
    }

    /// With no routine the minute loop sleeps until one is set (it woke 60 times an hour before), and a `set` sends it back to
    /// the minute boundaries: the first tick after it is at the boundary, not at once, so a new routine runs when it did.
    #[tokio::test(start_paused = true)]
    async fn with_no_routine_the_loop_sleeps_until_one_is_set() {
        let (_tx, events) = tokio::sync::broadcast::channel::<Arc<Event>>(4);
        let (stop_tx, stop) = tokio::sync::watch::channel(false);
        let ticks = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let changes = Arc::new(Changes::default());
        let (c, tick) = (changes.clone(), counting(&ticks, None));
        let looping = tokio::spawn(async move { ticker(MINUTE, 200, events, stop, |_| false, &c, Some(0), tick).await });
        tokio::time::sleep(Duration::from_secs(3600)).await;
        let idle_hour = ticks.load(std::sync::atomic::Ordering::SeqCst);
        // a `set`: counted, then the wake
        changes.n.fetch_add(1, Ordering::SeqCst);
        changes.wake.notify_waiters();
        tokio::time::sleep(Duration::from_millis(1)).await;
        let at_once = ticks.load(std::sync::atomic::Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis((MINUTE + 300) as u64)).await;
        let after_a_minute = ticks.load(std::sync::atomic::Ordering::SeqCst);
        let _ = stop_tx.send(true);
        looping.await.unwrap();
        eprintln!("WAKEUPS per hour with 0 routines: {idle_hour}");
        assert_eq!(idle_hour, 0, "no timer while nothing is scheduled");
        assert_eq!(at_once, 0, "a set does not tick at once; the next boundary does");
        assert!(after_a_minute >= 1, "the boundary after the set ticks");
    }

    /// A `set` that lands after the tick looked (found nothing) but before the loop parked is not lost: the count moved, so
    /// the loop keeps its boundaries instead of sleeping for good.
    #[tokio::test(start_paused = true)]
    async fn a_set_between_the_look_and_the_park_is_not_lost() {
        let (_tx, events) = tokio::sync::broadcast::channel::<Arc<Event>>(4);
        let (stop_tx, stop) = tokio::sync::watch::channel(false);
        let ticks = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let changes = Arc::new(Changes::default());
        // the start saw count 0 and nothing scheduled; a `set` then bumped the count with nobody waiting to be woken
        changes.n.fetch_add(1, Ordering::SeqCst);
        let (c, tick) = (changes.clone(), counting(&ticks, None));
        let looping = tokio::spawn(async move { ticker(MINUTE, 200, events, stop, |_| false, &c, Some(0), tick).await });
        tokio::time::sleep(Duration::from_millis((3 * MINUTE + 1_000) as u64)).await;
        let _ = stop_tx.send(true);
        looping.await.unwrap();
        assert!(ticks.load(std::sync::atomic::Ordering::SeqCst) >= 3, "it kept ticking at the boundaries");
    }

    /// A pause that ends wakes a parked loop at once (what durable schedules kept runs then), and stop ends it.
    #[tokio::test(start_paused = true)]
    async fn a_parked_loop_still_ticks_for_resume_and_stops() {
        let (tx, events) = tokio::sync::broadcast::channel::<Arc<Event>>(4);
        let (stop_tx, stop) = tokio::sync::watch::channel(false);
        let ticks = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let changes = Arc::new(Changes::default());
        let (c, tick) = (changes.clone(), counting(&ticks, Some(0)));
        let looping = tokio::spawn(async move { ticker(MINUTE, 200, events, stop, |e| e.kind == "resume", &c, Some(0), tick).await });
        tokio::time::sleep(Duration::from_secs(600)).await;
        let _ = tx.send(Arc::new(Event::new("storage.changed", json!({}))));
        tokio::time::sleep(Duration::from_millis(1)).await;
        assert_eq!(ticks.load(std::sync::atomic::Ordering::SeqCst), 0, "other events do not tick");
        let _ = tx.send(Arc::new(Event::new("resume", json!({}))));
        tokio::time::sleep(Duration::from_millis(1)).await;
        assert_eq!(ticks.load(std::sync::atomic::Ordering::SeqCst), 1, "a resume ticks at once");
        tokio::time::sleep(Duration::from_secs(600)).await;
        assert_eq!(ticks.load(std::sync::atomic::Ordering::SeqCst), 1, "still nothing scheduled: parked again");
        let _ = stop_tx.send(true);
        tokio::time::timeout(Duration::from_secs(1), looping).await.expect("stop ends a parked loop").unwrap();
    }

    /// `reindex` moves the per-host count only when something is scheduled; the parked loop needs nothing else.
    #[tokio::test]
    async fn reindex_wakes_the_loop_only_when_something_is_scheduled() {
        let (_dir, state) = test_host();
        let changes = changes_for(&state);
        reindex(&state).unwrap();
        assert_eq!(changes.n.load(Ordering::SeqCst), 0);
        save(&state, &Entry { enabled: false, ..mixed(0) }).unwrap();
        reindex(&state).unwrap();
        assert_eq!(changes.n.load(Ordering::SeqCst), 0, "a switched-off routine schedules nothing");
        save(&state, &mixed(1)).unwrap();
        reindex(&state).unwrap();
        assert_eq!(changes.n.load(Ordering::SeqCst), 1);
        let (_dir2, other) = test_host();
        assert_eq!(changes_for(&other).n.load(Ordering::SeqCst), 0, "per host");
    }

    /// Before: a removed routine reached the desktop's counts only as `schedule.removed` log wording.
    #[test]
    fn removing_a_schedule_announces_background_changed_once() {
        let (_dir, state) = test_host();
        let manifest = mini_contract::Manifest {
            schema: "mini.app/v1".into(),
            id: "com.test.s".into(),
            name: "App S".into(),
            version: "1.0.0".into(),
            publisher: mini_contract::Publisher { id: "com.test".into(), name: "Somebody".into() },
            description: "x".repeat(200),
            ..Default::default()
        };
        state
            .store
            .app_upsert(&mini_contract::InstalledApp {
                id: "com.test.s".into(),
                version: "1.0.0".into(),
                manifest: manifest.into(),
                scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
                enabled: true,
                required: false,
                source: "file".into(),
                sha256: "0".repeat(64),
                installed_at: now_ms(),
                dir: std::env::temp_dir().join("mini-schedule-test-not-used"),
            })
            .unwrap();
        let ctx = state.current_context().unwrap();
        let mut e = mixed(0);
        e.app_id = "com.test.s".into();
        e.context = ctx.clone();
        save(&state, &e).unwrap();
        let mut rx = state.events.subscribe();
        assert_eq!(handle(&state, "com.test.s", &ctx, "remove", &json!({ "id": e.id })).unwrap()["removed"], true);
        assert_eq!(handle(&state, "com.test.s", &ctx, "remove", &json!({ "id": e.id })).unwrap()["removed"], false);
        let seen: Vec<Value> = std::iter::from_fn(|| rx.try_recv().ok())
            .filter(|ev| ev.kind == crate::background::CHANGED_EVENT)
            .map(|ev| Value::Object(ev.payload.clone()))
            .collect();
        assert_eq!(seen, [json!({ "what": "schedule" })], "one for the removal, none for removing nothing");
    }
}
