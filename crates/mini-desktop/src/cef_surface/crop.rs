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

#[cfg(test)]
mod tests {
    use super::*;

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
