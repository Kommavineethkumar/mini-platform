//! `notify` — island, toast, badge, status and activity. These only emit events; the shell renders them.
//!
//! `activity` (CONTRACT § 3.11): Live-Activity-style entries for the top band, `{op: "start" | "update" | "end", id, …}`.
//! The host is a validating router: it checks every field, normalises the shape and emits
//! `island.activity {v, appId, op, id, activity | patch | final, dismissAfterMs?}`. This keeps no state: the shell owns the registry
//! the person sees (ordering, limits, expiry), and the host keeps what is up (`notify_live`) only to give it to a shell that starts
//! or comes back.
//! The same cases are checked here and in `sdk/js/src/activities.ts` against `sdk/js/contract/island-activities.cases.json`.
//! `status` (CONTRACT § 5, "Top-bar status items"): one small item per app in the top band's right side,
//! `{icon, text?, tooltip?, progress?, tint?, menu?}` or `{clear: true}`. Emits `status {appId, item}`
//! (`item: null` clears). Clicks come back to the app as `command status.click` / `status.menu {id}`.
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};

pub struct NotifyCap;

const MAX_TEXT: usize = 500;

fn text_of(args: &Value) -> MiniResult<String> {
    let t = arg_str(args, "text")?;
    if t.chars().count() > MAX_TEXT {
        return Err(MiniError::invalid(format!(
            "`text` is longer than {MAX_TEXT} characters"
        )));
    }
    Ok(t.to_string())
}

pub const STATUS_TINTS: &[&str] = &["accent", "agent", "ok", "warn", "danger"];
const STATUS_MENU_MAX: usize = 12;

fn opt_text(args: &Value, k: &str, max: usize) -> MiniResult<Option<String>> {
    match args.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.chars().count() <= max && !s.chars().any(char::is_control) => {
            Ok(Some(s.trim().to_string()).filter(|s| !s.is_empty()))
        }
        Some(_) => Err(MiniError::invalid(format!("`{k}` must be text of at most {max} characters"))),
    }
}

/// A kit icon name (`download`, `mic` …) or a small `data:` image.
fn status_icon(s: &str) -> bool {
    let name = !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    let image = s.len() <= 8 * 1024
        && ["data:image/svg+xml", "data:image/png", "data:image/webp"].iter().any(|p| s.starts_with(p));
    name || image
}

/// Validate a `notify/status` call. `Ok(None)` clears the item.
pub fn status_item(args: &Value) -> MiniResult<Option<Value>> {
    if args.get("clear").and_then(Value::as_bool) == Some(true) {
        return Ok(None);
    }
    let icon = opt_text(args, "icon", 8 * 1024)?.ok_or_else(|| MiniError::invalid("`icon` is required (or `clear: true`)"))?;
    if !status_icon(&icon) {
        return Err(MiniError::invalid("`icon` must be an icon name like download, or a data: image of at most 8 KB"));
    }
    let mut item = json!({ "icon": icon, "at": now_ms() });
    if let Some(t) = opt_text(args, "text", 40)? {
        item["text"] = json!(t);
    }
    if let Some(t) = opt_text(args, "tooltip", 200)? {
        item["tooltip"] = json!(t);
    }
    match args.get("progress") {
        None | Some(Value::Null) => {}
        Some(v) => match v.as_f64().filter(|f| f.is_finite() && (0.0..=1.0).contains(f)) {
            Some(f) => item["progress"] = json!(f),
            None => return Err(MiniError::invalid("`progress` is a fraction between 0 and 1")),
        },
    }
    if let Some(t) = opt_text(args, "tint", 10)? {
        if !STATUS_TINTS.contains(&t.as_str()) {
            return Err(MiniError::invalid(format!("`tint` must be one of {}", STATUS_TINTS.join(", "))));
        }
        item["tint"] = json!(t);
    }
    match args.get("menu") {
        None | Some(Value::Null) => {}
        Some(Value::Array(a)) if a.len() <= STATUS_MENU_MAX => {
            let mut menu = Vec::new();
            for m in a {
                let id = opt_text(m, "id", 100)?.ok_or_else(|| MiniError::invalid("every menu item needs an id"))?;
                let label = opt_text(m, "label", 80)?.ok_or_else(|| MiniError::invalid("every menu item needs a label"))?;
                menu.push(json!({ "id": id, "label": label }));
            }
            item["menu"] = json!(menu);
        }
        Some(_) => return Err(MiniError::invalid(format!("`menu` must be a list of at most {STATUS_MENU_MAX} items"))),
    }
    Ok(Some(item))
}

