//! `host.desktop`: what the host decides before a call reaches the provider (`mini-desktop/src/desktop.rs`).
//!
//! Three things stand between an app and another program's window. The Labs switch `labs.desktop` (off unless the person
//! turned it on), the organisation's `devices.allowDesktopControl`, and the person's answer to a card for the call itself.
//! Reading a window may be allowed by a rule or for a task. Pressing a control or typing into one is asked every time, and
//! the card names the control as it is at that moment.

use mini_contract::card::{ApprovalCard, CardPreview, OfferId};
use mini_contract::{ApprovalRequest, MiniError, RequestKind};
use serde_json::{json, Map, Value};

use crate::state::HostState;

pub const CAPABILITY: &str = mini_contract::desktop::CAPABILITY;
/// The Labs switch. Absent means off.
pub const SETTING: &str = "labs.desktop";
/// The longest label or program name a card repeats from another program.
const NAME_MAX: usize = 80;

/// Whether the person has turned the Labs switch on.
pub fn lab_on(state: &HostState) -> bool {
    matches!(state.setting_cached(SETTING), Ok(Some(Value::Bool(true))))
}

/// Ops the person is asked about. `status` and `requestAccess` only say or ask whether Mini itself may use accessibility,
/// and `describe` only repeats what a snapshot the person already allowed holds.
pub fn asks(op: &str) -> bool {
    matches!(op, "windows" | "snapshot" | "press" | "setValue")
}

/// Ops that change something in another program. A yes for one of these covers that one call and nothing after it.
pub fn acts(op: &str) -> bool {
    matches!(op, "press" | "setValue")
}

/// The text a `setValue` call would type. It must be text, and short enough that the card shows all of it: the person
/// is never asked about text the provider would refuse, and a card never has to hold more than this.
pub fn typed_text(args: &Value) -> Result<&str, MiniError> {
    let max = mini_contract::desktop::SET_VALUE_MAX;
    let value = args.get("value").and_then(Value::as_str).ok_or_else(|| MiniError::invalid("value must be text."))?;
    if value.chars().count() > max {
        return Err(MiniError::invalid(format!("value can be at most {max} characters.")));
    }
    Ok(value)
}

/// Why a call is refused before anything else is looked at, if it is. `status` is never refused here, so a settings page
/// can say what is missing.
pub fn refusal(op: &str, lab_on: bool, allowed_by_org: bool) -> Option<MiniError> {
    if op == "status" {
        return None;
    }
    if !allowed_by_org {
        return Some(MiniError::new(mini_contract::ErrorCode::DeniedByRule, "Your organisation does not let apps read or press controls in other programs.").with_detail(json!({ "reason": "org_policy" })));
    }
    if !lab_on {
        return Some(MiniError::forbidden("Reading and pressing in other programs is turned off. Turn on “Use other programs, with your OK” in Settings › Advanced › Labs.").with_detail(json!({ "reason": "lab_off" })));
    }
    None
}

/// The install review's sentence for the programs an app declares.
pub fn review_label(constraints: &Map<String, Value>) -> String {
    let apps: Vec<String> = constraints.get("apps").and_then(Value::as_array).map(|l| l.iter().filter_map(Value::as_str).map(clean).collect()).unwrap_or_default();
    if apps.is_empty() {
        // Install refuses a manifest without the list, so this is an app from before the check: it reaches nothing.
        return "Read and press controls in other programs (none is named, so it reaches nothing)".into();
    }
    format!("Read what is on screen in {} and press buttons and type there (asks you each time)", list(&apps))
}

fn list(names: &[String]) -> String {
    match names {
        [] => String::new(),
        [one] => one.clone(),
        [head @ .., last] => format!("{} and {last}", head.join(", ")),
    }
}

/// Text another program wrote (a label, a window title, a program's name), made safe for one line of a card: no control
/// characters, no line breaks, and no longer than a person reads at a glance.
pub fn clean(text: &str) -> String {
    // Marks that reorder or hide text would let a label read as something it is not.
    let hidden = |c: char| matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}');
    let flat: String = text.chars().filter(|c| !hidden(*c)).map(|c| if c.is_control() { ' ' } else { c }).collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= NAME_MAX {
        return flat;
    }
    let mut cut: String = flat.chars().take(NAME_MAX - 1).collect();
    cut.push('…');
    cut
}

/// What the provider said about the control a call names (`describe`), as the card repeats it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub app: String,
    pub role: String,
    pub label: String,
}

impl Target {
    pub fn of(described: &Value) -> Self {
        let text = |v: &Value| clean(v.as_str().unwrap_or_default());
        Self { app: text(&described["app"]["name"]), role: text(&described["role"]), label: text(&described["label"]) }
    }

    /// "“Save”", or "a button with no name" when the control has no label.
    fn named(&self) -> String {
        if !self.label.is_empty() {
            return format!("“{}”", self.label);
        }
        let role = if self.role.is_empty() { "control".to_string() } else { self.role.to_lowercase() };
        format!("{} {role} with no name", if role.starts_with(['a', 'e', 'i', 'o', 'u']) { "an" } else { "a" })
    }

    fn program(&self) -> &str {
        if self.app.is_empty() {
            "another program"
        } else {
            &self.app
        }
    }
}

