use crate::geometry::PageCorners;

// CEF's content_rect is in capture pixels. CALayer.contentsRect is in unit
// coordinates of that same surface, independent of the current window or DPI.
pub(super) fn normalized(width: u32, height: u32, [x, y, w, h]: [i32; 4]) -> Option<[f64; 4]> {
    if x < 0
        || y < 0
        || w <= 0
        || h <= 0
        || x as u32 + w as u32 > width
        || y as u32 + h as u32 > height
    {
        return None;
    }
    let (sw, sh) = (width as f64, height as f64);
    Some([x as f64 / sw, y as f64 / sh, w as f64 / sw, h as f64 / sh])
}

/// Smallest edge (logical points) the engine is ever asked to render at. A pane squeezed below it is the window being
/// minimized, moved off-stage (Stage Manager) or animated, not a layout: the engine keeps its last real size, so the
/// page is not reflowed to a sliver and back (a flash, and a reload for pages that react to their size).
const MIN_ENGINE_EDGE: f64 = 8.0;

/// The size to give the engine for a pane of `w` x `h`, or `None` when the pane is too small to be a layout.
pub(super) fn engine_size(w: f64, h: f64) -> Option<(i32, i32)> {
    (w.is_finite() && h.is_finite() && w >= MIN_ENGINE_EDGE && h >= MIN_ENGINE_EDGE)
        .then(|| (w.round() as i32, h.round() as i32))
}

/// A backing scale the engine can render at, or `None` for a degenerate reading (zero, negative, NaN).
pub(super) fn usable_scale(scale: f64) -> Option<f64> {
    (scale.is_finite() && scale > 0.0).then(|| scale.clamp(1.0, 4.0))
}

/// Whether the engine must hear about a pane again: its size changed, or only the display scale did.
pub(super) fn resize_needed(sent: (i32, i32, f64), now: (i32, i32, f64)) -> bool {
    sent.0 != now.0 || sent.1 != now.1 || (sent.2 - now.2).abs() > 0.005
}

/// Host origin and trailing anchor in host coordinates. Negative positions
/// are possible when a pane is partially outside the window.
pub(super) fn horizontal_host(left: f64, width: f64) -> (f64, f64) {
    (left.min(0.0), left.max(0.0) + width)
}

/// Sample one source pixel per display pixel about the midpoint. CALayer
/// extends edge pixels outside the unit rect when the viewport grows. Only
/// full-width surfaces can use that extension without sampling side bars.
fn centered(source_width: f64, viewport_width: f64) -> [f64; 4] {
    let span = viewport_width / source_width;
    [(1.0 - span) * 0.5, 0.0, span, 1.0]
}

/// A narrowing Instant move uncovers part of the shell. Wait for both
/// its WebKit update and the matching commit, in either order. Each new
/// preparation replaces the ticket, even when it repeats the same width.
#[derive(Default)]
pub(super) struct Reveal {
    ticket: u64,
    waiting: Option<(f64, f64, f64, f64)>,
    commit: Option<PageCorners>,
}

impl Reveal {
    pub(super) fn cancel(&mut self) {
        self.waiting = None;
        self.commit = None;
    }

    pub(super) fn prepare(&mut self, bounds: (f64, f64, f64, f64)) -> u64 {
        self.ticket = self.ticket.wrapping_add(1);
        self.waiting = Some(bounds);
        self.commit = None;
        self.ticket
    }

    pub(super) fn defer(&mut self, bounds: (f64, f64, f64, f64), corners: PageCorners) -> bool {
        if self.waiting != Some(bounds) {
            self.cancel();
            return false;
        }
        self.commit = Some(corners);
        true
    }

    pub(super) fn painted(&mut self, ticket: u64) -> Option<((f64, f64, f64, f64), PageCorners)> {
        if ticket != self.ticket {
            return None;
        }
        self.waiting.take().zip(self.commit.take())
    }
}

/// Hold at most one complete target frame between an Instant request and
/// WebKit's paint. Replacing or cancelling a request drops its retained image.
pub(super) struct Preparation<T> {
    width: f64,
    started: std::time::Instant,
    frame: Option<T>,
    pub(super) ready: Option<Box<dyn FnOnce()>>,
}

impl<T> Preparation<T> {
    pub(super) fn new(width: f64, started: std::time::Instant) -> Self {
        Self {
            width,
            started,
            frame: None,
            ready: None,
        }
    }

