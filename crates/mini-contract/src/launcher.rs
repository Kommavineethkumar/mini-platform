//! The `launcher` manifest block: commands a package adds to Mini's launcher (CONTRACT § 2 "Launcher commands";
//! docs/superpowers/specs/2026-12-24-launcher-platform-design.md).
//!
//! A command runs one of the package's own actions, asks one for a screen, or opens one of its own views. This module owns
//! the declaration and its install-time checks; what a screen may hold is checked where it is drawn (`sdk/types/launcher.ts`,
//! which also mirrors this file). The two run the same cases: `sdk/js/contract/launcher.cases.json`.

use crate::{Manifest, MiniError, MiniResult, SideEffect};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Most commands a package may declare.
pub const LAUNCHER_COMMANDS_MAX: usize = 20;
/// Longest title and longest second line, in UTF-16 units (what the shell counts).
pub const LAUNCHER_TITLE_MAX: usize = 60;
pub const LAUNCHER_SUBTITLE_MAX: usize = 120;
/// Most extra search words, and the longest one.
pub const LAUNCHER_KEYWORDS_MAX: usize = 12;
pub const LAUNCHER_KEYWORD_MAX: usize = 40;
/// Most boxes beside the command's name, and most choices in one.
pub const LAUNCHER_ARGUMENTS_MAX: usize = 3;
pub const LAUNCHER_OPTIONS_MAX: usize = 50;
/// Largest static `input` or `params`, in bytes of JSON.
pub const LAUNCHER_INPUT_MAX_BYTES: usize = 4096;
pub const LAUNCHER_MODES: &[&str] = &["run", "screen", "open"];

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LauncherBlock {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search: Option<LauncherSearch>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub commands: Vec<LauncherCommand>,
}

/// The package's own things among the launcher's results. `action` (side effect none) is asked `{query}` and answers a list, as a
/// `screen` command does. An app that did not come with Mini is asked only once the person chooses it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LauncherSearch {
    #[serde(default)]
    pub action: String,
    /// What the things are listed under; absent: the app's name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// One row of the launcher.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LauncherCommand {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    /// A kit icon name; absent: the app's own icon.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keywords: Vec<String>,
    /// `run` (an own action), `screen` (an own action with side effect none that answers a screen) or `open` (an own view).
    pub mode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub arguments: Vec<LauncherArgument>,
    /// Static input of the action, or static params of the view; an argument of the same name wins.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    /// Shown from the start (default). `false`: starts hidden, the person can show it.
    #[serde(default = "default_true", skip_serializing_if = "is_true")]
    pub default: bool,
    /// Offered for anything typed. Its first argument, which takes text, gets what was typed.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub fallback: bool,
}

/// A box beside the command's name. Its value reaches the action's input (or the view's params) under `name`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LauncherArgument {
    pub name: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub required: bool,
    /// Present: a choice instead of text.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<LauncherOption>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LauncherOption {
    pub value: String,
    pub title: String,
}

fn default_true() -> bool {
    true
}
fn is_true(b: &bool) -> bool {
    *b
}