// ---------------------------------------------------------------- activities (CONTRACT § 3.11, version 1)

/// Version of the activity shapes. Events carry it as `v`; consumers ignore fields they do not know.
pub const ACTIVITY_VERSION: u32 = 1;
pub const ACTIVITY_KINDS: &[&str] = &["progress", "timer", "recording", "media", "agent", "download", "call", "generic"];
pub const ACTIVITY_PRIORITIES: &[&str] = &["low", "normal", "high", "urgent"];
const ACTIVITY_ID_MAX: usize = 64;
const ACTIVITY_TITLE_MAX: usize = 80;
const ACTIVITY_SUBTITLE_MAX: usize = 120;
const ACTIVITY_ACTIONS_MAX: usize = 3;
const ACTIVITY_ACTION_LABEL_MAX: usize = 24;
const ACTIVITY_ACTION_NAME_MAX: usize = 128;
/// As a widget button's `done` (CONTRACT § 3.7).
const ACTIVITY_ACTION_DONE_MAX: usize = 80;
const ACTIVITY_COMPACT_TEXT_MAX: usize = 24;
const ACTIVITY_BODY_MAX: usize = 300;
const ACTIVITY_ROWS_MAX: usize = 4;
const ACTIVITY_ROW_LABEL_MAX: usize = 32;
const ACTIVITY_ROW_VALUE_MAX: usize = 80;
const ACTIVITY_STEPS_MIN: u64 = 2;
const ACTIVITY_STEPS_MAX: u64 = 12;
const ACTIVITY_STEP_LABEL_MAX: usize = 40;
/// Like ActivityKit's 4 KB: the whole normalised activity, serialised.
const ACTIVITY_BYTES_MAX: usize = 4096;
/// Largest time stamp accepted (year 2100, in ms).
const ACTIVITY_TIME_MAX: i64 = 4_102_444_800_000;
pub const ACTIVITY_DISMISS_MAX_MS: u64 = 30_000;
pub const ACTIVITY_DISMISS_DEFAULT_MS: u64 = 5_000;
const ACTIVITY_FIELDS: &[&str] = &[
    "op", "id", "kind", "title", "subtitle", "progress", "startedAt", "endsAt", "staleAt", "actions", "priority", "icon", "tint",
    "compact", "expanded", "steps", "final", "dismissAfterMs",
];

fn activity_id(args: &Value) -> MiniResult<String> {
    let id = args.get("id").and_then(Value::as_str).unwrap_or("");
    let ok = !id.is_empty()
        && id.len() <= ACTIVITY_ID_MAX
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'));
    if ok {
        Ok(id.to_string())
    } else {
        Err(MiniError::invalid(format!(
            "`id` is required: 1–{ACTIVITY_ID_MAX} characters from letters, digits and . _ : -"
        )))
    }
}

/// Text field: a string within `max` characters without control characters; empty means "not set".
fn activity_text(v: &Value, k: &str, max: usize) -> MiniResult<Option<String>> {
    match v {
        Value::String(s) if s.chars().count() <= max && !s.chars().any(char::is_control) => {
            Ok(Some(s.trim().to_string()).filter(|s| !s.is_empty()))
        }
        _ => Err(MiniError::invalid(format!("`{k}` must be text of at most {max} characters"))),
    }
}

