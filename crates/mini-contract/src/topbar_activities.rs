//! Proactive top-bar activities (docs/design/app-kinds.md § 7.5, change request AK18; CONTRACT § 3.11 "Proactive activities").
//!
//! An app declares `topbar.activities[]`: a template per alert (kind, text, actions) and the `triggers[]` that start it. The host
//! evaluates the triggers (`mini-host/src/proactive.rs`), so an app never has to be open and no code of the app runs to decide.
//! A running instance is an ordinary § 3.11 island activity (the shell's registry and both presenters are reused); this module owns
//! only what is new:
//!
//! * the declaration and its install-time checks ([`Manifest::validate_activities`]),
//! * the pure decision [`decide`]: priority ceiling, Do Not Disturb, mute, consent, `minIntervalSec`, coalescing, the hourly and daily
//!   limits and the counters of what was dropped ([`Ledger`]),
//! * the instance an event produces ([`render`]) and when it ends ([`Ledger::sweep`]),
//! * the presentation of an instance for who is looking ([`present`], which goes through `redaction::redact_widget_output`).
//!
//! No I/O and no clock: the caller passes `now`. The twin is `sdk/types/topbarActivities.ts`; both run
//! `sdk/js/contract/activity-triggers.cases.json`. Change the Rust side, the twin and the fixture together.

use crate::redaction::{redact_widget_output, AudienceContext, Level};
use crate::{Manifest, MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

// ---------------------------------------------------------------- limits

/// Most proactive activities an app may declare (the registry holds 8 per app, § 3.11).
pub const ACTIVITIES_MAX: usize = 8;
pub const TRIGGERS_MAX: usize = 6;
pub const ACTIONS_MAX: usize = 3;
pub const EXPIRES_DEFAULT_SEC: u64 = 900;
pub const EXPIRES_MIN_SEC: u64 = 30;
/// Eight hours, the registry's own ceiling for an activity that is never ended.
pub const EXPIRES_MAX_SEC: u64 = 8 * 3600;
/// `minIntervalSec` is at least this; the default for a trigger that does not say.
pub const MIN_INTERVAL_FLOOR_SEC: u64 = 30;
pub const MIN_INTERVAL_DEFAULT_SEC: u64 = 60;
pub const MIN_INTERVAL_MAX_SEC: u64 = 86_400;
/// Starts per app in an hour and in a day; starts across all apps in an hour (design § 7.5).
pub const PER_APP_HOUR: usize = 6;
pub const PER_APP_DAY: usize = 30;
pub const ALL_APPS_HOUR: usize = 20;
/// The 4th identical activity inside ten minutes is coalesced into the one already showing.
pub const COALESCE_AFTER: usize = 3;
pub const COALESCE_WINDOW_SEC: i64 = 600;
const TITLE_MAX: usize = 80;
const SUBTITLE_MAX: usize = 120;
const LABEL_MAX: usize = 24;
const COMPACT_TEXT_MAX: usize = 24;
const BODY_MAX: usize = 300;
const ROWS_MAX: usize = 4;
const ROW_LABEL_MAX: usize = 32;
const ROW_VALUE_MAX: usize = 80;
const INPUT_MAX_BYTES: usize = 4096;
pub const KINDS: &[&str] = &["progress", "timer", "recording", "media", "agent", "download", "call", "generic"];
pub const PRIORITIES: &[&str] = &["low", "normal", "high", "urgent"];
pub const TINTS: &[&str] = &["accent", "agent", "ok", "warn", "danger"];
pub const PRIVACY: &[&str] = &["public", "private", "secret"];
/// What an instance's title says when the level hides it.
pub const HIDDEN_TITLE: &str = "Details hidden";

// ---------------------------------------------------------------- the declaration

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// The app's own event (`POST /api/v1/app-events`, the registry's `app.event`): `on: "app:<name>"`.
    App,
    /// One of the app's own schedules (CONTRACT § 3.3): `on: "schedule"`, `schedule: "<id>" | "*"`.
    Schedule,
    /// A host event on the allowlist (`events_allowlist`): `on: "host:<type>"` (or `event:<type>`, the form `background.triggers` uses).
    Host,
}

impl Source {
    pub fn as_str(self) -> &'static str {
        match self {
            Source::App => "app",
            Source::Schedule => "schedule",
            Source::Host => "host",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct When {
    pub field: String,
    pub negate: bool,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TriggerDecl {
    /// `[a-z0-9._-]{1,40}`; the default is `t<index>`. The key of the person's per-trigger switch.
    pub id: String,
    pub source: Source,
    /// The app event's name, the schedule id (`*`: any of the app's schedules) or the host event type.
    pub name: String,
    pub when: Option<When>,
    pub min_interval_sec: u64,
    /// The ceiling this trigger asks for; absent: the activity's.
    pub priority: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ActionDecl {
    pub id: String,
    pub label: String,
    /// One of the app's own actions, run as the person when pressed. Absent: the press goes to the app as `activity.action`.
    pub action: Option<String>,
    pub input: Option<Value>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ActivityDecl {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub priority: String,
    pub expires_sec: u64,
    pub icon: Option<String>,
    pub tint: Option<String>,
    pub compact: Option<Value>,
    pub expanded: Option<Value>,
    pub actions: Vec<ActionDecl>,
    pub privacy: String,
    pub triggers: Vec<TriggerDecl>,
}

impl ActivityDecl {
    pub fn trigger_key(&self, t: &TriggerDecl) -> String {
        format!("{}/{}", self.id, t.id)
    }
}

fn id_ok(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}
fn name_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
}
fn icon_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}
fn text_ok(s: &str, max: usize) -> bool {
    s.chars().count() <= max && !s.chars().any(|c| c.is_control())
}

fn bad<T>(msg: String) -> MiniResult<T> {
    Err(MiniError::invalid(msg))
}

fn str_field<'a>(o: &'a Map<String, Value>, k: &str, at: &str) -> MiniResult<Option<&'a str>> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => bad(format!("{at}.{k} must be text")),
    }
}