/// The card's sentence. `target` is the control for `press` and `setValue`; `args` names the program otherwise.
pub fn summary(who: &str, op: &str, args: &Value, target: Option<&Target>) -> String {
    let asked = clean(args.get("bundleId").and_then(Value::as_str).unwrap_or_default());
    match (op, target) {
        ("press", Some(t)) => format!("{who} wants to press {} in {}", t.named(), t.program()),
        ("setValue", Some(t)) => format!("{who} wants to type into {} in {}", t.named(), t.program()),
        ("snapshot", _) if !asked.is_empty() => format!("{who} wants to read a window of {asked}"),
        ("snapshot", _) => format!("{who} wants to read a window of another program"),
        _ => format!("{who} wants to see which of its allowed apps are open"),
    }
}

/// Does this request take only Allow once or Don't allow? Pressing and typing always do. Reading does when an app asks
/// outside an agent's task: a lasting yes there would be a grant, and a grant never silences this capability, so offering
/// one would promise something Mini does not do. An agent's Always for reading becomes a rule, which is honoured.
pub fn once_only(r: &ApprovalRequest) -> bool {
    r.kind == RequestKind::Capability
        && r.capability.as_deref() == Some(CAPABILITY)
        && r.detail["op"].as_str().is_some_and(|op| acts(op) || !r.actor.is_agentic())
}

/// Fits the host's card to the request: the answers it can take, and the text about to be typed, whole.
pub fn shape_card(card: &mut ApprovalCard, r: &ApprovalRequest) {
    if once_only(r) {
        card.offers.retain(|o| matches!(o.id, OfferId::Once | OfferId::Deny));
    }
    let (op, args) = (r.detail["op"].as_str().unwrap_or_default(), &r.detail["args"]);
    if op == "setValue" {
        if let Some(value) = args.get("value").and_then(Value::as_str) {
            card.preview = Some(CardPreview { kind: "text".into(), text: crate::card::visible_controls(value), more: None });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::ErrorCode;

    fn reason(e: &MiniError) -> String {
        e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or_default().to_string()
    }

    #[test]
    fn an_unpublished_key_allows() {
        assert!(refusal("snapshot", true, true).is_none());
        let eff = crate::policy::Effective::default();
        assert!(crate::policy::desktop_control_allowed(&eff));
    }

    #[test]
    fn an_org_false_wins_over_the_switch() {
        for lab in [true, false] {
            let e = refusal("press", lab, false).unwrap();
            assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::DeniedByRule, "org_policy"));
        }
        let e = refusal("press", false, true).unwrap();
        assert_eq!((e.code, reason(&e).as_str()), (ErrorCode::Forbidden, "lab_off"));
    }

    #[test]
    fn status_never_asks_but_reads_and_actions_do() {
        assert!(!asks("status") && !asks("requestAccess") && !asks("describe"));
        for op in ["windows", "snapshot", "press", "setValue"] {
            assert!(asks(op), "{op}");
        }
        assert!(acts("press") && acts("setValue") && !acts("snapshot") && !acts("windows"));
        assert!(refusal("status", false, false).is_none(), "status explains itself whatever is off");
        assert!(refusal("requestAccess", false, true).is_some());
    }

    #[test]
    fn review_sentence_names_the_apps() {
        let c = json!({ "apps": ["com.apple.mail", "com.apple.Notes", "com.apple.TextEdit"] });
        assert_eq!(
            review_label(c.as_object().unwrap()),
            "Read what is on screen in com.apple.mail, com.apple.Notes and com.apple.TextEdit and press buttons and type there (asks you each time)"
        );
        let one = json!({ "apps": ["com.apple.Notes"] });
        assert!(review_label(one.as_object().unwrap()).contains("in com.apple.Notes and press"));
    }

    #[test]
    fn review_sentence_never_says_any_program() {
        for c in [json!({}), json!({ "apps": [] }), json!({ "apps": "*" })] {
            let label = review_label(c.as_object().unwrap());
            assert!(label.contains("reaches nothing"), "{label}");
            assert!(!label.contains("any"), "{label}");
        }
    }

    #[test]
    fn names_from_another_program_are_one_short_line() {
        assert_eq!(clean("Save\n\u{1b}[31mAll\tnow\u{202e}"), "Save [31mAll now");
        assert!(!clean("a\nb\r\nc").contains(['\n', '\r']));
        let long = clean(&"x".repeat(500));
        assert_eq!(long.chars().count(), NAME_MAX);
        assert!(long.ends_with('…'));
    }

    #[test]
    fn the_sentence_names_the_control_and_the_program() {
        let t = Target::of(&json!({ "app": { "name": "Notes" }, "role": "Button", "label": "Delete\nNote" }));
        assert_eq!(summary("Receipts", "press", &json!({}), Some(&t)), "Receipts wants to press “Delete Note” in Notes");
        assert_eq!(summary("Receipts", "setValue", &json!({}), Some(&t)), "Receipts wants to type into “Delete Note” in Notes");
        let bare = Target::of(&json!({ "app": { "name": "" }, "role": "Image", "label": "" }));
        assert_eq!(summary("Receipts", "press", &json!({}), Some(&bare)), "Receipts wants to press an image with no name in another program");
        assert_eq!(summary("Receipts", "snapshot", &json!({ "bundleId": "com.apple.Notes" }), None), "Receipts wants to read a window of com.apple.Notes");
        assert_eq!(summary("Receipts", "windows", &json!({}), None), "Receipts wants to see which of its allowed apps are open");
    }
}
