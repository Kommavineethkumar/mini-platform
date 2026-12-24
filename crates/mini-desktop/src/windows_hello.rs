//! Windows: Windows Hello (`UserConsentVerifier`), the desktop's side of `mini_host::biometric`.
//!
//! Windows shows its own prompt and decides how the person answers it: face, fingerprint or the Hello PIN. Mini never sees
//! any of them, only whether it was them. The prompt belongs to the Mini window in front, so it opens over it; with none in
//! front (Mini hidden to the tray) Windows places it.
//!
//! The call is made on the host's blocking thread, never on the event loop, and waits for the answer there. A computer with no
//! Hello set up, or where the organisation turned it off, is `Outcome::Unavailable`: the host then keeps the existing flow.
//!
//! This file is checked by the compiler only (`cargo check --target x86_64-pc-windows-gnu`): it has not run.

use mini_host::biometric::{Gate, Outcome};
use std::time::{Duration, Instant};
use windows::core::{factory, HSTRING};
use windows::Security::Credentials::UI::{UserConsentVerificationResult as Answer, UserConsentVerifier, UserConsentVerifierAvailability};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

/// Long enough to look at the camera, find the finger or type the PIN; then the prompt is dismissed.
const WAIT: Duration = Duration::from_secs(120);
/// `AsyncStatus::Started`: the operation has not ended yet.
const STARTED: i32 = 0;

pub struct HelloGate;

/// What Windows answered. "Not set up" means the existing flow must carry on; anything that is not a yes is a refusal.
fn classify(answer: Answer) -> Outcome {
    match answer {
        Answer::Verified => Outcome::Approved,
        Answer::Canceled => Outcome::Cancelled,
        Answer::DeviceNotPresent | Answer::NotConfiguredForUser | Answer::DisabledByPolicy => Outcome::Unavailable,
        Answer::DeviceBusy => Outcome::Failed("it is busy with another program".into()),
        Answer::RetriesExhausted => Outcome::Failed("too many tries".into()),
        other => {
            tracing::warn!(code = other.0, "Windows Hello gave an unknown answer");
            Outcome::Failed("Windows gave no reason".into())
        }
    }
}

/// The window in front, when it is one of Mini's.
fn own_window() -> Option<HWND> {
    let mut pid = 0;
    // SAFETY: plain queries; a window that has gone meanwhile only gives no process.
    let window = unsafe {
        let window = GetForegroundWindow();
        GetWindowThreadProcessId(window, Some(&mut pid));
        window
    };
    (!window.is_invalid() && pid == std::process::id()).then_some(window)
}

fn ask(reason: &str) -> windows::core::Result<Outcome> {
    let message = HSTRING::from(format!("Mini is trying to {reason}."));
    let asked = match own_window() {
        // SAFETY: the window is this process's own, and the message outlives the call.
        Some(window) => unsafe { factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?.RequestVerificationForWindowAsync(window, &message) }?,
        None => UserConsentVerifier::RequestVerificationAsync(&message)?,
    };
    let until = Instant::now() + WAIT;
    while asked.Status()?.0 == STARTED {
        if Instant::now() >= until {
            let _ = asked.Cancel();
            return Ok(Outcome::Failed("it took too long".into()));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    asked.GetResults().map(classify)
}

impl Gate for HelloGate {
    fn available(&self) -> bool {
        UserConsentVerifier::CheckAvailabilityAsync().and_then(|q| q.join()).is_ok_and(|a| a == UserConsentVerifierAvailability::Available)
    }

    fn authenticate(&self, reason: &str) -> Outcome {
        // The prompt could not be shown or read. That is not "not set up": letting it pass would skip the question.
        ask(reason).unwrap_or_else(|e| {
            tracing::warn!(error = %e, "Windows Hello could not ask");
            Outcome::Failed("Windows could not show the prompt".into())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_verified_answer_is_a_yes() {
        assert_eq!(classify(Answer::Verified), Outcome::Approved);
        assert_eq!(classify(Answer::Canceled), Outcome::Cancelled);
        for a in [Answer::DeviceNotPresent, Answer::NotConfiguredForUser, Answer::DisabledByPolicy] {
            assert_eq!(classify(a), Outcome::Unavailable);
        }
        for a in [Answer::DeviceBusy, Answer::RetriesExhausted, Answer(99)] {
            assert!(matches!(classify(a), Outcome::Failed(_)));
        }
    }

    #[test]
    fn the_gate_says_whether_it_can_ask_without_a_prompt() {
        let _ = HelloGate.available();
    }
}