fn parse_when(s: &str, at: &str) -> MiniResult<When> {
    let (field, negate, value) = if let Some((f, v)) = s.split_once("!=") {
        (f, true, v)
    } else if let Some((f, v)) = s.split_once('=') {
        (f, false, v)
    } else {
        return bad(format!("{at}.when must look like field=value or field!=value"));
    };
    let field_ok = !field.is_empty() && field.len() <= 40 && field.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.'));
    if !field_ok || !text_ok(value, 64) {
        return bad(format!("{at}.when must look like field=value or field!=value (field: letters, digits, _ and .; value: up to 64 characters)"));
    }
    Ok(When { field: field.into(), negate, value: value.into() })
}

/// Templates may name event fields as `{field}`; a name is letters, digits, `_` and `.` up to 40 characters.
fn check_template(s: &str, at: &str) -> MiniResult<()> {
    let mut rest = s;
    while let Some(i) = rest.find('{') {
        let Some(j) = rest[i..].find('}') else { return bad(format!("{at}: `{{` has no closing `}}`")) };
        let name = &rest[i + 1..i + j];
        let ok = !name.is_empty() && name.len() <= 40 && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.'));
        if !ok {
            return bad(format!("{at}: `{{{name}}}` is not a field name (letters, digits, _ and .)"));
        }
        rest = &rest[i + j + 1..];
    }
    Ok(())
}

fn template_text(o: &Map<String, Value>, k: &str, max: usize, at: &str) -> MiniResult<Option<String>> {
    match str_field(o, k, at)? {
        None => Ok(None),
        Some(s) => {
            let t = s.trim();
            if t.is_empty() {
                return Ok(None);
            }
            if !text_ok(t, max) {
                return bad(format!("{at}.{k} must be 1 to {max} characters"));
            }
            check_template(t, &format!("{at}.{k}"))?;
            Ok(Some(t.to_string()))
        }
    }
}

fn parse_trigger(t: &Value, i: usize, at: &str) -> MiniResult<TriggerDecl> {
    let at = format!("{at}.triggers[{i}]");
    let Some(o) = t.as_object() else { return bad(format!("{at} must be an object")) };
    let on = str_field(o, "on", &at)?.unwrap_or("");
    let id = match str_field(o, "id", &at)? {
        None => format!("t{i}"),
        Some(s) if id_ok(s, 40) => s.to_string(),
        Some(_) => return bad(format!("{at}.id must be 1 to 40 characters of a-z, 0-9, . - _")),
    };
    let (source, name) = if let Some(n) = on.strip_prefix("app:") {
        if !name_ok(n) {
            return bad(format!("{at}.on: `{on}` must name the app's event: app:<name> (letters, digits and . _ : -, up to 64)"));
        }
        (Source::App, n.to_string())
    } else if on == "schedule" {
        let s = str_field(o, "schedule", &at)?.unwrap_or("");
        if s != "*" && !name_ok(s) {
            return bad(format!("{at}.schedule must be the id of one of the app's schedules, or * for any of them"));
        }
        (Source::Schedule, s.to_string())
    } else if let Some(n) = on.strip_prefix("host:").or_else(|| on.strip_prefix(crate::events_allowlist::EVENT_PREFIX)) {
        crate::events_allowlist::check_event_type(&format!("{at}.on"), n)?;
        (Source::Host, n.to_string())
    } else {
        return bad(format!("{at}.on: `{on}` must be app:<event>, schedule or host:<event>"));
    };
    let when = match str_field(o, "when", &at)? {
        None => None,
        Some(w) => Some(parse_when(w, &at)?),
    };
    let min_interval_sec = match o.get("minIntervalSec") {
        None | Some(Value::Null) => MIN_INTERVAL_DEFAULT_SEC,
        Some(v) => match v.as_u64() {
            Some(n) if (MIN_INTERVAL_FLOOR_SEC..=MIN_INTERVAL_MAX_SEC).contains(&n) => n,
            _ => return bad(format!("{at}.minIntervalSec must be a whole number from {MIN_INTERVAL_FLOOR_SEC} to {MIN_INTERVAL_MAX_SEC}")),
        },
    };
    let priority = match str_field(o, "priority", &at)? {
        None => None,
        Some(p) if PRIORITIES.contains(&p) => Some(p.to_string()),
        Some(_) => return bad(format!("{at}.priority must be one of {}", PRIORITIES.join(", "))),
    };
    Ok(TriggerDecl { id, source, name, when, min_interval_sec, priority })
}

fn check_input_templates(v: &Value, at: &str) -> MiniResult<()> {
    match v {
        Value::String(s) => check_template(s, at),
        Value::Array(a) => a.iter().try_for_each(|x| check_input_templates(x, at)),
        Value::Object(o) => o.values().try_for_each(|x| check_input_templates(x, at)),
        _ => Ok(()),
    }
}

