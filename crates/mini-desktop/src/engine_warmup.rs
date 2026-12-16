//! The page engines and the app's lifecycle (07-engine-perf-phase.md, "Needed in crates/mini-desktop").
//!
//! - The engines learn when Mini comes to the foreground or leaves it ([`mini_host::engines::WebviewRouter::set_foreground`]):
//!   in the foreground a personal browser with no pages is kept running; in the background it is stopped after the idle time.
//! - A few seconds after launch, once the shell has had its turn, the default engine's personal browser is started in the
//!   background ([`mini_host::engines::WebviewRouter::prewarm_default`]) so the first page opens without a cold start.
//!   Never on the startup path, never for a window that is not on screen, never under memory pressure or in Low Power Mode.

use std::time::Duration;

use mini_host::engines::WebviewRouter;

use crate::memory_pressure::PressureLevel;

/// How long after the event loop starts the warm start is considered: the shell has loaded and painted by then.
pub const PREWARM_AFTER: Duration = Duration::from_secs(3);

/// Whether the warm start is worth its memory now. Pure (the inputs are sampled by the caller).
pub fn should_prewarm(main_visible: bool, pressure: PressureLevel, low_power: bool) -> bool {
    main_visible && pressure == PressureLevel::Normal && !low_power
}

/// Start the default engine's personal browser if the machine can spare it. Runs on the runtime; errors are logged.
pub async fn prewarm(engines: WebviewRouter) {
    let Ok((pressure, low_power)) = tokio::task::spawn_blocking(|| (crate::memory_pressure::sample(), low_power_mode())).await else { return };
    if !should_prewarm(true, pressure, low_power) {
        tracing::debug!(pressure = pressure.as_str(), low_power, "engine warm start skipped");
        return;
    }
    match engines.prewarm_default().await {
        Ok(true) => tracing::debug!("default engine warmed"),
        Ok(false) => {}
        Err(e) => tracing::debug!(error = %e.message, "engine warm start failed"),
    }
}

/// Whether Mini is the app in front, from its windows' focus events. Moving the keyboard between two Mini windows
/// arrives as a blur then a focus in the same batch of events; [`Foreground::settle`] runs once the batch is done
/// (`MainEventsCleared`), so such a move never reaches the engines as a trip to the background.
#[derive(Debug, Default)]
pub struct Foreground {
    focused: bool,
    reported: bool,
}

impl Foreground {
    /// A Mini window gained (`true`) or lost the keyboard.
    pub fn focus(&mut self, focused: bool) {
        self.focused = focused;
    }

    /// The change to tell the engines about, once per settled change (the engines start out in the background).
    pub fn settle(&mut self) -> Option<bool> {
        (self.focused != self.reported).then(|| {
            self.reported = self.focused;
            self.focused
        })
    }
}

/// Which windows the engines were last told are off stage. [`WindowStage::changes`] turns the current picture (every
/// window and whether it is on screen) into just what differs from what was reported, so a burst of Stage Manager or
/// occlusion notifications reaches the engines once per real change, and a closed window is reported back on screen.
#[derive(Debug, Default)]
pub struct WindowStage {
    off: std::collections::HashSet<String>,
}

impl WindowStage {
    /// `(window, on_screen)` for each window whose state differs from the last report.
    pub fn changes(&mut self, windows: impl IntoIterator<Item = (String, bool)>) -> Vec<(String, bool)> {
        let mut out = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for (id, on_screen) in windows {
            seen.insert(id.clone());
            let changed = if on_screen { self.off.remove(&id) } else { self.off.insert(id.clone()) };
            if changed {
                out.push((id, on_screen));
            }
        }
        let gone: Vec<String> = self.off.iter().filter(|id| !seen.contains(*id)).cloned().collect();
        for id in gone {
            self.off.remove(&id);
            out.push((id, true));
        }
        out
    }
}

/// macOS Low Power Mode (macOS 12+; `false` before, and on other platforms).
#[cfg(target_os = "macos")]
pub(crate) fn low_power_mode() -> bool {
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::{msg_send, sel};
    let Some(class) = AnyClass::get(c"NSProcessInfo") else { return false };
    // SAFETY: `processInfo` is a class method returning the shared (autoreleased, never nil) process info object, and
    // `isLowPowerModeEnabled` is a BOOL getter; both are thread-safe. The selector is checked first (macOS 12+).
    unsafe {
        let info: *mut AnyObject = msg_send![class, processInfo];
        let Some(info) = info.as_ref() else { return false };
        let responds: bool = msg_send![info, respondsToSelector: sel!(isLowPowerModeEnabled)];
        responds && msg_send![info, isLowPowerModeEnabled]
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn low_power_mode() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warm_start_only_when_it_can_be_spared() {
        assert!(should_prewarm(true, PressureLevel::Normal, false));
        assert!(!should_prewarm(false, PressureLevel::Normal, false), "a background launch has no window to open pages in");
        assert!(!should_prewarm(true, PressureLevel::Warning, false));
        assert!(!should_prewarm(true, PressureLevel::Critical, false));
        assert!(!should_prewarm(true, PressureLevel::Normal, true), "Low Power Mode");
    }

    #[test]
    fn window_stage_reports_only_real_changes_and_forgets_closed_windows() {
        let mut st = WindowStage::default();
        let w = |main: bool, pop: bool| vec![("main".to_owned(), main), ("pop".to_owned(), pop)];
        assert!(st.changes(w(true, true)).is_empty(), "everything starts on screen, like the engines");
        assert_eq!(st.changes(w(false, true)), vec![("main".to_owned(), false)]);
        assert!(st.changes(w(false, true)).is_empty(), "the same picture again says nothing");
        assert_eq!(st.changes(w(true, true)), vec![("main".to_owned(), true)]);
        assert_eq!(st.changes(w(true, false)), vec![("pop".to_owned(), false)]);
        assert_eq!(st.changes(vec![("main".to_owned(), true)]), vec![("pop".to_owned(), true)], "a closed window is back on screen");
    }

    #[test]
    fn foreground_reports_settled_changes_only() {
        let mut f = Foreground::default();
        assert_eq!(f.settle(), None, "starts in the background, like the engines");
        f.focus(true);
        assert_eq!(f.settle(), Some(true));
        assert_eq!(f.settle(), None);
        // Keyboard moves from one Mini window to another within one batch.
        f.focus(false);
        f.focus(true);
        assert_eq!(f.settle(), None);
        // Another app comes to the front.
        f.focus(false);
        assert_eq!(f.settle(), Some(false));
        assert_eq!(f.settle(), None);
    }

    #[test]
    fn low_power_probe_does_not_panic_off_the_main_thread() {
        let _ = std::thread::spawn(low_power_mode).join().unwrap();
    }
}
