//! Coordinate math from a rectangle the shell measured (an app iframe's `getBoundingClientRect`, CSS
//! pixels of the shell's viewport) to the frame of a native child view. Pure, so it is unit tested.
//!
//! The pipeline: the shell reports the iframe rect (already multiplied by any zoom the shell applies to
//! itself) → the app adds its container offset and calls `host.webview/setBounds` → [`Viewport::to_window`]
//! (shell webview zoom and any top inset WebKit adds under a full-size title bar) → [`snap`] to device
//! pixels (backing scale) → on macOS [`appkit_frame`] flips y when the parent view is not flipped.

use crate::ops::Bounds;

/// How the shell's CSS pixels map to the window's logical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Viewport {
    /// Page zoom of the shell webview (1.0: CSS px = logical px).
    pub zoom: f64,
    /// Logical pixels between the window's top and the shell's CSS `y = 0` (WebKit's automatic content
    /// inset under a full-size content view title bar; 0 when it is switched off, which is the goal).
    pub top_inset: f64,
}

impl Default for Viewport {
    fn default() -> Self {
        Viewport { zoom: 1.0, top_inset: 0.0 }
    }
}

impl Viewport {
    /// Shell CSS rect → window logical rect (origin top-left).
    pub fn to_window(&self, b: Bounds) -> Bounds {
        let z = if self.zoom.is_finite() && self.zoom > 0.0 { self.zoom } else { 1.0 };
        Bounds { x: b.x * z, y: b.y * z + self.top_inset, w: b.w * z, h: b.h * z }
    }

    /// Window logical rect → shell CSS rect (for snapshots painted by the shell).
    pub fn to_css(&self, b: Bounds) -> Bounds {
        let z = if self.zoom.is_finite() && self.zoom > 0.0 { self.zoom } else { 1.0 };
        Bounds { x: b.x / z, y: (b.y - self.top_inset) / z, w: b.w / z, h: b.h / z }
    }

    /// Learn the inset from the shell's reported viewport (`innerWidth`, `innerHeight`) and the native
    /// content size (logical). Only when the widths agree (the sizes belong to the same moment and no
    /// zoom is involved) and the difference is title-bar-like; otherwise keep what we had.
    pub fn learn(&mut self, native_w: f64, native_h: f64, css_w: f64, css_h: f64) -> bool {
        if !(native_w.is_finite() && native_h.is_finite() && css_w.is_finite() && css_h.is_finite()) || css_w <= 0.0 || css_h <= 0.0 {
            return false;
        }
        let zoom = native_w / css_w;
        if (zoom - 1.0).abs() > 0.01 {
            return false; // mid-resize or a zoomed shell: not a reliable sample
        }
        let inset = (native_h - css_h).max(0.0);
        let inset = if inset < 0.5 { 0.0 } else { inset };
        if inset > 80.0 {
            return false;
        }
        let changed = (inset - self.top_inset).abs() >= 0.5;
        self.top_inset = inset;
        changed
    }
}

impl Viewport {
    /// Linux: the shell's web view starts at the overlay's own top, so there is never an inset, but WebKitGTK draws its
    /// pages larger by the desktop's text scale (GNOME's Large Text, a font DPI above 96): one CSS pixel is then more than
    /// one window pixel. Which of the two applies is read from the widths: `native_w` is the content's, `css_w` the
    /// shell's `innerWidth`. A sample from the middle of a resize still names the nearer one. `true` when it changed.
    pub fn learn_scale(&mut self, native_w: f64, css_w: f64, text_scale: f64) -> bool {
        if !(native_w.is_finite() && css_w.is_finite() && text_scale.is_finite()) || css_w <= 0.0 || native_w <= 0.0 || text_scale <= 0.0 {
            return false;
        }
        let off = |zoom: f64| (css_w * zoom - native_w).abs();
        let zoom = if off(text_scale) < off(1.0) { text_scale } else { 1.0 };
        let changed = (zoom - self.zoom).abs() > 1e-6 || self.top_inset != 0.0;
        *self = Viewport { zoom, top_inset: 0.0 };
        changed
    }
}

