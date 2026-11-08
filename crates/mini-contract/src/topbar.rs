//! The `topbar` manifest block: fixed top-bar actions (docs/design/app-kinds.md § 7.5, AK17; CONTRACT § 2 "Top-bar actions").
//!
//! An app lists a few of its own actions; the shell shows them as a compact strip in the top band while that app is the
//! focused one. This module owns the declaration and its install-time checks. What the strip does with the list (visible
//! count, "More", hide and reorder, the lock) is `ui/shell/src/state/topbarActionsModel.ts`, which uses the same constants
//! (`TOPBAR_MAX_VISIBLE`) and the schema fragment below.
//!
//! `activities` (proactive activities, AK18) is kept as raw JSON so a manifest that already has it survives a round trip
//! until that change request lands.

use crate::{Manifest, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Most fixed actions an app may declare.
pub const TOPBAR_MAX_DECLARED: usize = 12;
/// Most actions the strip shows at once; the rest go behind "More" (design § 7.5).
pub const TOPBAR_MAX_VISIBLE: usize = 5;
/// Longest title (shown in "More" and as the tooltip), longest confirmation text and largest static input, in bytes.
pub const TOPBAR_TITLE_MAX: usize = 40;
pub const TOPBAR_CONFIRM_MAX: usize = 140;
pub const TOPBAR_INPUT_MAX_BYTES: usize = 4096;

/// `topbar.actions[]`: one button of the strip. Pressing it runs `action` (an action of the declaring app) through the
/// dispatcher as the person, with `input` as the input.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TopbarAction {
    pub id: String,
    pub title: String,
    /// A kit icon name (`plus`, `search`, `reader`...).
    pub icon: String,
    /// One of this app's own actions.
    pub action: String,
    /// Static input. When the action needs more than this supplies, the shell opens the app's main view instead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    /// Text of the question asked before running (a `destructive` or `external` action always asks, with this text if given).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirm: Option<String>,
    /// `Mod+N`: modifiers `Mod`, `Ctrl`, `Alt`, `Shift`, `Super`, then one key. Works while the shell has the keyboard.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcut: Option<String>,
    /// Shown from the start (default). `false`: the action exists but starts hidden, the person can show it.
    #[serde(default = "default_true", skip_serializing_if = "is_true")]
    pub default: bool,
}