    pub(super) fn matches(&self, width: f64) -> bool {
        self.width == width
    }

    pub(super) fn receive(&mut self, frame: T, width: f64, crop: [f64; 4]) {
        if crop == [0.0, 0.0, 1.0, 1.0] && (self.width - width).abs() < 1.0 {
            self.frame = Some(frame);
            if let Some(ready) = self.ready.take() {
                ready();
            }
        }
    }

    // A suspended shell can lose its commit. Never block a live page indefinitely.
    pub(super) fn expired(&self, now: std::time::Instant) -> bool {
        now.duration_since(self.started) >= std::time::Duration::from_millis(250)
    }

    pub(super) fn finish(self, width: f64) -> Option<T> {
        if self.width == width {
            self.frame
        } else {
            None
        }
    }
}

/// Logical capture size is independent of the number of intervening resizes.
#[derive(Default)]
pub(super) struct Presentation {
    source_width: Option<f64>,
    pub(super) sliding: bool,
    resized_at: Option<std::time::Instant>,
}

impl Presentation {
    pub(super) fn resize(&mut self, width: f64, now: std::time::Instant) -> Option<[f64; 4]> {
        self.resized_at = Some(now);
        self.source_width.map(|source| centered(source, width))
    }

    pub(super) fn frame(
        &mut self,
        crop: [f64; 4],
        source: f64,
        viewport: f64,
        now: std::time::Instant,
    ) -> Option<[f64; 4]> {
        // While moving, a newer complete capture may reduce the exposed
        // edge on each side by (old_error - new_error) / 2. Never accept a
        // capture that increases the error, even on rapid reversals.
        if self.sliding
            && self.source_width.is_some_and(|old| {
                crop != [0., 0., 1., 1.] || (source - viewport).abs() > (old - viewport).abs()
            })
        {
            return None;
        }
        // Once the requested width is on screen, elapsed time cannot make
        // an old width valid. Keep a bounded fallback only while converging
        // (for renderers with persistent alignment padding).
        if !self.sliding
            && (source - viewport).abs() >= 1.0
            && self.source_width.is_some_and(|old| {
                (old - viewport).abs() < 1.0
                    || self
                        .resized_at
                        .is_some_and(|t| now.duration_since(t).as_millis() < 100)
            })
        {
            return None;
        }
        if crop == [0.0, 0.0, 1.0, 1.0] {
            self.source_width = Some(source);
            return Some(centered(source, viewport));
        }
        // Chromium has already rescaled a letterboxed capture. Keep the last
        // complete image during resize, but allow persistent alignment padding
        // after the resize and always show a first frame.
        if self.source_width.is_some()
            && self
                .resized_at
                .is_some_and(|t| now.duration_since(t).as_millis() < 100)
        {
            return None;
        }
        self.source_width = None;
        Some(crop)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn scale_only_change_resizes_the_engine() {
        assert!(!super::resize_needed((800, 600, 2.0), (800, 600, 2.0)));
        assert!(super::resize_needed((800, 600, 2.0), (800, 600, 1.0)));
        assert!(super::resize_needed((800, 600, 2.0), (801, 600, 2.0)));
    }

    #[test]
    fn degenerate_scales_are_ignored() {
        assert_eq!(super::usable_scale(0.0), None);
        assert_eq!(super::usable_scale(f64::NAN), None);
        assert_eq!(super::usable_scale(-2.0), None);
        assert_eq!(super::usable_scale(2.0), Some(2.0));
        assert_eq!(super::usable_scale(9.0), Some(4.0));
    }

    use super::*;

    #[test]
    fn slivers_and_zero_panes_never_reach_the_engine() {
        assert_eq!(engine_size(0.0, 0.0), None);
        assert_eq!(engine_size(800.0, 3.0), None);
        assert_eq!(engine_size(f64::NAN, 600.0), None);
        assert_eq!(engine_size(800.4, 600.6), Some((800, 601)));
    }

    #[test]
    fn host_stays_fixed_and_page_and_pointer_share_the_same_origin() {
        for right in [550.0, 1097.0, 1437.0, 1797.0, 2013.0] {
            for step in (0..=640).chain((0..=640).rev()) {
                let x = step as f64 / 2.0;
                let width = right - x;
                let (origin, anchor) = horizontal_host(x, width);
                assert_eq!((origin, anchor), (0.0, right));
                let left = anchor - width;
                assert_eq!(left, x - origin);
                assert_eq!(right - origin - left, width);
            }
        }
        assert_eq!(horizontal_host(-20.0, 650.0), (-20.0, 650.0));
    }

    #[test]
    fn instant_requires_both_signals_and_discards_obsolete_reveals() {
        let mut gate = Reveal::default();
        let narrow = (320., 48., 1477., 900.);
        let wide = (3., 48., 1794., 900.);
        let first = gate.prepare(narrow);
        assert!(gate.defer(narrow, PageCorners::bottom(12.)));
        let second = gate.prepare(narrow);
        assert_eq!(gate.painted(first), None);
        assert!(gate.defer(narrow, PageCorners::bottom(10.)));
        assert_eq!(gate.painted(second), Some((narrow, PageCorners::bottom(10.))));
        assert_eq!(gate.painted(second), None);
        let early = gate.prepare(narrow);
        assert_eq!(gate.painted(early), None);
        assert!(!gate.defer(narrow, PageCorners::bottom(0.)));
        let reversed = gate.prepare(narrow);
        assert!(gate.defer(narrow, PageCorners::bottom(0.)));
        assert!(!gate.defer(wide, PageCorners::bottom(0.)));
        assert_eq!(gate.painted(reversed), None);
    }

    #[test]
    fn preflight_acknowledges_one_complete_target_only() {
        use std::rc::Rc;
        let calls = Rc::new(std::cell::Cell::new(0));
        let count = calls.clone();
        let mut pending = Preparation::new(1197., std::time::Instant::now());
        pending.ready = Some(Box::new(move || count.set(count.get() + 1)));
        let full = [0., 0., 1., 1.];
        pending.receive(1, 924., full);
        pending.receive(2, 1197., [0., 0.1, 1., 0.8]);
        assert_eq!(calls.get(), 0);
        pending.receive(3, 1197., full);
        pending.receive(4, 1197., full);
        assert_eq!(calls.get(), 1);
        assert!(pending.matches(1197.));
        assert_eq!(pending.finish(1197.), Some(4));
    }

    #[test]
    fn live_slide_reduces_error_even_when_captures_arrive_in_reverse() {
        let now = std::time::Instant::now();
        let full = [0., 0., 1., 1.];
        let mut page = Presentation {
            sliding: true,
            ..Default::default()
        };
        page.frame(full, 924., 924., now);
        for width in (924..=1197).chain((924..1197).rev()).map(f64::from) {
            page.resize(width, now);
            for offset in [40., -35., 2., -5., 1., 0., 30.] {
                let before = (page.source_width.unwrap() - width).abs();
                let result = page.frame(full, width + offset, width, now);
                assert_eq!(result.is_some(), offset.abs() <= before);
                assert!((page.source_width.unwrap() - width).abs() <= before);
            }
            assert_eq!(page.source_width, Some(width));
        }
    }

    #[test]
    fn settled_frame_cannot_regress_after_resize_timeout() {
        let mut page = Presentation::default();
        let now = std::time::Instant::now();
        let full = [0., 0., 1., 1.];
        for width in [1197., 924., 1197., 924.] {
            page.resize(width, now);
            assert_eq!(page.frame(full, width, width, now), Some(full));
            for ms in [0, 99, 100, 250, 5000] {
                let late = now + std::time::Duration::from_millis(ms);
                assert_eq!(page.frame(full, 1040., width, late), None);
                assert_eq!(page.source_width, Some(width));
            }
        }
    }

    #[test]
    fn a_late_intermediate_width_cannot_replace_the_held_page() {
        let now = std::time::Instant::now();
        let full = [0., 0., 1., 1.];
        let mut page = Presentation::default();
        assert_eq!(page.frame(full, 1794., 1794., now), Some(full));
        page.resize(1477., now);
        assert_eq!(page.frame(full, 1600., 1477., now), None);
        assert_eq!(page.resize(1794., now), Some(full));
    }

    #[test]
    fn instant_keeps_only_the_latest_matching_capture_and_releases_on_cancel() {
        use std::rc::Rc;
        let now = std::time::Instant::now();
        let full = [0.0, 0.0, 1.0, 1.0];
        let image = Rc::new(1);
        let mut pending = Preparation::new(900.0, now);
        pending.receive(image.clone(), 900.0, full);
        pending.receive(Rc::new(2), 1200.0, full);
        pending.receive(Rc::new(3), 900.0, [0.05, 0.0, 0.90, 1.0]);
        assert_eq!(Rc::strong_count(&image), 2);
        pending.receive(Rc::new(4), 900.0, full);
        assert_eq!(Rc::strong_count(&image), 1);
        assert_eq!(*pending.finish(900.0).unwrap(), 4);
        let mut reversal = Preparation::new(1200.0, now);
        reversal.receive(image.clone(), 1200.0, full);
        assert!(reversal.finish(900.0).is_none());
        assert_eq!(Rc::strong_count(&image), 1);
        let mut hidden = Preparation::new(900.0, now);
        hidden.receive(image.clone(), 900.0, full);
        assert!(!hidden.expired(now));
        assert!(hidden.expired(now + std::time::Duration::from_millis(250)));
        drop(hidden);
        assert_eq!(Rc::strong_count(&image), 1);
    }

    #[test]
    fn padded_frames_never_block_first_paint_or_a_continuing_stream() {
        let mut state = Presentation::default();
        let now = std::time::Instant::now();
        let full = [0.0, 0.0, 1.0, 1.0];
        let padded = [0.05, 0.0, 0.90, 1.0];
        assert_eq!(state.resize(900.0, now), None);
        assert_eq!(state.frame(padded, 900.0, 900.0, now), Some(padded));
        assert_eq!(state.frame(full, 900.0, 900.0, now), Some(full));
        assert_eq!(state.resize(1200.0, now), Some(centered(900.0, 1200.0)));
        assert_eq!(state.frame(padded, 1200.0, 1200.0, now), None);
        assert_eq!(state.resize(900.0, now), Some(full));
        assert_eq!(state.frame(full, 1200.0, 900.0, now), None);
        assert_eq!(
            state.frame(
                padded,
                900.0,
                900.0,
                now + std::time::Duration::from_millis(100)
            ),
            Some(padded)
        );
        assert_eq!(state.frame(full, 900.0, 900.0, now), Some(full));
    }

    #[test]
    fn rapid_width_changes_keep_the_center_and_pixel_pitch_fixed() {
        for scale in [1.0, 1.5, 2.0, 3.0] {
            for source in [1197.0, 1101.0, 924.0] {
                for w in (924..=1197).chain((924..=1197).rev()) {
                    let width = w as f64;
                    let [x, y, span, height] = centered(source, width);
                    assert_eq!((y, height), (0.0, 1.0));
                    assert!((x + span / 2.0 - 0.5).abs() < 1e-12);
                    assert!((span * source * scale - width * scale).abs() < 1e-9);
                    if width == source {
                        assert_eq!([x, span], [0.0, 1.0]);
                    }
                }
            }
        }
    }

    #[test]
    fn toggle_sequence_always_samples_only_page_pixels() {
        // Top/bottom bands at 5s in the recording, the reverse aspect change,
        // odd pixel rounding, and an immediate return to the full surface.
        for scale in [1, 2, 3] {
            for rect in [[0, 22, 1512, 792], [41, 0, 1429, 836], [0, 0, 1512, 836]] {
                let pixels = rect.map(|v| v * scale);
                let (w, h) = (1512 * scale, 836 * scale);
                let [x, y, dx, dy] = normalized(w as u32, h as u32, pixels).unwrap();
                for (origin, span, size, first, count) in [
                    (x, dx, w, pixels[0], pixels[2]),
                    (y, dy, h, pixels[1], pixels[3]),
                ] {
                    assert!((origin * size as f64 - first as f64).abs() < 1e-9);
                    assert!(((origin + span) * size as f64 - (first + count) as f64).abs() < 1e-9);
                }
            }
        }
    }

    #[test]
    fn invalid_captures_do_not_replace_the_displayed_frame() {
        for rect in [
            [0; 4],
            [-1, 0, 1, 1],
            [0, 0, 101, 100],
            [1, 1, 1, 100],
            [i32::MAX; 4],
        ] {
            assert_eq!(normalized(100, 100, rect), None);
        }
        assert_eq!(normalized(0, 0, [0, 0, 1, 1]), None);
    }
}
