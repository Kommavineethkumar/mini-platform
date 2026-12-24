//! The system's own check that it is you (Touch ID on a Mac, the account password on Linux) as an extra confirmation.
//!
//! The desktop installs a [`Gate`] at start (macOS: LocalAuthentication, `deviceOwnerAuthentication`; Linux: polkit);
//! `mini serve` and other platforms install none, and every function here then behaves as if the setting were off, so the existing
//! flow is never replaced by something that cannot run. The decision stays in the host, not in the shell: a page cannot
//! skip the prompt by calling the route without it.
//!
//! Two uses, both behind the one setting [`SETTING`] (off by default, changed only through `PUT
//! /api/v1/data-protection/touch-id`, which itself asks):
//! * **Unlock** after Lock now, when the key is already held by the OS keychain (an OS slot exists). Touch ID stands in
//!   for typing the passphrase or recovery key; the key is still read from the keychain.
//! * **Reveal** of a vault secret: an additional confirmation on top of the vault being unlocked, never instead of it.

use mini_contract::{ErrorCode, MiniError, MiniResult};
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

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
