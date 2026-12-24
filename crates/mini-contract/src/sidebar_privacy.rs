//! Privacy of sidebar rows (docs/design/app-kinds.md § 7.4, AK9 gap closed in phase 3; CONTRACT § 3.4 "Privacy of rows").
//!
//! Widgets were redacted for Presenting and the lock screen in phase 2; the rows apps publish to the sidebar (a Notes row
//! naming a pinned note, a Browser tab title) were not. Two additive things fix that, both optional so an older app keeps
//! working unchanged:
//!
//! * `private` on an entry (`true` / `false`) marks one row;
//! * the capability request `shell.sidebar` may carry `"privacy": "private"` ("this app's rows hold private data"): every
//!   row of that app that is **not marked** is then private (unmarked data in a private source fails safe, like widgets).
//!   `"public"` or nothing leaves unmarked rows public, which is what every app did before.
//!
//! [`redact_entry`] decides what a viewer may see. It reuses the widget levels (`redaction::widget_level`) with the sidebar
//! as the surface, so the person's `privacy.presenting`, `privacy.widgetsWhenLocked` and the org's `dashboard.audience.*`
//! ceilings apply to rows exactly as they do to widgets. The host never redacts (it stores what the app published); the
//! shell calls the TypeScript twin, `sdk/types/sidebarPrivacy.ts`, before it draws a row. Both run
//! `sdk/js/contract/sidebar-privacy.cases.json`; change the Rust side, the TypeScript file and the fixture together.
//!
//! No I/O here (docs/dev/CONVENTIONS.md).

use crate::redaction::{widget_level, AudienceContext, Level, Privacy, Surface};
use crate::{Manifest, MiniError, MiniResult};
use serde_json::{json, Map, Value};

/// The capability whose request carries the app-wide declaration.
pub const SIDEBAR_CAPABILITY: &str = "shell.sidebar";
/// The longest `create` label.
const CREATE_LABEL_MAX: usize = 40;
pub const ROW_PRIVACY: &[&str] = &["public", "private"];

/// What a hidden title says instead, by kind. Neutral: no word of the app's data.
pub fn placeholder_title(kind: &str) -> &'static str {
    match kind {
        "tab" => "Private tab",
        "task" => "Private task",
        "session" => "Private session",
        "chat" => "Private chat",
        "run" => "Private run",
        _ => "Private item",
    }
}

impl Manifest {
    /// Install check: `shell.sidebar` may carry `privacy: public | private` and `create`, the words of the plus on the app's own row
    /// ("New board"; `sidebarCreateLabel` in sdk/types/sidebarPrivacy.ts).
    pub(crate) fn validate_sidebar_privacy(&self) -> MiniResult<()> {
        if let Some(c) = self.declares(SIDEBAR_CAPABILITY) {
            if let Some(p) = c.constraints.get("privacy") {
                if !p.as_str().is_some_and(|s| ROW_PRIVACY.contains(&s)) {
                    return Err(MiniError::invalid("shell.sidebar: privacy must be public or private"));
                }
            }
            if let Some(l) = c.constraints.get("create") {
                if !l.as_str().is_some_and(|s| !s.trim().is_empty() && s.trim().encode_utf16().count() <= CREATE_LABEL_MAX) {
                    return Err(MiniError::invalid("shell.sidebar: create must be a label of 1 to 40 characters"));
                }
            }
        }
        Ok(())
    }

    /// Does this app declare that its sidebar rows hold private data?
    pub fn sidebar_rows_private(&self) -> bool {
        self.declares(SIDEBAR_CAPABILITY).and_then(|c| c.constraints.get("privacy")).and_then(Value::as_str) == Some("private")
    }
}

/// Is this row private? The row's own mark wins; otherwise the app's declaration.
pub fn row_is_private(app_private: bool, entry: &Value) -> bool {
    entry.get("private").and_then(Value::as_bool).unwrap_or(app_private)
}

/// What a viewer may see of one row: `{level: "full", entry}`, `{level: "redacted", entry}` (neutral title, structure only) or
/// `{level: "hidden"}`. `ctx.surface` is forced to the sidebar.
pub fn redact_entry(entry: &Value, app_private: bool, ctx: &AudienceContext) -> Value {
    if !row_is_private(app_private, entry) {
        return json!({ "level": "full", "entry": entry });
    }
    let ctx = AudienceContext { surface: Surface::Sidebar, ..*ctx };
    match widget_level(Privacy::Private, &ctx).level {
        Level::Full => json!({ "level": "full", "entry": entry }),
        Level::Hidden => json!({ "level": "hidden" }),
        _ => json!({ "level": "redacted", "entry": redacted_row(entry) }),
    }
}

