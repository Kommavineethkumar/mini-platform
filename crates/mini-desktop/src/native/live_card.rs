//! The live card's own window (Labs: Live cards for websites, `labs.sitecards`; docs/design/live-cards.md): one part of a web page in a
//! window with no title bar, above other windows, on whichever screen the person puts it. The main window's shell says when it opens,
//! how large and what it shows (the two pages talk to each other); this file only owns the window and where it is.
use super::auxiliary::work_areas;
use super::*;
#[cfg(windows)]
use tao::dpi::PhysicalPosition;

/// The bounds a card is opened within, in points. The person may make it any size from there.
const MIN: (f64, f64) = (160.0, 64.0);
const MAX: (f64, f64) = (640.0, 720.0);
/// How far from the corner of the screen a card opens that was not dragged out.
const MARGIN: f64 = 24.0;
const CORNER: f64 = 12.0;

/// Where the card is between two events. It outlives the window, so a card that was only away comes back as it was.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub(super) struct Place {
    /// Its top left and its size when last seen.
    at: Option<(f64, f64)>,
    size: Option<(f64, f64)>,
    /// The person is dragging it out: how far the pointer is from its top left.
    held: Option<(f64, f64)>,
}

pub(super) fn card_size((w, h): (f64, f64)) -> (f64, f64) {
    (w.clamp(MIN.0, MAX.0).round(), h.clamp(MIN.1, MAX.1).round())
}

/// Where a card opens that nobody has put anywhere: the upper right corner of the screen, inside its work area.
pub(super) fn first_place((x, y, w, _): MonitorRect, (cw, _): (f64, f64)) -> (f64, f64) {
    ((x + w - cw - MARGIN).max(x).round(), (y + MARGIN).round())
}

/// The pointer stays on the card it holds, however small the card came out.
pub(super) fn grip((x, y): (f64, f64), (w, h): (f64, f64)) -> (f64, f64) {
    (x.clamp(0.0, (w - 8.0).max(0.0)), y.clamp(0.0, (h - 8.0).max(0.0)))
}

/// The work area of the screen the pointer is on.
fn pointer_area(target: &EventLoopWindowTarget<UserEvent>) -> MonitorRect {
    #[cfg(target_os = "macos")]
    let area = crate::macos::mouse_screen_work_area();
    #[cfg(target_os = "linux")]
    let area = crate::gtk_window::pointer_work_area();
    #[cfg(windows)]
    let area = target.cursor_position().ok().and_then(|p| crate::win::work_area_at(p.x, p.y)).map(|(x, y, w, h)| tray_logical_anchor(target, x, y, w, h));
    area.or_else(|| work_areas(target).into_iter().next()).unwrap_or((0.0, 0.0, 1440.0, 900.0))
}

/// Put the window's top left `held` away from the pointer. False when the system does not say where the pointer is.
fn put_under_pointer(target: &EventLoopWindowTarget<UserEvent>, window: &Window, (gx, gy): (f64, f64)) -> bool {
    #[cfg(target_os = "macos")]
    {
        let _ = target;
        let Some((x, y)) = crate::macos::mouse_point() else { return false };
        window.set_outer_position(LogicalPosition::new(x - gx, y - gy));
    }
    #[cfg(target_os = "linux")]
    {
        let _ = target;
        let Some((x, y)) = Current::places_windows().then(crate::gtk_window::pointer).flatten() else { return false };
        window.set_outer_position(LogicalPosition::new(x - gx, y - gy));
    }
    #[cfg(windows)]
    {
        // In physical pixels: the two screens it is dragged between may have different scales.
        let Ok(p) = target.cursor_position() else { return false };
        let scale = target.monitor_from_point(p.x, p.y).map_or_else(|| window.scale_factor(), |m| m.scale_factor());
        window.set_outer_position(PhysicalPosition::new(p.x - gx * scale, p.y - gy * scale));
    }
    true
}

