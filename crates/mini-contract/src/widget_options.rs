//! What a person may choose about one placed widget (`widgets[].options`, CONTRACT § 3.7 "Choosing what it shows"): the manifest check.
//!
//! The options stay JSON in the manifest (`WidgetExt::options`): the host only checks them and hands them on, the shell draws them.
//! Mirror of `widgetOptionProblems` in `sdk/types/widgetOptions.ts`: same constants, same rules, same messages. Both run
//! `sdk/js/contract/widget-options.cases.json`. Change both together.

use serde_json::{Map, Value};
use std::collections::HashSet;

pub const KINDS: &[&str] = &["choice", "number", "switch"];
/// Most options one widget may have.
pub const OPTIONS_MAX: usize = 4;
/// Most choices one option may list, and most that `from` may answer.
pub const CHOICES_MAX: usize = 100;
pub const CHOICE_VALUE_MAX: usize = 200;
pub const CHOICE_LABEL_MAX: usize = 80;
pub const OPTION_LABEL_MAX: usize = 40;
/// The key under which `from` gets what was typed to find a choice. No option may have it as its id.
pub const FIND_KEY: &str = "find";

fn words(v: Option<&Value>, max: usize) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= max)
}

fn good_id(id: &str) -> bool {
    id.len() <= 40 && id.starts_with(|c: char| c.is_ascii_alphabetic()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn good_choice(c: &Value) -> bool {
    let Some(o) = c.as_object() else { return false };
    o.get("value").and_then(Value::as_str).is_some_and(|s| s.chars().count() <= CHOICE_VALUE_MAX)
        && words(o.get("label"), CHOICE_LABEL_MAX)
        && match o.get("hint") {
            None | Some(Value::Null) => true,
            Some(h) => h.as_str().is_some_and(|s| s.chars().count() <= CHOICE_LABEL_MAX),
        }
}

fn check_choice(id: &str, o: &Map<String, Value>, is_none: &dyn Fn(&str) -> Option<bool>) -> Result<(), String> {
    let list = match o.get("choices").and_then(Value::as_array) {
        Some(l) if !l.is_empty() && l.len() <= CHOICES_MAX => l,
        _ => return Err(format!("option {id} needs 1 to {CHOICES_MAX} choices: the first is what it shows when nothing is chosen")),
    };
    if !list.iter().all(good_choice) {
        return Err(format!("option {id}: each choice needs a value and a label of at most {CHOICE_LABEL_MAX} characters"));
    }
    let values: HashSet<&str> = list.iter().filter_map(|c| c["value"].as_str()).collect();
    if values.len() != list.len() {
        return Err(format!("option {id}: two choices have the same value"));
    }
    if o.get("default").is_some_and(|d| !d.as_str().is_some_and(|d| values.contains(d))) {
        return Err(format!("option {id}: default must be one of its choices"));
    }
    if let Some(from) = o.get("from") {
        let action = from.as_str().unwrap_or("");
        match is_none(action) {
            None => return Err(format!("option {id}: from {action} is not one of this app's actions")),
            Some(false) => return Err(format!("option {id}: from {action} must have side effect none")),
            Some(true) => {}
        }
    }
    Ok(())
}

fn check_number(id: &str, o: &Map<String, Value>) -> Result<(), String> {
    let (min, max) = (o.get("min"), o.get("max"));
    let (lo, hi) = (min.and_then(Value::as_f64), max.and_then(Value::as_f64));
    if (min.is_some() && lo.is_none()) || (max.is_some() && hi.is_none()) || matches!((lo, hi), (Some(a), Some(b)) if a > b) {
        return Err(format!("option {id}: min and max must be numbers, min not above max"));
    }
    match o.get("default").and_then(Value::as_f64) {
        Some(d) if lo.is_none_or(|a| d >= a) && hi.is_none_or(|b| d <= b) => Ok(()),
        _ => Err(format!("option {id} needs a default number from min to max")),
    }
}

/// The first problem with `widgets[].options`, in words. `is_none` answers for the app's own actions: `None` when it has no such
/// action, else whether its side effect is `none`.
pub fn check_options(options: &Value, is_none: &dyn Fn(&str) -> Option<bool>) -> Result<(), String> {
    let list = match options.as_array() {
        Some(l) if l.len() <= OPTIONS_MAX => l,
        _ => return Err(format!("options must be a list of at most {OPTIONS_MAX}")),
    };
    let mut seen: HashSet<&str> = HashSet::new();
    let mut titled = false;
    for v in list {
        let o = v.as_object().ok_or("each option must be an object")?;
        let id = o.get("id").and_then(Value::as_str).filter(|i| good_id(i)).ok_or("an option's id must be 1-40 letters, digits or _, starting with a letter")?;
        if id == FIND_KEY {
            return Err(format!("an option's id cannot be {FIND_KEY}: from gets the typed words there"));
        }
        if !seen.insert(id) {
            return Err(format!("option {id} is listed twice"));
        }
        if !words(o.get("label"), OPTION_LABEL_MAX) {
            return Err(format!("option {id} needs a label of at most {OPTION_LABEL_MAX} characters"));
        }
        let kind = o.get("kind").and_then(Value::as_str).filter(|k| KINDS.contains(k)).ok_or_else(|| format!("option {id}: kind must be choice, number or switch"))?;
        if kind != "choice" && (o.contains_key("choices") || o.contains_key("from")) {
            return Err(format!("option {id}: choices and from only go with a choice"));
        }
        if kind != "number" && (o.contains_key("min") || o.contains_key("max")) {
            return Err(format!("option {id}: min and max only go with a number"));
        }
        if o.get("title").is_some_and(|t| !t.is_boolean()) {
            return Err(format!("option {id}: title must be true or false"));
        }
        if o.get("title").and_then(Value::as_bool) == Some(true) {
            if kind != "choice" {
                return Err(format!("option {id}: title only goes with a choice"));
            }
            if titled {
                return Err(format!("option {id}: only one option can be the title"));
            }
            titled = true;
        }
        match kind {
            "choice" => check_choice(id, o, is_none)?,
            "number" => check_number(id, o)?,
            _ if o.get("default").is_some_and(|d| !d.is_boolean()) => return Err(format!("option {id}: default must be true or false")),
            _ => {}
        }
    }
    Ok(())
}

/// Whether a call of `action` with `input` is what Mini's sheet asks to list the choices of a widget: the action is the `from` of one of
/// `options`, and the input holds nothing but settings of the widget (its options, and what its own `input` schema names, `settings`).
pub fn asks_for_choices(options: &Value, settings: Option<&Value>, action: &str, input: &Value) -> bool {
    let Some(list) = options.as_array() else { return false };
    let known = |k: &str| list.iter().any(|o| o["id"].as_str() == Some(k)) || settings.is_some_and(|s| s["properties"].get(k).is_some());
    list.iter().any(|o| o["from"].as_str() == Some(action)) && (input.is_null() || input.as_object().is_some_and(|i| i.keys().all(|k| known(k))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_action_that_lists_the_choices_is_known() {
        let options = json!([{"id": "days", "kind": "number"}, {"id": "note", "kind": "choice", "from": "notes.widget.todoNotes.v1"}]);
        let from = "notes.widget.todoNotes.v1";
        let asks = |action: &str, input: Value| asks_for_choices(&options, Some(&json!({"type": "object", "properties": {"limit": {"type": "integer"}}})), action, &input);
        assert!(asks(from, json!({})) && asks(from, Value::Null) && asks(from, json!({"days": 3, "note": "n_1", "limit": 5})));
        assert!(!asks(from, json!({"export": "all"})) && !asks(from, json!("n_1")), "a call with anything else is more than a look at the choices");
        assert!(!asks("notes.list.v1", json!({})));
        assert!(!asks_for_choices(&json!([]), None, "a.v1", &json!({})) && !asks_for_choices(&Value::Null, None, "a.v1", &json!({})));
    }

    /// The same cases as `sdk/js/test/widgetOptions.test.ts`.
    #[test]
    fn options_follow_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/widget-options.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let actions = doc["actions"].as_object().unwrap().clone();
        let is_none = |a: &str| actions.get(a).map(|s| s == "none");
        let cases = doc["cases"].as_array().unwrap();
        assert!(cases.len() >= 20);
        for c in cases {
            let got = check_options(&c["options"], &is_none);
            match c["problem"].as_str() {
                None => assert_eq!(got, Ok(()), "{}", c["name"]),
                Some(p) => assert_eq!(got, Err(p.to_string()), "{}", c["name"]),
            }
        }
    }
}