/// Parse and check `topbar.activities` of a manifest. `own_action` says whether an action id belongs to the app.
pub fn parse_activities(raw: &Value, own_action: &dyn Fn(&str) -> bool) -> MiniResult<Vec<ActivityDecl>> {
    let Some(list) = raw.as_array() else { return bad("topbar.activities must be a list".into()) };
    if list.len() > ACTIVITIES_MAX {
        return bad(format!("topbar.activities: an app may declare at most {ACTIVITIES_MAX} activities"));
    }
    let mut out: Vec<ActivityDecl> = Vec::new();
    for (i, a) in list.iter().enumerate() {
        let at = format!("topbar.activities[{i}]");
        let Some(o) = a.as_object() else { return bad(format!("{at} must be an object")) };
        let id = str_field(o, "id", &at)?.unwrap_or("");
        if !id_ok(id, 40) {
            return bad(format!("{at}.id must be 1 to 40 characters of a-z, 0-9, . - _"));
        }
        if out.iter().any(|x| x.id == id) {
            return bad(format!("{at}.id: `{id}` is declared twice"));
        }
        let kind = str_field(o, "kind", &at)?.unwrap_or("generic");
        if !KINDS.contains(&kind) {
            return bad(format!("{at}.kind must be one of {}", KINDS.join(", ")));
        }
        let Some(title) = template_text(o, "title", TITLE_MAX, &at)? else { return bad(format!("{at}.title is required (1 to {TITLE_MAX} characters)")) };
        let subtitle = template_text(o, "subtitle", SUBTITLE_MAX, &at)?;
        let priority = match str_field(o, "priority", &at)? {
            None => "normal".to_string(),
            Some(p) if PRIORITIES.contains(&p) => p.to_string(),
            Some(_) => return bad(format!("{at}.priority must be one of {}", PRIORITIES.join(", "))),
        };
        let expires_sec = match o.get("expiresSec") {
            None | Some(Value::Null) => EXPIRES_DEFAULT_SEC,
            Some(v) => match v.as_u64() {
                Some(n) if (EXPIRES_MIN_SEC..=EXPIRES_MAX_SEC).contains(&n) => n,
                _ => return bad(format!("{at}.expiresSec must be a whole number from {EXPIRES_MIN_SEC} to {EXPIRES_MAX_SEC} (eight hours)")),
            },
        };
        let icon = match str_field(o, "icon", &at)? {
            None => None,
            Some(s) if icon_ok(s) => Some(s.to_string()),
            Some(_) => return bad(format!("{at}.icon must be a kit icon name such as bell or check (a-z, 0-9, -)")),
        };
        let tint = match str_field(o, "tint", &at)? {
            None => None,
            Some(s) if TINTS.contains(&s) => Some(s.to_string()),
            Some(_) => return bad(format!("{at}.tint must be one of {}", TINTS.join(", "))),
        };
        let privacy = match str_field(o, "privacy", &at)? {
            None => "private".to_string(),
            Some(s) if PRIVACY.contains(&s) => s.to_string(),
            Some(_) => return bad(format!("{at}.privacy must be public, private or secret")),
        };
        let compact = match o.get("compact") {
            None | Some(Value::Null) => None,
            Some(Value::Object(c)) => {
                let mut m = Map::new();
                if let Some(s) = str_field(c, "icon", &format!("{at}.compact"))? {
                    if !icon_ok(s) {
                        return bad(format!("{at}.compact.icon must be a kit icon name"));
                    }
                    m.insert("icon".into(), json!(s));
                }
                if let Some(s) = template_text(c, "text", COMPACT_TEXT_MAX, &format!("{at}.compact"))? {
                    m.insert("text".into(), json!(s));
                }
                if let Some(s) = str_field(c, "tint", &format!("{at}.compact"))? {
                    if !TINTS.contains(&s) {
                        return bad(format!("{at}.compact.tint must be one of {}", TINTS.join(", ")));
                    }
                    m.insert("tint".into(), json!(s));
                }
                Some(Value::Object(m))
            }
            Some(_) => return bad(format!("{at}.compact must be an object {{icon?, text?, tint?}}")),
        };
        let expanded = match o.get("expanded") {
            None | Some(Value::Null) => None,
            Some(Value::Object(e)) => {
                let ea = format!("{at}.expanded");
                let mut m = Map::new();
                if let Some(s) = template_text(e, "body", BODY_MAX, &ea)? {
                    m.insert("body".into(), json!(s));
                }
                if let Some(rows) = e.get("rows").filter(|r| !r.is_null()) {
                    let Some(rows) = rows.as_array().filter(|r| r.len() <= ROWS_MAX) else {
                        return bad(format!("{ea}.rows must be a list of at most {ROWS_MAX} {{label, value}} items"));
                    };
                    let mut list = Vec::new();
                    for (n, r) in rows.iter().enumerate() {
                        let ra = format!("{ea}.rows[{n}]");
                        let Some(ro) = r.as_object() else { return bad(format!("{ra} must be an object {{label, value}}")) };
                        let Some(label) = template_text(ro, "label", ROW_LABEL_MAX, &ra)? else { return bad(format!("{ra}.label is required")) };
                        let Some(value) = template_text(ro, "value", ROW_VALUE_MAX, &ra)? else { return bad(format!("{ra}.value is required")) };
                        list.push(json!({ "label": label, "value": value }));
                    }
                    m.insert("rows".into(), json!(list));
                }
                Some(Value::Object(m))
            }
            Some(_) => return bad(format!("{at}.expanded must be an object {{body?, rows?}}")),
        };
        let mut actions: Vec<ActionDecl> = Vec::new();
        match o.get("actions") {
            None | Some(Value::Null) => {}
            Some(Value::Array(list)) if list.len() <= ACTIONS_MAX => {
                for (n, x) in list.iter().enumerate() {
                    let aa = format!("{at}.actions[{n}]");
                    let Some(ao) = x.as_object() else { return bad(format!("{aa} must be an object")) };
                    let aid = str_field(ao, "id", &aa)?.unwrap_or("");
                    if !id_ok(aid, 64) {
                        return bad(format!("{aa}.id must be 1 to 64 characters of a-z, 0-9, . - _"));
                    }
                    if actions.iter().any(|y| y.id == aid) {
                        return bad(format!("{aa}.id: `{aid}` is listed twice"));
                    }
                    let label = str_field(ao, "label", &aa)?.map(str::trim).unwrap_or("");
                    if label.is_empty() || !text_ok(label, LABEL_MAX) {
                        return bad(format!("{aa}.label must be 1 to {LABEL_MAX} characters"));
                    }
                    let action = str_field(ao, "action", &aa)?.map(String::from);
                    if let Some(act) = &action {
                        if !own_action(act) {
                            return bad(format!("{aa}.action names `{act}`, which is not one of this app's actions"));
                        }
                    }
                    let input = match ao.get("input") {
                        None | Some(Value::Null) => None,
                        Some(v) if v.is_object() && v.to_string().len() <= INPUT_MAX_BYTES => {
                            check_input_templates(v, &format!("{aa}.input"))?;
                            Some(v.clone())
                        }
                        Some(_) => return bad(format!("{aa}.input must be an object of at most {INPUT_MAX_BYTES} bytes")),
                    };
                    if input.is_some() && action.is_none() {
                        return bad(format!("{aa}.input needs an `action`"));
                    }
                    actions.push(ActionDecl { id: aid.into(), label: label.into(), action, input });
                }
            }
            Some(_) => return bad(format!("{at}.actions must be a list of at most {ACTIONS_MAX} items")),
        }
        let Some(trigs) = o.get("triggers").and_then(Value::as_array).filter(|t| !t.is_empty() && t.len() <= TRIGGERS_MAX) else {
            return bad(format!("{at}.triggers must be a list of 1 to {TRIGGERS_MAX} triggers"));
        };
        let mut triggers: Vec<TriggerDecl> = Vec::new();
        for (n, t) in trigs.iter().enumerate() {
            let trig = parse_trigger(t, n, &at)?;
            if triggers.iter().any(|x| x.id == trig.id) {
                return bad(format!("{at}.triggers[{n}].id: `{}` is declared twice", trig.id));
            }
            triggers.push(trig);
        }
        out.push(ActivityDecl { id: id.into(), kind: kind.into(), title, subtitle, priority, expires_sec, icon, tint, compact, expanded, actions, privacy, triggers });
    }
    Ok(out)
}

