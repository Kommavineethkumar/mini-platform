//! `actions.invoke` narrowed to named actions of other apps (CHANGE_REQUESTS KI1):
//!
//! ```json
//! { "id": "actions.invoke", "reason": "…", "actions": ["*.kept.list.v1", "*.kept.about.v1", "board.task.create.v1"] }
//! ```
//!
//! Without `actions` the capability reaches every action of every app, as before. With it, the app may call another
//! app's action only when one of the patterns matches its id: an exact action id, or `*.` and an id's tail that every
//! app's version of one interface shares (`*.kept.list.v1` matches `agent.kept.list.v1`). An interface consumed by
//! action (`kept.items`, docs/INTEGRATION.md) is named this way without naming the apps that provide it. The app's own
//! actions and intents it sends are not affected. The dispatcher checks both what the manifest declares and what the
//! person granted, so a grant made before the list was declared is narrowed too.

use crate::{MiniError, MiniResult};
use serde_json::{Map, Value};

/// The constraint key.
pub const KEY: &str = "actions";
/// Most patterns one declaration may list.
pub const MAX: usize = 32;
const PATTERN_MAX: usize = 120;

fn segment_ok(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// An action id's shape as patterns use it: dotted segments of `[A-Za-z0-9_-]`, at least three, the last a version (`v1`).
fn id_ok(s: &str, min_segments: usize) -> bool {
    let mut count = 0usize;
    let mut last = "";
    for part in s.split('.') {
        if !segment_ok(part) {
            return false;
        }
        count += 1;
        last = part;
    }
    count >= min_segments
        && last.len() >= 2
        && last.as_bytes()[0] == b'v'
        && last.as_bytes()[1..].iter().all(u8::is_ascii_digit)
}

/// An exact action id (`board.task.create.v1`) or `*.` and a tail of at least two segments ending in a version
/// (`*.kept.list.v1`). A `*` anywhere else, or a tail that would match every app's every `v1` action, is refused.
pub fn pattern_ok(p: &str) -> bool {
    if p.len() > PATTERN_MAX {
        return false;
    }
    match p.strip_prefix("*.") {
        Some(tail) => id_ok(tail, 2),
        None => id_ok(p, 3),
    }
}

/// Whether `pattern` (already checked) matches the action id `action`.
#[inline]
pub fn matches(pattern: &str, action: &str) -> bool {
    match pattern.strip_prefix('*') {
        // `*.kept.list.v1` matches `x.kept.list.v1`, never `.kept.list.v1` or `kept.list.v1` alone.
        Some(tail) => action.len() > tail.len() && action.ends_with(tail),
        None => pattern == action,
    }
}

/// The declared list, checked: `None` when the key is absent; an error for anything but 1 to 32 valid, distinct patterns.
pub fn parse(constraints: &Map<String, Value>) -> MiniResult<Option<Vec<String>>> {
    let Some(v) = constraints.get(KEY) else { return Ok(None) };
    let bad = || MiniError::invalid(format!(
        "actions.invoke `actions` must list 1 to {MAX} action ids or `*.` patterns like *.kept.list.v1"
    ));
    let list = v.as_array().filter(|a| !a.is_empty() && a.len() <= MAX).ok_or_else(bad)?;
    let mut out: Vec<String> = Vec::with_capacity(list.len());
    for p in list {
        let p = p.as_str().filter(|p| pattern_ok(p)).ok_or_else(bad)?;
        if out.iter().any(|q| q == p) {
            return Err(bad());
        }
        out.push(p.to_string());
    }
    Ok(Some(out))
}

/// Whether constraints allow calling another app's action `action`. Absent: yes (the capability is not narrowed). A
/// value that is not a list of valid patterns allows nothing: a grant that cannot be read is no wider than none.
pub fn allows(constraints: &Map<String, Value>, action: &str) -> bool {
    match constraints.get(KEY) {
        None => true,
        // Check `matches` before `pattern_ok` to skip segment validation on non-matching patterns.
        Some(Value::Array(list)) => list.iter().filter_map(Value::as_str).any(|p| matches(p, action) && pattern_ok(p)),
        Some(_) => false,
    }
}

/// As [`allows`], for a call whose target is known: a `*.` pattern names an interface by its tail, in whatever app
/// provides it, so it reaches only actions that change nothing (`reads_only`: `sideEffect: none`). An action that
/// changes something must be named by its exact id, which the person saw in the review.
pub fn allows_call(constraints: &Map<String, Value>, action: &str, reads_only: bool) -> bool {
    match constraints.get(KEY) {
        None => true,
        Some(Value::Array(list)) => list
            .iter()
            .filter_map(Value::as_str)
            .any(|p| (reads_only || !p.starts_with('*')) && matches(p, action) && pattern_ok(p)),
        Some(_) => false,
    }
}

/// Whether pattern `wide` covers everything pattern `narrow` reaches.
fn covers(wide: &str, narrow: &str) -> bool {
    match (wide.strip_prefix('*'), narrow.strip_prefix('*')) {
        (Some(w), Some(n)) => n.ends_with(w),
        // A `*.` pattern reaches only actions that change nothing ([`allows_call`]); an exact id also reaches one that
        // changes something, so it is wider and needs a review.
        (Some(_), None) => false,
        (None, Some(_)) => false,
        (None, None) => wide == narrow,
    }
}

/// Whether the `next` declaration reaches no further than `prev` (an update that needs no new review): an absent
/// `prev` reaches everything; an absent `next` is within only an absent `prev`; else every pattern of `next` must be
/// covered by one of `prev`'s.
pub fn within(prev: Option<&Value>, next: Option<&Value>) -> bool {
    match (prev, next) {
        (None, _) => true,
        (Some(_), None) => false,
        (Some(p), Some(n)) => match (p.as_array(), n.as_array()) {
            (Some(p), Some(n)) => n
                .iter()
                .filter_map(Value::as_str)
                .all(|x| p.iter().filter_map(Value::as_str).any(|w| covers(w, x))),
            _ => false,
        },
    }
}

/// An action as a person reads it: the app it belongs to and what it does there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActionName {
    pub app: String,
    pub title: String,
}