/// Smallest window edge (logical points) that counts as a real layout. Below it the window is minimized, off-stage
/// (Stage Manager) or mid-animation, and its size must not reach the shell or the pages.
pub const MIN_WINDOW_EDGE: f64 = 32.0;

/// Whether a window of this logical size is worth laying the shell out in.
pub fn is_usable_window_size(w: f64, h: f64) -> bool {
    w.is_finite() && h.is_finite() && w >= MIN_WINDOW_EDGE && h >= MIN_WINDOW_EDGE
}

/// Whether a window still has the size its views were laid out for: `(logical width, logical height, scale factor)`. The scale
/// counts although the logical size is the same: on Windows a view is placed in device pixels, and a window carried
/// from a 100 % display to a 150 % one keeps its logical size while its pixels grow by half.
pub fn same_layout(before: Option<(f64, f64, f64)>, now: (f64, f64, f64)) -> bool {
    before.is_some_and(|b| (b.0 - now.0).abs() < 0.01 && (b.1 - now.1).abs() < 0.01 && (b.2 - now.2).abs() < 0.001)
}

/// Snap a logical rect to whole device pixels at `scale` (backing scale factor): each edge is rounded,
/// so neighbouring rects never overlap or leave a hairline gap, and sizes are never negative.
pub fn snap(b: Bounds, scale: f64) -> Bounds {
    let s = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
    let r = |v: f64| (v * s).round() / s;
    let (x0, y0, x1, y1) = (r(b.x), r(b.y), r(b.x + b.w.max(0.0)), r(b.y + b.h.max(0.0)));
    Bounds { x: x0, y: y0, w: (x1 - x0).max(0.0), h: (y1 - y0).max(0.0) }
}

/// AppKit frame `(x, y, w, h)` inside a parent view of height `parent_h`. AppKit's origin is bottom-left
/// unless the parent `isFlipped`; our rects are top-left.
pub fn appkit_frame(b: Bounds, parent_h: f64, flipped: bool) -> (f64, f64, f64, f64) {
    if flipped {
        (b.x, b.y, b.w, b.h)
    } else {
        (b.x, parent_h - b.y - b.h, b.w, b.h)
    }
}

/// Which corners of a native page are round, and how round: the ones where the page meets a round corner of the shell's page
/// card. The others are square, where the page touches the top bar or the pane beside it.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct PageCorners {
    /// Logical pixels.
    pub radius: f64,
    /// Top left, top right, bottom right, bottom left.
    pub round: [bool; 4],
}

impl PageCorners {
    /// Both bottom corners: what a caller means that gives one radius (`setBounds`, shells from before `radii`).
    pub fn bottom(radius: f64) -> Self {
        Self::new([0.0, 0.0, radius, radius])
    }

    /// One radius for each corner (0: square). A layer has one radius, so the largest is used for every round corner.
    pub fn new(radii: [f64; 4]) -> Self {
        let clean = radii.map(|r| if r.is_finite() && r >= 0.01 { r } else { 0.0 });
        Self { radius: clean.into_iter().fold(0.0, f64::max), round: clean.map(|r| r > 0.0) }
    }

    /// The same corners with the radius in other pixels (the shell's zoom).
    pub fn scaled(self, by: f64) -> Self {
        let by = if by.is_finite() && by > 0.0 { by } else { 1.0 };
        Self { radius: self.radius * by, ..self }
    }

    pub fn square(self) -> bool {
        !self.round.contains(&true)
    }

