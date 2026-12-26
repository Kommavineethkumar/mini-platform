//! The system's own check that it is you (Touch ID on a Mac, the account password on Linux) as an extra confirmation.
//!
//! The desktop installs a [`Gate`] at start (macOS: LocalAuthentication, `deviceOwnerAuthentication`; Linux: polkit);
//! `mini serve` and other platforms install none, and every function here then behaves as if the setting were off, so the existing
//! flow is never replaced by something that cannot run. The decision stays in the host, not in the shell: a page cannot
//! skip the prompt by calling the route without it.
//!
//! Three uses, all behind the one setting [`SETTING`] (off by default, changed only through `PUT
//! /api/v1/data-protection/touch-id`, which itself asks):
//! * **Unlock** after Lock now, when the key is already held by the OS keychain (an OS slot exists). Touch ID stands in
//!   for typing the passphrase or recovery key; the key is still read from the keychain.
//! * **Reveal** of a vault secret: an additional confirmation on top of the vault being unlocked, never instead of it.
//! * **An agent's or app's use of a login** ([`guards_yes`]): the yes on the card that lets a saved login be filled or a
//!   sign-in code be read. The card stays the question; Touch ID only proves who pressed Allow. Saying no never asks. A
//!   standing Allow rule that would skip that card ([`rule_skips_login_card`]) asks once, when it is made.

use mini_contract::{Actor, ApprovalRequest, Decision, ErrorCode, MiniError, MiniResult, RequestKind, RequestStatus, Rule, RuleDecision};
use serde_json::json;
use std::sync::{Arc, OnceLock};

/// The core setting that turns the extra confirmation on (boolean, default off).
pub const SETTING: &str = "privacy.touchId";

/// What this system's check is called inside a sentence. The setting, the routes and the `touch_id_*` reasons keep one name on
/// every system; only what the person reads follows it.
pub const NAME: &str = if cfg!(target_os = "linux") { "your computer password" } else { "Touch ID" };

/// [`NAME`] at the start of a sentence.
pub fn name_first() -> String {
    let mut c = NAME.chars();
    c.next().map(|first| first.to_uppercase().chain(c).collect()).unwrap_or_default()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The owner proved who they are.
    Approved,
    /// The owner closed the prompt.
    Cancelled,
    /// Wrong finger or password too often, locked out, timed out.
    Failed(String),
    /// Not possible right now (no biometrics, no passcode set, no OS support): the caller keeps the existing flow.
    Unavailable,
}

/// What the desktop provides. Implementations block until the person answers, so callers run on a blocking thread.
pub trait Gate: Send + Sync {
    /// Biometrics are enrolled and usable now (a Mac without Touch ID, or with the lid closed, says no).
    fn available(&self) -> bool;
    /// Ask the owner. `reason` completes "Mini is trying to ..." in the system prompt.
    fn authenticate(&self, reason: &str) -> Outcome;
}

static GATE: OnceLock<Arc<dyn Gate>> = OnceLock::new();

/// Called once by the desktop; later calls are ignored.
pub fn install(gate: Arc<dyn Gate>) {
    let _ = GATE.set(gate);
}

pub fn installed() -> Option<Arc<dyn Gate>> {
    GATE.get().cloned()
}

/// Is the setting on?
pub fn enabled(store: &mini_store::Store) -> bool {
    store.setting_get(SETTING).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(false)
}

/// The `touchId` member of the data-protection status: `name` ([`NAME`]), `available` (this computer can ask), `enabled` (the setting) and
/// `canUnlock` (locked on purpose with the key in the OS keychain, so Touch ID can stand in for the passphrase).
pub fn status_json(store: &mini_store::Store, locked_with_os_slot: bool) -> serde_json::Value {
    let available = installed().is_some_and(|g| g.available());
    let on = enabled(store);
    json!({ "name": NAME, "available": available, "enabled": on, "canUnlock": on && available && locked_with_os_slot })
}