fn activity_time(v: &Value, k: &str) -> MiniResult<i64> {
    v.as_i64()
        .filter(|t| *t > 0 && *t <= ACTIVITY_TIME_MAX)
        .ok_or_else(|| MiniError::invalid(format!("`{k}` must be a time in milliseconds since 1970")))
}

fn activity_choice(v: &Value, k: &str, allowed: &[&str]) -> MiniResult<String> {
    match v.as_str() {
        Some(s) if allowed.contains(&s) => Ok(s.to_string()),
        _ => Err(MiniError::invalid(format!("`{k}` must be one of {}", allowed.join(", ")))),
    }
}

fn activity_icon(v: &Value, k: &str) -> MiniResult<String> {
    match v.as_str() {
        Some(s) if !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') => {
            Ok(s.to_string())
        }
        _ => Err(MiniError::invalid(format!("`{k}` must be an icon name like download"))),
    }
}

fn activity_progress(v: &Value) -> MiniResult<f64> {
    v.as_f64()
        .filter(|f| f.is_finite() && (0.0..=1.0).contains(f))
        .ok_or_else(|| MiniError::invalid("`progress` is a fraction between 0 and 1 (or null for unknown)"))
}

fn activity_actions(v: &Value) -> MiniResult<Value> {
    let list = v.as_array().filter(|a| a.len() <= ACTIVITY_ACTIONS_MAX).ok_or_else(|| {
        MiniError::invalid(format!("`actions` must be a list of at most {ACTIVITY_ACTIONS_MAX} {{id, label}} items"))
    })?;
    let mut out = Vec::new();
    for a in list {
        let id = a.get("id").and_then(Value::as_str).unwrap_or("");
        let id_ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'));
        if !id_ok {
            return Err(MiniError::invalid("every action needs an `id` of lowercase letters, digits and . _ -"));
        }
        if out.iter().any(|x: &Value| x["id"] == id) {
            return Err(MiniError::invalid(format!("action `{id}` is listed twice")));
        }
        let label = activity_text(a.get("label").unwrap_or(&Value::Null), "label", ACTIVITY_ACTION_LABEL_MAX)?
            .ok_or_else(|| MiniError::invalid("every action needs a `label`"))?;
        let mut one = json!({ "id": id, "label": label });
        // An action of the app that the press runs as the person, without opening the app. Whether it is the app's own is checked
        // by the call (`own_activity_actions`); a host that does not know the two fields drops them and the press goes to the app.
        match a.get("action") {
            None | Some(Value::Null) => {}
            Some(Value::String(s)) if !s.is_empty() && s.chars().count() <= ACTIVITY_ACTION_NAME_MAX => {
                one["action"] = json!(s);
                match a.get("input") {
                    None | Some(Value::Null) => {}
                    Some(v) if v.is_object() => one["input"] = v.clone(),
                    Some(_) => return Err(MiniError::invalid("an action's `input` must be an object")),
                }
                // What is said once it worked. Without `action` the app itself answers the press and says what it did.
                if let Some(v) = a.get("done").filter(|v| !v.is_null()) {
                    if let Some(t) = activity_text(v, "done", ACTIVITY_ACTION_DONE_MAX)? {
                        one["done"] = json!(t);
                    }
                }
            }
            Some(_) => return Err(MiniError::invalid("an action's `action` must name one of the app's own actions")),
        }
        out.push(one);
    }
    Ok(json!(out))
}

