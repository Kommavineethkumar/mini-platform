//! Widgets (CONTRACT § 3.7): data, not frames. An app declares widgets, each backed by one of its own
//! actions with side effect `none` that returns `WidgetData`; the Dashboard draws them with Mini's own
//! components.
//!
//! `GET /api/v1/widgets?context=current` (S, A with `actions.invoke`) lists the widgets of every enabled
//! app visible in the context. Each one is checked again here (the manifest check at install covers new
//! packages; this covers older installs and dev links): the action must exist, be the app's own and have
//! side effect `none`, otherwise the widget is left out.
//!
//! `validate_data` checks a `WidgetData` value; apps' tests use the SDK's twin (`@mini/sdk` widgets.ts).

use crate::apps;
use crate::state::S;
use mini_contract::{Context, InstalledApp, MiniError, MiniResult, SideEffect, WidgetDef, WIDGET_MIN_REFRESH_SEC};
use serde_json::{json, Value};

pub const KINDS: &[&str] = &["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"];
pub const TINTS: &[&str] = &["accent", "agent", "ok", "warn", "danger"];
pub const DEFAULT_REFRESH_SEC: u32 = 300;
const MAX_ITEMS: usize = 100;

/// Why `w` cannot be offered (None: it is sound).
pub fn problem(app: &InstalledApp, w: &WidgetDef) -> Option<String> {
    match app.manifest.action(&w.action) {
        None => Some(format!("{} is not one of {}'s actions", w.action, app.id)),
        Some(a) if a.side_effect != SideEffect::None => Some(format!("{} has side effect {:?}, not none", w.action, a.side_effect)),
        Some(_) => None,
    }
}

fn widget_json(app: &InstalledApp, w: &WidgetDef) -> Value {
    let sizes: Vec<String> = if w.sizes.is_empty() { vec!["m".into()] } else { w.sizes.clone() };
    let default_size = w.default_size.clone().filter(|d| sizes.contains(d)).unwrap_or_else(|| sizes[0].clone());
    json!({
        "key": format!("{}/{}", app.id, w.id),
        "appId": app.id,
        "appName": app.manifest.name,
        "icon": format!("/api/v1/apps/{}/icon", app.id),
        "id": w.id,
        "title": w.title,
        "description": w.description,
        "action": w.action,
        "sizes": sizes,
        "defaultSize": default_size,
        "refreshSec": w.refresh_sec.unwrap_or(DEFAULT_REFRESH_SEC).max(WIDGET_MIN_REFRESH_SEC),
        "input": w.input.clone().unwrap_or_else(|| json!({ "type": "object" })),
    })
}

/// `{widgets: [...]}` for the enabled apps visible in `ctx`, ordered by app name then manifest order.
pub fn for_context(state: &S, ctx: &Context) -> MiniResult<Value> {
    let mut list = apps::visible_apps(state, ctx)?;
    list.retain(|a| a.enabled);
    list.sort_by_key(|a| a.manifest.name.to_lowercase());
    let mut out = Vec::new();
    for app in &list {
        for w in &app.manifest.widgets {
            match problem(app, w) {
                None => out.push(widget_json(app, w)),
                Some(p) => tracing::warn!(app = %app.id, widget = %w.id, "widget left out: {p}"),
            }
        }
    }
    Ok(json!({ "widgets": out }))
}

// ---------------------------------------------------------------- WidgetData

fn bad(msg: impl Into<String>) -> MiniError {
    MiniError::invalid(msg.into())
}

fn opt_string(o: &serde_json::Map<String, Value>, k: &str, max: usize) -> MiniResult<()> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(()),
        Some(Value::String(s)) if s.chars().count() <= max => Ok(()),
        _ => Err(bad(format!("{k} must be a string of at most {max} characters"))),
    }
}

fn check_open(v: Option<&Value>, at: &str) -> MiniResult<()> {
    match v {
        None | Some(Value::Null) => Ok(()),
        Some(Value::Object(o)) if o.get("app").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) => Ok(()),
        _ => Err(bad(format!("{at}.open needs app"))),
    }
}

fn check_action(v: Option<&Value>, at: &str) -> MiniResult<()> {
    match v {
        None | Some(Value::Null) => Ok(()),
        Some(Value::Object(o)) if o.get("id").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) && o.get("label").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) => Ok(()),
        _ => Err(bad(format!("{at}.action needs id and label"))),
    }
}