/// The prompt, as the rules say it must go. `Ok(())` means "go on with the existing flow": either the person proved who they
/// are, or Touch ID is off or not possible here. Cancelling and failing are refusals.
pub fn confirm_with(gate: Option<&dyn Gate>, on: bool, reason: &str) -> MiniResult<()> {
    let Some(gate) = gate.filter(|_| on) else { return Ok(()) };
    match gate.authenticate(reason) {
        Outcome::Approved | Outcome::Unavailable => Ok(()),
        Outcome::Cancelled => Err(MiniError::new(ErrorCode::RequestDenied, format!("{} was cancelled.", name_first())).with_detail(json!({ "reason": "touch_id_cancelled" }))),
        Outcome::Failed(why) => Err(MiniError::new(ErrorCode::RequestDenied, format!("{} did not confirm it was you ({why}). Try again.", name_first())).with_detail(json!({ "reason": "touch_id_failed" }))),
    }
}

/// [`confirm_with`] for the installed gate and the stored setting.
pub fn confirm(store: &mini_store::Store, reason: &str) -> MiniResult<()> {
    let g = installed();
    confirm_with(g.as_deref(), enabled(store), reason)
}

/// Unlock by Touch ID: strictly the person proving it. Unlike [`confirm_with`], "not possible" is an error here, because the
/// caller has no other proof to fall back on inside this one request (the Locked screen still offers the passphrase).
pub fn require_with(gate: Option<&dyn Gate>, on: bool, reason: &str) -> MiniResult<()> {
    let unavailable = || MiniError::new(ErrorCode::Conflict, format!("Mini can't ask for {NAME} here. Use your passphrase or recovery key.")).with_detail(json!({ "reason": "touch_id_unavailable" }));
    let gate = gate.filter(|_| on).ok_or_else(unavailable)?;
    match gate.authenticate(reason) {
        Outcome::Approved => Ok(()),
        Outcome::Unavailable => Err(unavailable()),
        Outcome::Cancelled => Err(MiniError::new(ErrorCode::RequestDenied, format!("{} was cancelled.", name_first())).with_detail(json!({ "reason": "touch_id_cancelled" }))),
        Outcome::Failed(why) => Err(MiniError::new(ErrorCode::RequestDenied, format!("{} did not confirm it was you ({why}). Try again, or use your passphrase.", name_first())).with_detail(json!({ "reason": "touch_id_failed" }))),
    }
}

/// The vault calls that let a secret out: filling a login into a page, reading a sign-in code or all of them, and sending a saved key with
/// a request. Listing, adding,
/// changing and deleting items are asked on a card too, but hand nothing secret to whoever asked, so they do not add a
/// fingerprint to it.
const SECRET_CALLS: [&str; 4] = ["cap:vault.fill", "cap:vault.totpCode", "cap:vault.totpCodes", "cap:vault.send"];

/// Does this decision need the owner's fingerprint first? Only a yes, to a waiting request that lets a saved login or a
/// sign-in code out, pressed on this computer (`via`: the main window, the menu bar or the island). A phone shows its own
/// Face ID or fingerprint sheet, and the Dashboard, a chat and the command line cannot allow this request at all.
pub fn guards_yes(r: &ApprovalRequest, decision: Decision, via: Option<&str>) -> bool {
    decision != Decision::Deny
        && r.status == RequestStatus::Pending
        && r.kind == RequestKind::Credential
        && r.action.as_deref().is_some_and(|a| SECRET_CALLS.contains(&a))
        && matches!(via, None | Some("menubar" | "island"))
}

/// Would this rule let an app or agent use saved logins without the card? Then making it is itself the yes.
pub fn rule_skips_login_card(rule: &Rule) -> bool {
    // A rule about the person's own calls ("user") changes nothing here: the card is only for apps and agents.
    rule.decision == RuleDecision::Allow && rule.actor_kind != "user" && SECRET_CALLS.iter().any(|id| crate::dispatch::glob_match(&rule.action_pattern, id))
}

/// Completes "Mini is trying to ...". Names who asked, as the card does, without run ids or anything the asker could use
/// to change what the sheet seems to say.
fn yes_reason(r: &ApprovalRequest) -> String {
    let who = match &r.actor {
        Actor::Agent { .. } => "the agent".to_string(),
        Actor::External { name, .. } => plain_name(name, "another agent"),
        _ => plain_name(r.detail["appName"].as_str().unwrap_or(""), "an app"),
    };
    if r.action.as_deref() == Some("cap:vault.totpCode") {
        format!("let {who} read a sign-in code")
    } else if r.action.as_deref() == Some("cap:vault.totpCodes") {
        format!("let {who} read all your sign-in codes")
    } else if r.action.as_deref() == Some("cap:vault.send") {
        format!("let {who} send a saved key or password")
    } else {
        format!("let {who} use a saved login")
    }
}