    /// The `CACornerMask` of these corners. A layer's own `y` grows upwards, so `minY` is its bottom edge, unless it is drawn
    /// upside down (`-[CALayer contentsAreFlipped]`): then `minY` is the top.
    pub fn layer_mask(self, flipped: bool) -> usize {
        const MIN_X_MIN_Y: usize = 1;
        const MAX_X_MIN_Y: usize = 2;
        const MIN_X_MAX_Y: usize = 4;
        const MAX_X_MAX_Y: usize = 8;
        let bits = if flipped { [MIN_X_MIN_Y, MAX_X_MIN_Y, MAX_X_MAX_Y, MIN_X_MAX_Y] } else { [MIN_X_MAX_Y, MAX_X_MAX_Y, MAX_X_MIN_Y, MIN_X_MIN_Y] };
        self.round.iter().zip(bits).filter(|(on, _)| **on).map(|(_, bit)| bit).sum()
    }
}

/// Inverse of [`appkit_frame`]: an AppKit frame back to a top-left rect.
pub fn from_appkit_frame(frame: (f64, f64, f64, f64), parent_h: f64, flipped: bool) -> Bounds {
    let (x, y, w, h) = frame;
    if flipped {
        Bounds { x, y, w, h }
    } else {
        Bounds { x, y: parent_h - y - h, w, h }
    }
}

/// Do two rects agree within `tol` logical pixels on every edge?
pub fn close_to(a: Bounds, b: Bounds, tol: f64) -> bool {
    (a.x - b.x).abs() <= tol && (a.y - b.y).abs() <= tol && ((a.x + a.w) - (b.x + b.w)).abs() <= tol && ((a.y + a.h) - (b.y + b.h)).abs() <= tol
}

/// Predict a native page's new CSS bounds on Frame 0 of a window resize/maximize (`dw_css`, `dh_css`),
/// before the shell's JS `window.onresize` arrives. Scales single-pane and multi-pane split layouts
/// proportionally across `[stage_min_x, stage_min_x + stage_w]` so pages move in 1:1 lockstep with
/// `NSWindow` with zero 1–2 frame lag.
pub fn predict_resize_bounds(b: Bounds, stage_min_x: f64, stage_w: f64, dw_css: f64, dh_css: f64) -> Bounds {
    if !(b.w.is_finite() && b.h.is_finite() && dw_css.is_finite() && dh_css.is_finite()) {
        return b;
    }
    let (x, w) = if stage_w > 10.0 && (b.w - stage_w).abs() > 1.0 {
        // Multi-pane split layout: scale x offset and width proportionally with the stage width.
        let new_stage_w = (stage_w + dw_css).max(10.0);
        let scale_x = new_stage_w / stage_w;
        (stage_min_x + (b.x - stage_min_x) * scale_x, (b.w * scale_x).max(2.0))
    } else {
        // Single-pane (full stage width): left edge stays pinned to sidebar, width tracks window 1:1.
        (b.x, (b.w + dw_css).max(2.0))
    };
    Bounds { x, y: b.y, w, h: (b.h + dh_css).max(2.0) }
}

/// Where the traffic lights go (macOS): `(x, y)` origins in the title bar view for buttons of height
/// `button_h`, centred `centre_from_top` below the window's top, `x0` from the left and `spacing` apart,
/// inside a title bar container that is `container_h` tall (non-flipped coordinates).
pub fn traffic_light_origins(container_h: f64, button_h: f64, centre_from_top: f64, x0: f64, spacing: f64) -> [(f64, f64); 3] {
    let y = container_h - centre_from_top - button_h / 2.0;
    [(x0, y), (x0 + spacing, y), (x0 + 2.0 * spacing, y)]
}

#[cfg(any(target_os = "macos", test))]
/// Anchor the title bar to its parent's current top edge, even mid-resize when the
/// window's screen frame and the view hierarchy may describe different sizes.
pub(crate) fn traffic_bar_frame(parent: Bounds, flipped: bool, current_h: f64, centre: f64) -> Bounds {
    let h = current_h.max(2.0 * centre);
    Bounds { x: parent.x, y: parent.y + if flipped { 0.0 } else { parent.h - h }, w: parent.w, h }
}

