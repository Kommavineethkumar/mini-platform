//! Cheaper frames while the person scrolls an off-screen page (CONTRACT § 3.6, the `scroll` field of `input`).
//!
//! The Browser marks a scroll gesture once at its start (`scroll: "start"` with the first wheel step) and once at its end
//! (`scroll: "end"`, about 150 ms after the last step). In between the page streams at a lower JPEG quality and at no more
//! than one pixel per CSS pixel: a moving picture shows no detail, and a 2x display's frames cost a quarter of the pixels
//! to encode, send and decode. At the end the stream goes back to the page's own quality and scale.
//!
//! A gesture whose end never comes (the Browser closed the pane or went away mid-scroll) ends on its own [`SCROLL_LEASE`]
//! after its last sign of life: its start or its last wheel step.

use super::stream_scale;
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

/// The JPEG quality a page streams at while it is scrolled (or its own, when that is lower).
pub(super) const SCROLL_QUALITY: u8 = 50;
/// The most pixels per CSS pixel a page streams at while it is scrolled.
pub(super) const SCROLL_MAX_SCALE: f64 = 1.0;
/// How long a scroll lasts past its last sign of life when its end never comes.
pub(super) const SCROLL_LEASE: Duration = Duration::from_secs(2);

/// The `scroll` field of an `input` call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ScrollPhase {
    Start,
    End,
}

impl ScrollPhase {
    /// The phase in `input`'s arguments: absent (or null) for none, else `"start"` or `"end"`.
    pub(crate) fn of_args(args: &Value) -> MiniResult<Option<Self>> {
        match args.get("scroll") {
            None | Some(Value::Null) => Ok(None),
            Some(v) => match v.as_str() {
                Some("start") => Ok(Some(Self::Start)),
                Some("end") => Ok(Some(Self::End)),
                _ => Err(MiniError::invalid("scroll must be \"start\" or \"end\".")),
            },
        }
    }
}

/// Whether a page is being scrolled, and until when if nothing more is heard of the gesture.
#[derive(Debug, Clone, Default)]
pub(super) struct Scroll {
    lease: Option<Instant>,
}

impl Scroll {
    pub(super) fn active(&self) -> bool {
        self.lease.is_some()
    }

    /// When the gesture ends unless renewed (`None`: not scrolling).
    pub(super) fn lease_end(&self) -> Option<Instant> {
        self.lease
    }

    /// One `input` call: its `scroll` phase, if any, and whether it carried wheel steps. A wheel step renews a gesture
    /// in progress but never starts one (a caller that sends no phases streams as before). Returns true when scrolling
    /// began or ended, that is when the stream must change.
    pub(super) fn note(&mut self, phase: Option<ScrollPhase>, wheel: bool, now: Instant) -> bool {
        let was = self.active();
        match phase {
            Some(ScrollPhase::Start) => self.lease = Some(now + SCROLL_LEASE),
            Some(ScrollPhase::End) => self.lease = None,
            None if wheel && was => self.lease = Some(now + SCROLL_LEASE),
            None => {}
        }
        was != self.active()
    }

    /// Ends a gesture whose lease ran out by `now`. Returns true when it did (the stream must change).
    pub(super) fn expire(&mut self, now: Instant) -> bool {
        if self.lease.is_some_and(|until| until <= now) {
            self.lease = None;
            return true;
        }
        false
    }

    /// The page is hidden: whatever gesture was going on is over.
    pub(super) fn reset(&mut self) {
        self.lease = None;
    }
}

/// What a screencast runs at: its pixel box and JPEG quality. A running stream that differs from what the page should
/// stream at is restarted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct StreamSpec {
    pub(super) width: u32,
    pub(super) height: u32,
    pub(super) quality: u8,
}

impl StreamSpec {
    /// The stream of a page of `width`×`height` CSS pixels shown at display `scale` with JPEG `quality`, while scrolled
    /// or not. The pixel box is the CSS box × the stream scale ([`stream_scale`], capped at [`SCROLL_MAX_SCALE`] while
    /// scrolled).
    pub(super) fn of(width: u32, height: u32, scale: f64, quality: u8, scrolling: bool) -> Self {
        let s = if scrolling { stream_scale(scale).min(SCROLL_MAX_SCALE) } else { stream_scale(scale) };
        Self {
            width: (width as f64 * s).round() as u32,
            height: (height as f64 * s).round() as u32,
            quality: if scrolling { quality.min(SCROLL_QUALITY) } else { quality },
        }
    }