fn activity_compact(v: &Value) -> MiniResult<Value> {
    let o = v.as_object().ok_or_else(|| MiniError::invalid("`compact` must be an object {icon?, text?, tint?}"))?;
    let mut out = serde_json::Map::new();
    if let Some(x) = o.get("icon").filter(|x| !x.is_null()) {
        out.insert("icon".into(), json!(activity_icon(x, "compact.icon")?));
    }
    if let Some(x) = o.get("text").filter(|x| !x.is_null()) {
        if let Some(t) = activity_text(x, "compact.text", ACTIVITY_COMPACT_TEXT_MAX)? {
            out.insert("text".into(), json!(t));
        }
    }
    if let Some(x) = o.get("tint").filter(|x| !x.is_null()) {
        out.insert("tint".into(), json!(activity_choice(x, "compact.tint", STATUS_TINTS)?));
    }
    Ok(Value::Object(out))
}

fn activity_expanded(v: &Value) -> MiniResult<Value> {
    let o = v.as_object().ok_or_else(|| MiniError::invalid("`expanded` must be an object {body?, rows?}"))?;
    let mut out = serde_json::Map::new();
    if let Some(x) = o.get("body").filter(|x| !x.is_null()) {
        if let Some(t) = activity_text(x, "expanded.body", ACTIVITY_BODY_MAX)? {
            out.insert("body".into(), json!(t));
        }
    }
    if let Some(x) = o.get("rows").filter(|x| !x.is_null()) {
        let rows = x.as_array().filter(|a| a.len() <= ACTIVITY_ROWS_MAX).ok_or_else(|| {
            MiniError::invalid(format!("`expanded.rows` must be a list of at most {ACTIVITY_ROWS_MAX} {{label, value}} items"))
        })?;
        let mut list = Vec::new();
        for r in rows {
            let label = activity_text(r.get("label").unwrap_or(&Value::Null), "expanded.rows.label", ACTIVITY_ROW_LABEL_MAX)?
                .ok_or_else(|| MiniError::invalid("every row needs a `label`"))?;
            let value = activity_text(r.get("value").unwrap_or(&Value::Null), "expanded.rows.value", ACTIVITY_ROW_VALUE_MAX)?
                .ok_or_else(|| MiniError::invalid("every row needs a `value`"))?;
            list.push(json!({ "label": label, "value": value }));
        }
        out.insert("rows".into(), json!(list));
    }
    Ok(Value::Object(out))
}

/// How far a piece of work of known steps is: `total` of them, `done` finished, and what each is called.
fn activity_steps(v: &Value) -> MiniResult<Value> {
    let bad = || {
        MiniError::invalid(format!(
            "`steps` must be {{total, done, labels?}}: {ACTIVITY_STEPS_MIN} to {ACTIVITY_STEPS_MAX} steps, `done` at most `total`"
        ))
    };
    let o = v.as_object().ok_or_else(bad)?;
    let total = o.get("total").and_then(Value::as_u64).filter(|n| (ACTIVITY_STEPS_MIN..=ACTIVITY_STEPS_MAX).contains(n)).ok_or_else(bad)?;
    let done = o.get("done").and_then(Value::as_u64).filter(|n| *n <= total).ok_or_else(bad)?;
    let mut out = json!({ "total": total, "done": done });
    if let Some(x) = o.get("labels").filter(|x| !x.is_null()) {
        let list = x.as_array().filter(|a| a.len() as u64 == total).ok_or_else(|| MiniError::invalid("`steps.labels` must name every step, in order"))?;
        let mut labels = Vec::new();
        for l in list {
            labels.push(activity_text(l, "steps.labels", ACTIVITY_STEP_LABEL_MAX)?.ok_or_else(|| MiniError::invalid("every step needs a name in `steps.labels`"))?);
        }
        out["labels"] = json!(labels);
    }
    Ok(out)
}

