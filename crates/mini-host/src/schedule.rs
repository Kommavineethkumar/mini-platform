//! Host scheduler: the `schedule` capability (CONTRACT § 3, HOST_API § Capabilities).
//!
//! An app schedules one of its **own worker actions** to run every N minutes/hours, daily at a time
//! (optionally on some weekdays), or on a small cron expression. Entries live in the host's SQLite
//! kv under the namespace `core:schedule`, keyed per app × workspace. While Mini runs, one tokio
//! task wakes at each minute boundary (never more than once a minute). When idle it reads a single
//! kv row (the earliest due time) and goes back to sleep. Due entries are invoked through the normal
//! dispatcher as `Actor::App { app_id }` in the context they were created in, so rules and approvals
//! apply, and every run is written to the activity log (`schedule.run`).
//!
//! Times: `daily` and `cron` are evaluated in local time given as `tzOffsetMinutes` (minutes east of
//! UTC, e.g. 330 for India); the UI sends its current offset on every `set`. Daylight-saving changes
//! move a run by an hour until the app sets the schedule again.

use crate::state::{HostState, S};
use crate::{apps, dispatch};
use mini_contract::{
    now_ms, Actor, BoxFuture, CapCall, CapOutput, Capability, Context, Event, Handler, InvokeRequest, InvokeResponse,
    MiniError, MiniResult, SideEffect,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;

pub const CAPABILITY: &str = "schedule";
pub const OPS: &[&str] = &["set", "list", "remove"];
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
}

impl Entry {
    fn key(&self) -> String {
        entry_key(&self.app_id, &self.context.workspace, &self.id)
    }
    /// The JSON apps see: the entry plus a plain-words `describe`.
    pub fn view(&self) -> Value {
        let mut v = serde_json::to_value(self).unwrap_or(Value::Null);
        v["describe"] = Value::String(describe(&self.spec));
        v["workspace"] = Value::String(self.context.workspace.clone());
        v
    }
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
        Spec::Cron { expr } => format!("Cron {expr}"),
    }
}

fn plural(n: i64, unit: &str) -> String {
    if n == 1 {
        format!("Every {unit}")
    } else {
        format!("Every {n} {unit}s")
    }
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

/// The schedule spec from `set` args: exactly one of `every`, `daily` (+ `days`/`weekdays`), `cron`.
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
        let limit = after + 400 * 24 * 60;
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

/// (year, month 1–12, day 1–31) of a day count since 1970-01-01 (Howard Hinnant's algorithm).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// The first run strictly after `from` (unix ms), on a minute boundary.
pub fn next_after(spec: &Spec, tz_offset_minutes: i32, from: i64) -> Option<i64> {
    match spec {
        Spec::Every { minutes } => Some(from.div_euclid(MINUTE) * MINUTE + minutes * MINUTE),
        Spec::Daily { at, days } => next_cron(&Cron::from_daily(at, days).ok()?, tz_offset_minutes, from),
        Spec::Cron { expr } => next_cron(&Cron::parse(expr).ok()?, tz_offset_minutes, from),
    }
}

fn next_cron(c: &Cron, off: i32, from: i64) -> Option<i64> {
    let local = from.div_euclid(MINUTE) + off as i64;
    c.next_local_minute(local).map(|t| (t - off as i64) * MINUTE)
}

// ---------------------------------------------------------------- storage

fn load(state: &HostState, key: &str) -> MiniResult<Option<Entry>> {
    Ok(state.store.kv_get(NAMESPACE, key)?.and_then(|v| serde_json::from_value(v).ok()))
}

fn save(state: &HostState, e: &Entry) -> MiniResult<()> {
    state.store.kv_set(NAMESPACE, &e.key(), &serde_json::to_value(e).map_err(|x| MiniError::internal(x.to_string()))?)
}

fn all_keys(state: &HostState, prefix: &str) -> MiniResult<Vec<String>> {
    state.store.kv_list(NAMESPACE, prefix)
}

/// Recompute the earliest due time over every entry (the idle tick reads only this).
fn reindex(state: &HostState) -> MiniResult<Option<i64>> {
    let mut min: Option<i64> = None;
    for k in all_keys(state, "e")? {
        if let Some(e) = load(state, &k)? {
            if e.enabled {
                if let Some(n) = e.next_at {
                    min = Some(min.map_or(n, |m| m.min(n)));
                }
            }
        }
    }
    match min {
        Some(at) => state.store.kv_set(NAMESPACE, NEXT_KEY, &json!({ "at": at }))?,
        None => {
            state.store.kv_delete(NAMESPACE, NEXT_KEY)?;
        }
    }
    Ok(min)
}

fn next_due(state: &HostState) -> MiniResult<Option<i64>> {
    Ok(state.store.kv_get(NAMESPACE, NEXT_KEY)?.and_then(|v| v["at"].as_i64()))
}

// ---------------------------------------------------------------- ops

fn str_arg<'a>(args: &'a Value, k: &str) -> Option<&'a str> {
    args.get(k).and_then(|v| v.as_str())
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':'))
}

