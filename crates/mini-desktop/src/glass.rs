//! Native Liquid Glass (macOS 26): real `NSGlassEffectView` panels and an optional wallpaper under the transparent shell
//! webview, so the glass refracts what is really behind the window. Layering, bottom to top: the window's vibrancy view
//! ([`crate::macos::install_vibrancy`]; hidden while glass is on, so the glass is not laid over an already blurred
//! desktop), the wallpaper (hidden: the desktop shows through), the glass host with one panel per `data-glass` element
//! of the shell, the shell webview (it draws only text, icons and controls there), the pages.
//!
//! The shell measures its glass elements and sends the full list as one `glass` `sync` message per animation frame
//! (see [`GlassIpc`]); [`GlassLayer::apply`] diffs it by id. The wire types and the coordinate math are plain and unit
//! tested on every platform; the AppKit layer is macOS only, and everywhere else the shell hears `supported: false`.

use crate::geometry::{appkit_frame, snap, Viewport};
use crate::ops::Bounds;
use serde::Deserialize;

/// Most panels one `sync` message may carry.
pub const MAX_PANELS: usize = 128;
/// Largest coordinate or size of a panel, in CSS pixels.
pub const MAX_COORD: f64 = 100_000.0;
/// Largest corner radius of a panel, in CSS pixels.
pub const MAX_RADIUS: f64 = 1_000.0;
/// Largest `rim`, `sheen` or `bloom` strength of a [`Reflection`].
pub const MAX_STRENGTH: f64 = 100.0;
/// Width of the rim, in logical pixels.
const RIM_WIDTH: f64 = 1.0;
/// Furthest the pointer pulls the sheen band, as a fraction of the panel's extent along the light.
const MAX_SHEEN_SHIFT: f64 = 0.08;

/// The light on the glass, `config`'s optional `reflection` object. `rim`, `sheen` and `bloom` are strengths in
/// `0..=100` (0: that effect is off and none of its layers exist); `angle` is where the light comes from, in degrees
/// clockwise from the top (`0..=360`; 90: from the right), shared by rim and sheen; `follow` lets `pointer` messages
/// pull the sheen toward the pointer. Every field defaults to 0 or `false`, so an absent object is no reflections.
#[derive(Debug, Clone, Copy, PartialEq, Default, Deserialize)]
#[serde(default)]
pub struct Reflection {
    pub rim: f64,
    pub sheen: f64,
    pub bloom: f64,
    pub angle: f64,
    pub follow: bool,
}

impl Reflection {
    /// Finite numbers in range.
    pub fn in_range(&self) -> bool {
        let strength = |v: f64| v.is_finite() && (0.0..=MAX_STRENGTH).contains(&v);
        strength(self.rim) && strength(self.sheen) && strength(self.bloom) && self.angle.is_finite() && (0.0..=360.0).contains(&self.angle)
    }
}

/// `regular` is the standard glass; `clear` is the more transparent variant for panels over rich content.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GlassStyle {
    Regular,
    Clear,
}

/// One glass panel: `{id, x, y, w, h, radius, style, tint?, depth?, group?}`. The rect is in the shell's CSS pixels
/// (top-left origin of the window's shell viewport), `id` is stable across frames, and `tint` is `[r, g, b, a]` in
/// `0..=1` (absent or `null`: untinted). `depth` is the drop shadow, `0..=MAX_DEPTH` (absent: 0, no shadow). Panels with
/// the same `group` id share one glass container, so neighbours blend into each other the way system glass does
/// (absent or `null`: on its own); the id is checked by the IPC parser like `id`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct GlassPanel {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub radius: f64,
    pub style: GlassStyle,
    #[serde(default)]
    pub tint: Option<[f64; 4]>,
    #[serde(default)]
    pub depth: u8,
    #[serde(default)]
    pub group: Option<String>,
}

impl GlassPanel {
    /// Finite numbers in range (the ids are checked by the IPC parser).
    pub fn in_range(&self) -> bool {
        let coord = |v: f64| v.is_finite() && v.abs() <= MAX_COORD;
        let size = |v: f64| v.is_finite() && (0.0..=MAX_COORD).contains(&v);
        coord(self.x)
            && coord(self.y)
            && size(self.w)
            && size(self.h)
            && self.radius.is_finite()
            && (0.0..=MAX_RADIUS).contains(&self.radius)
            && self.tint.is_none_or(|t| t.iter().all(|c| c.is_finite() && (0.0..=1.0).contains(c)))
            && self.depth <= MAX_DEPTH
    }
}

/// The deepest drop shadow a panel can ask for.
pub const MAX_DEPTH: u8 = 2;
/// How close (logical pixels) grouped panels come before their glass starts to blend.
pub const GROUP_SPACING: f64 = 20.0;

/// A panel's drop shadow, in logical pixels: blur radius, black opacity, and how far it falls below the panel.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shadow {
    pub blur: f64,
    pub opacity: f64,
    pub drop: f64,
}

impl Shadow {
    /// The shadow for `depth` (`None` at 0, and for anything past [`MAX_DEPTH`], which the parser refuses anyway).
    pub fn for_depth(depth: u8) -> Option<Shadow> {
        match depth {
            1 => Some(Shadow { blur: 8.0, opacity: 0.18, drop: 2.0 }),
            2 => Some(Shadow { blur: 22.0, opacity: 0.28, drop: 8.0 }),
            _ => None,
        }
    }

    /// How far the visible shadow reaches past the panel's edge on any side, rounded up to a whole pixel: the blur
    /// spreads about twice its radius, plus the drop. The shadow's view is the panel's frame grown by this much.
    pub fn reach(&self) -> f64 {
        (self.blur * 2.0 + self.drop).ceil()
    }
}

/// The shadow's view for a panel at `frame` (AppKit `(x, y, w, h)`): the frame grown by `reach` on every side.
pub fn shadow_frame(frame: (f64, f64, f64, f64), reach: f64) -> (f64, f64, f64, f64) {
    (frame.0 - reach, frame.1 - reach, frame.2 + 2.0 * reach, frame.3 + 2.0 * reach)
}

/// The corner radius of a `w × h` panel's outline as CoreGraphics draws it: `radius` clamped to half the shorter side
/// (a larger one is a CoreGraphics error). `None` for an empty panel, which has no outline to shadow or cut out.
pub fn outline_corner(w: f64, h: f64, radius: f64) -> Option<f64> {
    (w > 0.0 && h > 0.0).then(|| radius.clamp(0.0, w.min(h) / 2.0))
}

