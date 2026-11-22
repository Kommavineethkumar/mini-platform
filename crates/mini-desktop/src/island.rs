//! The notch island: a small always-on-top window at the MacBook notch (or, on a screen without one, a pill just under
//! the menu bar) that shows what Mini is doing from the glance model. This file is the part that can be tested without
//! a screen: where the window goes and whether it should be on screen at all. The window itself is macOS-only and lives
//! in `native.rs`; what it draws is the shell page `?island=1`.
//!
//! All rectangles are in logical points with a top-left origin, the same as tao's window positions.

use crate::glance::GlanceCounts;
use crate::magnet::Rect;

/// How far the compact island reaches past each side of the notch.
pub const EAR_REACH: f64 = 96.0;
/// The compact pill on a screen without a notch.
pub const PILL_W: f64 = 220.0;
pub const PILL_H: f64 = 28.0;
/// The expanded card: at least this wide, and this tall below whatever the notch covers.
pub const EXPANDED_W: f64 = 380.0;
pub const EXPANDED_H: f64 = 132.0;

/// What the island needs to know about the screen it sits on.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScreenInfo {
    pub frame: Rect,
    /// Height the notch takes from the top of the screen; 0 without one.
    pub safe_top: f64,
    /// The usable menu bar strips left and right of the notch; `None` without one.
    pub left_ear: Option<Rect>,
    pub right_ear: Option<Rect>,
    pub menu_bar_h: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct IslandGeometry {
    pub compact: Rect,
    pub expanded: Rect,
    pub has_notch: bool,
}

/// The gap between the two ears, when the screen really has a notch.
fn notch(screen: &ScreenInfo) -> Option<(f64, f64)> {
    let (l, r) = (screen.left_ear?, screen.right_ear?);
    let (start, end) = (l.x + l.w, r.x);
    (screen.safe_top > 0.0 && end > start).then_some((start, end - start))
}

/// Keep a rectangle of width `w` centred on `cx` inside the screen's left and right edges.
fn centred(cx: f64, w: f64, frame: &Rect) -> f64 {
    let w = w.min(frame.w);
    (cx - w / 2.0).clamp(frame.x, frame.x + frame.w - w)
}

/// Where the island goes. With a notch the compact island is the notch plus `EAR_REACH` each side, as tall as the
/// notch, and the expanded card hangs from the top of the screen with `EXPANDED_H` showing below the notch. Without
/// one, both hang from the bottom edge of the menu bar, centred.
pub fn geometry(screen: &ScreenInfo) -> IslandGeometry {
    let f = &screen.frame;
    match notch(screen) {
        Some((start, width)) => {
            let cx = start + width / 2.0;
            let cw = (width + 2.0 * EAR_REACH).min(f.w);
            let ew = EXPANDED_W.max(cw).min(f.w);
            IslandGeometry {
                compact: Rect { x: centred(cx, cw, f), y: f.y, w: cw, h: screen.safe_top },
                expanded: Rect { x: centred(cx, ew, f), y: f.y, w: ew, h: screen.safe_top + EXPANDED_H },
                has_notch: true,
            }
        }
        None => {
            let (cx, top) = (f.x + f.w / 2.0, f.y + screen.menu_bar_h);
            let (cw, ew) = (PILL_W.min(f.w), EXPANDED_W.min(f.w));
            IslandGeometry {
                compact: Rect { x: centred(cx, cw, f), y: top, w: cw, h: PILL_H },
                expanded: Rect { x: centred(cx, ew, f), y: top, w: ew, h: EXPANDED_H },
                has_notch: false,
            }
        }
    }
}