/// Normalise the fields shared by `start` (all of them) and `update` (any subset; `null` clears an optional one).
/// `clearable` keeps a literal `null` in the result so the shell can drop the field.
fn activity_fields(args: &Value, keys: &[&str], clearable: bool) -> MiniResult<serde_json::Map<String, Value>> {
    let mut out = serde_json::Map::new();
    for k in keys {
        let Some(v) = args.get(*k) else { continue };
        if v.is_null() {
            if clearable && *k != "title" && *k != "priority" {
                out.insert((*k).into(), Value::Null);
            }
            continue;
        }
        let val = match *k {
            "title" => json!(activity_text(v, "title", ACTIVITY_TITLE_MAX)?.ok_or_else(|| MiniError::invalid("`title` cannot be empty"))?),
            "subtitle" => match activity_text(v, "subtitle", ACTIVITY_SUBTITLE_MAX)? {
                Some(t) => json!(t),
                None if clearable => Value::Null,
                None => continue,
            },
            "progress" => json!(activity_progress(v)?),
            "startedAt" | "endsAt" | "staleAt" => json!(activity_time(v, k)?),
            "actions" => activity_actions(v)?,
            "priority" => json!(activity_choice(v, "priority", ACTIVITY_PRIORITIES)?),
            "icon" => json!(activity_icon(v, "icon")?),
            "tint" => json!(activity_choice(v, "tint", STATUS_TINTS)?),
            "compact" => activity_compact(v)?,
            "expanded" => activity_expanded(v)?,
            "steps" => activity_steps(v)?,
            _ => continue,
        };
        out.insert((*k).into(), val);
    }
    if let (Some(s), Some(e)) = (out.get("startedAt").and_then(Value::as_i64), out.get("endsAt").and_then(Value::as_i64)) {
        if e < s {
            return Err(MiniError::invalid("`endsAt` cannot be before `startedAt`"));
        }
    }
    Ok(out)
}

const ACTIVITY_SHARED: &[&str] =
    &["title", "subtitle", "progress", "startedAt", "endsAt", "staleAt", "actions", "priority", "icon", "tint", "compact", "expanded", "steps"];

/// Validate a `notify/activity` call and build the event payload (without `appId`, which the caller adds).
/// Returns the payload and the names of fields it did not know (reported back to the caller, never an error:
/// a newer SDK talking to an older host keeps working).
pub fn activity_event(args: &Value) -> MiniResult<(Value, Vec<String>)> {
    let obj = args.as_object().ok_or_else(|| MiniError::invalid("the activity call must be an object"))?;
    let ignored: Vec<String> = obj.keys().filter(|k| !ACTIVITY_FIELDS.contains(&k.as_str())).cloned().collect();
    let op = obj.get("op").and_then(Value::as_str).unwrap_or("");
    let id = activity_id(args)?;
    let payload = match op {
        "start" => {
            let kind = activity_choice(
                obj.get("kind").unwrap_or(&Value::Null),
                "kind",
                ACTIVITY_KINDS,
            )?;
            if obj.get("title").is_none_or(Value::is_null) {
                return Err(MiniError::invalid(
                    "`title` is required to start an activity",
                ));
            }
            let mut a = activity_fields(args, ACTIVITY_SHARED, false)?;
            a.entry("priority").or_insert_with(|| json!("normal"));
            a.insert("id".into(), json!(id));
            a.insert("kind".into(), json!(kind));
            let activity = Value::Object(a);
            if activity.to_string().len() > ACTIVITY_BYTES_MAX {
                return Err(MiniError::invalid(format!("the activity is larger than {ACTIVITY_BYTES_MAX} bytes")));
            }
            json!({ "v": ACTIVITY_VERSION, "op": "start", "id": id, "activity": activity })
        }
        "update" => {
            if obj.contains_key("kind") {
                return Err(MiniError::invalid("`kind` cannot change; end the activity and start another"));
            }
            let patch = Value::Object(activity_fields(args, ACTIVITY_SHARED, true)?);
            if patch.as_object().is_none_or(|m| m.is_empty()) {
                return Err(MiniError::invalid(
                    "an update needs at least one field to change",
                ));
            }
            if patch.to_string().len() > ACTIVITY_BYTES_MAX {
                return Err(MiniError::invalid(format!("the update is larger than {ACTIVITY_BYTES_MAX} bytes")));
            }
            json!({ "v": ACTIVITY_VERSION, "op": "update", "id": id, "patch": patch })
        }
        "end" => {
            let mut fin = serde_json::Map::new();
            if let Some(f) = obj.get("final").filter(|f| !f.is_null()) {
                if !f.is_object() {
                    return Err(MiniError::invalid("`final` must be an object"));
                }
                fin = activity_fields(f, &["title", "subtitle", "progress", "icon", "tint", "compact"], false)?;
            }
            let dismiss = match obj.get("dismissAfterMs") {
                None | Some(Value::Null) => ACTIVITY_DISMISS_DEFAULT_MS,
                Some(v) => v
                    .as_u64()
                    .filter(|n| *n <= ACTIVITY_DISMISS_MAX_MS)
                    .ok_or_else(|| MiniError::invalid(format!("`dismissAfterMs` is 0 to {ACTIVITY_DISMISS_MAX_MS}")))?,
            };
            json!({ "v": ACTIVITY_VERSION, "op": "end", "id": id, "final": Value::Object(fin), "dismissAfterMs": dismiss })
        }
        _ => return Err(MiniError::invalid("`op` must be start, update or end")),
    };
    Ok((payload, ignored))
}