fn upper_first(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
}

/// "Add an entry" reads "add an entry" inside a sentence; "AI model" keeps its case.
fn lower_first(s: &str) -> String {
    let mut c = s.chars();
    match (c.next(), c.clone().next()) {
        (Some(f), next) if !next.is_some_and(char::is_uppercase) => f.to_lowercase().chain(c).collect(),
        _ => s.to_string(),
    }
}

/// What an action does, beside its app's name: "Add a client to Client book" is "add a client", since the name stands there already.
/// The shell's is made the same way (sdk/types/capabilities.ts `actionInApp`).
pub fn in_app(n: &ActionName) -> String {
    let at = n.title.strip_suffix(n.app.as_str()).filter(|_| !n.app.is_empty()).and_then(|t| t.strip_suffix(' '));
    lower_first(&match at {
        Some(t) if t.ends_with(" shared in") => format!("{}there", t.trim_end_matches("in")),
        Some(t) if t.ends_with(" into") => format!("{t} it"),
        Some(t) => [" to", " in", " from"].iter().find_map(|w| t.strip_suffix(w)).unwrap_or(&n.title).to_string(),
        None => n.title.clone(),
    })
}

/// Without the app that offers it, an id still reads as words: `spending.linked.update.v1` is Spending, "linked update".
/// `None` for the app: a `*.` pattern, any app that has it.
fn readable(pattern: &str) -> (Option<String>, String) {
    let mut parts: Vec<&str> = pattern.split('.').collect();
    parts.pop();
    let app = parts.first().copied().filter(|p| *p != "*").map(upper_first);
    let rest = parts.get(1..).unwrap_or_default().join(" ").replace(['_', '-'], " ");
    (app, rest)
}