/// Should the island be on screen? Only when the person switched it on, there is something to show, nothing is full
/// screen (a film or a slide deck owns the whole display) and Mini is not presenting.
pub fn should_show(setting_on: bool, counts: &GlanceCounts, fullscreen: bool, presenting: bool) -> bool {
    setting_on && !fullscreen && !presenting && (counts.requests > 0 || counts.activities > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    fn notched() -> ScreenInfo {
        ScreenInfo { frame: r(0.0, 0.0, 1512.0, 982.0), safe_top: 32.0, left_ear: Some(r(0.0, 0.0, 600.0, 32.0)), right_ear: Some(r(912.0, 0.0, 600.0, 32.0)), menu_bar_h: 32.0 }
    }

    fn plain() -> ScreenInfo {
        ScreenInfo { frame: r(0.0, 0.0, 1440.0, 900.0), safe_top: 0.0, left_ear: None, right_ear: None, menu_bar_h: 24.0 }
    }

    fn some() -> GlanceCounts {
        GlanceCounts { requests: 0, urgent: 0, activities: 1 }
    }

    #[test]
    fn geometry_with_a_notch() {
        let g = geometry(&notched());
        assert!(g.has_notch);
        assert_eq!(g.compact, r(504.0, 0.0, 504.0, 32.0), "a 312-wide notch plus 96 each side, centred");
        assert_eq!(g.expanded, r(504.0, 0.0, 504.0, 164.0), "never narrower than the compact island; 132 below the notch");
    }

    #[test]
    fn geometry_without_a_notch() {
        let g = geometry(&plain());
        assert!(!g.has_notch);
        assert_eq!(g.compact, r(610.0, 24.0, 220.0, 28.0));
        assert_eq!(g.expanded, r(530.0, 24.0, 380.0, 132.0));
    }

    #[test]
    fn a_second_screen_keeps_its_own_origin() {
        let g = geometry(&ScreenInfo { frame: r(1512.0, -200.0, 1920.0, 1080.0), ..plain() });
        assert_eq!(g.compact, r(1512.0 + 850.0, -176.0, 220.0, 28.0));
    }

    #[test]
    fn ears_without_a_safe_area_are_not_a_notch() {
        let g = geometry(&ScreenInfo { safe_top: 0.0, menu_bar_h: 24.0, ..notched() });
        assert!(!g.has_notch);
        let touching = ScreenInfo { left_ear: Some(r(0.0, 0.0, 756.0, 32.0)), right_ear: Some(r(756.0, 0.0, 756.0, 32.0)), ..notched() };
        assert!(!geometry(&touching).has_notch);
    }

    #[test]
    fn expanded_stays_on_screen() {
        // A notch far off centre, and a screen narrower than the card.
        let off = ScreenInfo { left_ear: Some(r(0.0, 0.0, 20.0, 32.0)), right_ear: Some(r(120.0, 0.0, 1392.0, 32.0)), ..notched() };
        let g = geometry(&off);
        assert_eq!(g.expanded.x, 0.0);
        assert_eq!(g.compact.x, 0.0);
        let narrow = geometry(&ScreenInfo { frame: r(0.0, 0.0, 300.0, 600.0), ..plain() });
        assert_eq!((narrow.expanded.x, narrow.expanded.w), (0.0, 300.0));
        assert_eq!((narrow.compact.x, narrow.compact.w), (40.0, 220.0));
        for g in [geometry(&notched()), geometry(&plain()), g] {
            for rect in [g.compact, g.expanded] {
                assert!(rect.x >= 0.0 && rect.x + rect.w <= 1512.0);
            }
        }
    }

    #[test]
    fn hidden_when_off() {
        assert!(should_show(true, &some(), false, false));
        assert!(!should_show(false, &some(), false, false));
    }

    #[test]
    fn hidden_in_fullscreen() {
        assert!(!should_show(true, &some(), true, false));
    }

    #[test]
    fn hidden_while_presenting() {
        assert!(!should_show(true, &some(), false, true));
    }

    #[test]
    fn hidden_with_nothing_to_show() {
        assert!(!should_show(true, &GlanceCounts::default(), false, false));
        assert!(should_show(true, &GlanceCounts { requests: 1, urgent: 0, activities: 0 }, false, false));
    }
}
