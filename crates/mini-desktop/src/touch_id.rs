//! macOS: Touch ID through LocalAuthentication (`LAContext`), the desktop's side of `mini_host::biometric`.
//!
//! The prompt uses `LAPolicyDeviceOwnerAuthentication`: Touch ID, or the account password when Touch ID cannot be used right
//! now (lid closed, too many wrong fingers). Whether to offer the setting at all is judged with
//! `LAPolicyDeviceOwnerAuthenticationWithBiometrics`, so a Mac without Touch ID never shows it.
//!
//! `LAContext` is thread safe and shows its own system sheet, so the call is made on the host's blocking thread, never on the
//! event loop, and waits for the reply there. No window or AppKit object is touched. A missing class or a refused
//! `canEvaluatePolicy` is `Outcome::Unavailable`: the host then keeps the existing flow. Needs a real Mac to see the sheet;
//! see the manual checks in the report.

use block2::RcBlock;
use mini_host::biometric::{Gate, Outcome};
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2::msg_send;
use objc2_foundation::{NSError, NSString};
use std::sync::mpsc::RecvTimeoutError;
use std::time::Duration;

#[link(name = "LocalAuthentication", kind = "framework")]
unsafe extern "C" {}

/// `LAPolicyDeviceOwnerAuthenticationWithBiometrics`.
const POLICY_BIOMETRICS: isize = 1;
/// `LAPolicyDeviceOwnerAuthentication`: biometrics, then the account password.
const POLICY_OWNER: isize = 2;
/// Long enough to find the finger or type the password; then the sheet is dismissed.
const WAIT: Duration = Duration::from_secs(120);

// LAError codes (LAError.h).
const LA_AUTH_FAILED: isize = -1;
const LA_USER_CANCEL: isize = -2;
const LA_PASSCODE_NOT_SET: isize = -5;
const LA_BIOMETRY_NOT_AVAILABLE: isize = -6;
const LA_BIOMETRY_NOT_ENROLLED: isize = -7;
const LA_BIOMETRY_LOCKOUT: isize = -8;
const LA_APP_CANCEL: isize = -9;
const LA_SYSTEM_CANCEL: isize = -4;
const LA_NOT_INTERACTIVE: isize = -1004;

pub struct MacGate;

/// What a failed evaluation means. Cancels are the person (or the system, e.g. another app took focus) closing the sheet;
/// "not set up" means the existing flow must carry on; anything else is a refusal the person is told about.
fn classify(code: isize, description: &str) -> Outcome {
    match code {
        LA_USER_CANCEL | LA_SYSTEM_CANCEL | LA_APP_CANCEL => Outcome::Cancelled,
        LA_PASSCODE_NOT_SET | LA_BIOMETRY_NOT_AVAILABLE | LA_BIOMETRY_NOT_ENROLLED | LA_NOT_INTERACTIVE => Outcome::Unavailable,
        LA_AUTH_FAILED => Outcome::Failed("not recognized".into()),
        LA_BIOMETRY_LOCKOUT => Outcome::Failed("too many tries; use your password".into()),
        _ if description.is_empty() => {
            // The code means nothing to the person; keep it for the log and tell them in plain words.
            tracing::warn!(code, "Touch ID failed without a reason");
            Outcome::Failed("macOS gave no reason".into())
        }
        _ => Outcome::Failed(description.to_string()),
    }
}

fn new_context() -> Option<Retained<AnyObject>> {
    let class = AnyClass::get(c"LAContext")?;
    // SAFETY: `+new` on a real class returns an owned, initialised object or nil.
    unsafe { msg_send![class, new] }
}

fn can_evaluate(ctx: &AnyObject, policy: isize) -> bool {
    // SAFETY: `-canEvaluatePolicy:error:` takes an integer policy and an optional NSError**; nil is allowed.
    let ok: Bool = unsafe { msg_send![ctx, canEvaluatePolicy: policy, error: std::ptr::null_mut::<*mut NSError>()] };
    ok.as_bool()
}

impl Gate for MacGate {
    fn available(&self) -> bool {
        new_context().is_some_and(|ctx| can_evaluate(&ctx, POLICY_BIOMETRICS))
    }

    fn authenticate(&self, reason: &str) -> Outcome {
        let Some(ctx) = new_context() else { return Outcome::Unavailable };
        if !can_evaluate(&ctx, POLICY_OWNER) {
            return Outcome::Unavailable;
        }
        let (tx, rx) = std::sync::mpsc::channel();
        let block = RcBlock::new(move |ok: Bool, error: *mut NSError| {
            let outcome = if ok.as_bool() {
                Outcome::Approved
            } else {
                // SAFETY: LocalAuthentication passes nil or a valid NSError for the duration of the callback.
                match unsafe { error.as_ref() } {
                    Some(e) => classify(e.code(), &e.localizedDescription().to_string()),
                    None => Outcome::Failed("no reason given".into()),
                }
            };
            let _ = tx.send(outcome);
        });
        let reason = NSString::from_str(reason);
        // SAFETY: the reply block matches `void (^)(BOOL success, NSError *error)` and `ctx`, `reason` and `block` outlive the call;
        // the framework copies the block.
        let _: () = unsafe { msg_send![&*ctx, evaluatePolicy: POLICY_OWNER, localizedReason: &*reason, reply: &*block] };
        match rx.recv_timeout(WAIT) {
            Ok(o) => o,
            Err(e) => {
                // SAFETY: `-invalidate` dismisses a pending sheet and is safe to send from any thread.
                let _: () = unsafe { msg_send![&*ctx, invalidate] };
                match e {
                    RecvTimeoutError::Timeout => Outcome::Failed("it took too long".into()),
                    RecvTimeoutError::Disconnected => Outcome::Failed("no answer".into()),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancels_are_not_failures() {
        for c in [LA_USER_CANCEL, LA_SYSTEM_CANCEL, LA_APP_CANCEL] {
            assert_eq!(classify(c, ""), Outcome::Cancelled);
        }
    }

    #[test]
    fn an_unset_up_mac_falls_back_to_the_existing_flow() {
        for c in [LA_PASSCODE_NOT_SET, LA_BIOMETRY_NOT_AVAILABLE, LA_BIOMETRY_NOT_ENROLLED, LA_NOT_INTERACTIVE] {
            assert_eq!(classify(c, "x"), Outcome::Unavailable);
        }
    }

    #[test]
    fn refusals_say_why() {
        assert!(matches!(classify(LA_AUTH_FAILED, ""), Outcome::Failed(_)));
        assert!(matches!(classify(LA_BIOMETRY_LOCKOUT, ""), Outcome::Failed(m) if m.contains("password")));
        assert_eq!(classify(-999, "Something odd"), Outcome::Failed("Something odd".into()));
        assert_eq!(classify(-999, ""), Outcome::Failed("macOS gave no reason".into()));
    }

    #[test]
    fn the_gate_never_panics_and_answers_without_a_prompt() {
        // Only the availability probe: it must not show anything or panic on a Mac without Touch ID (CI runners).
        let _ = MacGate.available();
    }
}