impl Manifest {
    /// The checks of AK18 for `topbar.activities`; errors name the path (`topbar.activities[0].triggers[1].on`).
    pub(crate) fn validate_activities(&self) -> MiniResult<()> {
        let Some(raw) = self.topbar.as_ref().and_then(|t| t.activities.as_ref()) else { return Ok(()) };
        parse_activities(raw, &|a| self.action(a).is_some()).map(|_| ())
    }

    /// The declared activities, or an empty list when there are none (or the block is malformed: install refuses that first).
    pub fn proactive_activities(&self) -> Vec<ActivityDecl> {
        self.topbar
            .as_ref()
            .and_then(|t| t.activities.as_ref())
            .and_then(|raw| parse_activities(raw, &|a| self.action(a).is_some()).ok())
            .unwrap_or_default()
    }
}

/// Does the manifest declare any proactive trigger? Then the install review carries [`CONSENT_ID`].
pub fn has_triggers(m: &Manifest) -> bool {
    !m.proactive_activities().is_empty()
}

/// The pseudo-capability that carries the person's consent to proactive alerts: shown as a line in the install review, stored as a grant.
pub const CONSENT_ID: &str = "topbar.alerts";
/// The install-review line (design § 7.5, "Consent").
pub const CONSENT_LABEL: &str = "Can show alerts in the top bar when something happens";

/// The reason text of the consent line: the host events the triggers listen to, or empty. (`consentLine` in the twin.)
pub fn consent_reason(m: &Manifest) -> String {
    let mut host: Vec<String> = Vec::new();
    for a in m.proactive_activities() {
        for t in a.triggers.iter().filter(|t| t.source == Source::Host) {
            if !host.contains(&t.name) {
                host.push(t.name.clone());
            }
        }
    }
    if host.is_empty() {
        String::new()
    } else {
        format!("Also starts when these host events happen: {}.", host.join(", "))
    }
}

/// A first-party app: one that came with Mini (`source` `local`, the host's single rule `apps::is_first_party_source`; what an app
/// calls itself, its id or its publisher, proves nothing). It may show alerts and be urgent without asking. The host uses
/// `apps::is_first_party` itself; this copy is for tools that only have the source.
pub fn is_first_party(source: &str) -> bool {
    source == "local"
}

/// The JSON Schema of `topbar.activities` (used by `topbar_schema`).
pub fn activities_schema() -> Value {
    json!({
        "type": "array", "maxItems": ACTIVITIES_MAX,
        "description": "Proactive activities: alerts in the top band that start when a trigger fires (developer/activities.md).",
        "items": {
            "type": "object", "required": ["id", "title", "triggers"],
            "properties": {
                "id": { "type": "string", "pattern": "^[a-z0-9._-]{1,40}$" },
                "kind": { "enum": KINDS },
                "title": { "type": "string", "minLength": 1, "maxLength": TITLE_MAX, "description": "May name event fields as {field}." },
                "subtitle": { "type": "string", "maxLength": SUBTITLE_MAX },
                "priority": { "enum": PRIORITIES, "description": "The ceiling. urgent is lowered to high unless the person approved the app." },
                "expiresSec": { "type": "integer", "minimum": EXPIRES_MIN_SEC, "maximum": EXPIRES_MAX_SEC, "description": "Default 900." },
                "icon": { "type": "string", "pattern": "^[a-z0-9-]{1,40}$" },
                "tint": { "enum": TINTS },
                "privacy": { "enum": PRIVACY, "description": "How much shows while Mini is locked or presenting. Default private." },
                "compact": { "type": "object", "description": "The band: icon, text of at most 24 characters, tint." },
                "expanded": { "type": "object", "description": "The card: body of at most 300 characters and up to 4 label/value rows." },
                "actions": { "type": "array", "maxItems": ACTIONS_MAX, "items": { "type": "object", "required": ["id", "label"], "properties": {
                    "id": { "type": "string", "pattern": "^[a-z0-9._-]{1,64}$" },
                    "label": { "type": "string", "minLength": 1, "maxLength": LABEL_MAX },
                    "action": { "type": "string", "description": "One of the app's own actions, run as the person." },
                    "input": { "type": "object" }
                } } },
                "triggers": { "type": "array", "minItems": 1, "maxItems": TRIGGERS_MAX, "items": { "type": "object", "required": ["on"], "properties": {
                    "id": { "type": "string", "pattern": "^[a-z0-9._-]{1,40}$" },
                    "on": { "type": "string", "description": "app:<event>, schedule, or host:<event on the host event allowlist>." },
                    "schedule": { "type": "string", "description": "With on: schedule. The id of the app's schedule, or * for any." },
                    "when": { "type": "string", "description": "field=value or field!=value on the event's data." },
                    "minIntervalSec": { "type": "integer", "minimum": MIN_INTERVAL_FLOOR_SEC, "maximum": MIN_INTERVAL_MAX_SEC, "description": "Default 60." },
                    "priority": { "enum": PRIORITIES }
                } } }
            }
        }
    })
}

// ---------------------------------------------------------------- events, templates, instances