/// Run one op for `app_id` in `ctx`. The caller must already be the app itself (`Actor::App`).
pub fn handle(state: &HostState, app_id: &str, ctx: &Context, op: &str, args: &Value) -> MiniResult<Value> {
    let app = apps::visible_app(state, ctx, app_id)?.ok_or_else(|| MiniError::forbidden("This app is not installed here."))?;
    if !app.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", app.manifest.name)));
    }
    match op {
        "list" => {
            let mut list: Vec<Entry> = Vec::new();
            for k in all_keys(state, &scope_prefix(app_id, &ctx.workspace))? {
                if let Some(e) = load(state, &k)? {
                    list.push(e);
                }
            }
            list.sort_by_key(|e| (e.next_at.unwrap_or(i64::MAX), e.created_at));
            Ok(json!({ "schedules": list.iter().map(Entry::view).collect::<Vec<_>>() }))
        }
        "remove" => {
            let id = str_arg(args, "id").filter(|i| valid_id(i)).ok_or_else(|| MiniError::invalid("id is required"))?;
            let removed = state.store.kv_delete(NAMESPACE, &entry_key(app_id, &ctx.workspace, id))?;
            reindex(state)?;
            if removed {
                state.log(&Actor::App { app_id: app_id.into() }, Some(app_id), "schedule.removed", None, format!("{} removed a schedule ({id})", app.manifest.name), "ok", json!({ "schedule": id }), None, Some(ctx));
            }
            Ok(json!({ "removed": removed }))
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
            let spec = parse_spec(args)?;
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
            let existing = load(state, &key)?;
            if existing.is_none() && all_keys(state, &scope_prefix(app_id, &ctx.workspace))?.len() >= MAX_PER_APP {
                return Err(MiniError::invalid(format!("An app can keep at most {MAX_PER_APP} schedules per workspace.")));
            }
            let now = now_ms();
            let next_at = if enabled { next_after(&spec, tz, now) } else { None };
            if enabled && next_at.is_none() {
                return Err(MiniError::invalid("That schedule never runs."));
            }
            let e = Entry {
                id: id.into(),
                app_id: app_id.into(),
                context: ctx.clone(),
                label,
                spec,
                tz_offset_minutes: tz,
                action: action.into(),
                input,
                enabled,
                created_at: existing.as_ref().map_or(now, |x| x.created_at),
                updated_at: now,
                next_at,
                last_at: existing.as_ref().and_then(|x| x.last_at),
                last_status: existing.as_ref().and_then(|x| x.last_status.clone()),
                last_error: existing.as_ref().and_then(|x| x.last_error.clone()),
                last_invocation: existing.as_ref().and_then(|x| x.last_invocation.clone()),
                runs: existing.as_ref().map_or(0, |x| x.runs),
            };
            save(state, &e)?;
            reindex(state)?;
            state.log(
                &Actor::App { app_id: app_id.into() },
                Some(app_id),
                "schedule.set",
                Some(action),
                format!("{} scheduled {} ({})", app.manifest.name, e.label.as_deref().unwrap_or(&def.title), describe(&e.spec)),
                "ok",
                json!({ "schedule": id, "enabled": enabled, "nextAt": next_at }),
                None,
                Some(ctx),
            );
            Ok(json!({ "schedule": e.view() }))
        }
        other => Err(MiniError::not_found(format!("schedule has no operation {other}."))),
    }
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

