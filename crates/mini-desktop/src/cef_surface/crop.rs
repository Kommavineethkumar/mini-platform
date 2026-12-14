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

/// Sample one source pixel per display pixel about the midpoint. CALayer
/// extends edge pixels outside the unit rect when the viewport grows. Only
/// full-width surfaces can use that extension without sampling side bars.
fn centered(source_width: f64, viewport_width: f64) -> [f64; 4] {
    let span = viewport_width / source_width;
    [(1.0 - span) * 0.5, 0.0, span, 1.0]
}

/// Hold at most one complete target frame between an Instant request and
/// WebKit's paint. Replacing or cancelling a request drops its retained image.
pub(super) struct Preparation<T> {
    width: f64,
    started: std::time::Instant,
    frame: Option<T>,
}

impl<T> Preparation<T> {
    pub(super) fn new(width: f64, started: std::time::Instant) -> Self {
        Self {
            width,
            started,
            frame: None,
        }
    }

    pub(super) fn receive(&mut self, frame: T, width: f64, crop: [f64; 4]) {
        if crop == [0.0, 0.0, 1.0, 1.0] && (self.width - width).abs() < 1.0 {
            self.frame = Some(frame);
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
        // A late complete frame for the previous viewport must not replace
        // an already committed target frame after a rapid reversal.
        if self
            .source_width
            .is_some_and(|w| (w - viewport).abs() < 1.0)
            && (source - viewport).abs() >= 1.0
            && self
                .resized_at
                .is_some_and(|t| now.duration_since(t).as_millis() < 100)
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
    use super::*;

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