#[cfg(any(target_os = "macos", test))]
/// The shell reserves three buttons at a fixed 20 pt pitch. Never infer spacing
/// from intermediate button positions while AppKit is laying out the title bar.
pub(crate) fn window_button_origins(bar_h: f64, flipped: bool, heights: [f64; 3], centre: f64, x0: f64) -> [(f64, f64); 3] {
    let inset = if flipped { bar_h - centre } else { centre };
    let centres = traffic_light_origins(bar_h, 0.0, inset, x0, 20.0);
    std::array::from_fn(|i| (centres[i].0, centres[i].1 - heights[i] / 2.0))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_page_is_round_only_where_the_card_is_whichever_way_up_its_layer_is() {
        let (bl, br, tl, tr) = (1, 2, 4, 8);
        // Both bottom corners and never the top ones, which stand under the straight line of the top bar.
        assert_eq!(PageCorners::bottom(13.0).layer_mask(false), bl | br);
        assert_eq!(PageCorners::bottom(13.0).layer_mask(true), 4 | 8, "minY is the top edge of a layer drawn upside down");
        // Beside another pane, one corner.
        assert_eq!(PageCorners::new([0.0, 0.0, 0.0, 13.0]).layer_mask(false), bl);
        assert_eq!(PageCorners::new([0.0, 0.0, 13.0, 0.0]).layer_mask(false), br);
        assert_eq!(PageCorners::new([13.0; 4]).layer_mask(false), bl | br | tl | tr);
        assert_eq!(PageCorners::new([13.0; 4]).layer_mask(true), 15);
        assert!(PageCorners::default().square() && PageCorners::bottom(0.0).square() && PageCorners::bottom(f64::NAN).square());
        assert!(!PageCorners::bottom(13.0).square());
        assert_eq!(PageCorners::bottom(13.0).scaled(2.0), PageCorners::bottom(26.0));
        assert_eq!(PageCorners::bottom(13.0).scaled(f64::NAN), PageCorners::bottom(13.0));
    }

    #[test]
    fn a_window_on_a_display_with_another_scale_is_laid_out_again() {
        let at_100 = (1280.0, 800.0, 1.0);
        assert!(same_layout(Some(at_100), at_100) && same_layout(Some(at_100), (1280.001, 800.0, 1.0)));
        assert!(!same_layout(Some(at_100), (1280.0, 800.0, 1.5)), "the same logical size, half as many pixels again");
        assert!(!same_layout(Some(at_100), (1281.0, 800.0, 1.0)) && !same_layout(None, at_100));
    }

    #[test]
    fn zero_and_sliver_window_sizes_are_not_layouts() {
        assert!(!is_usable_window_size(0.0, 0.0));
        assert!(!is_usable_window_size(1280.0, 0.0));
        assert!(!is_usable_window_size(12.0, 800.0));
        assert!(!is_usable_window_size(f64::NAN, 800.0));
        assert!(is_usable_window_size(480.0, 320.0));
    }

    use super::*;

    fn b(x: f64, y: f64, w: f64, h: f64) -> Bounds {
        Bounds { x, y, w, h }
    }

    #[test]
    fn css_to_window_with_zoom_and_inset() {
        let v = Viewport::default();
        assert_eq!(v.to_window(b(10.0, 20.0, 300.0, 200.0)), b(10.0, 20.0, 300.0, 200.0));
        let z = Viewport { zoom: 1.25, top_inset: 0.0 };
        assert_eq!(z.to_window(b(8.0, 48.0, 400.0, 320.0)), b(10.0, 60.0, 500.0, 400.0));
        let inset = Viewport { zoom: 1.0, top_inset: 28.0 };
        assert_eq!(inset.to_window(b(248.0, 48.0, 600.0, 400.0)), b(248.0, 76.0, 600.0, 400.0));
        // round trip
        let both = Viewport { zoom: 1.5, top_inset: 12.0 };
        let r = both.to_css(both.to_window(b(3.0, 5.0, 7.0, 11.0)));
        assert!(close_to(r, b(3.0, 5.0, 7.0, 11.0), 1e-9));
        // a nonsense zoom is treated as 1
        assert_eq!(Viewport { zoom: 0.0, top_inset: 0.0 }.to_window(b(1.0, 2.0, 3.0, 4.0)), b(1.0, 2.0, 3.0, 4.0));
    }

    #[test]
    fn learning_the_title_bar_inset() {
        let mut v = Viewport::default();
        // WebKit pushed the page under a 28 pt title bar: the shell sees a shorter viewport
        assert!(v.learn(1280.0, 800.0, 1280.0, 772.0));
        assert_eq!(v.top_inset, 28.0);
        // mid-resize samples (widths differ) are ignored
        assert!(!v.learn(1300.0, 800.0, 1280.0, 700.0));
        assert_eq!(v.top_inset, 28.0);
        // insets switched off: back to 0
        assert!(v.learn(1280.0, 800.0, 1280.0, 800.0));
        assert_eq!(v.top_inset, 0.0);
        // absurd differences are not insets
        assert!(!v.learn(1280.0, 800.0, 1280.0, 400.0));
        assert!(!v.learn(1280.0, 800.0, 0.0, 0.0));
    }

    #[test]
    fn a_larger_desktop_text_size_scales_the_page_places() {
        let mut v = Viewport { zoom: 1.0, top_inset: 37.0 };
        // no inset on Linux, whatever was there
        assert!(v.learn_scale(1440.0, 1440.0, 1.0));
        assert_eq!(v, Viewport::default());
        // Large Text: a 1440 px window is 1152 CSS px wide
        assert!(v.learn_scale(1440.0, 1152.0, 1.25));
        assert_eq!(v.to_window(b(100.0, 40.0, 800.0, 600.0)), b(125.0, 50.0, 1000.0, 750.0));
        // half way through a resize the nearer scale stays
        assert!(!v.learn_scale(1400.0, 1152.0, 1.25));
        // a WebKit that does not scale: the desktop asks for 1.25, the page is as wide as the window
        assert!(v.learn_scale(1440.0, 1440.0, 1.25));
        assert_eq!(v.zoom, 1.0);
        assert!(!v.learn_scale(1440.0, 0.0, 1.25));
        assert!(!v.learn_scale(f64::NAN, 1440.0, 1.25));
    }

    #[test]
    fn snapping_to_device_pixels() {
        // 1x: whole points; edges round independently so neighbours stay flush
        assert_eq!(snap(b(10.4, 20.6, 100.2, 50.0), 1.0), b(10.0, 21.0, 101.0, 50.0));
        let left = snap(b(0.0, 0.0, 100.3, 10.0), 1.0);
        let right = snap(b(100.3, 0.0, 50.0, 10.0), 1.0);
        assert_eq!(left.x + left.w, right.x);
        // Retina: half points survive
        assert_eq!(snap(b(10.5, 20.25, 99.5, 50.0), 2.0), b(10.5, 20.5, 99.5, 50.0));
        assert_eq!(snap(b(0.3, 0.0, 10.0, 10.0), 2.0), b(0.5, 0.0, 10.0, 10.0));
        // never negative
        assert_eq!(snap(b(5.0, 5.0, -3.0, -1.0), 2.0), b(5.0, 5.0, 0.0, 0.0));
    }

    #[test]
    fn macos_convention_bottom_left_origin() {
        // Window content view 800 pt tall (full-size content view: it includes the title bar).
        // A page under a 48 pt top band, 10 pt gutter: CSS rect (248, 84, 1022, 706).
        let css = b(248.0, 84.0, 1022.0, 706.0);
        let (x, y, w, h) = appkit_frame(css, 800.0, false);
        assert_eq!((x, y, w, h), (248.0, 10.0, 1022.0, 706.0));
        // flipped parents keep top-left coordinates
        assert_eq!(appkit_frame(css, 800.0, true), (248.0, 84.0, 1022.0, 706.0));
        // and back
        assert_eq!(from_appkit_frame((x, y, w, h), 800.0, false), css);
        // the whole pipeline on a Retina Mac with WebKit's 28 pt inset still on
        let v = Viewport { zoom: 1.0, top_inset: 28.0 };
        let frame = appkit_frame(snap(v.to_window(b(248.25, 48.0, 600.0, 400.0)), 2.0), 800.0, false);
        assert_eq!(frame, (248.5, 324.0, 600.0, 400.0));
    }

    #[test]
    fn traffic_lights_sit_on_the_first_row() {
        // container grown to 50 pt, 14 pt buttons centred 25 pt below the top, 20 pt apart from x = 20
        let o = traffic_light_origins(50.0, 14.0, 25.0, 20.0, 20.0);
        assert_eq!(o, [(20.0, 18.0), (40.0, 18.0), (60.0, 18.0)]);
        // centre line from the top = container_h - (y + h/2)
        assert_eq!(50.0 - (o[0].1 + 7.0), 25.0);
    }

    #[test]
    fn traffic_lights_stay_top_left_through_live_resize() {
        // Grow, reverse, then repeat the last size. AppKit may reset the bar to its
        // native height or leave a taller bar, independently of the window size.
        for (centre, left) in [(25.0, 20.0), (19.0, 14.0)] {
            for parent_flipped in [false, true] {
                for title_flipped in [false, true] {
                    for step in (0..=1024).chain((0..=1024).rev()) {
                        let delta = f64::from(step) * 0.5;
                        let parent = b(-2.5, 3.0, 640.0 + 2.0 * delta, 360.0 + delta);
                        for native_h in [22.0, centre * 2.0, 63.5] {
                            let bar = traffic_bar_frame(parent, parent_flipped, native_h, centre);
                            assert_eq!((bar.x, bar.w), (parent.x, parent.w));
                            assert_eq!(bar.h, native_h.max(centre * 2.0));
                            assert_eq!(traffic_bar_frame(parent, parent_flipped, bar.h, centre), bar);
                            let top = if parent_flipped { bar.y - parent.y } else { parent.y + parent.h - bar.y - bar.h };
                            assert_eq!(top, 0.0);
                            let heights = [14.0, 13.0, 15.0];
                            let origins = window_button_origins(bar.h, title_flipped, heights, centre, left);
                            for (i, (x, y)) in origins.into_iter().enumerate() {
                                let mid = y + heights[i] / 2.0;
                                let from_top = if title_flipped { mid } else { bar.h - mid };
                                assert_eq!(top + from_top, centre);
                                assert_eq!(x, left + i as f64 * 20.0);
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn closeness() {
        assert!(close_to(b(0.0, 0.0, 10.0, 10.0), b(0.6, -0.4, 10.0, 10.9), 1.0));
        assert!(!close_to(b(0.0, 0.0, 10.0, 10.0), b(0.0, 0.0, 12.0, 10.0), 1.0));
    }

    #[test]
    fn predicts_window_resize_and_maximize_bounds() {
        // Single-pane maximize: window grows +600w, +300h; left edge stays pinned at sidebar 252.
        let p = b(252.0, 48.0, 645.0, 649.0);
        assert_eq!(predict_resize_bounds(p, 252.0, 645.0, 600.0, 300.0), b(252.0, 48.0, 1245.0, 949.0));
        // Single-pane shrink: clamped safely above 2.0.
        assert_eq!(predict_resize_bounds(p, 252.0, 645.0, -700.0, -700.0), b(252.0, 48.0, 2.0, 2.0));
        // 2-pane 50/50 split [252..752] and [752..1252] (stage_w = 1000) growing by +200w, +100h:
        let left = b(252.0, 48.0, 500.0, 600.0);
        let right = b(752.0, 48.0, 500.0, 600.0);
        assert_eq!(predict_resize_bounds(left, 252.0, 1000.0, 200.0, 100.0), b(252.0, 48.0, 600.0, 700.0));
        assert_eq!(predict_resize_bounds(right, 252.0, 1000.0, 200.0, 100.0), b(852.0, 48.0, 600.0, 700.0));
    }
}
