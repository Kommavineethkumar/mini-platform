//! Native Liquid Glass (macOS 26): real `NSGlassEffectView` panels and an optional wallpaper under the transparent shell
//! webview, so the glass refracts what is really behind the window. Layering, bottom to top: the window's vibrancy view
//! ([`crate::macos::install_vibrancy`]), the wallpaper (hidden: the desktop shows through), the glass host with one
//! panel per `data-glass` element of the shell, the shell webview (it draws only text, icons and controls there), the
//! pages.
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

/// `regular` is the standard glass; `clear` is the more transparent variant for panels over rich content.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GlassStyle {
    Regular,
    Clear,
}

/// One glass panel: `{id, x, y, w, h, radius, style, tint?}`. The rect is in the shell's CSS pixels (top-left origin of
/// the window's shell viewport), `id` is stable across frames, and `tint` is `[r, g, b, a]` in `0..=1` (absent or
/// `null`: untinted).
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
}

impl GlassPanel {
    /// Finite numbers in range (the id is checked by the IPC parser).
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
    }
}

/// The shell-only `glass` desktop message.
#[derive(Debug, Clone, PartialEq)]
pub enum GlassIpc {
    /// `{type:"glass", op:"sync", panels:[GlassPanel…]}`: every panel the window shows now; panels missing from the list
    /// are removed. Ignored while glass is off.
    Sync(Vec<GlassPanel>),
    /// `{type:"glass", op:"config", enabled, wallpaper?}`: switch glass on or off and choose the wallpaper (an absolute
    /// image path; absent or `null`: none, the desktop shows through). Answered with [`state_script`].
    Config { enabled: bool, wallpaper: Option<String> },
}

/// Where a panel goes in the glass host: shell CSS pixels → window logical pixels (shell zoom and top inset) → whole
/// device pixels at `scale` → an AppKit frame `(x, y, w, h)` in a host `host_h` tall, plus the corner radius in logical
/// pixels.
pub fn panel_frame(p: &GlassPanel, viewport: Viewport, scale: f64, host_h: f64, flipped: bool) -> ((f64, f64, f64, f64), f64) {
    let b = snap(viewport.to_window(Bounds { x: p.x, y: p.y, w: p.w, h: p.h }), scale);
    let zoom = if viewport.zoom.is_finite() && viewport.zoom > 0.0 { viewport.zoom } else { 1.0 };
    (appkit_frame(b, host_h, flipped), p.radius * zoom)
}