/// Action ids in plain words, by app: "Spending (add an entry, see linked entries) and Notes (list notes)". `name` answers for
/// an id when the app that offers it is known. The shell's sentence is made the same way (sdk/types/capabilities.ts
/// `actionsInWords`).
pub fn in_words(patterns: &[&str], name: impl Fn(&str) -> Option<ActionName>) -> String {
    let mut apps: Vec<(String, Vec<String>)> = Vec::new();
    for p in patterns {
        let (app, title) = match name(p) {
            Some(n) => {
                let title = in_app(&n);
                (n.app, title)
            }
            None => {
                let (app, title) = readable(p);
                (app.unwrap_or_else(|| "any app that has it".into()), title)
            }
        };
        match apps.iter_mut().find(|(a, _)| *a == app) {
            Some((_, titles)) => titles.push(title),
            None => apps.push((app, vec![title])),
        }
    }
    let said: Vec<String> = apps.iter().map(|(a, t)| format!("{a} ({})", t.join(", "))).collect();
    match said.as_slice() {
        [] => String::new(),
        [one] => one.clone(),
        [head @ .., last] => format!("{} and {last}", head.join(", ")),
    }
}

/// The install review's line for a narrowed declaration: "Can use only these actions of other apps: Spending (add an entry)".
pub fn review_label(constraints: &Map<String, Value>, name: impl Fn(&str) -> Option<ActionName>) -> Option<String> {
    let list: Vec<&str> = constraints.get(KEY)?.as_array()?.iter().filter_map(Value::as_str).collect();
    Some(format!("Can use only these actions of other apps: {}", in_words(&list, name)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_tail_pattern_reaches_only_actions_that_change_nothing() {
        let c = json!({ "actions": ["*.kept.item.v1", "recipes.note.run.v1"] });
        let c = c.as_object().unwrap();
        assert!(allows_call(c, "probe.kept.item.v1", true));
        assert!(!allows_call(c, "probe.kept.item.v1", false));
        assert!(allows_call(c, "recipes.note.run.v1", false));
        assert!(!allows_call(c, "recipes.note.stop.v1", true));
        assert!(allows_call(&Map::new(), "anything.at.all.v1", false));
    }

    fn map(v: Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn patterns_are_exact_ids_or_a_tail_after_star_dot() {
        for ok in ["*.kept.list.v1", "*.kept.about.v1", "board.task.create.v1", "*.a_b.v12", "x-y.z.v1"] {
            assert!(pattern_ok(ok), "{ok}");
        }
        for bad in ["*", "*.v1", "*.kept", "kept.list.v1.*", "*kept.list.v1", "a.*.v1", "a.b", "a.b.c", "a..b.v1", "*.kept.list.v", "*.kept.list.vx", "a b.c.v1", "", &"a".repeat(200)] {
            assert!(!pattern_ok(bad), "{bad}");
        }
    }

    #[test]
    fn a_pattern_matches_any_namespace_but_nothing_shorter() {
        assert!(matches("*.kept.list.v1", "agent.kept.list.v1"));
        assert!(matches("*.kept.list.v1", "a.b.kept.list.v1"));
        assert!(!matches("*.kept.list.v1", ".kept.list.v1"));
        assert!(!matches("*.kept.list.v1", "agent.kept.list.v12"));
        assert!(!matches("*.kept.list.v1", "agent.unkept.list.v1"));
        assert!(!matches("*.kept.list.v1", "agent.kept.list.v1.x"));
        assert!(matches("board.task.create.v1", "board.task.create.v1"));
        assert!(!matches("board.task.create.v1", "xboard.task.create.v1"));
    }

    #[test]
    fn allows_checks_the_list_and_refuses_what_it_cannot_read() {
        let narrowed = map(json!({ "actions": ["*.kept.list.v1", "*.kept.about.v1"] }));
        assert!(allows(&narrowed, "agent.kept.list.v1"));
        assert!(allows(&narrowed, "browser.kept.about.v1"));
        assert!(!allows(&narrowed, "vault.items.list.v1"));
        assert!(!allows(&narrowed, "files.delete.v1"));
        assert!(allows(&map(json!({})), "files.delete.v1"), "absent: not narrowed");
        assert!(!allows(&map(json!({ "actions": "*.kept.list.v1" })), "agent.kept.list.v1"));
        assert!(!allows(&map(json!({ "actions": ["*"] })), "agent.kept.list.v1"), "an invalid pattern matches nothing");
        assert!(!allows(&map(json!({ "actions": [] })), "agent.kept.list.v1"));
    }

    #[test]
    fn parse_takes_one_to_sixteen_distinct_patterns() {
        assert_eq!(parse(&map(json!({}))).unwrap(), None);
        assert_eq!(parse(&map(json!({ "actions": ["*.kept.list.v1"] }))).unwrap(), Some(vec!["*.kept.list.v1".to_string()]));
        for bad in [json!([]), json!("*.kept.list.v1"), json!([1]), json!(["*"]), json!(["a.b.v1", "a.b.v1"]), json!((0..=MAX).map(|i| format!("a.b{i}.v1")).collect::<Vec<_>>())] {
            assert!(parse(&map(json!({ "actions": bad }))).is_err(), "{bad}");
        }
    }

    #[test]
    fn within_reads_absent_as_everything() {
        let l = |v: Value| Some(v);
        assert!(within(None, None));
        assert!(within(None, l(json!(["*.kept.list.v1"])).as_ref()), "narrowing needs no review");
        assert!(!within(l(json!(["*.kept.list.v1"])).as_ref(), None), "dropping the list widens");
        assert!(within(l(json!(["*.kept.list.v1", "*.kept.about.v1"])).as_ref(), l(json!(["*.kept.list.v1"])).as_ref()));
        assert!(!within(l(json!(["*.kept.list.v1"])).as_ref(), l(json!(["agent.kept.list.v1"])).as_ref()), "an exact id reaches actions that change something; a tail does not");
        assert!(within(l(json!(["agent.kept.list.v1"])).as_ref(), l(json!(["agent.kept.list.v1"])).as_ref()));
        assert!(within(l(json!(["*.list.v1"])).as_ref(), l(json!(["*.kept.list.v1"])).as_ref()));
        assert!(!within(l(json!(["*.kept.list.v1"])).as_ref(), l(json!(["*.kept.about.v1"])).as_ref()));
        assert!(!within(l(json!(["agent.kept.list.v1"])).as_ref(), l(json!(["*.kept.list.v1"])).as_ref()));
    }

    #[test]
    fn the_review_names_the_actions() {
        let title = |id: &str| match id {
            "spending.add.v1" => Some(ActionName { app: "Spending".into(), title: "Add an entry".into() }),
            "agent.ask.v1" => Some(ActionName { app: "Agent".into(), title: "AI answers a question".into() }),
            _ => None,
        };
        let said = |actions: Value| review_label(&map(json!({ "actions": actions })), title);
        assert_eq!(
            said(json!(["spending.add.v1", "spending.linked.update.v1", "agent.ask.v1"])).as_deref(),
            Some("Can use only these actions of other apps: Spending (add an entry, linked update) and Agent (AI answers a question)"),
            "titles where they are known, readable words where they are not, never an id"
        );
        assert_eq!(said(json!(["*.kept.list.v1", "*.kept.about.v1"])).as_deref(), Some("Can use only these actions of other apps: any app that has it (kept list, kept about)"));
        assert_eq!(review_label(&map(json!({})), title), None);
        let short = |title: &str| in_app(&ActionName { app: "Client book".into(), title: title.into() });
        assert_eq!(
            ["Add a client to Client book", "Bring many clients into Client book", "Change a client shared in Client book", "Open Client book", "Client book"].map(short),
            ["add a client", "bring many clients into it", "change a client shared there", "open Client book", "client book"]
        );
    }
}
