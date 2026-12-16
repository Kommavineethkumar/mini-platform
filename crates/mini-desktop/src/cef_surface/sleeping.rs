//! The last painted frame of tabs that went to sleep, so a tab waking up shows its old picture instead of a blank
//! surface until the recreated page paints its first real frame.
//!
//! Memory is bounded: at most [`SleepingFrames::CAP`] frames are kept, least recently put to sleep dropped first, and a
//! frame is released as soon as it is shown again, the tab is closed or the tab goes to another address.

use std::collections::VecDeque;

pub(super) struct SleepingFrames<T> {
    /// Oldest first.
    frames: VecDeque<(String, T)>,
}

impl<T> Default for SleepingFrames<T> {
    fn default() -> Self {
        Self { frames: VecDeque::new() }
    }
}

impl<T> SleepingFrames<T> {
    /// Each frame is a full-size GPU surface, so only a handful are kept.
    pub(super) const CAP: usize = 6;

    /// Keeps `frame` for tab `id`, replacing its older one and dropping the oldest beyond the cap.
    pub(super) fn keep(&mut self, id: &str, frame: T) {
        self.forget(id);
        self.frames.push_back((id.to_owned(), frame));
        while self.frames.len() > Self::CAP {
            self.frames.pop_front();
        }
    }

    /// The frame to show while tab `id` wakes. It is given out once; the first real frame replaces it.
    pub(super) fn take(&mut self, id: &str) -> Option<T> {
        let at = self.frames.iter().position(|(k, _)| k == id)?;
        self.frames.remove(at).map(|(_, f)| f)
    }

    /// Releases the frame of tab `id` (closed, or moved to another address).
    pub(super) fn forget(&mut self, id: &str) {
        self.frames.retain(|(k, _)| k != id);
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.frames.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::rc::Rc;

    /// A frame that counts how many are still alive, like a retained surface.
    struct Frame(Rc<Cell<usize>>);
    impl Frame {
        fn new(live: &Rc<Cell<usize>>) -> Self {
            live.set(live.get() + 1);
            Frame(live.clone())
        }
    }
    impl Drop for Frame {
        fn drop(&mut self) {
            self.0.set(self.0.get() - 1);
        }
    }

    #[test]
    fn a_woken_tab_gets_its_last_frame_once_and_the_first_paint_replaces_it() {
        let live = Rc::new(Cell::new(0));
        let mut sleeping = SleepingFrames::default();
        sleeping.keep("tab", Frame::new(&live));
        // The surface is created: it shows the kept frame; it is no longer kept anywhere else.
        let shown = sleeping.take("tab");
        assert!(shown.is_some(), "the woken tab keeps a frame");
        assert!(sleeping.take("tab").is_none(), "it is handed out once");
        assert_eq!(live.get(), 1);
        // The first real frame replaces what is shown and the old picture is released.
        let mut on_screen = shown;
        on_screen = Some(Frame::new(&live)).or(on_screen);
        assert_eq!(live.get(), 1, "only the first real frame is held");
        drop(on_screen);
        assert_eq!(live.get(), 0);
    }

    #[test]
    fn memory_is_bounded_and_the_oldest_sleeper_goes_first() {
        let live = Rc::new(Cell::new(0));
        let mut sleeping = SleepingFrames::default();
        for n in 0..SleepingFrames::<Frame>::CAP + 3 {
            sleeping.keep(&format!("t{n}"), Frame::new(&live));
        }
        assert_eq!(sleeping.len(), SleepingFrames::<Frame>::CAP);
        assert_eq!(live.get(), SleepingFrames::<Frame>::CAP, "dropped frames are released");
        assert!(sleeping.take("t0").is_none() && sleeping.take("t2").is_none());
        assert!(sleeping.take("t3").is_some());
    }

    #[test]
    fn sleeping_again_replaces_and_forgetting_or_closing_releases() {
        let live = Rc::new(Cell::new(0));
        let mut sleeping = SleepingFrames::default();
        sleeping.keep("a", Frame::new(&live));
        sleeping.keep("a", Frame::new(&live));
        assert_eq!((sleeping.len(), live.get()), (1, 1), "one frame per tab");
        sleeping.keep("b", Frame::new(&live));
        sleeping.forget("a");
        assert_eq!((sleeping.len(), live.get()), (1, 1), "navigating elsewhere clears the old picture");
        sleeping.forget("missing");
        sleeping.forget("b");
        assert_eq!(live.get(), 0);
    }
}