/// The glass state, to the shell that sent `config`: `window.__MINI_SHELL__.glass({supported, enabled})`. `enabled` is
/// whether glass is on now (never while unsupported).
pub fn state_script(supported: bool, enabled: bool) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.glass && window.__MINI_SHELL__.glass({{\"supported\":{supported},\"enabled\":{enabled}}})")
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

#[cfg(target_os = "macos")]
pub use mac::GlassLayer;

#[cfg(target_os = "macos")]
mod mac {
    use super::{panel_frame, supported, GlassPanel, GlassStyle};
    use crate::geometry::Viewport;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{AnyThread, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSAutoresizingMaskOptions, NSColor, NSGlassEffectView, NSGlassEffectViewStyle, NSImage, NSView, NSWindowOrderingMode};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use objc2_quartz_core::{kCAGravityResizeAspectFill, CATransaction};
    use objc2_web_kit::WKWebView;
    use std::collections::{HashMap, HashSet};

    /// One window's glass: the wallpaper and the glass host, both just under the shell webview. Dropping it removes
    /// both, which restores the plain vibrancy look.
    pub struct GlassLayer {
        mtm: MainThreadMarker,
        wallpaper: Retained<NSView>,
        host: Retained<NSView>,
        panels: HashMap<String, Retained<NSGlassEffectView>>,
    }

    impl GlassLayer {
        /// Slide a hidden wallpaper and an empty glass host in under the shell webview `wk` (so above the vibrancy
        /// view, which sits below every other subview). `None` when glass is not [`supported`] or `wk` is not in a
        /// window.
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
            if let Some(layer) = wallpaper.layer() {
                // SAFETY: reading an immutable CoreAnimation constant.
                layer.setContentsGravity(unsafe { kCAGravityResizeAspectFill });
                layer.setMasksToBounds(true);
            }
            let host = NSView::initWithFrame(NSView::alloc(mtm), parent.bounds());
            host.setAutoresizingMask(fill);

            parent.addSubview_positioned_relativeTo(&wallpaper, NSWindowOrderingMode::Below, Some(wk_view));
            parent.addSubview_positioned_relativeTo(&host, NSWindowOrderingMode::Below, Some(wk_view));
            Some(GlassLayer { mtm, wallpaper, host, panels: HashMap::new() })
        }

        /// Show exactly `panels`: create unknown ids, move and restyle known ones, remove the rest. One transaction with
        /// actions disabled, so nothing animates behind the page.
        pub fn apply(&mut self, panels: &[GlassPanel], viewport: Viewport, scale: f64) {
            let host_h = self.host.bounds().size.height;
            let flipped = self.host.isFlipped();
            CATransaction::begin();
            CATransaction::setDisableActions(true);
            for p in panels {
                let ((x, y, w, h), radius) = panel_frame(p, viewport, scale, host_h, flipped);
                let frame = NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
                let panel = self.panels.entry(p.id.clone()).or_insert_with(|| {
                    let panel = NSGlassEffectView::initWithFrame(NSGlassEffectView::alloc(self.mtm), frame);
                    // Keep the distance to the window's top while the window resizes, until the next sync.
                    if !flipped {
                        panel.setAutoresizingMask(NSAutoresizingMaskOptions::ViewMinYMargin);
                    }
                    self.host.addSubview(&panel);
                    panel
                });
                panel.setFrame(frame);
                panel.setCornerRadius(radius);
                panel.setStyle(match p.style {
                    GlassStyle::Regular => NSGlassEffectViewStyle::Regular,
                    GlassStyle::Clear => NSGlassEffectViewStyle::Clear,
                });
                let tint = p.tint.filter(|t| t[3] > 0.0).map(|[r, g, b, a]| NSColor::colorWithSRGBRed_green_blue_alpha(r, g, b, a));
                panel.setTintColor(tint.as_deref());
            }
            let keep: HashSet<&str> = panels.iter().map(|p| p.id.as_str()).collect();
            self.panels.retain(|id, panel| {
                let kept = keep.contains(id.as_str());
                if !kept {
                    panel.removeFromSuperview();
                }
                kept
            });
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
            self.host.removeFromSuperview();
            self.wallpaper.removeFromSuperview();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn panel(x: f64, y: f64, w: f64, h: f64) -> GlassPanel {
        GlassPanel { id: "sidebar".into(), x, y, w, h, radius: 16.0, style: GlassStyle::Regular, tint: None }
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
        assert_eq!(p, GlassPanel { id: "card.1".into(), x: 1.0, y: 2.0, w: 3.0, h: 4.0, radius: 12.0, style: GlassStyle::Clear, tint: Some([1.0, 0.5, 0.0, 0.2]) });
        let p: GlassPanel = serde_json::from_str(r#"{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"regular","tint":null}"#).unwrap();
        assert_eq!(p.tint, None);
        assert!(serde_json::from_str::<GlassPanel>(r#"{"id":"a","x":0,"y":0,"w":1,"h":1,"radius":0,"style":"frosted"}"#).is_err());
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

    #[test]
    fn the_state_script_calls_the_shell() {
        assert_eq!(state_script(true, false), r#"window.__MINI_SHELL__ && window.__MINI_SHELL__.glass && window.__MINI_SHELL__.glass({"supported":true,"enabled":false})"#);
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn glass_is_unsupported_off_macos() {
        assert!(!supported());
    }
}
