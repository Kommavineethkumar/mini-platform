//! The core setting `palette.quicklinks` (PARITY § 5.12, P5): the person's own links for the command palette, each
//! `{title, url, icon?}`, where `{query}` in the URL is filled with what they type after the title. The shell reads and
//! edits it (`ui/shell/src/state/quicklinks.ts`, Settings › General); the host only checks a write so the stored list stays
//! small and holds web or mail links only. The limits match the shell's.

use mini_contract::{MiniError, MiniResult};
use serde_json::Value;

pub const SETTING: &str = "palette.quicklinks";
/// The most quicklinks kept.
pub const MAX_LINKS: usize = 50;
/// The longest name, in characters.
pub const MAX_TITLE: usize = 80;
/// The longest address, in characters (the same bound as a `mini://` link).
pub const MAX_URL: usize = 2048;
/// The longest icon name, in characters.
pub const MAX_ICON: usize = 64;

/// Only web and mail links: never `javascript:`, `data:`, `file:` or an app's own scheme.
fn safe_url(url: &str) -> bool {
    let low = url.get(..8).unwrap_or(url).to_ascii_lowercase();
    low.starts_with("http://") || low.starts_with("https://") || low.starts_with("mailto:")
}

fn has_control(s: &str) -> bool {
    s.chars().any(char::is_control)
}

/// Check a write of `palette.quicklinks`: `null` (delete) or a list of at most [`MAX_LINKS`] objects with a name, a
/// web or mail address and an optional icon name, and nothing else.
pub fn validate(v: &Value) -> MiniResult<()> {
    let list = match v {
        Value::Null => return Ok(()),
        Value::Array(list) => list,
        _ => return Err(MiniError::invalid("Quicklinks must be a list.")),
    };
    if list.len() > MAX_LINKS {
        return Err(MiniError::invalid(format!("Keep at most {MAX_LINKS} quicklinks.")));
    }
    for (i, item) in list.iter().enumerate() {
        let n = i + 1;
        let Some(obj) = item.as_object() else {
            return Err(MiniError::invalid(format!("Quicklink {n} must have a name and an address.")));
        };
        if let Some(key) = obj.keys().find(|k| !matches!(k.as_str(), "title" | "url" | "icon")) {
            return Err(MiniError::invalid(format!("Quicklink {n} has an unknown field {key}.")));
        }
        let title = obj.get("title").and_then(Value::as_str).map(str::trim).unwrap_or_default();
        if title.is_empty() || title.chars().count() > MAX_TITLE || has_control(title) {
            return Err(MiniError::invalid(format!("Quicklink {n} needs a name of 1 to {MAX_TITLE} characters on one line.")));
        }
        let url = obj.get("url").and_then(Value::as_str).map(str::trim).unwrap_or_default();
        if url.chars().count() > MAX_URL || has_control(url) || !safe_url(url) {
            return Err(MiniError::invalid(format!(
                "Quicklink {n} needs an address that starts with https://, http:// or mailto: and is at most {MAX_URL} characters."
            )));
        }
        match obj.get("icon") {
            None | Some(Value::Null) => {}
            Some(Value::String(icon)) if icon.chars().count() <= MAX_ICON && !has_control(icon) => {}
            Some(_) => return Err(MiniError::invalid(format!("Quicklink {n} has an icon name that is too long or not text."))),
        }
    }
    Ok(())
}

/// The same check for a write of the whole `palette` object, when the settings hold the key nested.
pub fn validate_parent(v: &Value) -> MiniResult<()> {
    match v.get("quicklinks") {
        Some(list) => validate(list),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn takes_web_and_mail_links_and_null() {
        assert!(validate(&Value::Null).is_ok());
        assert!(validate(&json!([])).is_ok());
        assert!(validate(&json!([
            { "title": "Docs", "url": "https://docs.example.com/?q={query}" },
            { "title": "Status", "url": "HTTP://status.example.com", "icon": "link" },
            { "title": "Mail", "url": "mailto:me@example.com" },
            { "title": "Plain", "url": "https://example.com", "icon": null },
        ]))
        .is_ok());
    }

    #[test]
    fn refuses_other_schemes_and_shapes() {
        for bad in [
            json!("https://example.com"),
            json!({ "title": "x", "url": "https://example.com" }),
            json!(["https://example.com"]),
            json!([{ "title": "x", "url": "javascript:alert(1)" }]),
            json!([{ "title": "x", "url": "data:text/html,hi" }]),
            json!([{ "title": "x", "url": "file:///etc/passwd" }]),
            json!([{ "title": "x", "url": "mini://open?app=dev.mini.notes" }]),
            json!([{ "title": "x" }]),
            json!([{ "title": " ", "url": "https://example.com" }]),
            json!([{ "url": "https://example.com" }]),
            json!([{ "title": "a\nb", "url": "https://example.com" }]),
            json!([{ "title": "x", "url": "https://example.com/\u{0007}" }]),
            json!([{ "title": "x", "url": "https://example.com", "icon": 4 }]),
            json!([{ "title": "x", "url": "https://example.com", "keyword": "x" }]),
        ] {
            assert!(validate(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn bounds_the_count_and_the_lengths() {
        let link = json!({ "title": "x", "url": "https://example.com" });
        assert!(validate(&Value::Array(vec![link.clone(); MAX_LINKS])).is_ok());
        assert!(validate(&Value::Array(vec![link; MAX_LINKS + 1])).is_err());
        assert!(validate(&json!([{ "title": "é".repeat(MAX_TITLE), "url": "https://example.com" }])).is_ok());
        assert!(validate(&json!([{ "title": "é".repeat(MAX_TITLE + 1), "url": "https://example.com" }])).is_err());
        let base = "https://example.com/";
        assert!(validate(&json!([{ "title": "x", "url": format!("{base}{}", "a".repeat(MAX_URL - base.len())) }])).is_ok());
        assert!(validate(&json!([{ "title": "x", "url": format!("{base}{}", "a".repeat(MAX_URL + 1 - base.len())) }])).is_err());
        assert!(validate(&json!([{ "title": "x", "url": base, "icon": "i".repeat(MAX_ICON + 1) }])).is_err());
    }

    #[test]
    fn checks_the_nested_form_too() {
        assert!(validate_parent(&json!({ "pins": [] })).is_ok());
        assert!(validate_parent(&json!({ "quicklinks": [{ "title": "x", "url": "https://example.com" }] })).is_ok());
        assert!(validate_parent(&json!({ "quicklinks": [{ "title": "x", "url": "javascript:1" }] })).is_err());
    }
}