fn command_id_ok(s: &str) -> bool {
    let mut c = s.chars();
    s.len() <= 40 && c.next().is_some_and(|f| f.is_ascii_lowercase() || f.is_ascii_digit()) && c.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

fn argument_name_ok(s: &str) -> bool {
    let mut c = s.chars();
    s.len() <= 40 && c.next().is_some_and(|f| f.is_ascii_alphabetic()) && c.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// A character that draws nothing, breaks the line or turns the text around: zero-width spaces, line separators, bidi overrides.
pub fn launcher_hidden(c: char) -> bool {
    matches!(c, '\u{200b}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
}

/// Something other than spaces, joiners, marks and fillers. The same list as `DRAWS` in `sdk/types/launcher.ts`.
fn draws(c: char) -> bool {
    !(c.is_whitespace()
        || launcher_hidden(c)
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}' | '\u{180b}'..='\u{180f}' | '\u{200c}'..='\u{200f}')
        || matches!(c, '\u{2800}' | '\u{3164}' | '\u{fe00}'..='\u{fe0f}' | '\u{ffa0}' | '\u{e0000}'..='\u{e01ef}'))
}

/// One line of 1 to `max` UTF-16 units that a person can see, without control or hidden characters.
pub fn launcher_line_ok(s: &str, max: usize) -> bool {
    s.chars().any(draws) && s.encode_utf16().count() <= max && !s.chars().any(|c| c.is_control() || launcher_hidden(c))
}
use launcher_line_ok as line_ok;

impl Manifest {
    /// Ids, words, modes, own actions and views, arguments. Errors name the path (`launcher.commands[1].action`).
    pub(crate) fn validate_launcher(&self) -> MiniResult<()> {
        let Some(block) = &self.launcher else { return Ok(()) };
        self.validate_launcher_search(block)?;
        if block.commands.len() > LAUNCHER_COMMANDS_MAX {
            return Err(MiniError::invalid(format!("launcher.commands: a package may declare at most {LAUNCHER_COMMANDS_MAX} commands")));
        }
        let mut ids = std::collections::HashSet::new();
        for (i, c) in block.commands.iter().enumerate() {
            let at = format!("launcher.commands[{i}]");
            if !command_id_ok(&c.id) {
                return Err(MiniError::invalid(format!("{at}.id must be 1 to 40 characters of a-z, 0-9, . - _")));
            }
            if !ids.insert(c.id.as_str()) {
                return Err(MiniError::invalid(format!("{at}.id: `{}` is declared twice", c.id)));
            }
            if !line_ok(&c.title, LAUNCHER_TITLE_MAX) {
                return Err(MiniError::invalid(format!("{at}.title must be one line of 1 to {LAUNCHER_TITLE_MAX} visible characters")));
            }
            if c.subtitle.as_deref().is_some_and(|s| !line_ok(s, LAUNCHER_SUBTITLE_MAX)) {
                return Err(MiniError::invalid(format!("{at}.subtitle must be one line of 1 to {LAUNCHER_SUBTITLE_MAX} visible characters")));
            }
            if c.icon.as_deref().is_some_and(|s| !crate::topbar::icon_name_ok(s)) {
                return Err(MiniError::invalid(format!("{at}.icon must be a kit icon name such as plus or search (a-z, 0-9, -)")));
            }
            if c.keywords.len() > LAUNCHER_KEYWORDS_MAX || c.keywords.iter().any(|k| !line_ok(k, LAUNCHER_KEYWORD_MAX)) {
                return Err(MiniError::invalid(format!("{at}.keywords must be at most {LAUNCHER_KEYWORDS_MAX} words of at most {LAUNCHER_KEYWORD_MAX} characters")));
            }
            self.validate_launcher_target(&at, c)?;
            self.validate_launcher_arguments(&at, c)?;
            if let Some(input) = &c.input {
                if !input.is_object() || input.to_string().len() > LAUNCHER_INPUT_MAX_BYTES {
                    return Err(MiniError::invalid(format!("{at}.input must be an object of at most {LAUNCHER_INPUT_MAX_BYTES} bytes")));
                }
            }
            if c.fallback && !c.arguments.first().is_some_and(|a| a.options.is_empty()) {
                return Err(MiniError::invalid(format!("{at}.fallback needs a first argument that takes text, not a choice")));
            }
        }
        Ok(())
    }

    fn validate_launcher_search(&self, block: &LauncherBlock) -> MiniResult<()> {
        let Some(s) = &block.search else { return Ok(()) };
        if s.action.is_empty() {
            return Err(MiniError::invalid("launcher.search.action must name one of this package's actions"));
        }
        let Some(a) = self.action(&s.action) else {
            return Err(MiniError::invalid(format!("launcher.search.action names `{}`, which is not one of this package's actions", s.action)));
        };
        if a.side_effect != SideEffect::None {
            return Err(MiniError::invalid(format!("launcher.search.action `{}` answers as the person types, so its sideEffect must be none", s.action)));
        }
        if s.title.as_deref().is_some_and(|t| !line_ok(t, LAUNCHER_TITLE_MAX)) {
            return Err(MiniError::invalid(format!("launcher.search.title must be one line of 1 to {LAUNCHER_TITLE_MAX} visible characters")));
        }
        Ok(())
    }

    fn validate_launcher_target(&self, at: &str, c: &LauncherCommand) -> MiniResult<()> {
        match (c.mode.as_str(), &c.action, &c.view) {
            ("run" | "screen", Some(id), None) => {
                let Some(a) = self.action(id) else {
                    return Err(MiniError::invalid(format!("{at}.action names `{id}`, which is not one of this package's actions")));
                };
                if c.mode == "screen" && a.side_effect != SideEffect::None {
                    return Err(MiniError::invalid(format!("{at}.action `{id}` answers a screen, so its sideEffect must be none")));
                }
                Ok(())
            }
            ("open", None, Some(id)) => {
                if !self.views.iter().any(|v| &v.id == id) {
                    return Err(MiniError::invalid(format!("{at}.view names the unknown view `{id}`")));
                }
                Ok(())
            }
            ("run" | "screen", ..) => Err(MiniError::invalid(format!("{at}: mode {} needs an action and no view", c.mode))),
            ("open", ..) => Err(MiniError::invalid(format!("{at}: mode open needs a view and no action"))),
            _ => Err(MiniError::invalid(format!("{at}.mode must be one of {}", LAUNCHER_MODES.join(", ")))),
        }
    }

    fn validate_launcher_arguments(&self, at: &str, c: &LauncherCommand) -> MiniResult<()> {
        if c.arguments.len() > LAUNCHER_ARGUMENTS_MAX {
            return Err(MiniError::invalid(format!("{at}.arguments: a command may ask for at most {LAUNCHER_ARGUMENTS_MAX}")));
        }
        let mut names = std::collections::HashSet::new();
        for (j, a) in c.arguments.iter().enumerate() {
            let here = format!("{at}.arguments[{j}]");
            if !argument_name_ok(&a.name) {
                return Err(MiniError::invalid(format!("{here}.name must be 1 to 40 letters, digits or _, starting with a letter")));
            }
            if !names.insert(a.name.as_str()) {
                return Err(MiniError::invalid(format!("{here}.name: `{}` is declared twice", a.name)));
            }
            if !line_ok(&a.title, LAUNCHER_KEYWORD_MAX) {
                return Err(MiniError::invalid(format!("{here}.title must be one line of 1 to {LAUNCHER_KEYWORD_MAX} visible characters")));
            }
            let mut values = std::collections::HashSet::new();
            if a.options.len() > LAUNCHER_OPTIONS_MAX || a.options.iter().any(|o| !line_ok(&o.value, LAUNCHER_SUBTITLE_MAX) || !line_ok(&o.title, LAUNCHER_TITLE_MAX) || !values.insert(o.value.as_str())) {
                return Err(MiniError::invalid(format!("{here}.options must be at most {LAUNCHER_OPTIONS_MAX} choices, each with its own value and a title")));
            }
        }
        Ok(())
    }
}

/// The JSON Schema of the `launcher` property (used by `schema.rs`).
pub fn launcher_schema() -> Value {
    json!({
        "type": "object",
        "description": "What this package adds to Mini's command bar (developer/launcher.md).",
        "properties": { "search": {
            "type": "object", "required": ["action"],
            "description": "The package's own things among the command bar's results.",
            "properties": {
                "action": { "type": "string", "description": "One of the package's own actions, with sideEffect none. It is asked {query} and answers a list screen." },
                "title": { "type": "string", "minLength": 1, "maxLength": LAUNCHER_TITLE_MAX, "description": "What the things are listed under. Default: the app's name." }
            }
        }, "commands": { "type": "array", "maxItems": LAUNCHER_COMMANDS_MAX, "items": {
            "type": "object", "required": ["id", "title", "mode"],
            "properties": {
                "id": { "type": "string", "pattern": "^[a-z0-9][a-z0-9._-]{0,39}$" },
                "title": { "type": "string", "minLength": 1, "maxLength": LAUNCHER_TITLE_MAX },
                "subtitle": { "type": "string", "minLength": 1, "maxLength": LAUNCHER_SUBTITLE_MAX },
                "icon": { "type": "string", "pattern": "^[a-z0-9-]{1,40}$", "description": "A kit icon name such as search. Default: the app's icon." },
                "keywords": { "type": "array", "maxItems": LAUNCHER_KEYWORDS_MAX, "items": { "type": "string", "minLength": 1, "maxLength": LAUNCHER_KEYWORD_MAX }, "description": "More words that find it." },
                "mode": { "enum": LAUNCHER_MODES, "description": "run: runs `action`. screen: asks `action` (sideEffect none) for a screen and steps into it. open: opens `view`." },
                "action": { "type": "string", "description": "One of the package's own actions." },
                "view": { "type": "string", "description": "One of the package's own views." },
                "arguments": { "type": "array", "maxItems": LAUNCHER_ARGUMENTS_MAX, "description": "Boxes beside the command's name.", "items": {
                    "type": "object", "required": ["name", "title"],
                    "properties": {
                        "name": { "type": "string", "pattern": "^[A-Za-z][A-Za-z0-9_]{0,39}$", "description": "The key of the action's input, or of the view's params." },
                        "title": { "type": "string", "minLength": 1, "maxLength": LAUNCHER_KEYWORD_MAX },
                        "required": { "type": "boolean" },
                        "options": { "type": "array", "maxItems": LAUNCHER_OPTIONS_MAX, "description": "Makes it a choice.", "items": {
                            "type": "object", "required": ["value", "title"], "properties": { "value": { "type": "string" }, "title": { "type": "string" } }
                        } }
                    }
                } },
                "input": { "type": "object", "description": "Fixed input of the action, or fixed params of the view." },
                "default": { "type": "boolean", "description": "Shown from the start (default true)." },
                "fallback": { "type": "boolean", "description": "Offered for anything typed. Needs a first argument that takes text, which gets what was typed." }
            }
        } } }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Cases {
        base: Value,
        cases: Vec<Case>,
    }
    #[derive(Deserialize)]
    struct Case {
        name: String,
        launcher: Value,
        error: Option<String>,
    }

    /// The same cases run in `sdk/js/test/launcher.test.ts`.
    #[test]
    fn the_shared_cases_hold() {
        let text = include_str!("../../../sdk/js/contract/launcher.cases.json");
        let all: Cases = serde_json::from_str(text).unwrap();
        for c in all.cases {
            let mut m = all.base.clone();
            m["launcher"] = c.launcher;
            let got = serde_json::from_value::<Manifest>(m).unwrap().validate().err().map(|e| e.message);
            assert_eq!(got, c.error, "{}", c.name);
        }
    }

    #[test]
    fn a_block_round_trips_and_its_absence_leaves_no_trace() {
        let all: Cases = serde_json::from_str(include_str!("../../../sdk/js/contract/launcher.cases.json")).unwrap();
        let good = &all.cases[0].launcher;
        let mut m = all.base.clone();
        assert!(serde_json::to_value(serde_json::from_value::<Manifest>(m.clone()).unwrap()).unwrap().get("launcher").is_none());
        m["launcher"] = good.clone();
        assert_eq!(&serde_json::to_value(serde_json::from_value::<Manifest>(m).unwrap()).unwrap()["launcher"], good);
    }

    /// One too many of everything the schema and the check both bound (too long to write out in the shared cases).
    #[test]
    fn counts_are_bounded() {
        let all: Cases = serde_json::from_str(include_str!("../../../sdk/js/contract/launcher.cases.json")).unwrap();
        let check = |commands: Value| {
            let mut m = all.base.clone();
            m["launcher"] = json!({ "commands": commands });
            serde_json::from_value::<Manifest>(m).unwrap().validate()
        };
        let many = |n: usize| -> Value { (0..n).map(|i| json!({ "id": format!("c{i}"), "title": "C", "mode": "open", "view": "main" })).collect() };
        assert!(check(many(LAUNCHER_COMMANDS_MAX)).is_ok());
        assert!(check(many(LAUNCHER_COMMANDS_MAX + 1)).unwrap_err().message.contains("at most 20"));
        let words = |n: usize| json!([{ "id": "c", "title": "C", "mode": "open", "view": "main", "keywords": vec!["w"; n] }]);
        assert!(check(words(LAUNCHER_KEYWORDS_MAX)).is_ok());
        assert!(check(words(LAUNCHER_KEYWORDS_MAX + 1)).is_err());
        let big = json!([{ "id": "c", "title": "C", "mode": "open", "view": "main", "input": { "x": "y".repeat(LAUNCHER_INPUT_MAX_BYTES) } }]);
        assert!(check(big).unwrap_err().message.contains("at most 4096 bytes"));
    }
}