/// Key the host puts in `CapCall.constraints` for `notify`: the ids of the actions the calling app declares.
/// The host overwrites whatever the manifest says, so an app cannot name actions it does not own.
pub const OWN_ACTIONS: &str = "ownActions";

/// The ids of the actions the calling app declares, as the host gave them.
fn own_actions(constraints: &Value) -> Vec<String> {
    constraints.get(OWN_ACTIONS).and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// A button of a live entry may only run an action of the app that shows it, for the reason `toast_undo` gives: the press runs with
/// the person's authority.
fn own_activity_actions(payload: &Value, own: &[String]) -> MiniResult<()> {
    let list = payload.pointer("/activity/actions").or_else(|| payload.pointer("/patch/actions")).and_then(Value::as_array);
    for action in list.into_iter().flatten().filter_map(|a| a["action"].as_str()) {
        if !own.iter().any(|o| o == action) {
            return Err(MiniError::forbidden("A button on a live entry can only run an action of the app that shows it.")
                .with_detail(json!({ "reason": "activity_action_not_own", "action": action })));
        }
    }
    Ok(())
}

/// `undo {action, input?}`: clicking the toast button invokes that action as the person (CONTRACT § 7 `toast`).
/// Only an action of the app that shows the toast is accepted: the click runs with the person's authority, so
/// naming another app's action would let any app borrow it (a confused deputy). The click still goes through
/// the normal dispatcher (rules and sealed-content gates apply to it as to any call by the person).
fn toast_undo(args: &Value, own_actions: &[String]) -> MiniResult<Option<Value>> {
    let Some(u) = args.get("undo").filter(|v| !v.is_null()) else {
        return Ok(None);
    };
    let action = u
        .get("action")
        .and_then(Value::as_str)
        .filter(|a| !a.is_empty() && a.len() <= 128)
        .ok_or_else(|| MiniError::invalid("`undo.action` must be an action id"))?;
    if !own_actions.iter().any(|a| a == action) {
        return Err(MiniError::forbidden(
            "A toast can only offer to undo an action of the app that shows it.",
        )
        .with_detail(json!({ "reason": "undo_action_not_own", "action": action })));
    }
    let mut out = json!({ "action": action });
    if let Some(input) = u.get("input").filter(|v| !v.is_null()) {
        if input.to_string().len() > 8 * 1024 {
            return Err(MiniError::invalid("`undo.input` is larger than 8 KB"));
        }
        out["input"] = input.clone();
    }
    Ok(Some(out))
}

/// `view {appId?, viewId?, slot?, params?}`: clicking opens that view. `appId` defaults to the caller,
/// and an app may only point at its own views (opening another app's view is `shell.views`' job).
fn toast_view(args: &Value, caller: &str) -> MiniResult<Option<Value>> {
    let Some(v) = args.get("view").filter(|v| !v.is_null()) else {
        return Ok(None);
    };
    if !v.is_object() {
        return Err(MiniError::invalid("`view` must be an object"));
    }
    let app = v.get("appId").and_then(Value::as_str).unwrap_or(caller);
    if app != caller {
        return Err(MiniError::forbidden(
            "a toast can only open a view of the app that shows it",
        ));
    }
    let mut out = json!({ "appId": app });
    for key in ["viewId", "slot"] {
        match v.get(key) {
            None | Some(Value::Null) => {}
            Some(Value::String(s)) if !s.is_empty() && s.len() <= 128 => out[key] = json!(s),
            Some(_) => return Err(MiniError::invalid(format!("`view.{key}` must be a short string"))),
        }
    }
    if let Some(p) = v.get("params").filter(|p| !p.is_null()) {
        if p.to_string().len() > 8 * 1024 {
            return Err(MiniError::invalid("`view.params` is larger than 8 KB"));
        }
        out["params"] = p.clone();
    }
    Ok(Some(out))
}

/// Store `count` as the app's badge unless the store already holds exactly that; `Ok(true)` when it wrote. Apps often
/// re-send an unchanged count, and a read is far cheaper than a write (each `kv_set` is an encrypted SQLite write plus
/// WAL traffic). The comparison is against the stored row, not a copy in memory, so it is right after a restart (the
/// row survived) and after a reset, purge or uninstall (the row is gone, so the next badge writes again).
fn persist_badge(env: &dyn HostEnv, app: &str, count: u64) -> MiniResult<bool> {
    let value = json!(count);
    // A failed read falls through to the write, as before.
    if env.kv_get("core:badges", app).ok().flatten().as_ref() == Some(&value) {
        return Ok(false);
    }
    env.kv_set("core:badges", app, &value)?;
    Ok(true)
}

impl Capability for NotifyCap {
    fn id(&self) -> &'static str {
        "notify"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["island", "toast", "badge", "status", "activity"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::None
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let app = app_id_of(&call);
            match call.op.as_str() {
                "island" => {
                    let state = arg_str(&call.args, "state")?;
                    if state.is_empty() || state.len() > 32 {
                        return Err(MiniError::invalid("`state` must be 1–32 characters"));
                    }
                    let text = text_of(&call.args)?;
                    let progress = match call.args.get("progress") {
                        None | Some(Value::Null) => Value::Null,
                        Some(v) => {
                            let f = v
                                .as_f64()
                                .filter(|f| f.is_finite() && (0.0..=1.0).contains(f));
                            match f {
                                Some(f) => json!(f),
                                None => {
                                    return Err(MiniError::invalid(
                                        "`progress` is a fraction between 0 and 1",
                                    ))
                                }
                            }
                        }
                    };
                    call.env.emit(
                        Event::new("island", json!({ "appId": app, "state": state, "text": text, "progress": progress }))
                            .for_app(&app),
                    );
                }
                "toast" => {
                    let text = text_of(&call.args)?;
                    let action = call.args.get("action").cloned().unwrap_or(Value::Null);
                    let mut payload = json!({ "appId": app, "text": text, "action": action });
                    let own = own_actions(&call.constraints);
                    if let Some(undo) = toast_undo(&call.args, &own)? {
                        payload["undo"] = undo;
                    }
                    if let Some(view) = toast_view(&call.args, &app)? {
                        payload["view"] = view;
                    }
                    // `deliver: true`: the host may also show this as a native notification when no Mini window is focused (P3d).
                    if call.args.get("deliver").and_then(Value::as_bool) == Some(true) {
                        payload["deliver"] = json!(true);
                    }
                    // `tone: "error"`: the toast is drawn with the failure icon and colour. It is the only tone there is.
                    match call.args.get("tone") {
                        None | Some(Value::Null) => {}
                        Some(Value::String(t)) if t == "error" => payload["tone"] = json!("error"),
                        Some(_) => return Err(MiniError::invalid("`tone` is \"error\" or left out")),
                    }
                    call.env
                        .emit(Event::new("toast", payload).for_app(&app));
                }
                "badge" => {
                    let count = call
                        .args
                        .get("count")
                        .and_then(Value::as_u64)
                        .filter(|c| *c <= 1_000_000)
                        .ok_or_else(|| {
                            MiniError::invalid(
                                "`count` must be a whole number (0 clears the badge)",
                            )
                        })?;
                    // Persist so the shell can restore badges after a reload; failure is not fatal.
                    let (env, key) = (call.env.clone(), app.to_string());
                    let _ = blocking(move || persist_badge(env.as_ref(), &key, count)).await;
                    call.env.emit(
                        Event::new("badge", json!({ "appId": app, "count": count })).for_app(&app),
                    );
                }
                "status" => {
                    let item = status_item(&call.args)?;
                    call.env.emit(Event::new("status", json!({ "appId": app, "item": item })).for_app(&app));
                }
                "activity" => {
                    let (mut payload, ignored) = activity_event(&call.args)?;
                    own_activity_actions(&payload, &own_actions(&call.constraints))?;
                    payload["appId"] = json!(app);
                    call.env.emit(Event::new("island.activity", payload).for_app(&app));
                    return json(json!({ "ok": true, "v": ACTIVITY_VERSION, "ignored": ignored }));
                }
                other => return Err(unknown_op("notify", other)),
            }
            json(json!({ "ok": true }))
        })
    }
}

