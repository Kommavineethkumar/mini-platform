//! Linux: no tooltip over what a press just opened.
//!
//! The shell's web view (with every app frame in it) hands GTK the `title` under the pointer a moment after the pointer
//! came there. When the person presses at once, that text arrives after the press has put away any tooltip, and GTK
//! shows it half a second later: over the first rows of the menu the press opened at that very place. A tooltip belongs
//! to a pointer that rests, so after a press there is none until the pointer moves again.

use gtk::prelude::*;
use std::cell::Cell;
use std::rc::Rc;
use std::time::{Duration, Instant};

/// The hand still moves a little with a press, before the page has drawn what it opened: such a move does not count.
const SETTLE: Duration = Duration::from_millis(300);

#[derive(Debug, Default)]
struct Hush(Cell<Option<Instant>>);

impl Hush {
    fn pressed(&self, now: Instant) {
        self.0.set(Some(now));
    }

    fn moved(&self, now: Instant) {
        if self.0.get().is_some_and(|at| now.duration_since(at) >= SETTLE) {
            self.0.set(None);
        }
    }

    fn on(&self) -> bool {
        self.0.get().is_some()
    }
}

/// Hold `view`'s tooltips back after a press.
pub fn install(view: &webkit2gtk::WebView) {
    let hush = Rc::new(Hush::default());
    let h = hush.clone();
    view.connect_button_press_event(move |_, _| {
        h.pressed(Instant::now());
        gtk::glib::Propagation::Proceed
    });
    let h = hush.clone();
    view.connect_motion_notify_event(move |_, _| {
        h.moved(Instant::now());
        gtk::glib::Propagation::Proceed
    });
    view.connect_query_tooltip(move |view, _, _, _, _| {
        if hush.on() {
            // WebKit answers after this handler, with the text it still has.
            view.stop_signal_emission_by_name("query-tooltip");
        }
        false
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_tooltip_after_a_press_until_the_pointer_moves_on() {
        let (hush, t0) = (Hush::default(), Instant::now());
        assert!(!hush.on(), "a pointer that rests gets its tooltip");
        hush.pressed(t0);
        assert!(hush.on());
        // The hand shakes as it presses.
        hush.moved(t0 + Duration::from_millis(40));
        assert!(hush.on());
        hush.moved(t0 + SETTLE);
        assert!(!hush.on());
        hush.moved(t0 + SETTLE * 2);
        assert!(!hush.on());
    }
}
