//! Custom widgets in the Dashboard's team layout (`customs` of the `layout` setting): what a widget may hold, and which actions it may
//! read with. Every member's Dashboard refreshes them by itself, so they use only actions that read.
//!
//! The fields and limits are those of `cleanSharedCustom` in sdk/types/layoutBundle.ts. An app's manifest says what an action does
//! (`sideEffect`), and the portal has no manifest of the apps that come with Mini, so it goes by the action's name: [`READS`].

use serde_json::{json, Map, Value};

pub const MAX: usize = 20;
const TEMPLATES: [&str; 8] = ["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"];
const SECRET_KEYS: [&str; 10] = ["token", "secret", "pass", "auth", "cookie", "apikey", "api_key", "credential", "bearer", "private"];

/// The last word of an action that reads: `notes.list.v1`, `bills.upcoming.v1`.
const READS: &[&str] = &[
    "about", "active", "activity", "all", "balances", "boards", "budgets", "cards", "changes", "collections", "coming", "costs", "count",
    "current", "days", "decks", "deleted", "details", "digest", "drafts", "due", "events", "facts", "files", "find", "get", "goals", "groups",
    "history", "info", "insights", "items", "labels", "last", "latest", "limits", "linked", "links", "list", "lists", "lookup", "meetings",
    "messages", "mine", "month", "needed", "needs", "next", "now", "overview", "owed", "pages", "payments", "people", "places", "polls",
    "preview", "project", "projects", "query", "questions", "read", "recall", "recent", "recipes", "reminders", "report", "results",
    "routines", "runs", "saved", "search", "sessions", "stats", "summary", "tabs", "tasks", "team", "tests", "timers", "today", "totals",
    "trips", "unread", "upcoming", "updates", "waiting", "week", "weekly", "year",
];
/// Actions of Mini's own apps with such a last word that also do something. The test below reads every manifest.
const NOT_READS: &[&str] = &["articles.site.find", "browser.prices.read", "browser.search", "browser.tabs.recent", "focus.together.due", "watchread.next"];

pub fn valid_id(id: &str) -> bool {
    (1..=100).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// Whether a custom widget may use this action.
pub fn reads(action: &str) -> bool {
    let is_version = |s: &str| s.strip_prefix('v').is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    let name = action.rsplit_once('.').filter(|(_, v)| is_version(v)).map_or(action, |(name, _)| name);
    let Some((app, last)) = name.rsplit_once('.') else { return false };
    // A tool of an MCP server says for itself what it does, and not by its name.
    !app.is_empty() && !name.starts_with("mcp.") && READS.contains(&last) && !NOT_READS.contains(&name)
}

fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}
fn line(v: Option<&Value>, max: usize) -> Option<String> {
    v.and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(|s| cut(s, max))
}

fn input(v: Option<&Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for (k, v) in v.and_then(Value::as_object).into_iter().flatten() {
        let low = k.to_ascii_lowercase();
        if out.len() >= 16 || k.is_empty() || k.chars().count() > 60 || SECRET_KEYS.iter().any(|s| low.contains(s)) {
            continue;
        }
        let clean = match v {
            Value::String(s) => json!(cut(s, 500)),
            Value::Number(_) | Value::Bool(_) => v.clone(),
            Value::Array(a) => a.iter().take(20).filter_map(|x| match x {
                Value::String(s) => Some(json!(cut(s, 200))),
                Value::Number(_) | Value::Bool(_) => Some(x.clone()),
                _ => None,
            }).collect(),
            _ => continue,
        };
        out.insert(k.clone(), clean);
    }
    out
}

fn map(v: Option<&Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for (k, v) in v.and_then(Value::as_object).into_iter().flatten().take(40) {
        let clean = match v {
            Value::String(s) => json!(cut(s, 300)),
            Value::Object(o) if k == "item" || k == "series" => o.iter().take(40).filter_map(|(k, x)| x.as_str().map(|s| (k.clone(), json!(cut(s, 300))))).collect::<Map<_, _>>().into(),
            Value::Array(a) if k == "columns" => a.iter().filter(|c| c.is_object()).take(12)
                .map(|c| json!({"title": cut(c["title"].as_str().unwrap_or(""), 60), "path": cut(c["path"].as_str().unwrap_or(""), 300)})).collect(),
            _ => continue,
        };
        out.insert(k.clone(), clean);
    }
    out
}

/// The widget with the fields Mini knows, each within its limit; `None` when it has no action or template to draw with. Whether the
/// action [`reads`] is asked on its own, so that a refusal can say so.
pub fn clean(id: &str, v: &Value) -> Option<Value> {
    let action = v["source"]["action"].as_str().filter(|a| !a.is_empty() && a.len() <= 200 && !a.contains(char::is_whitespace))?;
    let template = v["template"].as_str().filter(|t| TEMPLATES.contains(t))?;
    if !valid_id(id) {
        return None;
    }
    let mut source = json!({"action": action});
    let given = input(v["source"].get("input"));
    if !given.is_empty() {
        source["input"] = given.into();
    }
    let every = match v["refreshSec"].as_f64() {
        Some(s) if s <= 0.0 => 0,
        Some(s) => s.round().clamp(30.0, 86_400.0) as i64,
        None => 300,
    };
    let mut out = json!({
        "id": id, "title": line(v.get("title"), 80).unwrap_or_else(|| "Widget".into()), "source": source,
        "template": template, "map": map(v.get("map")), "refreshSec": every,
    });
    if let Some(d) = line(v.get("description"), 200) {
        out["description"] = json!(d);
    }
    if let Some(a) = line(v.get("appId"), 200) {
        out["appId"] = json!(a);
    }
    Some(out)
}