fn default_true() -> bool {
    true
}
fn is_true(b: &bool) -> bool {
    *b
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TopbarBlock {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<TopbarAction>,
    /// Proactive activities and their triggers (AK18). Raw JSON until that change request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activities: Option<Value>,
}

pub(crate) fn icon_name_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn action_id_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

/// `Mod+N`, `Mod+Shift+F`, `Alt+F9`: at least one modifier, then one key of 1 to 12 letters or digits (`N`, `F9`, `Space`, `KeyN`).
pub fn shortcut_ok(s: &str) -> bool {
    let parts: Vec<&str> = s.split('+').collect();
    let Some((key, mods)) = parts.split_last() else { return false };
    !mods.is_empty()
        && mods.iter().all(|m| matches!(*m, "Mod" | "Ctrl" | "Alt" | "Shift" | "Super"))
        && (1..mods.len()).all(|i| !mods[..i].contains(&mods[i]))
        && !key.is_empty()
        && !["mod", "ctrl", "alt", "shift", "super"].contains(&key.to_ascii_lowercase().as_str())
        && key.len() <= 12
        && key.chars().all(|c| c.is_ascii_alphanumeric())
}

impl Manifest {
    /// AK17: ids, titles, icons, own actions, input, shortcuts. Errors name the path (`topbar.actions[1].action`).
    pub(crate) fn validate_topbar(&self) -> MiniResult<()> {
        let Some(t) = &self.topbar else { return Ok(()) };
        if t.actions.len() > TOPBAR_MAX_DECLARED {
            return Err(MiniError::invalid(format!("topbar.actions: an app may declare at most {TOPBAR_MAX_DECLARED} actions")));
        }
        let mut ids = std::collections::HashSet::new();
        let mut keys = std::collections::HashSet::new();
        for (i, a) in t.actions.iter().enumerate() {
            let at = format!("topbar.actions[{i}]");
            if !action_id_ok(&a.id) {
                return Err(MiniError::invalid(format!("{at}.id must be 1 to 40 characters of a-z, 0-9, . - _")));
            }
            if !ids.insert(a.id.as_str()) {
                return Err(MiniError::invalid(format!("{at}.id: `{}` is declared twice", a.id)));
            }
            if a.title.trim().is_empty() || a.title.chars().count() > TOPBAR_TITLE_MAX || a.title.chars().any(|c| c.is_control()) {
                return Err(MiniError::invalid(format!("{at}.title must be 1 to {TOPBAR_TITLE_MAX} characters")));
            }
            if !icon_name_ok(&a.icon) {
                return Err(MiniError::invalid(format!("{at}.icon must be a kit icon name such as plus or search (a-z, 0-9, -)")));
            }
            if self.action(&a.action).is_none() {
                return Err(MiniError::invalid(format!("{at}.action names `{}`, which is not one of this app's actions", a.action)));
            }
            if let Some(input) = &a.input {
                if !input.is_object() {
                    return Err(MiniError::invalid(format!("{at}.input must be an object")));
                }
                if input.to_string().len() > TOPBAR_INPUT_MAX_BYTES {
                    return Err(MiniError::invalid(format!("{at}.input must be at most {TOPBAR_INPUT_MAX_BYTES} bytes")));
                }
            }
            if let Some(c) = &a.confirm {
                if c.trim().is_empty() || c.chars().count() > TOPBAR_CONFIRM_MAX || c.chars().any(|c| c.is_control()) {
                    return Err(MiniError::invalid(format!("{at}.confirm must be 1 to {TOPBAR_CONFIRM_MAX} characters")));
                }
            }
            if let Some(s) = &a.shortcut {
                if !shortcut_ok(s) {
                    return Err(MiniError::invalid(format!("{at}.shortcut `{s}` must look like Mod+N (modifiers Mod, Ctrl, Alt, Shift, Super, then one key)")));
                }
                if !keys.insert(s.as_str()) {
                    return Err(MiniError::invalid(format!("{at}.shortcut `{s}` is used by another action of this app")));
                }
            }
        }
        if t.activities.as_ref().is_some_and(|a| !a.is_array()) {
            return Err(MiniError::invalid("topbar.activities must be a list"));
        }
        Ok(())
    }
}

/// The JSON Schema of the `topbar` property (used by `schema.rs`).
pub fn topbar_schema() -> Value {
    json!({
        "type": "object",
        "description": "Fixed top-bar actions: a compact strip of the app's own actions, shown while the app is focused (developer/surfaces.md).",
        "properties": {
            "actions": { "type": "array", "maxItems": TOPBAR_MAX_DECLARED, "items": {
                "type": "object", "required": ["id", "title", "icon", "action"],
                "properties": {
                    "id": { "type": "string", "pattern": "^[a-z0-9._-]{1,40}$" },
                    "title": { "type": "string", "minLength": 1, "maxLength": TOPBAR_TITLE_MAX },
                    "icon": { "type": "string", "pattern": "^[a-z0-9-]{1,40}$", "description": "A kit icon name such as plus, search or reader." },
                    "action": { "type": "string", "description": "One of the app's own actions." },
                    "input": { "type": "object", "description": "Static input for the action." },
                    "confirm": { "type": "string", "minLength": 1, "maxLength": TOPBAR_CONFIRM_MAX },
                    "shortcut": { "type": "string", "pattern": "^((Mod|Ctrl|Alt|Shift|Super)\\+)+[A-Za-z0-9]{1,12}$", "description": "For example Mod+N." },
                    "default": { "type": "boolean", "description": "Shown from the start (default true)." }
                }
            } },
            "activities": { "type": "array", "description": "Proactive activities (not available yet)." }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Value {
        json!({
            "schema": "mini.app/v1", "id": "dev.t.bar", "name": "Bar", "version": "1.0.0", "publisher": {"id": "t", "name": "T"},
            "entry": {"ui": "ui/index.html", "worker": "worker.js"}, "views": [{"id": "main", "title": "Bar", "slots": ["pane"]}],
            "actions": [
                {"id": "bar.new.v1", "title": "New", "sideEffect": "local", "handler": "worker"},
                {"id": "bar.find.v1", "title": "Find", "sideEffect": "none", "handler": "ui", "view": "main"}
            ],
            "topbar": {"actions": [
                {"id": "new", "title": "New thing", "icon": "plus", "action": "bar.new.v1", "shortcut": "Mod+N"},
                {"id": "find", "title": "Search", "icon": "search", "action": "bar.find.v1", "default": false}
            ]}
        })
    }

    fn check(v: Value) -> MiniResult<()> {
        serde_json::from_value::<Manifest>(v).unwrap().validate()
    }

    #[test]
    fn a_good_block_parses_validates_and_round_trips() {
        let m: Manifest = serde_json::from_value(base()).unwrap();
        m.validate().unwrap();
        let t = m.topbar.as_ref().unwrap();
        assert_eq!(t.actions.len(), 2);
        assert!(t.actions[0].default && !t.actions[1].default, "default is true unless the manifest says false");
        assert_eq!(serde_json::to_value(&m).unwrap()["topbar"], base()["topbar"], "nothing is lost or added on the way out");
    }

    #[test]
    fn an_app_without_the_block_is_unchanged() {
        let mut v = base();
        v.as_object_mut().unwrap().remove("topbar");
        check(v.clone()).unwrap();
        let m: Manifest = serde_json::from_value(v).unwrap();
        assert!(m.topbar.is_none());
        assert!(serde_json::to_value(&m).unwrap().get("topbar").is_none());
    }

    #[test]
    fn mistakes_are_refused_with_their_path() {
        let cases: Vec<(&str, Box<dyn Fn(&mut Value)>, &str)> = vec![
            ("not an own action", Box::new(|v| v["topbar"]["actions"][1]["action"] = json!("other.thing.v1")), "topbar.actions[1].action names `other.thing.v1`, which is not one of this app's actions"),
            ("duplicate id", Box::new(|v| v["topbar"]["actions"][1]["id"] = json!("new")), "topbar.actions[1].id: `new` is declared twice"),
            ("bad id", Box::new(|v| v["topbar"]["actions"][0]["id"] = json!("New Thing")), "topbar.actions[0].id must be 1 to 40 characters of a-z, 0-9, . - _"),
            ("empty title", Box::new(|v| v["topbar"]["actions"][0]["title"] = json!("  ")), "topbar.actions[0].title must be 1 to 40 characters"),
            ("bad icon", Box::new(|v| v["topbar"]["actions"][0]["icon"] = json!("Plus!")), "topbar.actions[0].icon must be a kit icon name such as plus or search (a-z, 0-9, -)"),
            ("input not an object", Box::new(|v| v["topbar"]["actions"][0]["input"] = json!("x")), "topbar.actions[0].input must be an object"),
            ("bad shortcut", Box::new(|v| v["topbar"]["actions"][0]["shortcut"] = json!("N")), "topbar.actions[0].shortcut `N` must look like Mod+N (modifiers Mod, Ctrl, Alt, Shift, Super, then one key)"),
            ("shortcut twice", Box::new(|v| v["topbar"]["actions"][1]["shortcut"] = json!("Mod+N")), "topbar.actions[1].shortcut `Mod+N` is used by another action of this app"),
            ("empty confirm", Box::new(|v| v["topbar"]["actions"][0]["confirm"] = json!("")), "topbar.actions[0].confirm must be 1 to 140 characters"),
            ("activities not a list", Box::new(|v| v["topbar"]["activities"] = json!({})), "topbar.activities must be a list"),
        ];
        for (name, edit, want) in cases {
            let mut v = base();
            edit(&mut v);
            assert_eq!(check(v).unwrap_err().message, want, "{name}");
        }
    }

    #[test]
    fn at_most_twelve_actions_and_a_sixth_is_allowed() {
        let mut v = base();
        let many: Vec<Value> = (0..13).map(|i| json!({"id": format!("a{i}"), "title": "A", "icon": "plus", "action": "bar.new.v1"})).collect();
        v["topbar"]["actions"] = json!(many[..6]);
        check(v.clone()).unwrap();
        v["topbar"]["actions"] = json!(many);
        assert!(check(v).unwrap_err().message.contains("at most 12"));
    }

    #[test]
    fn shortcuts() {
        for ok in ["Mod+N", "Mod+Shift+F", "Alt+F9", "Ctrl+Alt+Shift+Super+KeyM", "Mod+Space"] {
            assert!(shortcut_ok(ok), "{ok}");
        }
        for bad in ["", "N", "Mod+", "Mod+Mod+N", "Cmd+N", "Mod+N+M", "Mod+ctrl", "Mod+Shift", "Mod+Averyverylongkey"] {
            assert!(!shortcut_ok(bad), "{bad}");
        }
    }
}