/// A name someone else chose, made safe for one line of the system's own sheet.
fn plain_name(name: &str, otherwise: &str) -> String {
    let name: String = name.chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '.' | '_' | '&' | '+' | '\'')).take(40).collect();
    let name = name.trim();
    if name.is_empty() { otherwise.to_string() } else { format!("\u{201c}{name}\u{201d}") }
}

/// Ask for Touch ID before a yes that lets a saved login out ([`guards_yes`]). Blocks until the person answers.
pub fn confirm_yes(store: &mini_store::Store, r: &ApprovalRequest, decision: Decision, via: Option<&str>) -> MiniResult<()> {
    if guards_yes(r, decision, via) { confirm(store, &yes_reason(r)) } else { Ok(()) }
}

/// Ask for Touch ID before a rule that would skip the card for saved logins is saved. Blocks until the person answers.
pub fn confirm_rule(store: &mini_store::Store, rule: &Rule) -> MiniResult<()> {
    if rule_skips_login_card(rule) { confirm(store, "let saved logins be used without asking you") } else { Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn login_request(action: &str, actor: Actor) -> ApprovalRequest {
        serde_json::from_value(json!({
            "id": "req_1", "kind": "credential", "actor": actor, "appId": "dev.mini.browser", "action": action, "capability": "vault",
            "summary": "Browser wants to use vault (fill)", "detail": { "appName": "Browser" }, "risk": "high", "status": "pending",
            "createdAt": 0, "expiresAt": 1, "routedTo": "user"
        }))
        .unwrap()
    }
    fn agent() -> Actor {
        Actor::Agent { run_id: "run_9".into(), app_id: "dev.mini.agent".into() }
    }
    fn rule(pattern: &str, decision: &str) -> Rule {
        serde_json::from_value(json!({ "id": "rule_1", "actorKind": "agent", "actionPattern": pattern, "where": "*", "decision": decision, "source": "local", "createdAt": 0 })).unwrap()
    }

    #[test]
    fn a_yes_that_lets_a_login_out_is_guarded_on_this_computer_only() {
        for action in SECRET_CALLS {
            let r = login_request(action, agent());
            for via in [None, Some("menubar"), Some("island")] {
                assert!(guards_yes(&r, Decision::AllowOnce, via), "{action} {via:?}");
                assert!(!guards_yes(&r, Decision::Deny, via), "saying no never asks for a fingerprint");
            }
            for via in ["phone", "lock", "dashboard", "channel", "cli"] {
                assert!(!guards_yes(&r, Decision::AllowOnce, Some(via)), "{via} has its own rule");
            }
        }
    }

    #[test]
    fn other_vault_calls_and_other_requests_are_not_guarded() {
        for op in ["list", "create", "saveLogin", "delete"] {
            assert!(!guards_yes(&login_request(&format!("cap:vault.{op}"), agent()), Decision::AllowOnce, None), "{op}");
        }
        let mut r = login_request("cap:vault.fill", agent());
        r.kind = RequestKind::Action;
        assert!(!guards_yes(&r, Decision::AllowOnce, None));
        let mut r = login_request("cap:vault.fill", agent());
        r.status = RequestStatus::Denied;
        assert!(!guards_yes(&r, Decision::AllowOnce, None), "a request already answered asks for nothing");
    }

    #[test]
    fn only_an_allow_rule_that_reaches_a_login_is_guarded() {
        for p in ["cap:vault.fill", "cap:vault.totpCode", "cap:vault.totpCodes", "cap:vault.*", "cap:*", "*"] {
            assert!(rule_skips_login_card(&rule(p, "allow")), "{p}");
            assert!(!rule_skips_login_card(&rule(p, "ask")), "{p}");
            assert!(!rule_skips_login_card(&rule(p, "deny")), "{p}");
        }
        assert!(!rule_skips_login_card(&Rule { actor_kind: "user".into(), ..rule("*", "allow") }), "the person is never asked by the card");
        for p in ["cap:vault.list", "notes.*", "cap:storage.kv.*"] {
            assert!(!rule_skips_login_card(&rule(p, "allow")), "{p}");
        }
    }

    #[test]
    fn the_sheet_names_who_asked_in_plain_words() {
        assert_eq!(yes_reason(&login_request("cap:vault.fill", agent())), "let the agent use a saved login");
        assert_eq!(yes_reason(&login_request("cap:vault.fill", Actor::App { app_id: "dev.mini.browser".into() })), "let \u{201c}Browser\u{201d} use a saved login");
        let named = |name: &str| yes_reason(&login_request("cap:vault.totpCode", Actor::External { agent_id: "a1".into(), name: name.into() }));
        assert_eq!(named("Codex"), "let \u{201c}Codex\u{201d} read a sign-in code");
        assert_eq!(yes_reason(&login_request("cap:vault.totpCodes", Actor::App { app_id: "dev.mini.browser".into() })), "let \u{201c}Browser\u{201d} read all your sign-in codes");
        assert_eq!(named("\n\u{202e}"), "let another agent read a sign-in code");
        assert!(named(&"x".repeat(500)).len() < 100);
    }

    struct Fake(Outcome, Mutex<usize>);
    impl Gate for Fake {
        fn available(&self) -> bool {
            self.0 != Outcome::Unavailable
        }
        fn authenticate(&self, _reason: &str) -> Outcome {
            *self.1.lock().unwrap() += 1;
            self.0.clone()
        }
    }
    fn fake(o: Outcome) -> Fake {
        Fake(o, Mutex::new(0))
    }
    fn reason(e: &MiniError) -> String {
        e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or("").to_string()
    }

    #[test]
    fn off_or_no_gate_keeps_the_existing_flow_without_asking() {
        let g = fake(Outcome::Cancelled);
        assert!(confirm_with(Some(&g), false, "x").is_ok());
        assert_eq!(*g.1.lock().unwrap(), 0, "a setting that is off never prompts");
        assert!(confirm_with(None, true, "x").is_ok());
    }

    #[test]
    fn confirm_refuses_a_cancel_or_failure_and_passes_an_approval() {
        assert!(confirm_with(Some(&fake(Outcome::Approved)), true, "x").is_ok());
        assert_eq!(reason(&confirm_with(Some(&fake(Outcome::Cancelled)), true, "x").unwrap_err()), "touch_id_cancelled");
        assert_eq!(reason(&confirm_with(Some(&fake(Outcome::Failed("locked out".into()))), true, "x").unwrap_err()), "touch_id_failed");
    }

    #[test]
    fn a_failure_says_what_to_do_next() {
        let e = confirm_with(Some(&fake(Outcome::Failed("not recognized".into()))), true, "x").unwrap_err();
        assert!(e.message.contains("(not recognized)") && e.message.ends_with("Try again."), "{}", e.message);
        let e = require_with(Some(&fake(Outcome::Failed("not recognized".into()))), true, "x").unwrap_err();
        assert!(e.message.ends_with("Try again, or use your passphrase."), "{}", e.message);
    }

    #[test]
    fn confirm_falls_back_when_the_system_cannot_ask() {
        assert!(confirm_with(Some(&fake(Outcome::Unavailable)), true, "x").is_ok());
    }

    #[test]
    fn require_never_unlocks_without_a_real_approval() {
        assert!(require_with(Some(&fake(Outcome::Approved)), true, "x").is_ok());
        for o in [Outcome::Cancelled, Outcome::Failed("no".into())] {
            assert!(require_with(Some(&fake(o)), true, "x").is_err());
        }
        assert_eq!(reason(&require_with(Some(&fake(Outcome::Unavailable)), true, "x").unwrap_err()), "touch_id_unavailable");
        assert_eq!(reason(&require_with(None, true, "x").unwrap_err()), "touch_id_unavailable");
        assert_eq!(reason(&require_with(Some(&fake(Outcome::Approved)), false, "x").unwrap_err()), "touch_id_unavailable", "off means off");
    }
}