/// Check a `WidgetData` value (CONTRACT § 3.7): the kind is known and the fields that kind draws are there
/// and well-typed. Extra fields are allowed (ignored by the Dashboard).
pub fn validate_data(v: &Value) -> MiniResult<()> {
    let o = v.as_object().ok_or_else(|| bad("WidgetData must be an object"))?;
    let kind = o.get("kind").and_then(Value::as_str).unwrap_or("");
    if !KINDS.contains(&kind) {
        return Err(bad(format!("kind must be one of {}", KINDS.join(", "))));
    }
    for k in ["title", "subtitle", "caption", "unit"] {
        opt_string(o, k, 300)?;
    }
    if let Some(t) = o.get("updatedAt").filter(|t| !t.is_null()) {
        if !t.as_f64().is_some_and(|n| n.is_finite() && n >= 0.0) {
            return Err(bad("updatedAt must be a time in milliseconds"));
        }
    }
    let items = match o.get("items") {
        None | Some(Value::Null) => None,
        Some(Value::Array(a)) if a.len() <= MAX_ITEMS => Some(a),
        Some(_) => return Err(bad(format!("items must be a list of at most {MAX_ITEMS}"))),
    };
    if let Some(items) = items {
        for (i, it) in items.iter().enumerate() {
            let at = format!("items[{i}]");
            let io = it.as_object().ok_or_else(|| bad(format!("{at} must be an object")))?;
            if !io.get("title").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
                return Err(bad(format!("{at}.title is required")));
            }
            for k in ["subtitle", "icon", "badge", "id"] {
                opt_string(io, k, 300).map_err(|e| bad(format!("{at}: {}", e.message)))?;
            }
            if let Some(t) = io.get("tint").filter(|t| !t.is_null()) {
                if !t.as_str().is_some_and(|t| TINTS.contains(&t)) {
                    return Err(bad(format!("{at}.tint must be one of {}", TINTS.join(", "))));
                }
            }
            if let Some(t) = io.get("time").filter(|t| !t.is_null()) {
                if !t.is_number() {
                    return Err(bad(format!("{at}.time must be a time in milliseconds")));
                }
            }
            check_open(io.get("open"), &at)?;
            check_action(io.get("action"), &at)?;
        }
    }
    match kind {
        "metric" => match o.get("value") {
            Some(Value::String(_)) | Some(Value::Number(_)) => {}
            _ => return Err(bad("a metric needs a value (string or number)")),
        },
        "list" | "timeline" => {
            if items.is_none() {
                return Err(bad(format!("a {kind} needs items")));
            }
        }
        "chart" => {
            let s = o.get("series").and_then(Value::as_array).ok_or_else(|| bad("a chart needs series"))?;
            for (i, se) in s.iter().enumerate() {
                let pts = se.get("points").and_then(Value::as_array).ok_or_else(|| bad(format!("series[{i}].points is required")))?;
                let ok = pts.iter().all(|p| p.as_array().is_some_and(|p| p.len() == 2 && (p[0].is_number() || p[0].is_string()) && p[1].is_number()));
                if !ok || !se.get("name").is_some_and(Value::is_string) {
                    return Err(bad(format!("series[{i}] needs a name and [x, y] points")));
                }
            }
            if let Some(c) = o.get("chart").filter(|c| !c.is_null()) {
                if !c.as_str().is_some_and(|c| matches!(c, "line" | "bar" | "area")) {
                    return Err(bad("chart must be line, bar or area"));
                }
            }
        }
        "table" => {
            let cols = o.get("columns").and_then(Value::as_array).ok_or_else(|| bad("a table needs columns"))?;
            let rows = o.get("rows").and_then(Value::as_array).ok_or_else(|| bad("a table needs rows"))?;
            if !cols.iter().all(Value::is_string) || !rows.iter().all(|r| r.as_array().is_some_and(|r| r.iter().all(|c| c.is_string() || c.is_number()))) {
                return Err(bad("columns are strings; rows are lists of strings and numbers"));
            }
        }
        "markdown" => {
            if !o.get("markdown").is_some_and(Value::is_string) {
                return Err(bad("a markdown widget needs markdown"));
            }
        }
        "progress" => {
            let p = o.get("progress").and_then(Value::as_object).ok_or_else(|| bad("a progress widget needs progress"))?;
            if !(p.get("value").is_some_and(Value::is_number) && p.get("max").is_some_and(Value::is_number)) {
                return Err(bad("progress needs value and max"));
            }
        }
        "empty" => {
            let e = o.get("empty").and_then(Value::as_object).ok_or_else(|| bad("an empty widget needs empty.text"))?;
            if !e.get("text").is_some_and(Value::is_string) {
                return Err(bad("an empty widget needs empty.text"));
            }
            check_action(e.get("action"), "empty")?;
        }
        _ => {}
    }
    if let Some(f) = o.get("footer").filter(|f| !f.is_null()) {
        if !f.get("text").is_some_and(Value::is_string) {
            return Err(bad("footer needs text"));
        }
        check_open(f.get("open"), "footer")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widget_data_kinds() {
        assert!(validate_data(&json!({"kind": "metric", "value": 3, "unit": "tasks"})).is_ok());
        assert!(validate_data(&json!({"kind": "metric"})).is_err());
        assert!(validate_data(&json!({"kind": "list", "items": [{"title": "A", "tint": "warn", "open": {"app": "dev.mini.notes", "params": {"id": "n1"}}}]})).is_ok());
        assert!(validate_data(&json!({"kind": "list", "items": [{"subtitle": "no title"}]})).is_err());
        assert!(validate_data(&json!({"kind": "list", "items": [{"title": "A", "tint": "pink"}]})).is_err());
        assert!(validate_data(&json!({"kind": "list", "items": [{"title": "A", "action": {"id": "x.y.v1"}}]})).is_err());
        assert!(validate_data(&json!({"kind": "chart", "chart": "bar", "series": [{"name": "runs", "points": [["Mon", 2], [2, 3]]}]})).is_ok());
        assert!(validate_data(&json!({"kind": "chart", "series": [{"name": "runs", "points": [[1]]}]})).is_err());
        assert!(validate_data(&json!({"kind": "table", "columns": ["a"], "rows": [["x"], [1]]})).is_ok());
        assert!(validate_data(&json!({"kind": "progress", "progress": {"value": 1, "max": 3}})).is_ok());
        assert!(validate_data(&json!({"kind": "empty", "empty": {"text": "Nothing yet", "action": {"id": "a.b.v1", "label": "Add"}}})).is_ok());
        assert!(validate_data(&json!({"kind": "empty"})).is_err());
        assert!(validate_data(&json!({"kind": "markdown", "markdown": "**hi**", "footer": {"text": "All", "open": {"app": "x"}}})).is_ok());
        assert!(validate_data(&json!({"kind": "pie"})).is_err());
        assert!(validate_data(&json!([])).is_err());
    }
}
