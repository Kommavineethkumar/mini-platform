//! The `background` manifest block: services and an app's background work (docs/design/app-kinds.md § 9.1; change request AK11;
//! DECISIONS D27; CONTRACT § 2 "Background work" and § 3.3).
//!
//! A package lists **triggers**; each one runs one of its own worker actions (the *entry worker*, `entry.worker`). The host
//! evaluates the triggers while Mini is alive (with windows open, or with none when background Mini is on), never when Mini is quit.
//!
//! | `on` | Fires | Extra fields |
//! | --- | --- | --- |
//! | `startup` | once per launch of Mini, when the work is enabled (or on the launch's first enable) | |
//! | `schedule` | by the `schedule` grammar of CONTRACT § 3.3 | `schedule: {every \| daily [+ days \| weekdays] \| cron, tzOffsetMinutes?}` |
//! | `interval` | every `everySec` seconds after launch (60 s to a day), no catch-up | `everySec` |
//! | `event:<type>` | when the host event happens; `<type>` must be on the allowlist (`events_allowlist.rs`) | `minIntervalSec?` |
//!
//! Also here: `concurrency` (only `skip`: a run still going makes the next one skip), `budget` (per-run CPU, memory and time
//! the host measures with the same machinery as the widget runtime, `widgets::budget`), `capabilities` (the subset of the app's
//! own the background runs may use, so background work can have less than the app, never more) and `autoStart` (first-party
//! only: start switched on; a third-party package always starts **off** until the person turns it on).
//!
//! The twin of this file is `sdk/types/background.ts`; both run `sdk/js/contract/background.cases.json`.

