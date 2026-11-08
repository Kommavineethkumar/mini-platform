//! Rate limit for the two hooks the desktop calls in a shell to close its pop-up menus: `__MINI_SHELL__.nativeClick()` (a
//! press in a native page) and `__MINI_SHELL__.windowBlur()` (a window lost the keyboard).
//!
//! Neither hook may start a loop: they only *evaluate* a script in the shell and never move keyboard focus, and each is
//! limited per window, so a burst of identical events (a window the OS keeps deactivating and reactivating, a drag over a
//! page) reaches the shell once.

use std::collections::HashMap;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Edge {
    /// A press in a native page.
    PagePress,
    /// A Mini window lost focus.
    WindowBlur,
}

/// The shortest time between two calls of the same hook in the same window.
pub const MIN_GAP: Duration = Duration::from_millis(120);

#[derive(Default)]
pub struct Debounce {
    last: HashMap<(String, Edge), Instant>,
}

impl Debounce {
    /// Whether the hook may run now (and remember that it did).
    pub fn allow(&mut self, win: &str, edge: Edge, now: Instant) -> bool {
        match self.last.get(&(win.to_string(), edge)) {
            Some(&t) if now.saturating_duration_since(t) < MIN_GAP => false,
            _ => {
                self.last.insert((win.to_string(), edge), now);
                true
            }
        }
    }

    /// A window closed: forget it.
    pub fn forget(&mut self, win: &str) {
        self.last.retain(|(w, _), _| w != win);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_reaches_the_shell_once_and_later_events_pass() {
        let mut d = Debounce::default();
        let t0 = Instant::now();
        assert!(d.allow("main", Edge::WindowBlur, t0));
        for ms in [1, 10, 50, 119] {
            assert!(!d.allow("main", Edge::WindowBlur, t0 + Duration::from_millis(ms)), "{ms} ms");
        }
        assert!(d.allow("main", Edge::WindowBlur, t0 + MIN_GAP));
    }

    #[test]
    fn windows_and_hooks_are_limited_separately() {
        let mut d = Debounce::default();
        let t = Instant::now();
        assert!(d.allow("main", Edge::PagePress, t));
        assert!(d.allow("main", Edge::WindowBlur, t), "another hook");
        assert!(d.allow("win_2", Edge::PagePress, t), "another window");
        assert!(!d.allow("main", Edge::PagePress, t));
        d.forget("main");
        assert!(d.allow("main", Edge::PagePress, t), "a window that was closed starts afresh");
    }

    #[test]
    fn an_endless_stream_of_events_is_bounded() {
        // 1000 events in one second, one every millisecond: at most 1000 / 120 + 1 reach the shell.
        let mut d = Debounce::default();
        let t0 = Instant::now();
        let n = (0..1000).filter(|ms| d.allow("main", Edge::WindowBlur, t0 + Duration::from_millis(*ms))).count();
        assert!(n <= 9, "{n}");
    }
}
