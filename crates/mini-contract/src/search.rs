//! The `search` manifest block: an app's search provider (CONTRACT § 3.17).
//!
//! An app names one of its own read-only worker actions and says where the typed text goes in and where the rows come
//! out. The shell's search (the palette) then asks that action as the person types, shows at most a few rows per app, and
//! opens a row in the app's view. The block is optional and declarative: it grants nothing, and a host that does not know
//! it ignores it. This module owns the declaration and its install-time checks; what the palette does with it (the
//! timeout, the per-app bound, a failing provider) is `ui/shell/src/state/crossSearch.ts`.

use crate::{Handler, Manifest, MiniError, MiniResult, SideEffect};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Longest `label` (what the results are called, as in "Notebook pages"), in characters.
pub const SEARCH_LABEL_MAX: usize = 40;
/// Longest property name a provider may point at (`query`, `results`, a field, the view param).
pub const SEARCH_KEY_MAX: usize = 40;
/// The input property the typed text is sent in when `query` is absent.
pub const SEARCH_DEFAULT_QUERY: &str = "query";
/// The output property the rows are read from when `results` is absent.
pub const SEARCH_DEFAULT_RESULTS: &str = "results";
/// The row field read as the id, and as the title, when `fields` does not say.
pub const SEARCH_DEFAULT_ID: &str = "id";
pub const SEARCH_DEFAULT_TITLE: &str = "title";

/// The `search` block. Only `action` is required.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchBlock {
    /// One of this app's own actions, with side effect `none` and `handler: "worker"`.
    pub action: String,
    /// What the results are called, plural ("Notebook pages"). Absent: the app's name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// The input property that takes the typed text. Absent: `query`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
    /// The input property that takes the most rows wanted (a whole number). Absent: no limit is sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<String>,
    /// The output property that holds the rows (an array of objects). Absent: `results`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub results: Option<String>,
    /// Which property of a row is its id, its title and its second line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fields: Option<SearchFields>,
    /// How a row opens. Absent: the app's main view opens with no params.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub open: Option<SearchOpen>,
}

/// The result shape: the row properties the shell reads. Anything else in a row is ignored.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchFields {
    /// A string or number that names the row. Absent: `id`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// The first line. Absent: `title`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The second line. Absent: no second line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snippet: Option<String>,
}

/// Where a row opens: the view param that takes the row's id, and optionally which of the app's views.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchOpen {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    pub param: String,
}

/// A property name the shell reads or writes: a letter, then letters, digits or `_`. No dots, so nothing is ever read
/// through a path, and never `__proto__` and its like.
pub fn key_ok(k: &str) -> bool {
    let mut chars = k.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic()) && k.len() <= SEARCH_KEY_MAX && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

const KEY_PATTERN: &str = "^[A-Za-z][A-Za-z0-9_]{0,39}$";

/// CONTRACT § 3.17: the action is this app's own, read-only and answered by the worker; names are plain property names;
/// a named input property exists when the action lists its properties; the view is one of the app's views.
pub fn validate(m: &Manifest) -> MiniResult<()> {
    let Some(s) = &m.search else { return Ok(()) };
    let Some(a) = m.action(&s.action) else {
        return Err(MiniError::invalid(format!("search names {}, which is not one of this app's actions", s.action)));
    };
    if a.side_effect != SideEffect::None {
        return Err(MiniError::invalid(format!("search: action {} must have side effect none", s.action)));
    }
    // A UI-handled action would mount the app's view (hidden) for every search a person types.
    if a.handler != Handler::Worker {
        return Err(MiniError::invalid(format!("search: action {} must have handler worker, so it answers without a view", s.action)));
    }
    if let Some(l) = &s.label {
        if l.trim().is_empty() || l.chars().count() > SEARCH_LABEL_MAX || l.chars().any(|c| c.is_control()) {
            return Err(MiniError::invalid(format!("search.label must be 1 to {SEARCH_LABEL_MAX} characters, without control characters")));
        }
    }
    let fields = s.fields.clone().unwrap_or_default();
    let keys = [
        ("query", &s.query), ("limit", &s.limit), ("results", &s.results),
        ("fields.id", &fields.id), ("fields.title", &fields.title), ("fields.snippet", &fields.snippet),
    ];
    for (name, key) in keys {
        if key.as_ref().is_some_and(|k| !key_ok(k)) {
            return Err(MiniError::invalid(format!("search.{name} must be a property name: a letter, then letters, digits or _ (at most {SEARCH_KEY_MAX})")));
        }
    }
    // When the action lists its input properties, the ones the shell fills must be among them.
    if let Some(props) = a.input.get("properties").and_then(Value::as_object).filter(|p| !p.is_empty()) {
        let query = s.query.as_deref().unwrap_or(SEARCH_DEFAULT_QUERY);
        if !props.contains_key(query) {
            return Err(MiniError::invalid(format!("search: action {} has no input property {query} for the typed text", s.action)));
        }
        if let Some(limit) = s.limit.as_deref().filter(|l| !props.contains_key(*l)) {
            return Err(MiniError::invalid(format!("search: action {} has no input property {limit}", s.action)));
        }
    }
    if s.limit.is_some() && s.limit.as_deref() == Some(s.query.as_deref().unwrap_or(SEARCH_DEFAULT_QUERY)) {
        return Err(MiniError::invalid("search.limit and search.query must be different properties"));
    }
    if let Some(o) = &s.open {
        if !key_ok(&o.param) {
            return Err(MiniError::invalid(format!("search.open.param must be a property name: a letter, then letters, digits or _ (at most {SEARCH_KEY_MAX})")));
        }
        if let Some(v) = &o.view {
            if !m.views.iter().any(|x| &x.id == v) {
                return Err(MiniError::invalid(format!("search.open.view names the unknown view {v}")));
            }
        }
        if m.views.is_empty() {
            return Err(MiniError::invalid("search.open needs the app to have a view"));
        }
    }
    Ok(())
}

