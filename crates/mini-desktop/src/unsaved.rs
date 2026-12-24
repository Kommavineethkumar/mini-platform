//! Windows with changes in them that are not saved (the shell's `{"type":"window","op":"unsaved","value":bool}`,
//! docs/design/builder-saves.md). Closing such a window, or quitting, asks its shell first: the page is the only place the
//! changes are in. Every other window closes as it always did, and nothing here can hold a window whose page does not answer: the
//! next press of its close button closes it.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

/// A press this soon after the question is the second half of a double click, not an answer.
const DOUBLE: Duration = Duration::from_millis(700);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Close {
    /// Nothing to ask, or asked already.
    Now,
    /// Show the window and let its shell ask.
    Ask,
    /// The question has only just come up.
    Wait,
}

#[derive(Default)]
pub struct Unsaved {
    windows: HashSet<String>,
    asked: HashMap<String, Instant>,
}

impl Unsaved {
    /// What a window's shell said. `true` again is the person's Cancel: every window asks again the next time.
    pub fn set(&mut self, win: &str, on: bool) {
        if on {
            self.windows.insert(win.to_string());
            self.asked.clear();
        } else {
                self.only(|w| w != win);
        }
    }

    /// Forgets the windows that are not there any more.
    pub fn only(&mut self, open: impl Fn(&str) -> bool) {
        self.windows.retain(|w| open(w));
        self.asked.retain(|w, _| open(w));
    }

    pub fn close(&mut self, win: &str, now: Instant) -> Close {
        if !self.windows.contains(win) {
            return Close::Now;
        }
        match self.asked.get(win) {
            None => {
                self.asked.insert(win.to_string(), now);
                Close::Ask
            }
            Some(at) if now.duration_since(*at) < DOUBLE => Close::Wait,
            Some(_) => Close::Now,
        }
    }

    /// Quitting: one window at a time, each asked once. The window to ask now, or what [`Close::Now`] and [`Close::Wait`] say.
    pub fn quit(&mut self, now: Instant) -> (Close, Option<String>) {
        let mut wins: Vec<String> = self.windows.iter().cloned().collect();
        wins.sort();
        for win in wins {
            match self.close(&win, now) {
                Close::Now => {}
                other => return (other, Some(win)),
            }
        }
        (Close::Now, None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_asks_once_and_never_holds_a_second_press() {
        let mut u = Unsaved::default();
        let t = Instant::now();
        assert_eq!(u.close("win_2", t), Close::Now, "nothing unsaved: as it always was");
        u.set("win_2", true);
        assert_eq!(u.close("win_2", t), Close::Ask);
        assert_eq!(u.close("win_2", t + Duration::from_millis(200)), Close::Wait, "a double click is not an answer");
        assert_eq!(u.close("win_2", t + Duration::from_secs(2)), Close::Now, "a page that does not answer cannot hold its window");
        u.set("win_2", true);
        assert_eq!(u.close("win_2", t + Duration::from_secs(3)), Close::Ask, "after Cancel it asks again");
        u.set("win_2", false);
        assert_eq!(u.close("win_2", t + Duration::from_secs(4)), Close::Now, "saved meanwhile");
    }

    #[test]
    fn quitting_asks_each_window_in_turn_and_cancel_starts_over() {
        let mut u = Unsaved::default();
        let t = Instant::now();
        assert_eq!(u.quit(t), (Close::Now, None));
        u.set("main", true);
        u.set("win_2", true);
        assert_eq!(u.quit(t), (Close::Ask, Some("main".into())));
        let later = t + Duration::from_secs(1);
        assert_eq!(u.quit(later), (Close::Ask, Some("win_2".into())));
        u.set("win_2", true); // Cancel
        assert_eq!(u.quit(later), (Close::Ask, Some("main".into())));
        u.only(|w| w != "main");
        assert_eq!(u.quit(later), (Close::Ask, Some("win_2".into())));
        assert_eq!(u.quit(later + Duration::from_secs(1)), (Close::Now, None));
    }
}
