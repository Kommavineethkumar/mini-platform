//! An action's optional preview hint (CONTRACT § 3 "Action previews"; LABS-BUILT.md "The bar knows the pane", app previews).
//!
//! An action may declare `preview: { kind: "text", template }`: one plain sentence with `{key}` placeholders for keys of its
//! own input schema, which the shell fills from what the person typed and draws in ⌘K. Nothing is run to draw it.
//!
//! A preview is a hint, never a reason to refuse an app: [`ActionDef`](crate::ActionDef) keeps a preview only when
//! [`check_action_preview`] accepts it against the action's `input`, and drops it otherwise (an unknown kind included), so the
//! action and the manifest are unaffected. The rules are the twin of `sdk/types/actionPreview.ts`; both run the shared cases in
//! `sdk/js/contract/action-preview.cases.json`. Change the Rust side, the TypeScript file and the fixture together.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Longest template, in characters (Unicode scalar values, as the TypeScript side counts code points).
pub const PREVIEW_TEMPLATE_MAX: usize = 160;
/// Most distinct placeholders one template may hold.
pub const PREVIEW_MAX_KEYS: usize = 4;
/// A filled value is cut to this many characters (then "…").
pub const PREVIEW_VALUE_MAX: usize = 60;

/// The checked preview. `text` is the one kind today; a reader skips kinds it does not know (they never reach this type).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ActionPreview {
    /// A static sentence: `{key}` is filled from the input, `{{` and `}}` are literal braces.
    Text { template: String },
}

impl ActionPreview {
    pub fn template(&self) -> &str {
        match self {
            ActionPreview::Text { template } => template,
        }
    }
}

/// One piece of a filled preview: plain template text, or a placeholder with its value (`None` while nothing is typed).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreviewPart {
    Text(String),
    Key { key: String, value: Option<String> },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilledPreview {
    pub parts: Vec<PreviewPart>,
    /// The sentence as one string; an unfilled placeholder reads `‹key›`.
    pub text: String,
    /// Every placeholder has a value.
    pub complete: bool,
}

/// C0 and C1 controls, DEL, and the bidirectional controls that can make a line read other than it is (`UNSAFE` in the twin).
fn unsafe_char(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}'..='\u{9f}' | '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// JavaScript's whitespace (`\s`, and what `String.prototype.trim` removes): WhiteSpace and LineTerminator.
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(js_space)
}