/// One event as the engine sees it: where it came from, its name and the small object of fields templates and `when` may read.
#[derive(Debug, Clone, PartialEq)]
pub struct TriggerEvent {
    pub source: Source,
    /// App event name, the schedule's id, or the host event type.
    pub name: String,
    pub data: Value,
}

fn scalar(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn lookup(data: &Value, path: &str) -> Option<String> {
    let mut cur = data;
    for p in path.split('.') {
        cur = cur.get(p)?;
    }
    scalar(cur)
}

/// Does this trigger fire for this event?
pub fn matches(t: &TriggerDecl, ev: &TriggerEvent) -> bool {
    if t.source != ev.source {
        return false;
    }
    let name_ok = match t.source {
        Source::Schedule => t.name == "*" || t.name == ev.name,
        _ => t.name == ev.name,
    };
    if !name_ok {
        return false;
    }
    match &t.when {
        None => true,
        Some(w) => {
            let got = lookup(&ev.data, &w.field);
            let eq = got.as_deref() == Some(w.value.as_str());
            if w.negate {
                !eq
            } else {
                eq
            }
        }
    }
}

fn clean(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).collect()
}

fn cut(s: &str, max: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= max {
        t.to_string()
    } else {
        let mut o: String = t.chars().take(max.saturating_sub(1)).collect();
        o.push('…');
        o
    }
}