pub fn action(custom: &Value) -> &str {
    custom["source"]["action"].as_str().unwrap_or_default()
}

/// A stored team layout as members get it: its custom widgets that read, and the items that show one of those.
pub fn served(layout: &mut Value) {
    let Some(o) = layout.as_object_mut() else { return };
    let Some(stored) = o.remove("customs") else { return };
    let kept: Map<String, Value> = stored.as_object().into_iter().flatten().filter_map(|(id, v)| clean(id, v).filter(|c| reads(action(c))).map(|c| (id.clone(), c))).collect();
    if let Some(items) = o.get_mut("items").and_then(Value::as_array_mut) {
        items.retain(|i| i["widget"].as_str().and_then(|w| w.strip_prefix("custom:")).is_none_or(|id| kept.contains_key(id)));
    }
    if !kept.is_empty() {
        o.insert("customs".into(), kept.into());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_custom_widget_uses_actions_that_read() {
        for a in ["notes.list.v1", "bills.upcoming.v1", "teamboard.search.v2", "com.acme.stock.items.list.v1", "acme.report"] {
            assert!(reads(a), "{a}");
        }
        for a in ["files.trash.empty.v1", "notes.create.v1", "platform.message.send.v1", "browser.navigate.v1", "terminal.run.v1", "list.v1", "list", "v1", "", "mcp.issues.list", "browser.search.v1", "acme.list.delete.v1", "acme.listen.v1"] {
            assert!(!reads(a), "{a}");
        }
    }

    /// What the names say is what the manifests say, for every app that comes with Mini.
    #[test]
    fn no_action_that_does_something_passes_for_one_that_reads() {
        let (mut read, mut passes, mut wrong) = (0, 0, Vec::new());
        for dir in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps")).unwrap() {
            let Ok(text) = std::fs::read_to_string(dir.unwrap().path().join("manifest.json")) else { continue };
            let manifest: Value = serde_json::from_str(&text).unwrap();
            for a in manifest["actions"].as_array().into_iter().flatten() {
                let (id, none) = (a["id"].as_str().unwrap(), a["sideEffect"] == "none");
                read += usize::from(none);
                match (reads(id), none) {
                    (true, true) => passes += 1,
                    (true, false) => wrong.push(id.to_string()),
                    _ => {}
                }
            }
        }
        assert!(wrong.is_empty(), "name these in NOT_READS: {wrong:?}");
        assert!(passes * 2 > read, "{passes} of the {read} actions that read can be used");
    }

    #[test]
    fn a_custom_widget_keeps_the_fields_mini_knows_within_their_limits() {
        let given = json!({"id": "other", "title": " Bills ", "extra": 1, "template": "list", "refreshSec": 5, "appId": "dev.mini.bills",
            "source": {"action": "bills.upcoming.v1", "input": {"days": 30, "apiToken": "x", "deep": {"a": 1}, "q": "y".repeat(600)}, "more": true},
            "map": {"rows": "$.bills", "item": {"title": "$.name", "n": 1}, "columns": [{"title": "Name", "path": "$.name", "x": 1}, 3], "z": 4}});
        assert_eq!(clean("bills", &given).unwrap(), json!({"id": "bills", "title": "Bills", "template": "list", "refreshSec": 30, "appId": "dev.mini.bills",
            "source": {"action": "bills.upcoming.v1", "input": {"days": 30, "q": "y".repeat(500)}},
            "map": {"rows": "$.bills", "item": {"title": "$.name"}, "columns": [{"title": "Name", "path": "$.name"}]}}));
        assert!(clean("bills", &json!({"template": "list"})).is_none());
        assert!(clean("bills", &json!({"source": {"action": "bills.upcoming.v1"}, "template": "page"})).is_none());
    }

    #[test]
    fn a_stored_layout_is_served_with_the_widgets_that_read() {
        let widget = |a: &str| json!({"title": "W", "template": "list", "source": {"action": a}});
        let mut v = json!({"items": [{"widget": "builtin:clock"}, {"widget": "custom:a"}, {"widget": "custom:b"}], "customs": {"a": widget("notes.list.v1"), "b": widget("files.trash.empty.v1")}});
        served(&mut v);
        assert_eq!(v["items"], json!([{"widget": "builtin:clock"}, {"widget": "custom:a"}]));
        assert_eq!(v["customs"].as_object().unwrap().keys().collect::<Vec<_>>(), ["a"]);
        let mut plain = json!({"items": [{"widget": "builtin:clock"}]});
        served(&mut plain);
        assert_eq!(plain, json!({"items": [{"widget": "builtin:clock"}]}));
    }
}