/// The same ops as a capability provider, used once `schedule` is a contract capability (then
/// `caps::call` checks the declaration and routes workers here too).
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
            let app_id = match &call.actor {
                Actor::App { app_id } if call.app_id.as_deref().is_none_or(|a| a == app_id) => app_id.clone(),
                _ => return Err(MiniError::forbidden("Only the app itself can manage its schedules.")),
            };
            handle(&state, &app_id, &call.context, &call.op, &call.args).map(CapOutput::Json)
        })
    }
}

// ---------------------------------------------------------------- the loop

/// The ticking side. Cheap to clone; one per running host.
#[derive(Clone)]
pub struct Scheduler {
    state: S,
    running: Arc<Mutex<HashSet<String>>>,
}

impl Scheduler {
    pub fn new(state: S) -> Self {
        Self { state, running: Arc::new(Mutex::new(HashSet::new())) }
    }

    /// One task, woken at each minute boundary until `stop` turns true.
    pub fn spawn(&self, mut stop: tokio::sync::watch::Receiver<bool>) {
        let me = self.clone();
        tokio::spawn(async move {
            if let Err(e) = reindex(&me.state) {
                tracing::warn!(error = %e, "scheduler: could not read schedules");
            }
            loop {
                let now = now_ms();
                // Wake just after the next minute boundary (never more than once a minute).
                let wait = MINUTE - now.rem_euclid(MINUTE) + 200;
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(wait as u64)) => {}
                    _ = stop.changed() => break,
                }
                if *stop.borrow() {
                    break;
                }
                me.tick(now_ms());
            }
        });
    }

    /// Fire everything due at `now`. Returns the spawned runs (tests await them).
    pub fn tick(&self, now: i64) -> Vec<tokio::task::JoinHandle<()>> {
        match self.tick_inner(now) {
            Ok(h) => h,
            Err(e) => {
                tracing::warn!(error = %e, "scheduler tick failed");
                Vec::new()
            }
        }
    }

    fn tick_inner(&self, now: i64) -> MiniResult<Vec<tokio::task::JoinHandle<()>>> {
        // Idle path: one kv read.
        match next_due(&self.state)? {
            Some(at) if at <= now + 1_000 => {}
            _ => return Ok(Vec::new()),
        }
        let mut handles = Vec::new();
        for k in all_keys(&self.state, "e")? {
            let Some(mut e) = load(&self.state, &k)? else { continue };
            let Some(due) = e.next_at.filter(|n| e.enabled && *n <= now + 1_000) else { continue };
            // Move on before running, so a crash or a slow run never fires it twice.
            e.next_at = next_after(&e.spec, e.tz_offset_minutes, now.max(due));
            save(&self.state, &e)?;
            if !self.running.lock().unwrap().insert(k.clone()) {
                self.state.log(&Actor::App { app_id: e.app_id.clone() }, Some(&e.app_id), "schedule.run", Some(&e.action), format!("Skipped {}: the previous run is still going", title_of(&e)), "error", json!({ "schedule": e.id, "skipped": true, "scheduledFor": due }), None, Some(&e.context));
                continue;
            }
            let state = self.state.clone();
            let running = self.running.clone();
            handles.push(tokio::spawn(async move {
                fire(&state, e, due).await;
                running.lock().unwrap().remove(&k);
            }));
        }
        reindex(&self.state)?;
        Ok(handles)
    }
}