#[cfg(test)]
mod badge_tests {
    use super::*;
    use crate::testutil::*;

    #[test]
    fn an_unchanged_badge_is_not_written_again() {
        let env = FakeEnv::temp();
        assert!(persist_badge(env.as_ref(), "dev.t", 3).unwrap());
        assert!(!persist_badge(env.as_ref(), "dev.t", 3).unwrap());
        assert!(persist_badge(env.as_ref(), "dev.t", 4).unwrap());
        assert!(persist_badge(env.as_ref(), "dev.u", 4).unwrap(), "one app's badge says nothing about another's");
        assert!(persist_badge(env.as_ref(), "dev.t", 0).unwrap());
        assert!(!persist_badge(env.as_ref(), "dev.t", 0).unwrap());
    }

    #[test]
    fn a_reset_or_a_restart_with_other_data_writes_again() {
        let env = FakeEnv::temp();
        assert!(persist_badge(env.as_ref(), "dev.t", 3).unwrap());
        // Reset, purge or uninstall removed the row: the same count is stored again.
        env.kv_delete("core:badges", "dev.t").unwrap();
        assert!(persist_badge(env.as_ref(), "dev.t", 3).unwrap());
        assert_eq!(env.kv_get("core:badges", "dev.t").unwrap(), Some(json!(3)));
        // A fresh process keeps no memory of its own: the stored row decides (here it differs, so it writes).
        env.kv_set("core:badges", "dev.t", &json!(7)).unwrap();
        assert!(persist_badge(env.as_ref(), "dev.t", 3).unwrap());
        assert!(!persist_badge(env.as_ref(), "dev.t", 3).unwrap());
    }

    #[tokio::test]
    async fn every_badge_call_still_reaches_the_shell() {
        let env = FakeEnv::temp();
        for _ in 0..2 {
            call_cap(&env, &NotifyCap, Some("dev.t"), "w", "badge", json!({"count": 5}), json!({})).await.unwrap();
        }
        assert_eq!(env.events_of("badge").len(), 2);
        assert_eq!(env.kv_get("core:badges", "dev.t").unwrap(), Some(json!(5)));
    }
}