use crate::events_allowlist;
use crate::{Handler, Manifest, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const TRIGGERS_MAX: usize = 16;
pub const TRIGGER_ON: &[&str] = &["startup", "schedule", "interval", "event:<type>"];
/// `interval`: shortest and longest period (seconds). The floor is the schedule floor: Mini does not wake faster than a minute.
pub const INTERVAL_MIN_SEC: u32 = 60;
pub const INTERVAL_MAX_SEC: u32 = 24 * 60 * 60;
/// `event`: the least gap between two runs the trigger may ask for, and the gap when it asks for none (seconds).
pub const EVENT_MIN_INTERVAL_SEC: u32 = 1;
pub const EVENT_DEFAULT_INTERVAL_SEC: u32 = 10;
pub const EVENT_MAX_INTERVAL_SEC: u32 = 24 * 60 * 60;
pub const INPUT_MAX_BYTES: usize = 16 * 1024;
/// The only overlap policy: a run that is still going makes the next trigger skip (and be counted).
pub const OVERLAP_SKIP: &str = "skip";

/// Per-run budgets. The defaults are those of a service (more than a widget refresh, `widgets::budget::CPU_MS_PER_REFRESH`);
/// the limits cap what a manifest may ask for. Overruns are handled like the widget runtime's: the first slows the work down
/// (`widgets::budget::THROTTLED_REFRESH_SEC`), the `PAUSE_AFTER_OVERRUNS`-th in a row pauses it with a reason.
pub mod budget {
    pub const TIME_MS_DEFAULT: u64 = 30_000;
    pub const TIME_MS_MIN: u64 = 1_000;
    pub const TIME_MS_MAX: u64 = 600_000;
    pub const CPU_MS_DEFAULT: u64 = 2_000;
    pub const CPU_MS_MIN: u64 = 10;
    pub const CPU_MS_MAX: u64 = 60_000;
    pub const MEMORY_MB_DEFAULT: u64 = 32;
    pub const MEMORY_MB_MIN: u64 = 1;
    /// The worker heap cap (CONTRACT § 6).
    pub const MEMORY_MB_MAX: u64 = 64;
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTrigger {
    /// Unique in the block: `[a-z0-9._-]{1,40}`.
    #[serde(default)]
    pub id: String,
    /// `startup`, `schedule`, `interval` or `event:<type>`.
    #[serde(default)]
    pub on: String,
    /// One of the package's own worker actions.
    #[serde(default)]
    pub action: String,
    /// Fixed input for the action (an object, at most 16 KB). The host adds nothing to it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    /// `schedule`: the same keys as the `schedule` capability's `set` (CONTRACT § 3.3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schedule: Option<Value>,
    /// `interval`: seconds between runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub every_sec: Option<u32>,
    /// `event`: the least gap between two runs (seconds).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_interval_sec: Option<u32>,
}

impl BackgroundTrigger {
    /// `startup`, `schedule`, `interval` or `event`.
    pub fn type_name(&self) -> &str {
        match self.on.as_str() {
            "startup" | "schedule" | "interval" => &self.on,
            o if o.starts_with(events_allowlist::EVENT_PREFIX) => "event",
            _ => "",
        }
    }
    /// The event type of an `event:<type>` trigger.
    pub fn event_type(&self) -> Option<&str> {
        events_allowlist::trigger_type(&self.on)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Concurrency {
    /// Only `skip`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overlap: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundBudget {
    /// Longest a run may take (ms).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time_ms: Option<u64>,
    /// Most worker processor time a run may use (ms).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cpu_ms: Option<u64>,
    /// Most worker memory a run may hold (MB).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_mb: Option<u64>,
}

/// The limits in force for a block: its own numbers over the defaults.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub time_ms: u64,
    pub cpu_ms: u64,
    pub memory_bytes: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundBlock {
    #[serde(default)]
    pub triggers: Vec<BackgroundTrigger>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub concurrency: Option<Concurrency>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget: Option<BackgroundBudget>,
    /// The capabilities background runs may use (each one the package also declares). Absent: all of the package's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<Vec<String>>,
    /// First-party packages only: start switched on (default true). Ignored for everyone else, who start off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_start: Option<bool>,
}

impl BackgroundBlock {
    pub fn limits(&self) -> Limits {
        let b = self.budget.clone().unwrap_or_default();
        Limits {
            time_ms: b.time_ms.unwrap_or(budget::TIME_MS_DEFAULT),
            cpu_ms: b.cpu_ms.unwrap_or(budget::CPU_MS_DEFAULT),
            memory_bytes: b.memory_mb.unwrap_or(budget::MEMORY_MB_DEFAULT) * 1024 * 1024,
        }
    }
    /// `needs` for the claim background runs travel under: the listed capabilities, or all of the package's own.
    pub fn needs(&self, m: &Manifest) -> Vec<String> {
        match &self.capabilities {
            Some(list) => list.clone(),
            None => m.capabilities.iter().map(|c| c.id.clone()).collect(),
        }
    }
    pub fn trigger(&self, id: &str) -> Option<&BackgroundTrigger> {
        self.triggers.iter().find(|t| t.id == id)
    }
}

fn id_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

// ---------------------------------------------------------------- the schedule grammar (twin of mini-host schedule.rs `parse_spec`)

fn every_minutes(v: &Value) -> Option<i64> {
    let m = match v {
        Value::Number(n) => n.as_i64()?,
        Value::String(s) => {
            let s = s.trim().to_ascii_lowercase();
            let (num, unit) = s.split_at(s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len()));
            let n: i64 = num.parse().ok()?;
            match unit.trim() {
                "" | "m" | "min" | "mins" | "minute" | "minutes" => n,
                "h" | "hour" | "hours" => n.saturating_mul(60),
                "d" | "day" | "days" => n.saturating_mul(24 * 60),
                _ => return None,
            }
        }
        Value::Object(o) => o.get("minutes").and_then(Value::as_i64).unwrap_or(0).saturating_add(o.get("hours").and_then(Value::as_i64).unwrap_or(0).saturating_mul(60)),
        _ => return None,
    };
    (1..=7 * 24 * 60).contains(&m).then_some(m)
}

fn hhmm_ok(s: &str) -> bool {
    let Some((h, m)) = s.trim().split_once(':') else { return false };
    matches!((h.parse::<u32>(), m.parse::<u32>()), (Ok(h), Ok(m)) if h <= 23 && m <= 59)
}

fn cron_field_ok(s: &str, lo: u32, hi: u32) -> bool {
    s.split(',').all(|part| {
        let (range, step) = match part.split_once('/') {
            Some((r, st)) => match st.parse::<u32>() {
                Ok(n) if n > 0 => (r, n),
                _ => return false,
            },
            None => (part, 1),
        };
        let (a, b) = if range == "*" {
            (lo, hi)
        } else if let Some((x, y)) = range.split_once('-') {
            match (x.parse::<u32>(), y.parse::<u32>()) {
                (Ok(x), Ok(y)) => (x, y),
                _ => return false,
            }
        } else {
            match range.parse::<u32>() {
                Ok(x) => (x, if step > 1 { hi } else { x }),
                _ => return false,
            }
        };
        a >= lo && b <= hi && a <= b
    })
}

fn cron_ok(expr: &str) -> bool {
    let f: Vec<&str> = expr.split_whitespace().collect();
    f.len() == 5 && cron_field_ok(f[0], 0, 59) && cron_field_ok(f[1], 0, 23) && cron_field_ok(f[2], 1, 31) && cron_field_ok(f[3], 1, 12) && cron_field_ok(f[4], 0, 7)
}

/// `Err(sentence)` when `schedule` is not a valid CONTRACT § 3.3 spec: exactly one of `every`, `daily` (+ `days` / `weekdays`), `cron`.
pub fn schedule_problem(s: &Value) -> Result<(), String> {
    let Some(o) = s.as_object() else { return Err("must be an object like {\"every\": \"1h\"}".into()) };
    let given = |k: &str| o.get(k).is_some_and(|v| !v.is_null());
    if ["every", "daily", "cron"].iter().filter(|k| given(k)).count() != 1 {
        return Err("give exactly one of every, daily or cron".into());
    }
    if given("every") && every_minutes(&o["every"]).is_none() {
        return Err("every must be between 1 minute and 7 days, like 15m, 2h or 1d".into());
    }
    if given("daily") {
        if !o["daily"].as_str().is_some_and(hhmm_ok) {
            return Err("daily must be a time like 08:30".into());
        }
        if let Some(days) = o.get("days").filter(|d| !d.is_null()) {
            let ok = days.as_array().is_some_and(|a| a.iter().all(|d| d.as_u64().is_some_and(|n| n <= 7)));
            if !ok {
                return Err("days are 0 (Sunday) to 6 (Saturday)".into());
            }
        }
    }
    if given("cron") && !o["cron"].as_str().is_some_and(cron_ok) {
        return Err("cron needs five valid fields: minute hour day-of-month month day-of-week".into());
    }
    if let Some(tz) = o.get("tzOffsetMinutes").filter(|t| !t.is_null()) {
        if !tz.as_i64().is_some_and(|x| (-840..=840).contains(&x)) {
            return Err("tzOffsetMinutes is -840 to 840".into());
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- install checks

impl Manifest {
    /// AK11: the entry worker, trigger shapes and ids, own worker actions, schedule grammar, allowlisted events, budgets and the
    /// capability subset. Errors name the path (`background.triggers[1].on`).
    pub(crate) fn validate_background(&self) -> MiniResult<()> {
        let Some(b) = &self.background else { return Ok(()) };
        if self.entry.worker.is_none() {
            return Err(MiniError::invalid("background: the triggers run worker actions, so entry.worker is required"));
        }
        if b.triggers.is_empty() {
            return Err(MiniError::invalid("background.triggers: list at least one trigger"));
        }
        if b.triggers.len() > TRIGGERS_MAX {
            return Err(MiniError::invalid(format!("background.triggers: at most {TRIGGERS_MAX} triggers")));
        }
        let mut ids = std::collections::HashSet::new();
        for (i, t) in b.triggers.iter().enumerate() {
            let at = format!("background.triggers[{i}]");
            if !id_ok(&t.id) {
                return Err(MiniError::invalid(format!("{at}.id must be 1 to 40 characters of a-z, 0-9, . _ -")));
            }
            if !ids.insert(t.id.as_str()) {
                return Err(MiniError::invalid(format!("{at}.id: `{}` is declared twice", t.id)));
            }
            match self.action(&t.action) {
                None => return Err(MiniError::invalid(format!("{at}.action names `{}`, which is not one of this package's actions", t.action))),
                Some(a) if a.handler != Handler::Worker => {
                    return Err(MiniError::invalid(format!("{at}.action `{}` runs in a view; background work runs worker actions only", t.action)))
                }
                Some(_) => {}
            }
            if let Some(input) = &t.input {
                if !input.is_object() {
                    return Err(MiniError::invalid(format!("{at}.input must be an object")));
                }
                if input.to_string().len() > INPUT_MAX_BYTES {
                    return Err(MiniError::invalid(format!("{at}.input must be at most {} KB", INPUT_MAX_BYTES / 1024)));
                }
            }
            let kind = t.type_name();
            if kind.is_empty() {
                return Err(MiniError::invalid(format!(
                    "{at}.on `{}` is not a trigger. Use startup, schedule, interval or event:<type> (an allowed event, for example event:schedule.fired)",
                    t.on
                )));
            }
            // Fields that belong to another trigger type are a typo, not a no-op.
            let stray = |name: &str, present: bool, belongs: &str| -> MiniResult<()> {
                if present && kind != belongs {
                    return Err(MiniError::invalid(format!("{at}.{name} belongs to {belongs} triggers, not {kind} triggers")));
                }
                Ok(())
            };
            stray("schedule", t.schedule.is_some(), "schedule")?;
            stray("everySec", t.every_sec.is_some(), "interval")?;
            stray("minIntervalSec", t.min_interval_sec.is_some(), "event")?;
            match kind {
                "schedule" => {
                    let s = t.schedule.as_ref().ok_or_else(|| MiniError::invalid(format!("{at}.schedule is required for a schedule trigger, for example {{\"every\": \"1h\"}}")))?;
                    schedule_problem(s).map_err(|m| MiniError::invalid(format!("{at}.schedule {m}")))?;
                }
                "interval" => {
                    let n = t.every_sec.ok_or_else(|| MiniError::invalid(format!("{at}.everySec is required for an interval trigger")))?;
                    if !(INTERVAL_MIN_SEC..=INTERVAL_MAX_SEC).contains(&n) {
                        return Err(MiniError::invalid(format!("{at}.everySec must be between {INTERVAL_MIN_SEC} and {INTERVAL_MAX_SEC} seconds")));
                    }
                }
                "event" => {
                    events_allowlist::check_event_type(&format!("{at}.on"), t.event_type().unwrap_or_default())?;
                    if let Some(n) = t.min_interval_sec {
                        if !(EVENT_MIN_INTERVAL_SEC..=EVENT_MAX_INTERVAL_SEC).contains(&n) {
                            return Err(MiniError::invalid(format!("{at}.minIntervalSec must be between {EVENT_MIN_INTERVAL_SEC} and {EVENT_MAX_INTERVAL_SEC} seconds")));
                        }
                    }
                }
                _ => {}
            }
        }
        if let Some(c) = &b.concurrency {
            if c.overlap.as_deref().is_some_and(|o| o != OVERLAP_SKIP) {
                return Err(MiniError::invalid("background.concurrency.overlap: only \"skip\" exists. A run that is still going makes the next one skip."));
            }
        }
        if let Some(bu) = &b.budget {
            let range = |name: &str, v: Option<u64>, lo: u64, hi: u64, unit: &str| -> MiniResult<()> {
                match v {
                    Some(n) if !(lo..=hi).contains(&n) => Err(MiniError::invalid(format!("background.budget.{name} must be between {lo} and {hi} {unit}"))),
                    _ => Ok(()),
                }
            };
            range("timeMs", bu.time_ms, budget::TIME_MS_MIN, budget::TIME_MS_MAX, "ms")?;
            range("cpuMs", bu.cpu_ms, budget::CPU_MS_MIN, budget::CPU_MS_MAX, "ms")?;
            range("memoryMb", bu.memory_mb, budget::MEMORY_MB_MIN, budget::MEMORY_MB_MAX, "MB")?;
        }
        if let Some(list) = &b.capabilities {
            let mut seen = std::collections::HashSet::new();
            for (i, c) in list.iter().enumerate() {
                if !self.capabilities.iter().any(|d| &d.id == c) {
                    return Err(MiniError::invalid(format!("background.capabilities[{i}]: `{c}` is not declared in capabilities. Background work can use fewer capabilities than the package, never more")));
                }
                if !seen.insert(c.as_str()) {
                    return Err(MiniError::invalid(format!("background.capabilities[{i}]: `{c}` is listed twice")));
                }
            }
        }
        Ok(())
    }

    /// Plain-words install-review lines for the background block, in order. Empty when there is none. The first line is always
    /// the "runs in the background" notice; a package that does not start switched on says so in the last line.
    pub fn background_review_lines(&self, first_party: bool) -> Vec<String> {
        let Some(b) = &self.background else { return Vec::new() };
        let mut out = vec!["Runs in the background while Mini is running (even with no window open when you keep Mini in the background).".to_string()];
        let mut seen = std::collections::HashSet::new();
        for t in &b.triggers {
            let line = match t.type_name() {
                "startup" => "Starts its work each time Mini starts.".to_string(),
                "schedule" => "Runs on a schedule.".to_string(),
                "interval" => "Runs again and again while Mini is running.".to_string(),
                "event" => match t.event_type().and_then(events_allowlist::lookup) {
                    Some(e) if !e.review.is_empty() => format!("Wakes up {}.", e.review),
                    _ => continue,
                },
                _ => continue,
            };
            if seen.insert(line.clone()) {
                out.push(line);
            }
        }
        if b.needs(self).iter().any(|c| c == "actions.invoke") {
            out.push("May read from other apps while it works in the background, with the actions you allowed it.".to_string());
        }
        if !(first_party && b.auto_start != Some(false)) {
            out.push("Does nothing until you turn it on in Settings › Advanced › Background tasks.".to_string());
        }
        out
    }
}

/// The `background` property of the manifest JSON Schema.
pub fn json_schema() -> Value {
    json!({
        "type": "object", "required": ["triggers"],
        "description": "Background work: triggers that run the package's own worker actions while Mini is running. A third-party package does nothing until the person turns it on. See developer/background.md.",
        "properties": {
            "triggers": { "type": "array", "minItems": 1, "maxItems": TRIGGERS_MAX, "items": {
                "type": "object", "required": ["id", "on", "action"],
                "properties": {
                    "id": { "type": "string", "pattern": "^[a-z0-9._-]{1,40}$" },
                    "on": { "type": "string", "description": "startup, schedule, interval or event:<type> (an event on the host allowlist).", "pattern": "^(startup|schedule|interval|event:[a-z.]+)$" },
                    "action": { "type": "string", "description": "One of the package's own worker actions." },
                    "input": { "type": "object", "description": "Fixed input for the action, at most 16 KB." },
                    "schedule": { "type": "object", "description": "schedule triggers: the keys of the schedule capability (every, daily with days or weekdays, cron, tzOffsetMinutes)." },
                    "everySec": { "type": "integer", "minimum": INTERVAL_MIN_SEC, "maximum": INTERVAL_MAX_SEC, "description": "interval triggers: seconds between runs." },
                    "minIntervalSec": { "type": "integer", "minimum": EVENT_MIN_INTERVAL_SEC, "maximum": EVENT_MAX_INTERVAL_SEC, "description": "event triggers: the least gap between two runs." }
                }
            } },
            "concurrency": { "type": "object", "properties": { "overlap": { "enum": [OVERLAP_SKIP], "description": "A run that is still going makes the next one skip." } } },
            "budget": { "type": "object", "properties": {
                "timeMs": { "type": "integer", "minimum": budget::TIME_MS_MIN, "maximum": budget::TIME_MS_MAX, "description": "Longest a run may take." },
                "cpuMs": { "type": "integer", "minimum": budget::CPU_MS_MIN, "maximum": budget::CPU_MS_MAX, "description": "Most processor time a run may use." },
                "memoryMb": { "type": "integer", "minimum": budget::MEMORY_MB_MIN, "maximum": budget::MEMORY_MB_MAX, "description": "Most worker memory a run may hold." }
            } },
            "capabilities": { "type": "array", "items": { "type": "string" }, "description": "The capabilities background runs may use; each must also be declared in capabilities." },
            "autoStart": { "type": "boolean", "description": "First-party packages only: start switched on. Everyone else starts off." }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Manifest;

    fn svc(background: Value) -> Manifest {
        serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": "dev.acme.svc", "name": "Svc", "version": "1.0.0",
            "publisher": {"id": "acme", "name": "Acme"},
            "entry": {"worker": "worker.js"},
            "actions": [
                {"id": "svc.run.v1", "title": "Run", "sideEffect": "none", "handler": "worker"},
                {"id": "svc.view.v1", "title": "View", "sideEffect": "none", "handler": "ui"}
            ],
            "capabilities": [{"id": "storage.kv", "reason": "Count runs"}],
            "background": background
        }))
        .unwrap()
    }

    fn err(background: Value) -> String {
        svc(background).validate().unwrap_err().message
    }

    #[test]
    fn a_good_block_validates_and_is_a_service() {
        let m = svc(json!({"triggers": [
            {"id": "hello", "on": "startup", "action": "svc.run.v1"},
            {"id": "hourly", "on": "schedule", "action": "svc.run.v1", "schedule": {"every": "1h"}},
            {"id": "tick", "on": "interval", "action": "svc.run.v1", "everySec": 300},
            {"id": "sched", "on": "event:schedule.fired", "action": "svc.run.v1", "minIntervalSec": 30}
        ], "budget": {"timeMs": 5000, "cpuMs": 100, "memoryMb": 8}, "capabilities": ["storage.kv"], "concurrency": {"overlap": "skip"}}));
        m.validate().unwrap();
        assert_eq!(m.effective_kind(), crate::AppKind::Service);
        let b = m.background.as_ref().unwrap();
        assert_eq!(b.limits(), Limits { time_ms: 5000, cpu_ms: 100, memory_bytes: 8 * 1024 * 1024 });
        assert_eq!(b.needs(&m), vec!["storage.kv".to_string()]);
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back, m);
    }

    #[test]
    fn defaults_apply_and_an_empty_budget_block_is_fine() {
        let m = svc(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}]}));
        m.validate().unwrap();
        let l = m.background.unwrap().limits();
        assert_eq!((l.time_ms, l.cpu_ms, l.memory_bytes), (30_000, 2_000, 32 * 1024 * 1024));
    }

    #[test]
    fn a_disallowed_event_fails_install_with_the_path() {
        let e = err(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}, {"id": "b", "on": "event:vault.status", "action": "svc.run.v1"}]}));
        assert!(e.starts_with("background.triggers[1].on: `vault.status` is not an event third-party code may listen to"), "{e}");
    }

    #[test]
    fn every_rule_names_its_path() {
        let t = |extra: Value| {
            let mut base = json!({"id": "a", "on": "startup", "action": "svc.run.v1"});
            for (k, v) in extra.as_object().unwrap() {
                base[k] = v.clone();
            }
            json!({"triggers": [base]})
        };
        assert!(err(t(json!({"action": "svc.nope.v1"}))).starts_with("background.triggers[0].action names `svc.nope.v1`"));
        assert!(err(t(json!({"action": "svc.view.v1"}))).contains("runs in a view"));
        assert!(err(t(json!({"id": "Bad Id"}))).starts_with("background.triggers[0].id must be"));
        assert!(err(t(json!({"on": "weekly"}))).contains("is not a trigger"));
        assert!(err(t(json!({"on": "schedule"}))).contains("schedule is required"));
        assert!(err(t(json!({"on": "schedule", "schedule": {"every": "8d"}}))).contains("between 1 minute and 7 days"));
        assert!(err(t(json!({"on": "schedule", "schedule": {"every": "1h", "cron": "* * * * *"}}))).contains("exactly one of"));
        assert!(err(t(json!({"on": "schedule", "schedule": {"daily": "25:00"}}))).contains("08:30"));
        assert!(err(t(json!({"on": "schedule", "schedule": {"cron": "*/0 * * * *"}}))).contains("five valid fields"));
        assert!(err(t(json!({"on": "interval"}))).contains("everySec is required"));
        assert!(err(t(json!({"on": "interval", "everySec": 10}))).contains("between 60 and 86400"));
        assert!(err(t(json!({"everySec": 100}))).contains("belongs to interval triggers"));
        assert!(err(t(json!({"input": [1]}))).contains("input must be an object"));
        assert!(err(json!({"triggers": []})).contains("at least one trigger"));
        assert!(err(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}, {"id": "a", "on": "startup", "action": "svc.run.v1"}]})).contains("declared twice"));
        assert!(err(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}], "concurrency": {"overlap": "queue"}})).contains("only \"skip\""));
        assert!(err(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}], "budget": {"memoryMb": 200}})).contains("background.budget.memoryMb must be between 1 and 64"));
        assert!(err(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}], "capabilities": ["host.fs"]})).contains("not declared in capabilities"));
    }

    #[test]
    fn it_needs_the_entry_worker() {
        let mut m = svc(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}]}));
        m.entry.worker = None;
        m.actions.clear();
        assert!(m.validate().unwrap_err().message.contains("entry.worker is required"));
    }

    #[test]
    fn review_lines_say_what_runs_and_that_it_starts_off() {
        let m = svc(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}, {"id": "b", "on": "event:session.unlocked", "action": "svc.run.v1"}, {"id": "c", "on": "event:schedule.fired", "action": "svc.run.v1"}]}));
        let third = m.background_review_lines(false);
        assert!(third[0].starts_with("Runs in the background while Mini is running"));
        assert!(third.contains(&"Wakes up when you unlock Mini.".to_string()));
        assert!(third.last().unwrap().starts_with("Does nothing until you turn it on"));
        assert!(!third.iter().any(|l| l.contains("schedule.fired")), "an event with no review text adds no line");
        let first = m.background_review_lines(true);
        assert!(!first.iter().any(|l| l.starts_with("Does nothing until")), "first-party work follows its manifest default");
        assert!(svc(json!({"triggers": [{"id": "a", "on": "startup", "action": "svc.run.v1"}], "autoStart": false})).background_review_lines(true).last().unwrap().starts_with("Does nothing"));
        let mut none = m.clone();
        none.background = None;
        assert!(none.background_review_lines(false).is_empty());
    }

    /// The fixture shared with `sdk/js/test/background.test.ts`: the same blocks give the same install errors and review lines.
    #[test]
    fn the_block_matches_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/background.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let manifest = |c: &Value| -> Manifest {
            let mut m = doc["base"].clone();
            m["background"] = c["background"].clone();
            if c["noWorker"].as_bool() == Some(true) {
                m["entry"] = json!({});
                m["actions"] = json!([]);
            }
            serde_json::from_value(m).unwrap()
        };
        for c in doc["cases"].as_array().unwrap() {
            let m = manifest(c);
            match c["error"].as_str() {
                Some(e) => assert_eq!(m.validate().unwrap_err().message, e, "{}", c["name"]),
                None => m.validate().unwrap_or_else(|e| panic!("{}: {}", c["name"], e.message)),
            }
        }
        for c in doc["review"].as_array().unwrap() {
            let lines = manifest(c).background_review_lines(c["firstParty"].as_bool().unwrap());
            assert_eq!(json!(lines), c["lines"], "{}", c["name"]);
        }
    }
}