    /// The parameters of `Page.startScreencast` for this stream.
    pub(super) fn screencast_params(&self) -> Value {
        json!({ "format": "jpeg", "quality": self.quality, "maxWidth": self.width.max(1), "maxHeight": self.height.max(1), "everyNthFrame": 1 })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phases_come_from_the_scroll_field() {
        assert_eq!(ScrollPhase::of_args(&json!({ "events": [] })).unwrap(), None);
        assert_eq!(ScrollPhase::of_args(&json!({ "scroll": null })).unwrap(), None);
        assert_eq!(ScrollPhase::of_args(&json!({ "scroll": "start" })).unwrap(), Some(ScrollPhase::Start));
        assert_eq!(ScrollPhase::of_args(&json!({ "scroll": "end" })).unwrap(), Some(ScrollPhase::End));
        assert!(ScrollPhase::of_args(&json!({ "scroll": "sideways" })).is_err());
        assert!(ScrollPhase::of_args(&json!({ "scroll": true })).is_err());
    }

    #[test]
    fn a_gesture_changes_the_stream_once_at_its_start_and_once_at_its_end() {
        let t0 = Instant::now();
        let mut s = Scroll::default();
        assert!(s.note(Some(ScrollPhase::Start), true, t0));
        assert!(s.active());
        // The wheel steps of the gesture change nothing.
        for i in 1..20 {
            assert!(!s.note(None, true, t0 + Duration::from_millis(i * 16)));
        }
        // A repeated start (a Browser that lost track) changes nothing either.
        assert!(!s.note(Some(ScrollPhase::Start), true, t0 + Duration::from_millis(400)));
        assert!(s.note(Some(ScrollPhase::End), false, t0 + Duration::from_millis(550)));
        assert!(!s.active());
        assert!(!s.note(Some(ScrollPhase::End), false, t0 + Duration::from_millis(600)));
    }

    #[test]
    fn wheel_steps_without_a_start_leave_the_stream_alone() {
        let mut s = Scroll::default();
        assert!(!s.note(None, true, Instant::now()));
        assert!(!s.active());
        assert_eq!(s.lease_end(), None);
    }

    #[test]
    fn a_gesture_whose_end_never_comes_runs_out() {
        let t0 = Instant::now();
        let mut s = Scroll::default();
        s.note(Some(ScrollPhase::Start), true, t0);
        assert_eq!(s.lease_end(), Some(t0 + SCROLL_LEASE));
        // Wheel steps renew the lease: a long scroll is not cut short.
        let later = t0 + Duration::from_millis(1500);
        s.note(None, true, later);
        assert_eq!(s.lease_end(), Some(later + SCROLL_LEASE));
        assert!(!s.expire(t0 + SCROLL_LEASE));
        assert!(s.active());
        assert!(s.expire(later + SCROLL_LEASE));
        assert!(!s.active());
        assert!(!s.expire(later + SCROLL_LEASE * 2));
    }

    #[test]
    fn hiding_ends_the_gesture() {
        let mut s = Scroll::default();
        s.note(Some(ScrollPhase::Start), true, Instant::now());
        s.reset();
        assert!(!s.active());
    }

    #[test]
    fn a_scrolled_page_streams_cheaper_frames() {
        // A 2x display at quality 82: a quarter of the pixels at a lower quality while scrolled.
        assert_eq!(StreamSpec::of(800, 600, 2.0, 82, false), StreamSpec { width: 1600, height: 1200, quality: 82 });
        assert_eq!(StreamSpec::of(800, 600, 2.0, 82, true), StreamSpec { width: 800, height: 600, quality: SCROLL_QUALITY });
        // A 1x display keeps its size; only the quality drops, so the stream still changes.
        assert_eq!(StreamSpec::of(800, 600, 1.0, 82, true), StreamSpec { width: 800, height: 600, quality: SCROLL_QUALITY });
        assert_ne!(StreamSpec::of(800, 600, 1.0, 82, true), StreamSpec::of(800, 600, 1.0, 82, false));
        // A page already streaming below the scroll quality keeps its own.
        assert_eq!(StreamSpec::of(800, 600, 1.0, 30, true).quality, 30);
        // The display scale is still capped as when not scrolled.
        assert_eq!(StreamSpec::of(100, 100, 3.0, 82, false), StreamSpec::of(100, 100, super::super::MAX_STREAM_SCALE, 82, false));
    }
}