fn title_of(e: &Entry) -> String {
    e.label.clone().unwrap_or_else(|| e.action.clone())
}

async fn fire(state: &S, e: Entry, due: i64) {
    let actor = Actor::App { app_id: e.app_id.clone() };
    let key = e.key();
    // The app or the workspace may be gone: drop the schedule instead of running it elsewhere.
    let gone = match dispatch::known_context(state, &e.context) {
        Ok(Some(ctx)) => match apps::visible_app(state, &ctx, &e.app_id) {
            Ok(Some(_)) => None,
            _ => Some("the app is no longer installed in this workspace"),
        },
        _ => Some("the workspace no longer exists"),
    };
    if let Some(why) = gone {
        let _ = state.store.kv_delete(NAMESPACE, &key);
        let _ = reindex(state);
        state.log(&actor, Some(&e.app_id), "schedule.removed", Some(&e.action), format!("Removed the schedule for {}: {why}", title_of(&e)), "error", json!({ "schedule": e.id }), None, Some(&e.context));
        return;
    }
    let started = now_ms();
    let req = InvokeRequest { action: e.action.clone(), input: e.input.clone(), context: Some(e.context.clone()), task: None, wait_ms: FIRE_WAIT_MS };
    let res = dispatch::invoke(state, actor.clone(), req).await;
    let (status, invocation, error, request) = match &res {
        Ok(InvokeResponse::Ok { invocation, .. }) => ("ok", Some(invocation.clone()), None, None),
        Ok(InvokeResponse::Pending { request, invocation, .. }) => ("pending", Some(invocation.clone()), None, Some(request.clone())),
        Ok(InvokeResponse::Denied { error, invocation }) => ("denied", Some(invocation.clone()), Some(error.message.clone()), None),
        Err(err) => ("error", None, Some(err.message.clone()), None),
    };
    let ms = now_ms() - started;
    let summary = match status {
        "ok" => format!("Scheduled run of {} ({}) finished", title_of(&e), describe(&e.spec)),
        "pending" => format!("Scheduled run of {} is waiting for your answer", title_of(&e)),
        "denied" => format!("Scheduled run of {} was blocked", title_of(&e)),
        _ => format!("Scheduled run of {} failed", title_of(&e)),
    };
    state.log(
        &actor,
        Some(&e.app_id),
        "schedule.run",
        Some(&e.action),
        summary,
        status,
        json!({ "schedule": e.id, "label": e.label, "scheduledFor": due, "durationMs": ms, "invocation": invocation, "error": error, "request": request }),
        None,
        Some(&e.context),
    );
    state.emit(Event::new("schedule.fired", json!({ "id": e.id, "status": status, "at": due })).for_app(&e.app_id));
    // Re-read: the app may have changed or removed it while it ran.
    if let Ok(Some(mut cur)) = load(state, &key) {
        cur.last_at = Some(started);
        cur.last_status = Some(status.into());
        cur.last_error = error;
        cur.last_invocation = invocation;
        cur.runs += 1;
        let _ = save(state, &cur);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 2026-11-02 is a Monday. 00:00 UTC in ms:
    const MON: i64 = 1_793_577_600_000;

    #[test]
    fn civil_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(MON / 86_400_000), (2026, 11, 2));
        assert_eq!((MON / 86_400_000 + 4).rem_euclid(7), 1);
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
        assert_eq!(describe(&Spec::Every { minutes: 120 }), "Every 2 hours");
        assert!(parse_spec(&json!({ "every": 0 })).is_err());
        assert!(parse_spec(&json!({ "every": "8d" })).is_err());
        assert!(parse_spec(&json!({})).is_err());
        assert!(parse_spec(&json!({ "every": 5, "daily": "08:00" })).is_err());
        assert!(parse_spec(&json!({ "daily": "25:00" })).is_err());
        assert!(parse_spec(&json!({ "daily": "08:00", "days": [9] })).is_err());
    }
}