/// The structure of a row with every word and picture of the app's data removed.
fn redacted_row(e: &Value) -> Value {
    let mut o = Map::new();
    let kind = e.get("kind").and_then(Value::as_str).unwrap_or("item");
    for k in ["id", "appId", "kind", "parentId", "pinned", "openedAt", "lastActiveAt", "snoozedUntil", "order"] {
        if let Some(v) = e.get(k) {
            o.insert(k.into(), v.clone());
        }
    }
    o.insert("title".into(), json!(placeholder_title(kind)));
    o.insert("redacted".into(), json!(true));
    if let Some(s) = e.get("state").and_then(Value::as_object) {
        let mut st = Map::new();
        for k in ["active", "loading", "audible", "sharing", "agent", "unread"] {
            if let Some(v) = s.get(k).filter(|v| v.is_boolean()) {
                st.insert(k.into(), v.clone());
            }
        }
        // A count is structure; text in a badge is words.
        if let Some(n) = s.get("badge").filter(|v| v.is_number()) {
            st.insert("badge".into(), n.clone());
        }
        o.insert("state".into(), Value::Object(st));
    }
    Value::Object(o)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cases() -> Vec<Value> {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/sidebar-privacy.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        doc["cases"].as_array().unwrap().clone()
    }

    /// The fixture shared with `sdk/js/test/sidebarPrivacy.test.ts`.
    #[test]
    fn rows_match_the_shared_cases() {
        let all = cases();
        assert!(all.len() >= 24, "the fixture has {} cases", all.len());
        for c in &all {
            let name = c["name"].as_str().unwrap();
            let ctx = AudienceContext::from_json(&c["ctx"]);
            let got = redact_entry(&c["entry"], c["appPrivate"].as_bool().unwrap_or(false), &ctx);
            assert_eq!(got, c["expect"], "{name}");
        }
    }

    #[test]
    fn a_redacted_row_never_carries_the_apps_words() {
        let e = json!({"id": "n_1", "kind": "item", "title": "Salary review", "subtitle": "HR", "url": "https://x.test/hr", "icon": "data:image/png;base64,AA==",
            "thumbnail": "data:image/png;base64,AA==", "group": {"id": "g", "title": "Layoffs"}, "actions": [{"id": "x", "label": "Delete Salary review"}],
            "spark": {"values": [1, 2]}, "state": {"unread": true, "badge": "HR!"}, "pinned": true});
        let ctx = AudienceContext { presenting: true, ..Default::default() };
        let out = redact_entry(&e, true, &ctx);
        let text = out.to_string();
        for leaked in ["Salary", "HR", "x.test", "Layoffs", "Delete", "base64", "spark"] {
            assert!(!text.contains(leaked), "{leaked} leaked: {text}");
        }
        assert_eq!(out["level"], "redacted");
        assert_eq!(out["entry"]["pinned"], true);
    }

    #[test]
    fn the_declaration_is_validated() {
        let mut m: Manifest = serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": "dev.test.p", "name": "P", "version": "1.0.0", "publisher": {"id": "t", "name": "t"},
            "entry": {"worker": "w.js"}, "views": [], "actions": [],
            "capabilities": [{"id": "shell.sidebar", "privacy": "private"}]
        })).unwrap();
        assert!(m.sidebar_rows_private());
        assert!(m.validate_sidebar_privacy().is_ok());
        m.capabilities[0].constraints.insert("privacy".into(), json!("secret"));
        assert!(m.validate_sidebar_privacy().unwrap_err().message.contains("public or private"));
        m.capabilities[0].constraints.insert("privacy".into(), json!("private"));
        m.capabilities[0].constraints.insert("create".into(), json!("New board"));
        assert!(m.validate_sidebar_privacy().is_ok());
        for bad in [json!(""), json!("  "), json!(true), json!("x".repeat(41))] {
            m.capabilities[0].constraints.insert("create".into(), bad);
            assert!(m.validate_sidebar_privacy().unwrap_err().message.contains("1 to 40"));
        }
        m.capabilities[0].constraints.remove("create");
        m.capabilities[0].constraints.remove("privacy");
        assert!(!m.sidebar_rows_private(), "no declaration: unmarked rows stay public, as before");
    }
}
