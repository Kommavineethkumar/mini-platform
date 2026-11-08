//! Log hygiene (docs/design/data-protection.md DP10): no log line, panic message, activity summary or error
//! carries sealed content, keys, recovery keys or passphrases.
//!
//! * Types that hold secrets have a redacted `Debug` (`mini-seal`, the vault); errors carry reasons, never values.
//! * [`install_panic_hook`] replaces the default hook, which prints the panic *payload* (for example the text
//!   of an `expect` on a value, or an `unwrap` on an `Err` that wraps user data). The replacement logs the
//!   place (`file:line`), the thread and a fixed sentence, and keeps the payload out of every log.
//! * [`disable_core_dumps`] sets the core-file limit to zero (unix) so a crash does not write the keys to disk.
//! * `tests/data_protection_ext.rs` and `tools/e2e-demo.py` scan the logs they produce for a canary.

use std::sync::Once;

static HOOK: Once = Once::new();

/// Replace the panic hook with one that never prints the payload. Call once at start of a long-running process
/// (`mini serve`, the desktop app). Safe to call more than once.
pub fn install_panic_hook() {
    HOOK.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            let place = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_else(|| "unknown place".into());
            let thread = std::thread::current();
            tracing::error!(place = %place, thread = thread.name().unwrap_or("unnamed"), "Mini hit an internal error (details withheld so private data stays out of logs)");
            // The log layer may not be set up this early or late; make sure the fact is visible somewhere.
            eprintln!("mini: internal error at {place} (details withheld so private data stays out of logs)");
        }));
    });
}

/// No core file on a crash. A core would hold the unlocked keys and decrypted data.
pub fn disable_core_dumps() {
    #[cfg(unix)]
    {
        let lim = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        // SAFETY: plain syscall with a valid pointer to a local struct.
        let _ = unsafe { libc::setrlimit(libc::RLIMIT_CORE, &lim) };
    }
}

/// Both of the above. What the `mini` binary calls once at start.
pub fn harden_process() {
    install_panic_hook();
    disable_core_dumps();
}