/// `frame` (AppKit `(x, y, w, h)` in a host `host_h` tall) in a y-up view of the same size: the shadows always live in
/// one, even when the host is flipped.
pub fn y_up(frame: (f64, f64, f64, f64), host_h: f64, flipped: bool) -> (f64, f64, f64, f64) {
    let (x, y, w, h) = frame;
    if flipped {
        (x, host_h - y - h, w, h)
    } else {
        frame
    }
}

/// The shell-only `glass` desktop message.
#[derive(Debug, Clone, PartialEq)]
pub enum GlassIpc {
    /// `{type:"glass", op:"sync", panels:[GlassPanel…]}`: every panel the window shows now; panels missing from the list
    /// are removed. Ignored while glass is off.
    Sync(Vec<GlassPanel>),
    /// `{type:"glass", op:"config", enabled, wallpaper?, reflection?}`: switch glass on or off, choose the wallpaper (an
    /// absolute image path; absent or `null`: none, the desktop shows through) and the light (absent or `null`: none).
    /// Answered with [`state_script`].
    Config { enabled: bool, wallpaper: Option<String>, reflection: Reflection },
    /// `{type:"glass", op:"pointer", x, y}`: where the pointer is, in the same shell CSS pixels as the panels. Pulls the
    /// sheen toward it while `reflection.follow` is on; ignored otherwise.
    Pointer { x: f64, y: f64 },
}

/// Where a panel goes in the glass host: shell CSS pixels → window logical pixels (shell zoom and top inset) → whole
/// device pixels at `scale` → an AppKit frame `(x, y, w, h)` in a host `host_h` tall, plus the corner radius in logical
/// pixels.
pub fn panel_frame(p: &GlassPanel, viewport: Viewport, scale: f64, host_h: f64, flipped: bool) -> ((f64, f64, f64, f64), f64) {
    let b = snap(viewport.to_window(Bounds { x: p.x, y: p.y, w: p.w, h: p.h }), scale);
    let zoom = if viewport.zoom.is_finite() && viewport.zoom > 0.0 { viewport.zoom } else { 1.0 };
    (appkit_frame(b, host_h, flipped), p.radius * zoom)
}

/// Where the light comes from at `angle` degrees (clockwise from the top), as a unit vector in CSS pixels (y down).
fn light(angle: f64) -> (f64, f64) {
    let a = angle.to_radians();
    (a.sin(), -a.cos())
}

/// The axis of a reflection gradient, from the edge facing the light to the far edge: a `CAGradientLayer`
/// `(startPoint, endPoint)` in the unit space of a non-flipped layer (origin bottom-left), reaching the corners on
/// diagonals.
pub fn light_axis(angle: f64) -> ((f64, f64), (f64, f64)) {
    let (dx, dy) = light(angle);
    let m = 2.0 * dx.abs().max(dy.abs());
    ((0.5 + dx / m, 0.5 - dy / m), (0.5 - dx / m, 0.5 + dy / m))
}

/// The rim's white stops `(location, alpha)` along [`light_axis`] at strength `rim`: brightest facing the light, faint
/// round the sides, and a weaker counter-highlight on the far edge.
pub fn rim_stops(rim: f64) -> [(f64, f64); 3] {
    let s = rim / MAX_STRENGTH;
    [(0.0, 0.85 * s), (0.55, 0.1 * s), (1.0, 0.35 * s)]
}

/// The sheen's white stops `(location, alpha)` along [`light_axis`] at strength `sheen`: a soft band near the lit edge,
/// moved by `shift` (see [`sheen_shift`]).
pub fn sheen_stops(sheen: f64, shift: f64) -> [(f64, f64); 3] {
    let peak = (0.3 + shift).clamp(0.0, 1.0);
    [((peak - 0.3).max(0.0), 0.0), (peak, 0.3 * sheen / MAX_STRENGTH), ((peak + 0.3).min(1.0), 0.0)]
}

/// How far the pointer at `(px, py)` pulls the sheen of `p` along [`light_axis`]: the pointer's offset from the panel's
/// centre projected on the axis over the panel's half extent there, clamped to ±1, times [`MAX_SHEEN_SHIFT`]. Positive
/// moves the band away from the light.
pub fn sheen_shift(p: &GlassPanel, angle: f64, px: f64, py: f64) -> f64 {
    let (dx, dy) = light(angle);
    let half = (dx.abs() * p.w + dy.abs() * p.h) / 2.0;
    if half <= 0.0 {
        return 0.0;
    }
    let t = -((px - (p.x + p.w / 2.0)) * dx + (py - (p.y + p.h / 2.0)) * dy) / half;
    t.clamp(-1.0, 1.0) * MAX_SHEEN_SHIFT
}

/// The rim's stroke inside a `w` × `h` panel with corner `radius` (logical pixels): the centre line of the stroke as a
/// rect `(x, y, w, h)` inset by half the rim width, and its corner radius, clamped as CoreGraphics requires. `None`
/// when the panel is too small for a rim.
pub fn rim_path(w: f64, h: f64, radius: f64) -> Option<((f64, f64, f64, f64), f64)> {
    let (iw, ih) = (w - RIM_WIDTH, h - RIM_WIDTH);
    if iw <= 0.0 || ih <= 0.0 {
        return None;
    }
    let inset = RIM_WIDTH / 2.0;
    Some(((inset, inset, iw, ih), (radius - inset).clamp(0.0, iw.min(ih) / 2.0)))
}

/// The wallpaper's `CIColorControls` `(saturation, brightness)` at strength `bloom`; `None` at 0 (no filter at all).
pub fn bloom_controls(bloom: f64) -> Option<(f64, f64)> {
    (bloom > 0.0).then(|| {
        let s = bloom / MAX_STRENGTH;
        (1.0 + 0.5 * s, 0.1 * s)
    })
}

/// The rim's colour with Increase Contrast on, `(gray, alpha)`: a solid mid-gray edge reads on light and dark alike.
pub const CONTRAST_RIM: (f64, f64) = (0.45, 1.0);
/// How much of the reflections and shadows stays while the window is not key (the glass itself is the system's).
pub const INACTIVE_ALPHA: f64 = 0.5;