/// The JSON Schema fragment for `search`.
pub fn json_schema() -> Value {
    let key = |desc: &str| json!({ "type": "string", "pattern": KEY_PATTERN, "description": desc });
    json!({
        "type": "object", "required": ["action"],
        "description": "The app's search provider: one of its own read-only worker actions that the shell's search asks as a person types. Optional; grants nothing.",
        "properties": {
            "action": { "type": "string", "description": "One of this app's own actions, with sideEffect none and handler worker." },
            "label": { "type": "string", "minLength": 1, "maxLength": SEARCH_LABEL_MAX, "description": "What the results are called, plural, for example Notebook pages. Absent: the app's name." },
            "query": key("The input property that takes the typed text. Absent: query."),
            "limit": key("The input property that takes the most rows wanted. Absent: no limit is sent."),
            "results": key("The output property that holds the rows, an array of objects. Absent: results."),
            "fields": {
                "type": "object",
                "description": "The result shape: which property of a row is its id, its title and its second line.",
                "properties": {
                    "id": key("A string or number that names the row. Absent: id."),
                    "title": key("The first line. Absent: title."),
                    "snippet": key("The second line. Absent: none.")
                }
            },
            "open": {
                "type": "object", "required": ["param"],
                "description": "How a row opens. Absent: the app's main view opens.",
                "properties": {
                    "view": { "type": "string", "description": "One of the app's views. Absent: the main view." },
                    "param": key("The view param that takes the row's id.")
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Manifest {
        serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": "dev.test.pages", "name": "Pages", "version": "1.0.0",
            "publisher": {"id": "t", "name": "T"},
            "entry": {"ui": "ui/index.html", "worker": "worker.js"},
            "views": [{"id": "main", "title": "Pages", "slots": ["pane"]}],
            "actions": [
                {"id": "pages.search.v1", "title": "Search", "sideEffect": "none", "handler": "worker",
                 "input": {"type": "object", "properties": {"query": {"type": "string"}, "limit": {"type": "integer"}}}},
                {"id": "pages.find.v1", "title": "Find", "sideEffect": "none", "handler": "ui"},
                {"id": "pages.write.v1", "title": "Write", "sideEffect": "local", "handler": "worker"},
                {"id": "pages.loose.v1", "title": "Loose", "sideEffect": "none", "handler": "worker"}
            ],
            "capabilities": [{"id": "storage.kv", "reason": "Keep pages"}]
        }))
        .unwrap()
    }

    fn with(search: Value) -> Manifest {
        let mut m = sample();
        m.search = Some(serde_json::from_value(search).unwrap());
        m
    }

    #[test]
    fn a_manifest_without_search_stays_valid_and_unchanged() {
        let m = sample();
        assert!(m.search.is_none());
        m.validate().unwrap();
        assert!(serde_json::to_value(&m).unwrap().get("search").is_none(), "absent stays absent");
    }

    #[test]
    fn the_shortest_provider_names_only_its_action() {
        let m = with(json!({"action": "pages.search.v1"}));
        m.validate().unwrap();
        assert_eq!(serde_json::to_value(&m).unwrap()["search"], json!({"action": "pages.search.v1"}));
    }

    #[test]
    fn a_full_provider_round_trips() {
        let block = json!({
            "action": "pages.search.v1", "label": "Notebook pages", "query": "query", "limit": "limit", "results": "results",
            "fields": {"id": "page", "title": "page", "snippet": "excerpt"}, "open": {"view": "main", "param": "page"}
        });
        let m = with(block.clone());
        m.validate().unwrap();
        let v = serde_json::to_value(&m).unwrap();
        assert_eq!(v["search"], block);
        let back: Manifest = serde_json::from_value(v).unwrap();
        assert_eq!(back.search, m.search);
    }

    #[test]
    fn the_action_must_be_the_apps_own_read_only_worker_action() {
        let err = |s: Value| with(s).validate().unwrap_err().message;
        assert!(err(json!({"action": "notes.search.v1"})).contains("not one of this app's actions"));
        assert!(err(json!({"action": "pages.write.v1"})).contains("side effect none"));
        assert!(err(json!({"action": "pages.find.v1"})).contains("handler worker"));
    }

    #[test]
    fn names_are_plain_property_names() {
        let err = |s: Value| with(s).validate().unwrap_err().message;
        assert!(err(json!({"action": "pages.loose.v1", "query": "a.b"})).contains("search.query"));
        assert!(err(json!({"action": "pages.loose.v1", "results": "__proto__"})).contains("search.results"));
        assert!(err(json!({"action": "pages.loose.v1", "results": ""})).contains("search.results"));
        assert!(err(json!({"action": "pages.loose.v1", "fields": {"title": "x".repeat(SEARCH_KEY_MAX + 1)}})).contains("search.fields.title"));
        assert!(err(json!({"action": "pages.loose.v1", "fields": {"id": "0id"}})).contains("search.fields.id"));
        assert!(err(json!({"action": "pages.loose.v1", "fields": {"snippet": "a b"}})).contains("search.fields.snippet"));
        assert!(err(json!({"action": "pages.loose.v1", "open": {"param": "a-b"}})).contains("search.open.param"));
        assert!(err(json!({"action": "pages.loose.v1", "limit": "query"})).contains("different"));
    }

    #[test]
    fn named_input_properties_must_exist_when_the_action_lists_them() {
        let err = |s: Value| with(s).validate().unwrap_err().message;
        assert!(err(json!({"action": "pages.search.v1", "query": "q"})).contains("no input property q"));
        assert!(err(json!({"action": "pages.search.v1", "limit": "max"})).contains("no input property max"));
        // An action that lists no properties is taken at its word.
        with(json!({"action": "pages.loose.v1", "query": "q", "limit": "max"})).validate().unwrap();
    }

    #[test]
    fn the_label_is_short_plain_text() {
        let err = |l: String| with(json!({"action": "pages.search.v1", "label": l})).validate().unwrap_err().message;
        assert!(err(" ".into()).contains("search.label"));
        assert!(err("x".repeat(SEARCH_LABEL_MAX + 1)).contains("search.label"));
        assert!(err("two\nlines".into()).contains("control"));
        with(json!({"action": "pages.search.v1", "label": "é".repeat(SEARCH_LABEL_MAX)})).validate().unwrap();
    }

    #[test]
    fn open_names_a_view_the_app_has() {
        assert!(with(json!({"action": "pages.search.v1", "open": {"view": "gone", "param": "page"}})).validate().unwrap_err().message.contains("unknown view gone"));
        with(json!({"action": "pages.search.v1", "open": {"param": "page"}})).validate().unwrap();
    }

    #[test]
    fn the_schema_accepts_what_validate_accepts() {
        let s = json_schema();
        assert_eq!(s["required"], json!(["action"]));
        for k in ["query", "limit", "results"] {
            assert_eq!(s["properties"][k]["pattern"], KEY_PATTERN);
        }
        assert_eq!(s["properties"]["label"]["maxLength"], SEARCH_LABEL_MAX);
        assert_eq!(s["properties"]["open"]["required"], json!(["param"]));
        assert!(key_ok("page") && key_ok("a_1") && !key_ok("") && !key_ok("_a") && !key_ok("a.b"));
    }
}