fn plain_key(k: &str) -> bool {
    let mut cs = k.chars();
    matches!(cs.next(), Some(c) if c.is_ascii_alphabetic() || c == '_') && cs.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

enum Token {
    Text(String),
    Key(String),
}

/// Split a template into text and `{key}` tokens; `None` when a brace is unmatched or a key is not a plain name.
fn tokenize(t: &str) -> Option<Vec<Token>> {
    let mut out = Vec::new();
    let mut buf = String::new();
    let mut rest = t;
    while let Some(c) = rest.chars().next() {
        if rest.starts_with("{{") {
            buf.push('{');
            rest = &rest[2..];
            continue;
        }
        if rest.starts_with("}}") {
            buf.push('}');
            rest = &rest[2..];
            continue;
        }
        if c == '}' {
            return None;
        }
        if c == '{' {
            let end = rest[1..].find('}')? + 1;
            let key = &rest[1..end];
            if !plain_key(key) {
                return None;
            }
            if !buf.is_empty() {
                out.push(Token::Text(std::mem::take(&mut buf)));
            }
            out.push(Token::Key(key.to_string()));
            rest = &rest[end + 1..];
            continue;
        }
        buf.push(c);
        rest = &rest[c.len_utf8()..];
    }
    if !buf.is_empty() {
        out.push(Token::Text(buf));
    }
    Some(out)
}

/// The input schema's property names, or `None` when it declares none.
fn input_keys(input: Option<&Value>) -> Option<&Map<String, Value>> {
    input?.get("properties")?.as_object()
}

/// Check an action's `preview` against its input schema: the checked preview and its distinct placeholder keys (in order of
/// first use), or why it is ignored. Errors: not an object, an unknown kind, an empty, multi-line or too long template, unsafe
/// characters, a malformed placeholder, too many placeholders, or a placeholder that is not a key of the input schema.
/// Messages are shared with `checkActionPreview`; do not reword one side only.
pub fn check_action_preview(preview: &Value, input: Option<&Value>) -> Result<(ActionPreview, Vec<String>), String> {
    let Some(p) = preview.as_object() else { return Err("preview is not an object".into()) };
    let kind = p.get("kind");
    if kind.and_then(Value::as_str) != Some("text") {
        let shown = match kind {
            None => "undefined".to_string(),
            Some(k) => k.to_string(),
        };
        return Err(format!("preview kind {shown} is not known"));
    }
    let Some(template) = p.get("template").and_then(Value::as_str) else { return Err("preview template is not a string".into()) };
    if js_trim(template).is_empty() {
        return Err("preview template is empty".into());
    }
    if template.chars().count() > PREVIEW_TEMPLATE_MAX {
        return Err(format!("preview template is longer than {PREVIEW_TEMPLATE_MAX} characters"));
    }
    if template.chars().any(unsafe_char) {
        return Err("preview template has a line break or a control character".into());
    }
    let Some(tokens) = tokenize(template) else {
        return Err("preview template has an unmatched brace or a placeholder that is not a plain name".into());
    };
    let mut keys: Vec<String> = Vec::new();
    for t in tokens {
        if let Token::Key(k) = t {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
    }
    if keys.len() > PREVIEW_MAX_KEYS {
        return Err(format!("preview template has more than {PREVIEW_MAX_KEYS} placeholders"));
    }
    let known = input_keys(input);
    if let Some(stray) = keys.iter().find(|k| !known.is_some_and(|m| m.contains_key(*k))) {
        return Err(format!("preview placeholder {{{stray}}} is not a key of the action's input"));
    }
    Ok((ActionPreview::Text { template: template.to_string() }, keys))
}

/// The preview an action keeps: `None` when it declares none, and when [`check_action_preview`] does not accept it.
pub fn keep_action_preview(preview: Option<&Value>, input: &Value) -> Option<ActionPreview> {
    check_action_preview(preview?, Some(input)).ok().map(|(p, _)| p)
}

/// The text a typed value contributes: strings as their first non-blank line, spaces collapsed, unsafe characters removed,
/// trimmed and cut to [`PREVIEW_VALUE_MAX`]; numbers and booleans as written; anything else is not filled, so a preview never
/// prints structured data. The twin of `previewValue`.
pub fn preview_value(v: &Value) -> Option<String> {
    match v {
        Value::Number(n) => Some(match (n.as_i64(), n.as_u64(), n.as_f64()) {
            (Some(i), _, _) => i.to_string(),
            (_, Some(u), _) => u.to_string(),
            (_, _, Some(f)) => f.to_string(),
            _ => n.to_string(),
        }),
        Value::Bool(b) => Some(if *b { "true" } else { "false" }.to_string()),
        Value::String(s) => {
            let s = s.replace("\r\n", "\n").replace('\r', "\n");
            let line = s.split('\n').find(|l| !js_trim(l).is_empty()).unwrap_or("");
            let mut collapsed = String::with_capacity(line.len());
            let mut in_space = false;
            for c in line.chars() {
                if js_space(c) {
                    if !in_space {
                        collapsed.push(' ');
                    }
                    in_space = true;
                } else {
                    collapsed.push(c);
                    in_space = false;
                }
            }
            // `UNSAFE_ALL` keeps `\n`, which a single line no longer holds.
            let cleaned: String = collapsed.chars().filter(|&c| c == '\n' || !unsafe_char(c)).collect();
            let line = js_trim(&cleaned);
            if line.is_empty() {
                return None;
            }
            let chars: Vec<char> = line.chars().collect();
            if chars.len() > PREVIEW_VALUE_MAX {
                let head: String = chars[..PREVIEW_VALUE_MAX - 1].iter().collect();
                Some(format!("{}…", head.trim_end_matches(js_space)))
            } else {
                Some(line.to_string())
            }
        }
        _ => None,
    }
}

/// Fill a checked preview from the typed values (keyed by input key). Pure; reads nothing else. The twin of `fillPreview`.
pub fn fill_preview(preview: &ActionPreview, values: &Map<String, Value>) -> FilledPreview {
    let template = preview.template();
    let tokens = tokenize(template).unwrap_or_else(|| vec![Token::Text(template.to_string())]);
    let parts: Vec<PreviewPart> = tokens
        .into_iter()
        .map(|t| match t {
            Token::Text(text) => PreviewPart::Text(text),
            Token::Key(key) => {
                let value = values.get(&key).and_then(preview_value);
                PreviewPart::Key { key, value }
            }
        })
        .collect();
    let text = parts
        .iter()
        .map(|p| match p {
            PreviewPart::Text(t) => t.clone(),
            PreviewPart::Key { key, value } => value.clone().unwrap_or_else(|| format!("‹{key}›")),
        })
        .collect();
    let complete = parts.iter().all(|p| !matches!(p, PreviewPart::Key { value: None, .. }));
    FilledPreview { parts, text, complete }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cases() -> Value {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/action-preview.cases.json");
        serde_json::from_str(&std::fs::read_to_string(path).expect("sdk/js/contract/action-preview.cases.json")).unwrap()
    }

    /// `check` cases of the fixture shared with `sdk/types/actionPreview.ts` (read at test time: the shell may add cases).
    #[test]
    fn check_matches_the_shared_cases() {
        let doc = cases();
        let all = doc["check"].as_array().unwrap();
        assert!(all.len() >= 20, "the fixture has {} check cases", all.len());
        for c in all {
            let name = c["name"].as_str().unwrap();
            let got = check_action_preview(&c["preview"], c.get("input"));
            let ok = c["expect"]["ok"].as_bool().unwrap();
            assert_eq!(got.is_ok(), ok, "{name}: {got:?}");
            if let (Ok((p, keys)), Some(want)) = (&got, c["expect"].get("keys")) {
                assert_eq!(&json!(keys), want, "{name}");
                assert_eq!(serde_json::to_value(p).unwrap(), json!({"kind": "text", "template": c["preview"]["template"]}), "{name}");
            }
        }
    }

    /// `fill` cases of the same fixture.
    #[test]
    fn fill_matches_the_shared_cases() {
        let doc = cases();
        let all = doc["fill"].as_array().unwrap();
        assert!(all.len() >= 10, "the fixture has {} fill cases", all.len());
        for c in all {
            let name = c["name"].as_str().unwrap();
            let p = ActionPreview::Text { template: c["template"].as_str().unwrap().into() };
            let got = fill_preview(&p, c["values"].as_object().unwrap());
            assert_eq!(got.text, c["expect"]["text"].as_str().unwrap(), "{name}");
            assert_eq!(got.complete, c["expect"]["complete"].as_bool().unwrap(), "{name}");
        }
    }

    #[test]
    fn messages_name_the_problem() {
        assert_eq!(check_action_preview(&json!({"kind": "image"}), None).unwrap_err(), "preview kind \"image\" is not known");
        assert_eq!(check_action_preview(&json!({"template": "x"}), None).unwrap_err(), "preview kind undefined is not known");
        assert_eq!(
            check_action_preview(&json!({"kind": "text", "template": "Opens {id}"}), Some(&json!({"type": "object"}))).unwrap_err(),
            "preview placeholder {id} is not a key of the action's input"
        );
        // A byte-order mark alone is blank, as JavaScript's trim says.
        assert!(check_action_preview(&json!({"kind": "text", "template": "\u{feff}"}), None).is_err());
    }
}