/// The reflection as drawn: with Increase Contrast on, the sheen goes and the rim is always on, as a solid
/// [`CONTRAST_RIM`] edge whatever its strength.
pub fn drawn(r: Reflection, increase_contrast: bool) -> Reflection {
    if increase_contrast {
        Reflection { rim: MAX_STRENGTH, sheen: 0.0, ..r }
    } else {
        r
    }
}

/// The glass state, to the shell that sent `config`: `window.__MINI_SHELL__.glass({supported, enabled,
/// increaseContrast, lowPower})`. `enabled` is whether glass is on now (never while unsupported); `increaseContrast`
/// is the system setting, so the shell can strengthen its tints; `lowPower` is macOS Low Power Mode, under which the
/// window is solid and the shell paints to match. Sent again when Increase Contrast changes while glass is on, and to
/// every shell when a display option or Low Power Mode changes.
pub fn state_script(supported: bool, enabled: bool, increase_contrast: bool, low_power: bool) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.glass && window.__MINI_SHELL__.glass({{\"supported\":{supported},\"enabled\":{enabled},\"increaseContrast\":{increase_contrast},\"lowPower\":{low_power}}})")
}

/// Can this Mac show native glass? macOS 26 (`NSGlassEffectView` exists) with Reduce Transparency off.
#[cfg(target_os = "macos")]
pub fn supported() -> bool {
    objc2::runtime::AnyClass::get(c"NSGlassEffectView").is_some() && !objc2_app_kit::NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceTransparency()
}

#[cfg(not(target_os = "macos"))]
pub fn supported() -> bool {
    false
}

/// Is the system's Increase Contrast setting on?
#[cfg(target_os = "macos")]
pub fn increase_contrast() -> bool {
    objc2_app_kit::NSWorkspace::sharedWorkspace().accessibilityDisplayShouldIncreaseContrast()
}

#[cfg(not(target_os = "macos"))]
pub fn increase_contrast() -> bool {
    false
}

#[cfg(target_os = "macos")]
pub use mac::GlassLayer;

#[cfg(target_os = "macos")]
mod mac {
    use super::{bloom_controls, drawn, increase_contrast, light_axis, outline_corner, panel_frame, rim_path, rim_stops, shadow_frame, sheen_shift, sheen_stops, supported, y_up, GlassPanel, GlassStyle, Reflection, Shadow, CONTRAST_RIM, GROUP_SPACING, INACTIVE_ALPHA, RIM_WIDTH};
    use crate::geometry::Viewport;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{AnyThread, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSAutoresizingMaskOptions, NSColor, NSGlassEffectContainerView, NSGlassEffectView, NSGlassEffectViewStyle, NSImage, NSView, NSWindowOrderingMode};
    use objc2_core_foundation::{CFRetained, CGPoint, CGRect, CGSize};
    use objc2_core_graphics::{CGColor, CGPath};
    use objc2_core_image::CIFilter;
    use objc2_foundation::{ns_string, NSArray, NSNumber, NSObjectNSKeyValueCoding, NSPoint, NSRect, NSSize, NSString};
    use objc2_quartz_core::{kCAGravityResizeAspectFill, CAGradientLayer, CAShapeLayer, CATransaction};
    use objc2_web_kit::WKWebView;
    use std::collections::{HashMap, HashSet};

    /// One window's glass: the wallpaper, the glass host and the reflection overlays above it, all just under the shell
    /// webview (which takes every mouse event, so nothing here is hit). The window's vibrancy view stays hidden while it
    /// lives; dropping it removes the rest and shows the vibrancy again, which restores the plain vibrancy look.
    pub struct GlassLayer {
        mtm: MainThreadMarker,
        /// The window's vibrancy view ([`crate::macos::vibrancy_view`]), hidden while glass is on.
        vibrancy: Option<Retained<NSView>>,
        /// Whether the window had its system shadow, which is off while glass is on (see [`system_shadow`]).
        system_shadow: bool,
        wallpaper: Retained<NSView>,
        host: Retained<NSView>,
        /// The drop shadows: the host's bottom subview, so under every panel, masked by `cutout` to outside them all.
        shadows: Retained<NSView>,
        cutout: Retained<CAShapeLayer>,
        overlays: Retained<NSView>,
        panels: HashMap<String, Placed>,
        groups: HashMap<String, Group>,
        shines: HashMap<String, Shine>,
        reflection: Reflection,
        /// Increase Contrast, as last seen (see [`drawn`]).
        contrast: bool,
        /// The last pointer position, in shell CSS pixels.
        pointer: Option<(f64, f64)>,
        /// The last `apply`, replayed when the light changes.
        shown: (Vec<GlassPanel>, Viewport, f64),
        /// Whether `shown` matches what is currently installed on the native views (cleared on light/contrast changes).
        shown_valid: bool,
        /// The host view's `(width, height)` when `shown` was last applied.
        shown_host_size: (f64, f64),
    }

    /// A panel in the host: its glass, the `group` whose container holds it (`None`: the host itself), and its drop
    /// shadow while it has a depth.
    struct Placed {
        view: Retained<NSGlassEffectView>,
        group: Option<String>,
        shadow: Option<Retained<NSView>>,
    }

    /// The glass container for one `group` id: a full-size `NSGlassEffectContainerView` in the host, whose content view
    /// holds the group's panels, so their frames are the same host coordinates as every other panel's.
    struct Group {
        container: Retained<NSGlassEffectContainerView>,
        content: Retained<NSView>,
    }

    impl Group {
        fn new(mtm: MainThreadMarker, host: &NSView) -> Self {
            let fill = NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable;
            let container = NSGlassEffectContainerView::initWithFrame(NSGlassEffectContainerView::alloc(mtm), host.bounds());
            container.setAutoresizingMask(fill);
            container.setSpacing(GROUP_SPACING);
            let content = NSView::initWithFrame(NSView::alloc(mtm), host.bounds());
            content.setAutoresizingMask(fill);
            container.setContentView(Some(&content));
            host.addSubview(&container);
            Group { container, content }
        }
    }

    /// Fit a panel's drop shadow to the panel at `frame` (y-up, in the shadows view) with outline corner `corner`: the
    /// view is the frame grown by the shadow's reach, and its layer draws nothing but the shadow of the panel's outline.
    fn fit_shadow(view: &NSView, frame: (f64, f64, f64, f64), corner: f64, s: Shadow) {
        let reach = s.reach();
        let (x, y, w, h) = shadow_frame(frame, reach);
        view.setFrame(NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)));
        let Some(layer) = view.layer() else { return };
        // SAFETY: `corner` is clamped to half the shorter side, as CoreGraphics requires; no transform.
        let outline = unsafe { CGPath::with_rounded_rect(CGRect::new(CGPoint::new(reach, reach), CGSize::new(frame.2, frame.3)), corner, corner, std::ptr::null()) };
        layer.setShadowPath(Some(&outline));
        layer.setShadowColor(Some(&CGColor::new_generic_gray(0.0, 1.0)));
        layer.setShadowOpacity(s.opacity as f32);
        layer.setShadowRadius(s.blur);
        // The shadows view is y-up: a negative offset falls below the panel.
        layer.setShadowOffset(CGSize::new(0.0, -s.drop));
    }

    /// A panel's reflections: a layer-backed view over the panel, clipped to its rounded shape, holding the sheen (a
    /// gradient band) and the rim (a gradient masked by the stroked outline), each only while its strength is above 0.
    struct Shine {
        view: Retained<NSView>,
        rim: Option<(Retained<CAGradientLayer>, Retained<CAShapeLayer>)>,
        sheen: Option<Retained<CAGradientLayer>>,
    }

    impl Shine {
        fn new(mtm: MainThreadMarker, overlays: &NSView, frame: NSRect, flipped: bool) -> Self {
            let view = NSView::initWithFrame(NSView::alloc(mtm), frame);
            view.setWantsLayer(true);
            if let Some(layer) = view.layer() {
                layer.setMasksToBounds(true);
            }
            if !flipped {
                view.setAutoresizingMask(NSAutoresizingMaskOptions::ViewMinYMargin);
            }
            overlays.addSubview(&view);
            Shine { view, rim: None, sheen: None }
        }

        /// Fit the panel at `frame` with corner `radius` and light it with `r` (as [`drawn`](super::drawn)), the sheen
        /// moved by `shift`; `contrast` makes the rim a solid [`CONTRAST_RIM`] edge.
        fn update(&mut self, frame: NSRect, radius: f64, r: &Reflection, shift: f64, contrast: bool) {
            self.view.setFrame(frame);
            let Some(layer) = self.view.layer() else { return };
            layer.setCornerRadius(radius);
            let bounds = layer.bounds();
            let axis = light_axis(r.angle);
            if r.sheen > 0.0 {
                let sheen = self.sheen.get_or_insert_with(|| {
                    let sheen = CAGradientLayer::new();
                    layer.insertSublayer_atIndex(&sheen, 0);
                    sheen
                });
                sheen.setFrame(bounds);
                paint(sheen, 1.0, &sheen_stops(r.sheen, shift), axis);
            } else if let Some(sheen) = self.sheen.take() {
                sheen.removeFromSuperlayer();
            }
            if r.rim > 0.0 {
                let (fill, outline) = self.rim.get_or_insert_with(|| {
                    let fill = CAGradientLayer::new();
                    let outline = CAShapeLayer::new();
                    outline.setFillColor(None);
                    outline.setStrokeColor(Some(&CGColor::new_generic_gray(1.0, 1.0)));
                    outline.setLineWidth(RIM_WIDTH);
                    // SAFETY: the outline is a fresh layer in no other tree.
                    unsafe { fill.setMask(Some(&outline)) };
                    layer.addSublayer(&fill);
                    (fill, outline)
                });
                fill.setFrame(bounds);
                outline.setFrame(bounds);
                let path = rim_path(bounds.size.width, bounds.size.height, radius).map(|((x, y, w, h), c)| {
                    // SAFETY: `c` is clamped to half the shorter side, as CoreGraphics requires; no transform.
                    unsafe { CGPath::with_rounded_rect(CGRect::new(CGPoint::new(x, y), NSSize::new(w, h)), c, c, std::ptr::null()) }
                });
                outline.setPath(path.as_deref());
                if contrast {
                    paint(fill, CONTRAST_RIM.0, &[(0.0, CONTRAST_RIM.1), (1.0, CONTRAST_RIM.1)], axis);
                } else {
                    paint(fill, 1.0, &rim_stops(r.rim), axis);
                }
            } else if let Some((fill, _)) = self.rim.take() {
                fill.removeFromSuperlayer();
            }
        }
    }

    /// `gray` (1: white) `stops` `(location, alpha)` on `gradient` along `axis` (see [`light_axis`]).
    fn paint(gradient: &CAGradientLayer, gray: f64, stops: &[(f64, f64)], (start, end): ((f64, f64), (f64, f64))) {
        let colors: Vec<_> = stops.iter().map(|&(_, a)| CGColor::new_generic_gray(gray, a)).collect();
        let colors: Vec<&AnyObject> = colors.iter().map(|c| c.as_ref()).collect();
        let locations: Vec<_> = stops.iter().map(|&(l, _)| NSNumber::new_f64(l)).collect();
        // SAFETY: `colors` holds only `CGColor`s, as `CAGradientLayer` requires.
        unsafe { gradient.setColors(Some(&NSArray::from_slice(&colors))) };
        gradient.setLocations(Some(&NSArray::from_retained_slice(&locations)));
        gradient.setStartPoint(CGPoint::new(start.0, start.1));
        gradient.setEndPoint(CGPoint::new(end.0, end.1));
    }

    impl GlassLayer {
        /// Slide a hidden wallpaper and an empty glass host in under the shell webview `wk` (so above the vibrancy
        /// view, which sits below every other subview), and hide the vibrancy view. `None` when glass is not
        /// [`supported`] or `wk` is not in a window.
        pub fn install(wk: &WKWebView) -> Option<Self> {
            if !supported() {
                return None;
            }
            let mtm = MainThreadMarker::from(wk);
            let wk_view: &NSView = wk;
            // SAFETY: a plain view-hierarchy getter on the main thread.
            let parent = unsafe { wk_view.superview() }?;
            let fill = NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable;

            let wallpaper = NSView::initWithFrame(NSView::alloc(mtm), parent.bounds());
            wallpaper.setAutoresizingMask(fill);
            wallpaper.setWantsLayer(true);
            wallpaper.setHidden(true);
            // The bloom filter needs Core Image filters on layers, which AppKit leaves off by default.
            wallpaper.setLayerUsesCoreImageFilters(true);
            if let Some(layer) = wallpaper.layer() {
                // SAFETY: reading an immutable CoreAnimation constant.
                layer.setContentsGravity(unsafe { kCAGravityResizeAspectFill });
                layer.setMasksToBounds(true);
            }
            let host = NSView::initWithFrame(NSView::alloc(mtm), parent.bounds());
            host.setAutoresizingMask(fill);
            let shadows = NSView::initWithFrame(NSView::alloc(mtm), host.bounds());
            shadows.setAutoresizingMask(fill);
            shadows.setWantsLayer(true);
            shadows.setHidden(true);
            let cutout = CAShapeLayer::new();
            if let Some(layer) = shadows.layer() {
                // SAFETY: `cutout` is a fresh layer with no superlayer, as a mask must be, used only as this mask.
                unsafe { layer.setMask(Some(&cutout)) };
            }
            host.addSubview(&shadows);
            let overlays = NSView::initWithFrame(NSView::alloc(mtm), parent.bounds());
            overlays.setAutoresizingMask(fill);

            // Each lands just under the webview, so above the one before.
            parent.addSubview_positioned_relativeTo(&wallpaper, NSWindowOrderingMode::Below, Some(wk_view));
            parent.addSubview_positioned_relativeTo(&host, NSWindowOrderingMode::Below, Some(wk_view));
            parent.addSubview_positioned_relativeTo(&overlays, NSWindowOrderingMode::Below, Some(wk_view));
            let vibrancy = crate::macos::vibrancy_view(&parent);
            if let Some(view) = &vibrancy {
                show_vibrancy(view, false);
            }
            let system_shadow = system_shadow(&host, false);
            let (panels, groups, shines) = (HashMap::new(), HashMap::new(), HashMap::new());
            let layer = GlassLayer { mtm, vibrancy, system_shadow, wallpaper, host, shadows, cutout, overlays, panels, groups, shines, reflection: Reflection::default(), contrast: increase_contrast(), pointer: None, shown: Default::default(), shown_valid: false, shown_host_size: (0.0, 0.0) };
            layer.set_active(wk_view.window().is_some_and(|w| w.isKeyWindow()));
            Some(layer)
        }

        /// Show exactly `panels`: create unknown ids, move and restyle known ones, remove the rest, and the same for their
        /// reflections. One transaction with actions disabled, so nothing animates behind the page.
        pub fn apply(&mut self, panels: &[GlassPanel], viewport: Viewport, scale: f64) {
            let host_bounds = self.host.bounds().size;
            let host_size = (host_bounds.width, host_bounds.height);
            if self.shown_valid
                && self.shown_host_size == host_size
                && self.shown.1 == viewport
                && self.shown.2 == scale
                && self.shown.0 == panels
            {
                return;
            }
            let host_h = host_bounds.height;
            let flipped = self.host.isFlipped();
            let r = drawn(self.reflection, self.contrast);
            let lit = r.rim > 0.0 || r.sheen > 0.0;
            let pointer = self.pointer.filter(|_| r.follow);
            let mtm = self.mtm;
            // The shadows' mask: the window (with room to grow until the next sync) minus every panel's outline, so no
            // shadow ever shows through glass, not even a neighbour's. Only built while some panel has a shadow.
            let room = self.shadows.bounds();
            let (rw, rh) = (room.size.width, room.size.height);
            let shadowed = panels.iter().any(|p| Shadow::for_depth(p.depth).is_some());
            // SAFETY: a plain rect, no transform.
            let mut cut: Option<CFRetained<CGPath>> = shadowed.then(|| unsafe { CGPath::with_rect(CGRect::new(CGPoint::new(-rw, -rh), CGSize::new(3.0 * rw, 3.0 * rh)), std::ptr::null()) });
            CATransaction::begin();
            CATransaction::setDisableActions(true);
            for p in panels {
                let ((x, y, w, h), radius) = panel_frame(p, viewport, scale, host_h, flipped);
                let frame = NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
                let parent: &NSView = match &p.group {
                    Some(g) => &self.groups.entry(g.clone()).or_insert_with(|| Group::new(mtm, &self.host)).content,
                    None => &self.host,
                };
                let placed = self.panels.entry(p.id.clone()).or_insert_with(|| {
                    let view = NSGlassEffectView::initWithFrame(NSGlassEffectView::alloc(mtm), frame);
                    // Keep the distance to the window's top while the window resizes, until the next sync.
                    if !flipped {
                        view.setAutoresizingMask(NSAutoresizingMaskOptions::ViewMinYMargin);
                    }
                    parent.addSubview(&view);
                    Placed { view, group: p.group.clone(), shadow: None }
                });
                if placed.group != p.group {
                    placed.view.removeFromSuperview();
                    parent.addSubview(&placed.view);
                    placed.group = p.group.clone();
                }
                let up = y_up((x, y, w, h), host_h, flipped);
                let corner = outline_corner(w, h, radius);
                match (Shadow::for_depth(p.depth), corner) {
                    (Some(s), Some(corner)) => {
                        let view = placed.shadow.get_or_insert_with(|| {
                            let view = NSView::initWithFrame(NSView::alloc(mtm), NSRect::ZERO);
                            view.setWantsLayer(true);
                            view.setAutoresizingMask(NSAutoresizingMaskOptions::ViewMinYMargin);
                            self.shadows.addSubview(&view);
                            view
                        });
                        fit_shadow(view, up, corner, s);
                    }
                    _ => {
                        if let Some(view) = placed.shadow.take() {
                            view.removeFromSuperview();
                        }
                    }
                }
                if let (Some(whole), Some(corner)) = (&cut, corner) {
                    // SAFETY: `corner` is clamped to half the shorter side, as CoreGraphics requires; no transform.
                    let outline = unsafe { CGPath::with_rounded_rect(CGRect::new(CGPoint::new(up.0, up.1), CGSize::new(w, h)), corner, corner, std::ptr::null()) };
                    cut = CGPath::new_copy_by_subtracting_path(Some(whole), Some(&outline), false).or(cut);
                }
                let panel = &placed.view;
                panel.setFrame(frame);
                panel.setCornerRadius(radius);
                panel.setStyle(match p.style {
                    GlassStyle::Regular => NSGlassEffectViewStyle::Regular,
                    GlassStyle::Clear => NSGlassEffectViewStyle::Clear,
                });
                let tint = p.tint.filter(|t| t[3] > 0.0).map(|[r, g, b, a]| NSColor::colorWithSRGBRed_green_blue_alpha(r, g, b, a));
                panel.setTintColor(tint.as_deref());
                if lit {
                    let shift = pointer.map_or(0.0, |(px, py)| sheen_shift(p, r.angle, px, py));
                    let shine = self.shines.entry(p.id.clone()).or_insert_with(|| Shine::new(self.mtm, &self.overlays, frame, flipped));
                    shine.update(frame, radius, &r, shift, self.contrast);
                }
            }
            let keep: HashSet<&str> = panels.iter().map(|p| p.id.as_str()).collect();
            self.panels.retain(|id, placed| {
                let kept = keep.contains(id.as_str());
                if !kept {
                    placed.view.removeFromSuperview();
                    if let Some(shadow) = &placed.shadow {
                        shadow.removeFromSuperview();
                    }
                }
                kept
            });
            let used: HashSet<&str> = panels.iter().filter_map(|p| p.group.as_deref()).collect();
            self.groups.retain(|id, group| {
                let kept = used.contains(id.as_str());
                if !kept {
                    group.container.removeFromSuperview();
                }
                kept
            });
            self.cutout.setFrame(room);
            self.cutout.setPath(cut.as_deref());
            self.shadows.setHidden(cut.is_none());
            self.shines.retain(|id, shine| {
                let kept = lit && keep.contains(id.as_str());
                if !kept {
                    shine.view.removeFromSuperview();
                }
                kept
            });
            CATransaction::commit();
            self.shown = (panels.to_vec(), viewport, scale);
            self.shown_valid = true;
            self.shown_host_size = host_size;
        }

        /// Light the glass with `reflection`: bloom the wallpaper and replay the last panels, which creates or removes
        /// rim and sheen layers as their strengths cross 0.
        pub fn set_reflection(&mut self, reflection: Reflection) {
            self.reflection = reflection;
            if let Some(layer) = self.wallpaper.layer() {
                let filter = bloom_controls(reflection.bloom).and_then(|(saturation, brightness)| {
                    // SAFETY: `CIColorControls` is a built-in filter whose inputs are `NSNumber`s.
                    unsafe {
                        let filter = CIFilter::filterWithName(ns_string!("CIColorControls"))?;
                        filter.setDefaults();
                        filter.setValue_forKey(Some(&NSNumber::new_f64(saturation)), ns_string!("inputSaturation"));
                        filter.setValue_forKey(Some(&NSNumber::new_f64(brightness)), ns_string!("inputBrightness"));
                        Some(filter)
                    }
                });
                let filters = filter.map(|f| NSArray::from_slice(&[f.as_ref() as &AnyObject]));
                CATransaction::begin();
                CATransaction::setDisableActions(true);
                // SAFETY: `filters` holds only a `CIFilter`, and the wallpaper view uses Core Image filters.
                unsafe { layer.setFilters(filters.as_deref()) };
                CATransaction::commit();
            }
            self.shown_valid = false;
            let (panels, viewport, scale) = std::mem::take(&mut self.shown);
            self.apply(&panels, viewport, scale);
        }

        /// Follow the system's Increase Contrast setting (see [`drawn`]), replaying the last panels when it changed.
        /// `true` when it changed.
        pub fn set_contrast(&mut self, on: bool) -> bool {
            if self.contrast == on {
                return false;
            }
            self.contrast = on;
            self.shown_valid = false;
            let (panels, viewport, scale) = std::mem::take(&mut self.shown);
            self.apply(&panels, viewport, scale);
            true
        }

        /// The window became key (`true`) or stopped being key: dim the reflections and shadows to [`INACTIVE_ALPHA`]
        /// while it is not, as system windows dim. The glass itself is left to the system.
        pub fn set_active(&self, active: bool) {
            let alpha = if active { 1.0 } else { INACTIVE_ALPHA };
            CATransaction::begin();
            CATransaction::setDisableActions(true);
            self.overlays.setAlphaValue(alpha);
            self.shadows.setAlphaValue(alpha);
            CATransaction::commit();
        }

        /// The pointer is at `(x, y)` in shell CSS pixels: pull every sheen toward it while `follow` is on.
        pub fn point(&mut self, x: f64, y: f64) {
            self.pointer = Some((x, y));
            let r = drawn(self.reflection, self.contrast);
            if !r.follow || r.sheen <= 0.0 {
                return;
            }
            CATransaction::begin();
            CATransaction::setDisableActions(true);
            for p in &self.shown.0 {
                if let Some(sheen) = self.shines.get(&p.id).and_then(|s| s.sheen.as_ref()) {
                    paint(sheen, 1.0, &sheen_stops(r.sheen, sheen_shift(p, r.angle, x, y)), light_axis(r.angle));
                }
            }
            CATransaction::commit();
        }

        /// Show the image at `path` aspect-filled behind the glass; `None` or an unreadable image hides the wallpaper
        /// (the desktop shows through).
        pub fn set_wallpaper(&self, path: Option<&str>) {
            let Some(layer) = self.wallpaper.layer() else { return };
            match path.and_then(|p| NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(p))) {
                Some(image) => {
                    let contents: &AnyObject = &image;
                    // SAFETY: a layer's `contents` may be an `NSImage` on macOS.
                    unsafe { layer.setContents(Some(contents)) };
                    self.wallpaper.setHidden(false);
                }
                None => {
                    // SAFETY: `nil` contents is always valid.
                    unsafe { layer.setContents(None) };
                    self.wallpaper.setHidden(true);
                }
            }
        }
    }

    impl Drop for GlassLayer {
        fn drop(&mut self) {
            // While the host is still in the window; the vibrancy view coming back below has the shadow traced again.
            if self.system_shadow {
                system_shadow(&self.host, true);
            }
            self.overlays.removeFromSuperview();
            self.host.removeFromSuperview();
            self.wallpaper.removeFromSuperview();
            if let Some(view) = &self.vibrancy {
                show_vibrancy(view, true);
            }
        }
    }

    /// Show or hide the window's vibrancy view. The window is not opaque, so AppKit traces its shadow from what it draws:
    /// have it trace again now that the full-window view is there or gone.
    fn show_vibrancy(view: &NSView, shown: bool) {
        view.setHidden(!shown);
        if let Some(window) = view.window() {
            window.invalidateShadow();
        }
    }

    /// Turn the system shadow of `view`'s window on or off, and say whether it was on. AppKit traces that shadow from
    /// what a window that is not opaque draws. The full-window vibrancy view gives it a clean outline, but glass panels
    /// with soft drop shadows of their own give it a ragged one: a jagged dark line a few points outside every panel.
    /// So a window goes without it while it has glass, and its panels are lifted by their own ([`Shadow::for_depth`]).
    fn system_shadow(view: &NSView, on: bool) -> bool {
        let Some(window) = view.window() else { return false };
        let was = window.hasShadow();
        window.setHasShadow(on);
        crate::macos::match_backing_to_shadow(&window);
        window.invalidateShadow();
        was
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn panel(x: f64, y: f64, w: f64, h: f64) -> GlassPanel {
        GlassPanel { id: "sidebar".into(), x, y, w, h, radius: 16.0, style: GlassStyle::Regular, tint: None, depth: 0, group: None }
    }

    #[test]
    fn a_panel_is_flipped_to_appkit_bottom_left() {
        let (frame, radius) = panel_frame(&panel(10.0, 20.0, 100.0, 50.0), Viewport::default(), 2.0, 800.0, false);
        assert_eq!(frame, (10.0, 730.0, 100.0, 50.0));
        assert_eq!(radius, 16.0);
    }

    #[test]
    fn a_flipped_host_keeps_the_top_left_origin() {
        let (frame, _) = panel_frame(&panel(10.0, 20.0, 100.0, 50.0), Viewport::default(), 2.0, 800.0, true);
        assert_eq!(frame, (10.0, 20.0, 100.0, 50.0));
    }

    #[test]
    fn the_top_inset_and_zoom_apply_before_the_flip() {
        let vp = Viewport { zoom: 2.0, top_inset: 28.0 };
        let (frame, radius) = panel_frame(&panel(10.0, 20.0, 100.0, 50.0), vp, 1.0, 800.0, false);
        // Window rect: x 20, y 40 + 28 = 68, 200 × 100; flipped: 800 - 68 - 100 = 632.
        assert_eq!(frame, (20.0, 632.0, 200.0, 100.0));
        assert_eq!(radius, 32.0);
    }

    #[test]
    fn edges_snap_to_device_pixels() {
        let (frame, _) = panel_frame(&panel(10.2, 20.3, 99.9, 50.4), Viewport::default(), 2.0, 800.0, true);
        assert_eq!(frame, (10.0, 20.5, 100.0, 50.0));
    }

    #[test]
    fn panels_parse_from_the_wire_shape() {
        let p: GlassPanel = serde_json::from_str(r#"{"id":"card.1","x":1,"y":2,"w":3,"h":4,"radius":12,"style":"clear","tint":[1,0.5,0,0.2]}"#).unwrap();
        assert_eq!(p, GlassPanel { id: "card.1".into(), x: 1.0, y: 2.0, w: 3.0, h: 4.0, radius: 12.0, style: GlassStyle::Clear, tint: Some([1.0, 0.5, 0.0, 0.2]), depth: 0, group: None });
        let p: GlassPanel = serde_json::from_str(r#"{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","tint":null}"#).unwrap();
        assert_eq!(p.tint, None);
        let p: GlassPanel = serde_json::from_str(r#"{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","depth":2,"group":"toolbar"}"#).unwrap();
        assert_eq!((p.depth, p.group.as_deref()), (2, Some("toolbar")));
        let p: GlassPanel = serde_json::from_str(r#"{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","group":null}"#).unwrap();
        assert_eq!((p.depth, p.group), (0, None));
        assert!(serde_json::from_str::<GlassPanel>(r#"{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"frosted"}"#).is_err());
        for depth in ["-1", "1.5", "\"1\"", "256"] {
            let json = format!(r#"{{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","depth":{depth}}}"#);
            assert!(serde_json::from_str::<GlassPanel>(&json).is_err(), "{depth}");
        }
    }

    #[test]
    fn shadows_grow_with_depth() {
        assert_eq!(Shadow::for_depth(0), None);
        assert_eq!(Shadow::for_depth(MAX_DEPTH + 1), None);
        let (one, two) = (Shadow::for_depth(1).unwrap(), Shadow::for_depth(2).unwrap());
        assert!(two.blur > one.blur && two.opacity > one.opacity && two.drop > one.drop);
        assert!([one, two].iter().all(|s| s.opacity < 0.5 && s.drop >= 0.0));
        assert_eq!(one.reach(), 18.0);
        assert_eq!(two.reach(), 52.0);
        assert_eq!(shadow_frame((100.0, 50.0, 200.0, 80.0), 18.0), (82.0, 32.0, 236.0, 116.0));
        assert!(GlassPanel { depth: MAX_DEPTH, ..panel(0.0, 0.0, 10.0, 10.0) }.in_range());
        assert!(!GlassPanel { depth: MAX_DEPTH + 1, ..panel(0.0, 0.0, 10.0, 10.0) }.in_range());
    }

    #[test]
    fn outlines_fit_the_panel() {
        assert_eq!(outline_corner(100.0, 40.0, 12.0), Some(12.0));
        assert_eq!(outline_corner(100.0, 40.0, 999.0), Some(20.0));
        assert_eq!(outline_corner(100.0, 40.0, 0.0), Some(0.0));
        assert_eq!(outline_corner(0.0, 40.0, 12.0), None);
        assert_eq!(outline_corner(100.0, 0.0, 12.0), None);
    }

    #[test]
    fn shadows_live_y_up() {
        assert_eq!(y_up((10.0, 20.0, 30.0, 40.0), 600.0, false), (10.0, 20.0, 30.0, 40.0));
        assert_eq!(y_up((10.0, 20.0, 30.0, 40.0), 600.0, true), (10.0, 540.0, 30.0, 40.0));
    }

    #[test]
    fn out_of_range_panels_are_refused() {
        assert!(panel(0.0, 0.0, 10.0, 10.0).in_range());
        assert!(panel(-50.0, -50.0, 0.0, 0.0).in_range());
        assert!(!panel(0.0, 0.0, -1.0, 10.0).in_range());
        assert!(!panel(f64::NAN, 0.0, 10.0, 10.0).in_range());
        assert!(!panel(0.0, 0.0, MAX_COORD + 1.0, 10.0).in_range());
        assert!(!GlassPanel { radius: -1.0, ..panel(0.0, 0.0, 10.0, 10.0) }.in_range());
        assert!(!GlassPanel { tint: Some([1.0, 1.0, 1.0, 1.5]), ..panel(0.0, 0.0, 10.0, 10.0) }.in_range());
        assert!(!GlassPanel { tint: Some([f64::INFINITY, 0.0, 0.0, 0.5]), ..panel(0.0, 0.0, 10.0, 10.0) }.in_range());
    }

    fn close(a: (f64, f64), b: (f64, f64)) -> bool {
        (a.0 - b.0).abs() < 1e-9 && (a.1 - b.1).abs() < 1e-9
    }

    #[test]
    fn reflections_default_to_off_and_check_their_ranges() {
        assert_eq!(Reflection::default(), Reflection { rim: 0.0, sheen: 0.0, bloom: 0.0, angle: 0.0, follow: false });
        assert!(Reflection { rim: 100.0, sheen: 100.0, bloom: 100.0, angle: 360.0, follow: true }.in_range());
        assert!(!Reflection { rim: 100.5, ..Reflection::default() }.in_range());
        assert!(!Reflection { sheen: f64::NAN, ..Reflection::default() }.in_range());
        assert!(!Reflection { bloom: -1.0, ..Reflection::default() }.in_range());
        assert!(!Reflection { angle: -0.5, ..Reflection::default() }.in_range());
    }

    #[test]
    fn the_light_axis_runs_from_the_lit_edge() {
        // Layer unit space is y-up: (0.5, 1) is the middle of the top edge.
        let (s, e) = light_axis(0.0);
        assert!(close(s, (0.5, 1.0)) && close(e, (0.5, 0.0)));
        let (s, e) = light_axis(90.0);
        assert!(close(s, (1.0, 0.5)) && close(e, (0.0, 0.5)));
        let (s, e) = light_axis(180.0);
        assert!(close(s, (0.5, 0.0)) && close(e, (0.5, 1.0)));
        let (s, e) = light_axis(315.0);
        assert!(close(s, (0.0, 1.0)) && close(e, (1.0, 0.0)));
    }

    #[test]
    fn rim_and_sheen_scale_with_strength() {
        assert!(rim_stops(0.0).iter().all(|&(_, a)| a == 0.0));
        let rim = rim_stops(100.0);
        assert_eq!(rim.map(|(l, _)| l), [0.0, 0.55, 1.0]);
        assert!(rim[0].1 > rim[2].1 && rim[2].1 > rim[1].1);
        assert!(close(rim_stops(50.0)[0], (0.0, 0.425)));
        assert_eq!(sheen_stops(100.0, 0.0), [(0.0, 0.0), (0.3, 0.3), (0.6, 0.0)]);
        assert!(close(sheen_stops(50.0, 0.08)[1], (0.38, 0.15)));
        for shift in [-5.0, 5.0] {
            let locations = sheen_stops(100.0, shift).map(|(l, _)| l);
            assert!(locations.windows(2).all(|w| w[0] <= w[1]) && locations.iter().all(|l| (0.0..=1.0).contains(l)), "{shift}");
        }
    }

    #[test]
    fn the_pointer_pulls_the_sheen_a_little() {
        let p = panel(0.0, 0.0, 100.0, 100.0);
        // Light from the top: a pointer below the centre pulls the band down (away from the light), one above lifts it.
        assert_eq!(sheen_shift(&p, 0.0, 50.0, 50.0), 0.0);
        assert!((sheen_shift(&p, 0.0, 50.0, 100.0) - MAX_SHEEN_SHIFT).abs() < 1e-9);
        assert!((sheen_shift(&p, 0.0, 50.0, 75.0) - MAX_SHEEN_SHIFT / 2.0).abs() < 1e-9);
        assert!((sheen_shift(&p, 0.0, 50.0, -9000.0) + MAX_SHEEN_SHIFT).abs() < 1e-9);
        // Across the light the pointer does nothing.
        assert!(sheen_shift(&p, 0.0, 100.0, 50.0).abs() < 1e-9);
        assert_eq!(sheen_shift(&panel(10.0, 10.0, 0.0, 0.0), 0.0, 50.0, 50.0), 0.0);
    }

    #[test]
    fn the_rim_path_fits_inside_the_panel() {
        assert_eq!(rim_path(100.0, 50.0, 12.0), Some(((0.5, 0.5, 99.0, 49.0), 11.5)));
        assert_eq!(rim_path(100.0, 50.0, 500.0), Some(((0.5, 0.5, 99.0, 49.0), 24.5)));
        assert_eq!(rim_path(100.0, 50.0, 0.0), Some(((0.5, 0.5, 99.0, 49.0), 0.0)));
        assert_eq!(rim_path(1.0, 50.0, 4.0), None);
        assert_eq!(rim_path(0.0, 0.0, 4.0), None);
    }

    #[test]
    fn bloom_is_a_filter_only_above_zero() {
        assert_eq!(bloom_controls(0.0), None);
        assert_eq!(bloom_controls(100.0), Some((1.5, 0.1)));
        assert_eq!(bloom_controls(50.0), Some((1.25, 0.05)));
    }

    #[test]
    fn increase_contrast_trades_the_sheen_for_a_solid_rim() {
        let r = Reflection { rim: 10.0, sheen: 80.0, bloom: 30.0, angle: 45.0, follow: true };
        assert_eq!(drawn(r, false), r);
        assert_eq!(drawn(r, true), Reflection { rim: MAX_STRENGTH, sheen: 0.0, ..r });
        assert_eq!(drawn(Reflection::default(), true).rim, MAX_STRENGTH);
        assert_eq!(CONTRAST_RIM.1, 1.0);
        assert!((0.0..1.0).contains(&INACTIVE_ALPHA));
    }

    #[test]
    fn the_state_script_calls_the_shell() {
        assert_eq!(state_script(true, false, true, false), r#"window.__MINI_SHELL__ && window.__MINI_SHELL__.glass && window.__MINI_SHELL__.glass({"supported":true,"enabled":false,"increaseContrast":true,"lowPower":false})"#);
        assert!(state_script(false, false, false, true).ends_with(r#""lowPower":true})"#));
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn glass_is_unsupported_off_macos() {
        assert!(!supported());
    }
}