impl Native {
    /// Open the card's window, or fit the one that is open to another card. It never takes the keyboard from the person's work.
    pub fn open_live_card(&mut self, target: &EventLoopWindowTarget<UserEvent>, size: (f64, f64), held: Option<(f64, f64)>, back: bool) {
        if self.locked {
            return;
        }
        let was = self.live_card_state;
        let (w, h) = was.size.filter(|_| back).unwrap_or_else(|| card_size(size));
        let fresh = self.live_card.is_none();
        if fresh {
            let url = crate::ipc::livecard_url(&self.environments.local.url);
            self.live_card = self.build_aux(target, LIVE_CARD_WINDOW, url, "Live card", (w, h), AuxStyle::LiveCard(CORNER));
        }
        let Some(c) = self.live_card.as_mut() else { return };
        c.window.set_inner_size(LogicalSize::new(w, h));
        #[cfg(any(target_os = "macos", windows))]
        let _ = c.view.set_bounds(Bounds { x: 0.0, y: 0.0, w, h }.to_rect());
        let held = held.map(|g| grip(g, (w, h))).filter(|g| put_under_pointer(target, &c.window, *g));
        if held.is_none() && (fresh || !back) {
            let (x, y) = was.at.and_then(|at| crate::window_state::kept_rect(at, (w, h), &work_areas(target))).map_or_else(|| first_place(pointer_area(target), (w, h)), |(x, y, ..)| (x, y));
            c.window.set_outer_position(LogicalPosition::new(x, y));
        }
        self.live_card_state = Place { held, size: Some((w, h)), ..was };
        if !c.shown {
            c.shown = true;
            #[cfg(target_os = "macos")]
            crate::macos::show_without_focus(&c.window);
            #[cfg(not(target_os = "macos"))]
            c.window.set_visible(true);
        }
        self.live_card_moved();
    }

    /// The person is still dragging the card out: it follows the pointer, onto any screen.
    pub fn carry_live_card(&mut self, target: &EventLoopWindowTarget<UserEvent>) {
        if let (Some(c), Some(g)) = (&self.live_card, self.live_card_state.held) {
            put_under_pointer(target, &c.window, g);
        }
    }

    /// They let go of it: it stays there.
    pub fn drop_live_card(&mut self, target: &EventLoopWindowTarget<UserEvent>) {
        self.carry_live_card(target);
        self.live_card_state.held = None;
        self.live_card_moved();
    }

    /// The window was moved or resized: that is where it comes back.
    pub fn live_card_moved(&mut self) {
        let Some(c) = self.live_card.as_ref().filter(|c| c.shown) else { return };
        let scale = c.window.scale_factor();
        let size = c.window.inner_size().to_logical::<f64>(scale);
        if size.width >= 1.0 && size.height >= 1.0 {
            self.live_card_state.size = Some((size.width, size.height));
        }
        if let Ok(at) = c.window.outer_position() {
            let at = at.to_logical::<f64>(scale);
            self.live_card_state.at = Some((at.x, at.y));
        }
    }

    /// Take the window away and let go of its page. Where it was is remembered.
    pub fn close_live_card(&mut self) {
        self.live_card_moved();
        self.live_card_state.held = None;
        if let Some(c) = self.live_card.take() {
            self.by_tao.remove(&c.window.id());
            self.bridges.forget(LIVE_CARD_WINDOW);
            c.window.set_visible(false);
        }
    }

    /// The person closed the window itself: the shell that shows a card in it is told.
    pub(super) fn live_card_closed(&mut self) {
        self.close_live_card();
        self.run_in_shell("window.__MINI_SHELL__ && window.__MINI_SHELL__.liveCardClosed && window.__MINI_SHELL__.liveCardClosed();");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_opens_in_the_upper_right_corner_within_its_bounds() {
        assert_eq!(card_size((320.4, 200.0)), (320.0, 200.0));
        assert_eq!(card_size((2000.0, 4.0)), (640.0, 64.0));
        assert_eq!(first_place((1440.0, 25.0, 1920.0, 1055.0), (320.0, 200.0)), (3016.0, 49.0));
        assert_eq!(first_place((0.0, 0.0, 200.0, 400.0), (320.0, 200.0)).0, 0.0, "never off the left edge");
    }

    #[test]
    fn the_pointer_stays_on_the_card_it_holds() {
        assert_eq!(grip((40.0, 20.0), (320.0, 200.0)), (40.0, 20.0));
        assert_eq!(grip((400.0, 300.0), (200.0, 80.0)), (192.0, 72.0));
    }
}
