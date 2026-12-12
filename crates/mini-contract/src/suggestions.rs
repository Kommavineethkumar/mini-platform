//! Widget suggestions (docs/design/app-kinds.md § 7.3 B, AK10, D29; CONTRACT § 3.7 "Suggestions").
//!
//! An app can *suggest* one of its widgets; Mini can suggest one from local usage counters. Only the host **shows**, only the
//! person **adds**. The numbers below are the shared limits both sources count against; `sdk/types/suggestions.ts` holds the same
//! set and `ui/shell/src/state/suggestionsModel.ts` applies them (the shell owns the ledger of what was shown).
//!
//! This file also owns the install check of a `relevance` rule on a `widget` surface (the `activity` type's rule belongs to the
//! top-bar activity lane and is not looked at here):
//!
//! ```jsonc
//! { "id": "load-widget", "type": "widget", "widget": "load", "title": "Load",
//!   "relevance": { "reason": "CPU has been high for a while", "when": { "path": "$.value", "op": ">", "value": 90 } } }
//! ```
//!
//! `reason` is what the person reads (80 characters, no data of theirs). `when` is optional: with it the shell reads the widget's
//! data (only while a Suggested shelf is on screen) and suggests it when the comparison holds; without it the widget is
//! suggested once the app is installed. The path is `$.a.b` into the `WidgetData`.
//!
//! No I/O here (docs/dev/CONVENTIONS.md).

use crate::{Manifest, MiniError, MiniResult};
use serde_json::Value;

/// Limits shared by both sources (design § 7.3 table). A suggestion is *counted* when it becomes visible.
pub mod limits {
    /// From one app: at most this many a day, and one an hour. The 4th in a day is dropped.
    pub const PER_APP_PER_DAY: usize = 3;
    pub const PER_APP_PER_HOUR: usize = 1;
    /// Across apps and Mini's own usage suggestions together.
    pub const PER_DAY: usize = 6;
    /// "Not now" hides the suggestion for this many days.
    pub const NOT_NOW_DAYS: i64 = 7;
    /// The same suggestion dismissed this many times is dropped for good.
    pub const DISMISSALS_TO_DROP: u32 = 2;
    /// Longest reason (characters).
    pub const REASON_MAX: usize = 80;
    /// A suggestion with no `until` lives this long (hours).
    pub const DEFAULT_TTL_HOURS: i64 = 72;
    /// Usage: an app opened this many times in the window suggests its widget; an action pressed this many times suggests building one.
    pub const USAGE_OPENS: u32 = 8;
    pub const USAGE_ACTIONS: u32 = 5;
    /// Usage counters keep this many days.
    pub const USAGE_DAYS: i64 = 14;
    /// ...and the suggestion looks at the last this many.
    pub const USAGE_WINDOW_DAYS: i64 = 7;
    /// Usage: this many actions pressed that often, from at least `USAGE_APP_APPS` apps, suggest building a small app for them.
    pub const USAGE_APP_ACTIONS: usize = 3;
    pub const USAGE_APP_APPS: usize = 2;
}

pub const OPS: &[&str] = &[">", ">=", "<", "<=", "==", "!="];

fn bad(id: &str, what: &str) -> MiniError {
    MiniError::invalid(format!("surface {id}: relevance {what}"))
}

/// Check one rule. `Ok` for anything well formed.
pub fn check_relevance(surface: &str, r: &Value) -> MiniResult<()> {
    let o = r.as_object().ok_or_else(|| bad(surface, "must be an object"))?;
    let reason = o.get("reason").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if reason.is_empty() || reason.chars().count() > limits::REASON_MAX || reason.chars().any(char::is_control) {
        return Err(bad(surface, &format!("needs a reason of 1 to {} characters", limits::REASON_MAX)));
    }
    if let Some(w) = o.get("when").filter(|v| !v.is_null()) {
        let w = w.as_object().ok_or_else(|| bad(surface, "when must be an object"))?;
        let path = w.get("path").and_then(Value::as_str).unwrap_or("");
        let seg_ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        if !path.strip_prefix("$.").is_some_and(|p| p.split('.').all(seg_ok)) || path.len() > 80 {
            return Err(bad(surface, "when.path must look like $.value"));
        }
        if !w.get("op").and_then(Value::as_str).is_some_and(|op| OPS.contains(&op)) {
            return Err(bad(surface, &format!("when.op must be one of {}", OPS.join(" "))));
        }
        if !w.get("value").is_some_and(|v| v.is_number() || v.is_string()) {
            return Err(bad(surface, "when.value must be a number or text"));
        }
    }
    Ok(())
}

impl Manifest {
    /// Install check for `relevance` on `widget` surfaces.
    pub(crate) fn validate_relevance(&self) -> MiniResult<()> {
        for s in self.surfaces.iter().filter(|s| s.kind == "widget") {
            if let Some(r) = s.relevance.as_ref().filter(|v| !v.is_null()) {
                check_relevance(&s.id, r)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_rule_needs_a_short_reason_and_a_sane_condition() {
        assert!(check_relevance("w", &json!({"reason": "CPU is high"})).is_ok());
        assert!(check_relevance("w", &json!({"reason": "CPU is high", "when": {"path": "$.value", "op": ">", "value": 90}})).is_ok());
        for (rule, needle) in [
            (json!("often"), "must be an object"),
            (json!({}), "needs a reason"),
            (json!({"reason": "x".repeat(81)}), "needs a reason"),
            (json!({"reason": "ok", "when": {"path": "value", "op": ">", "value": 1}}), "when.path"),
            (json!({"reason": "ok", "when": {"path": "$.value", "op": "~", "value": 1}}), "when.op"),
            (json!({"reason": "ok", "when": {"path": "$.value", "op": ">", "value": null}}), "when.value"),
        ] {
            let e = check_relevance("w", &rule).unwrap_err();
            assert!(e.message.contains(needle), "{rule}: {}", e.message);
        }
    }

    #[test]
    fn the_limits_are_the_documented_ones() {
        assert_eq!((limits::PER_APP_PER_DAY, limits::PER_APP_PER_HOUR, limits::PER_DAY, limits::NOT_NOW_DAYS, limits::DISMISSALS_TO_DROP), (3, 1, 6, 7, 2));
        assert_eq!((limits::USAGE_OPENS, limits::USAGE_ACTIONS, limits::USAGE_APP_ACTIONS, limits::USAGE_APP_APPS), (8, 5, 3, 2));
    }
}