/// `{field}` replaced by the event's value (empty when the event has none), control characters removed.
pub fn fill(template: &str, data: &Value) -> String {
    let mut out = String::new();
    let mut rest = template;
    while let Some(i) = rest.find('{') {
        out.push_str(&rest[..i]);
        match rest[i..].find('}') {
            Some(j) => {
                out.push_str(&clean(&lookup(data, &rest[i + 1..i + j]).unwrap_or_default()));
                rest = &rest[i + j + 1..];
            }
            None => {
                out.push_str(&rest[i..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out
}

fn fill_value(v: &Value, data: &Value) -> Value {
    match v {
        Value::String(s) => json!(fill(s, data)),
        Value::Array(a) => Value::Array(a.iter().map(|x| fill_value(x, data)).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), fill_value(x, data))).collect()),
        other => other.clone(),
    }
}

/// FNV-1a over UTF-8, eight hex digits: the same in Rust and TypeScript, so instance ids agree.
pub fn fnv8(s: &str) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for b in s.as_bytes() {
        h ^= u32::from(*b);
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{h:08x}")
}

/// The effective priority: the trigger's ceiling (else the activity's), lowered to `high` unless the app may be urgent.
pub fn effective_priority(a: &ActivityDecl, t: &TriggerDecl, urgent_ok: bool) -> String {
    let want = t.priority.as_deref().unwrap_or(&a.priority);
    if want == "urgent" && !urgent_ok {
        "high".into()
    } else {
        want.into()
    }
}

/// What makes two starts "the same": the activity and what it says.
fn identity(a: &ActivityDecl, title: &str, subtitle: &str) -> String {
    format!("{}\u{1}{title}\u{1}{subtitle}", a.id)
}

/// The instance id the shell's registry keys on (with the app id): `p.<activity>.<hash of what it says>`.
pub fn instance_id(a: &ActivityDecl, ident: &str) -> String {
    format!("p.{}.{}", a.id, fnv8(ident))
}

/// The `island.activity` start payload for an event (`activity` of the event). `priority` is already clamped.
pub fn render(a: &ActivityDecl, t: &TriggerDecl, data: &Value, now: i64, priority: &str) -> Value {
    let title = {
        let f = cut(&fill(&a.title, data), TITLE_MAX);
        if f.is_empty() {
            "Alert".to_string()
        } else {
            f
        }
    };
    let subtitle = a.subtitle.as_ref().map(|s| cut(&fill(s, data), SUBTITLE_MAX)).filter(|s| !s.is_empty());
    let ident = identity(a, &title, subtitle.as_deref().unwrap_or(""));
    let expires_at = now + (a.expires_sec as i64) * 1000;
    let mut o = Map::new();
    o.insert("id".into(), json!(instance_id(a, &ident)));
    o.insert("kind".into(), json!(a.kind));
    o.insert("title".into(), json!(title));
    if let Some(s) = &subtitle {
        o.insert("subtitle".into(), json!(s));
    }
    o.insert("priority".into(), json!(priority));
    if let Some(i) = &a.icon {
        o.insert("icon".into(), json!(i));
    }
    if let Some(i) = &a.tint {
        o.insert("tint".into(), json!(i));
    }
    if let Some(Value::Object(c)) = &a.compact {
        let mut m = Map::new();
        for (k, v) in c {
            if k == "text" {
                let t = cut(&fill(v.as_str().unwrap_or(""), data), COMPACT_TEXT_MAX);
                if !t.is_empty() {
                    m.insert(k.clone(), json!(t));
                }
            } else {
                m.insert(k.clone(), v.clone());
            }
        }
        if !m.is_empty() {
            o.insert("compact".into(), Value::Object(m));
        }
    }
    if let Some(Value::Object(e)) = &a.expanded {
        let mut m = Map::new();
        if let Some(b) = e.get("body").and_then(Value::as_str) {
            let b = cut(&fill(b, data), BODY_MAX);
            if !b.is_empty() {
                m.insert("body".into(), json!(b));
            }
        }
        if let Some(rows) = e.get("rows").and_then(Value::as_array) {
            let rows: Vec<Value> = rows
                .iter()
                .filter_map(|r| {
                    let label = cut(&fill(r["label"].as_str()?, data), ROW_LABEL_MAX);
                    let value = cut(&fill(r["value"].as_str()?, data), ROW_VALUE_MAX);
                    (!label.is_empty() && !value.is_empty()).then(|| json!({ "label": label, "value": value }))
                })
                .collect();
            if !rows.is_empty() {
                m.insert("rows".into(), json!(rows));
            }
        }
        if !m.is_empty() {
            o.insert("expanded".into(), Value::Object(m));
        }
    }
    if !a.actions.is_empty() {
        let list: Vec<Value> = a
            .actions
            .iter()
            .map(|x| {
                let mut m = Map::new();
                m.insert("id".into(), json!(x.id));
                m.insert("label".into(), json!(x.label));
                if let Some(act) = &x.action {
                    m.insert("action".into(), json!(act));
                }
                if let Some(inp) = &x.input {
                    m.insert("input".into(), fill_value(inp, data));
                }
                Value::Object(m)
            })
            .collect();
        o.insert("actions".into(), json!(list));
    }
    o.insert("startedAt".into(), json!(now));
    o.insert("staleAt".into(), json!(now + (a.expires_sec as i64) * 500));
    o.insert("expiresAt".into(), json!(expires_at));
    o.insert("proactive".into(), json!({ "activity": a.id, "trigger": t.id, "privacy": a.privacy }));
    Value::Object(o)
}

// ---------------------------------------------------------------- the decision

/// What the host knows about the person's choices and the organisation's, for one start.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Gate {
    /// Org policy `topbar.proactive: off`.
    pub policy_off: bool,
    pub dnd: bool,
    /// The person muted this app.
    pub muted: bool,
    /// The person switched this trigger off.
    pub trigger_off: bool,
    /// A first-party app, or a third-party app whose install review the person accepted with the consent line.
    pub consent: bool,
    /// First-party, or the person allowed this app urgent alerts.
    pub urgent_ok: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    /// Start this activity (`activity` is the event payload's `activity`, `priority` the clamped one).
    Start { activity: Value },
    /// An identical alert is already showing: update it (`id`) with `patch` instead of a new start.
    Coalesce { id: String, patch: Value },
    Drop { reason: &'static str },
}

impl Verdict {
    pub fn to_json(&self) -> Value {
        match self {
            Verdict::Start { activity } => json!({ "verdict": "start", "activity": activity }),
            Verdict::Coalesce { id, patch } => json!({ "verdict": "coalesce", "id": id, "patch": patch }),
            Verdict::Drop { reason } => json!({ "verdict": "drop", "reason": reason }),
        }
    }
}

#[derive(Debug, Clone)]
struct Rec {
    app: String,
    ident: String,
    at: i64,
    /// `true`: a start (counts against the limits); `false`: folded into an existing one.
    start: bool,
}

/// What the engine remembers: starts of the last day, the last start per trigger, what is live, and what was dropped.
#[derive(Debug, Clone, Default)]
pub struct Ledger {
    recs: Vec<Rec>,
    last: BTreeMap<String, i64>,
    /// `app/instance id` → when it expires.
    live: BTreeMap<String, i64>,
    /// app → reason → count. Shown in the app's diagnostics.
    pub dropped: BTreeMap<String, BTreeMap<String, u64>>,
}

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;

impl Ledger {
    pub fn new() -> Ledger {
        Ledger::default()
    }

    fn drop(&mut self, app: &str, reason: &'static str) -> Verdict {
        *self.dropped.entry(app.into()).or_default().entry(reason.into()).or_default() += 1;
        Verdict::Drop { reason }
    }

    pub fn dropped_json(&self) -> Value {
        json!(self.dropped)
    }

    /// Forget starts older than a day and expired instances' bookkeeping is left to [`Ledger::sweep`].
    fn prune(&mut self, now: i64) {
        self.recs.retain(|r| now - r.at < DAY_MS);
        self.last.retain(|_, at| now - *at < MIN_INTERVAL_MAX_SEC as i64 * 1000);
    }

    /// Ends what has run its time: returns the `app/instance` keys that expired (the host sends each an `end`).
    pub fn sweep(&mut self, now: i64) -> Vec<String> {
        let gone: Vec<String> = self.live.iter().filter(|(_, at)| now >= **at).map(|(k, _)| k.clone()).collect();
        for k in &gone {
            self.live.remove(k);
        }
        gone
    }

    /// An instance ended some other way (the app stopped, the person dismissed it).
    pub fn forget(&mut self, key: &str) {
        self.live.remove(key);
    }

    pub fn live_keys(&self) -> Vec<String> {
        self.live.keys().cloned().collect()
    }

    /// When the soonest live instance expires (the host sleeps until then).
    pub fn next_expiry(&self) -> Option<i64> {
        self.live.values().copied().min()
    }
}

/// Decide what one matching event does. The order of the checks is the order of the design (§ 7.5 "Blocked when", then the limits);
/// the first that applies wins and is counted in `ledger.dropped`.
pub fn decide(ledger: &mut Ledger, now: i64, app: &str, a: &ActivityDecl, t: &TriggerDecl, data: &Value, gate: &Gate) -> Verdict {
    ledger.prune(now);
    if gate.policy_off {
        return ledger.drop(app, "policy");
    }
    if gate.muted {
        return ledger.drop(app, "muted");
    }
    if gate.trigger_off {
        return ledger.drop(app, "trigger_off");
    }
    if !gate.consent {
        return ledger.drop(app, "no_consent");
    }
    let priority = effective_priority(a, t, gate.urgent_ok);
    if gate.dnd && priority != "urgent" {
        return ledger.drop(app, "dnd");
    }
    let tkey = format!("{app}/{}", a.trigger_key(t));
    if let Some(prev) = ledger.last.get(&tkey) {
        if now - *prev < (t.min_interval_sec as i64) * 1000 {
            return ledger.drop(app, "interval");
        }
    }
    let activity = render(a, t, data, now, &priority);
    let ident = identity(a, activity["title"].as_str().unwrap_or(""), activity["subtitle"].as_str().unwrap_or(""));
    let key = format!("{app}/{}", activity["id"].as_str().unwrap_or(""));
    let same = |r: &&Rec| r.app == app && r.ident == ident && now - r.at < COALESCE_WINDOW_SEC * 1000;
    let starts = ledger.recs.iter().filter(same).filter(|r| r.start).count();
    if starts >= COALESCE_AFTER && ledger.live.get(&key).is_some_and(|exp| *exp > now) {
        let n = ledger.recs.iter().filter(same).count() + 1;
        ledger.recs.push(Rec { app: app.into(), ident, at: now, start: false });
        ledger.last.insert(tkey, now);
        let mut compact = activity.get("compact").cloned().unwrap_or_else(|| json!({}));
        compact["text"] = json!(format!("×{n}"));
        return Verdict::Coalesce { id: activity["id"].as_str().unwrap_or("").to_string(), patch: json!({ "compact": compact }) };
    }
    let in_hour = |r: &&Rec| r.start && now - r.at < HOUR_MS;
    if ledger.recs.iter().filter(in_hour).filter(|r| r.app == app).count() >= PER_APP_HOUR {
        return ledger.drop(app, "app_hour");
    }
    if ledger.recs.iter().filter(|r| r.start && r.app == app && now - r.at < DAY_MS).count() >= PER_APP_DAY {
        return ledger.drop(app, "app_day");
    }
    if ledger.recs.iter().filter(in_hour).count() >= ALL_APPS_HOUR {
        return ledger.drop(app, "all_apps_hour");
    }
    ledger.recs.push(Rec { app: app.into(), ident, at: now, start: true });
    ledger.last.insert(tkey, now);
    ledger.live.insert(key, activity["expiresAt"].as_i64().unwrap_or(now));
    Verdict::Start { activity }
}

// ---------------------------------------------------------------- presentation

/// How an instance is shown to whoever is looking: the shared redaction function decides the level (docs § 7.4), this maps the
/// result back onto the activity. `hidden` gives `None` (not drawn at all). A card that is not interactive (redacted, glance, or any
/// card while locked) keeps its buttons but marks them `disabled`; a redacted or glance card also says [`HIDDEN_TITLE`] instead of
/// its title. The band's `compact` text is glance by definition and stays. Buttons lose the action they run and its input: a
/// presenter only draws them, the shell keeps the real ones.
pub fn present(activity: &Value, ctx: &AudienceContext) -> Option<Value> {
    let privacy = activity["proactive"]["privacy"].as_str().unwrap_or("private");
    let rows: Vec<Value> = activity["expanded"]["rows"].as_array().cloned().unwrap_or_default().into_iter().map(|r| json!({ "title": r["label"], "value": r["value"] })).collect();
    let mut data = Map::new();
    data.insert("kind".into(), json!("activity"));
    data.insert("title".into(), activity["title"].clone());
    if !activity["subtitle"].is_null() {
        data.insert("subtitle".into(), activity["subtitle"].clone());
    }
    if let Some(b) = activity["expanded"]["body"].as_str() {
        data.insert("markdown".into(), json!(b));
    }
    if !rows.is_empty() {
        data.insert("items".into(), json!(rows));
    }
    let mut glance = Map::new();
    if let Some(t) = activity["compact"]["text"].as_str() {
        glance.insert("text".into(), json!(t));
    }
    if let Some(t) = activity["compact"]["icon"].as_str().or_else(|| activity["icon"].as_str()) {
        glance.insert("icon".into(), json!(t));
    }
    if let Some(t) = activity["compact"]["tint"].as_str().or_else(|| activity["tint"].as_str()) {
        glance.insert("tint".into(), json!(t));
    }
    data.insert("glance".into(), Value::Object(glance));
    let r = redact_widget_output(&Value::Object(data), Some(privacy), ctx);
    let mut out = activity.as_object()?.clone();
    out.insert("level".into(), json!(r.level.as_str()));
    out.insert("interactive".into(), json!(r.interactive));
    // Full: as authored. Redacted keeps the words only for a `public` activity (the organisation lowered it); everything else says
    // that details are hidden. Glance is the band's text alone.
    let hide = match r.level {
        Level::Hidden => return None,
        Level::Full => false,
        Level::Redacted => privacy != "public",
        Level::Glance => true,
    };
    if hide {
        out.insert("title".into(), json!(HIDDEN_TITLE));
        out.remove("subtitle");
        out.remove("expanded");
    }
    // A presenter draws buttons; it never needs (and never gets) the action a button runs or that action's input.
    if let Some(Value::Array(list)) = out.get_mut("actions") {
        for a in list.iter_mut() {
            if let Some(m) = a.as_object_mut() {
                m.remove("action");
                m.remove("input");
                if !r.interactive {
                    m.insert("disabled".into(), json!(true));
                }
            }
        }
    }
    Some(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture_path() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/activity-triggers.cases.json")
    }

    fn fixture() -> Value {
        serde_json::from_str(&std::fs::read_to_string(fixture_path()).unwrap()).unwrap()
    }

    fn manifest(activities: Value) -> Manifest {
        serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": "dev.acme.tasks", "name": "Tasks", "version": "1.0.0", "publisher": {"id": "acme", "name": "Acme"},
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Tasks", "slots": ["pane"]}],
            "actions": [
                {"id": "tasks.snooze.v1", "title": "Snooze", "sideEffect": "local", "handler": "worker"},
                {"id": "tasks.open.v1", "title": "Open", "sideEffect": "none", "handler": "ui", "view": "main"}
            ],
            "topbar": { "activities": activities }
        }))
        .unwrap()
    }

    fn event(e: &Value) -> TriggerEvent {
        let source = match e["source"].as_str().unwrap() {
            "app" => Source::App,
            "schedule" => Source::Schedule,
            _ => Source::Host,
        };
        TriggerEvent { source, name: e["name"].as_str().unwrap().into(), data: e.get("data").cloned().unwrap_or(json!({})) }
    }

    fn gate(g: &Value) -> Gate {
        let b = |k: &str, d: bool| g.get(k).and_then(Value::as_bool).unwrap_or(d);
        Gate { policy_off: b("policyOff", false), dnd: b("dnd", false), muted: b("muted", false), trigger_off: b("triggerOff", false), consent: b("consent", true), urgent_ok: b("urgentOk", false) }
    }

    /// One `decide` case run over its steps: per step the verdicts and, when the step dropped something, the app's cumulative counters.
    fn run_decide(c: &Value) -> Vec<(Value, Option<Value>)> {
        let name = c["name"].as_str().unwrap();
        let m = manifest(c["activities"].clone());
        m.validate().unwrap_or_else(|e| panic!("{name}: {}", e.message));
        let acts = m.proactive_activities();
        let mut ledger = Ledger::new();
        let mut out = Vec::new();
        for s in c["steps"].as_array().unwrap() {
            let now = s["at"].as_i64().unwrap();
            let app = s["app"].as_str().unwrap_or("dev.acme.tasks");
            let (g, ev) = (gate(&s["gate"]), event(&s["event"]));
            let before: u64 = ledger.dropped.get(app).map(|m| m.values().sum()).unwrap_or(0);
            let mut verdicts = Vec::new();
            for a in &acts {
                for t in a.triggers.iter().filter(|t| matches(t, &ev)) {
                    verdicts.push(decide(&mut ledger, now, app, a, t, &ev.data, &g).to_json());
                }
            }
            let after: u64 = ledger.dropped.get(app).map(|m| m.values().sum()).unwrap_or(0);
            out.push((json!(verdicts), (after > before).then(|| ledger.dropped_json()[app].clone())));
        }
        out
    }

    fn run_expiry(c: &Value) -> Vec<Value> {
        let m = manifest(c["activities"].clone());
        let acts = m.proactive_activities();
        let mut ledger = Ledger::new();
        let ev = event(&c["event"]);
        let v = decide(&mut ledger, c["startAt"].as_i64().unwrap(), "dev.acme.tasks", &acts[0], &acts[0].triggers[0], &ev.data, &Gate { consent: true, ..Default::default() });
        assert!(matches!(v, Verdict::Start { .. }), "{}", c["name"]);
        c["sweeps"].as_array().unwrap().iter().map(|s| json!(ledger.sweep(s["at"].as_i64().unwrap()))).collect()
    }

    fn install_error(c: &Value) -> Value {
        match manifest(c["activities"].clone()).validate() {
            Ok(()) => Value::Null,
            Err(e) => json!(e.message),
        }
    }

    fn present_of(c: &Value) -> Value {
        present(&c["activity"], &AudienceContext::from_json(&c["ctx"])).unwrap_or(Value::Null)
    }

    /// Writes the `expect` of every case into the fixture from this implementation (the TypeScript twin must then agree). Review the
    /// diff by hand before committing it: `REGENERATE=/tmp/in.json cargo test -p mini-contract regenerate -- --ignored`.
    #[test]
    #[ignore]
    fn regenerate() {
        let src = std::env::var("REGENERATE").expect("REGENERATE=<input fixture>");
        let mut doc: Value = serde_json::from_str(&std::fs::read_to_string(src).unwrap()).unwrap();
        for c in doc["cases"].as_array_mut().unwrap() {
            match c["kind"].as_str().unwrap() {
                "install" => c["error"] = install_error(c),
                "decide" => {
                    let run = run_decide(c);
                    for (s, (v, d)) in c["steps"].as_array_mut().unwrap().iter_mut().zip(run) {
                        s["expect"] = v;
                        if let Some(d) = d {
                            s["dropped"] = d;
                        }
                    }
                }
                "expiry" => {
                    let r = run_expiry(c);
                    for (s, e) in c["sweeps"].as_array_mut().unwrap().iter_mut().zip(r) {
                        s["expect"] = e;
                    }
                }
                "present" => c["expect"] = present_of(c),
                _ => unreachable!(),
            }
        }
        std::fs::write(fixture_path(), serde_json::to_string_pretty(&doc).unwrap() + "\n").unwrap();
    }

    /// The shared cases: install checks, the decision over a sequence of events, expiry and what each audience sees.
    #[test]
    fn matches_the_shared_cases() {
        let doc = fixture();
        let cases = doc["cases"].as_array().unwrap();
        assert!(cases.len() >= 40, "the fixture has {} cases", cases.len());
        for c in cases {
            let name = c["name"].as_str().unwrap();
            match c["kind"].as_str().unwrap() {
                "install" => assert_eq!(install_error(c), c["error"], "{name}"),
                "decide" => {
                    for (n, ((v, d), s)) in run_decide(c).into_iter().zip(c["steps"].as_array().unwrap()).enumerate() {
                        assert_eq!(v, s["expect"], "{name} step {n}");
                        assert_eq!(d.as_ref(), s.get("dropped"), "{name} step {n} dropped");
                    }
                }
                "expiry" => {
                    for (got, s) in run_expiry(c).into_iter().zip(c["sweeps"].as_array().unwrap()) {
                        assert_eq!(got, s["expect"], "{name} at {}", s["at"]);
                    }
                }
                "present" => assert_eq!(present_of(c), c["expect"], "{name}"),
                other => panic!("{name}: unknown case kind {other}"),
            }
        }
    }

    #[test]
    fn the_limits_are_the_documented_ones() {
        assert_eq!((PER_APP_HOUR, PER_APP_DAY, ALL_APPS_HOUR, COALESCE_AFTER), (6, 30, 20, 3));
        assert_eq!((EXPIRES_DEFAULT_SEC, EXPIRES_MAX_SEC, MIN_INTERVAL_FLOOR_SEC), (900, 28_800, 30));
    }

    #[test]
    fn the_hash_is_stable() {
        assert_eq!(fnv8(""), "811c9dc5");
        assert_eq!(fnv8("a"), "e40c292c");
        assert_eq!(fnv8("héllo"), fnv8("héllo"));
    }

    #[test]
    fn a_manifest_without_the_block_validates_and_round_trips() {
        let mut v = json!({
            "schema": "mini.app/v1", "id": "dev.acme.x", "name": "X", "version": "1.0.0", "publisher": {"id": "a", "name": "A"},
            "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "X", "slots": ["pane"]}]
        });
        let m: Manifest = serde_json::from_value(v.clone()).unwrap();
        m.validate().unwrap();
        assert!(m.proactive_activities().is_empty());
        v["topbar"] = json!({ "activities": [{ "id": "a", "title": "A", "triggers": [{ "on": "app:x" }] }] });
        let m: Manifest = serde_json::from_value(v.clone()).unwrap();
        m.validate().unwrap();
        assert_eq!(serde_json::to_value(&m).unwrap()["topbar"], v["topbar"], "nothing is lost on the way out");
    }
}
