//! Linux: small shell overlays over live pages without snapshots (CONTRACT § 5, "Pop-ups over native pages",
//! [`crate::occlusion::Mode::Lift`]). The macOS way is to raise the shell above the pages; GTK draws the pages above
//! the shell in a `GtkOverlay` instead, so here the pages make room: each live page's window is shaped with a hole
//! where each overlay box is (the window the overlay gives the page, made a native X11 child window so the hole is
//! really clipped; under Wayland the window keeps snapshots). The shell's toast or menu shows through the hole and a click there reaches the shell;
//! the rest of the page keeps painting, scrolling and taking input (so an agent driving it is not cut off by a toast).
//!
//! - A modal overlay (a backdrop that catches clicks) empties the pages' input shape: every click goes to the shell.
//! - An overlay that holds the keyboard gets the focus; the widget that had it gets it back on [`lower`].
//!
//! Geometry is in window logical pixels, the coordinates `place_gtk` puts pages at.

use crate::occlusion::{subtract, Rect};
use gtk::glib::translate::ToGlibPtr;
use crate::platform::{Backend, Current};
use gtk::prelude::*;
use std::cell::RefCell;

/// One page of the window: its widget, where it is, and whether it is on screen (only those get holes; the others are
/// made whole again, so a page shown later never keeps an old hole).
pub struct Page {
    pub widget: gtk::Widget,
    pub rect: Rect,
    pub shown: bool,
}

/// What the lifted shell reported, in window logical pixels.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Geometry {
    pub boxes: Vec<Rect>,
    pub modal: bool,
    pub keyboard: bool,
}

struct Focus {
    shell: gtk::glib::WeakRef<gtk::Widget>,
    restore: Option<gtk::glib::WeakRef<gtk::Widget>>,
}

thread_local! {
    /// Shells that took the keyboard for an overlay, with the widget to give it back to.
    static FOCUS: RefCell<Vec<Focus>> = const { RefCell::new(Vec::new()) };
    /// What each lifted shell's pages were last shaped for: the window code asks again on every pass, and an unchanged
    /// shape is not set twice.
    static LAST: RefCell<Vec<(gtk::glib::WeakRef<gtk::Widget>, String)>> = const { RefCell::new(Vec::new()) };
}

/// True when `key` differs from what `shell` was last shaped for (and remembers it); `None` forgets it.
fn changed(shell: &gtk::Widget, key: Option<String>) -> bool {
    LAST.with(|l| {
        let mut l = l.borrow_mut();
        l.retain(|(s, _)| s.upgrade().is_some());
        let at = l.iter().position(|(s, _)| s.upgrade().as_ref() == Some(shell));
        match (key, at) {
            (Some(k), Some(i)) if l[i].1 == k => false,
            (Some(k), Some(i)) => {
                l[i].1 = k;
                true
            }
            (Some(k), None) => {
                l.push((shell.downgrade(), k));
                true
            }
            (None, Some(i)) => {
                l.remove(i);
                true
            }
            (None, None) => true,
        }
    })
}

/// The parts of a page (`w` × `h`, its own coordinates) that stay page: everything but the boxes, which are moved into
/// the page's coordinates and widened to whole pixels (a sliver of page over an overlay's edge would hide it).
pub fn kept(page: Rect, boxes: &[Rect]) -> Vec<Rect> {
    let holes: Vec<Rect> = boxes
        .iter()
        .map(|b| {
            let (l, t) = ((b.x - page.x).floor(), (b.y - page.y).floor());
            let (r, bt) = ((b.x + b.w - page.x).ceil(), (b.y + b.h - page.y).ceil());
            Rect { x: l, y: t, w: (r - l).max(0.0), h: (bt - t).max(0.0) }
        })
        .filter(|h| h.w > 0.0 && h.h > 0.0)
        .collect();
    subtract(Rect { x: 0.0, y: 0.0, w: page.w.round(), h: page.h.round() }, &holes)
        .into_iter()
        .filter(|r| r.w >= 1.0 && r.h >= 1.0)
        .collect()
}

fn region(rects: &[Rect]) -> gtk::cairo::Region {
    let ints: Vec<gtk::cairo::RectangleInt> =
        rects.iter().map(|r| gtk::cairo::RectangleInt::new(r.x.round() as i32, r.y.round() as i32, r.w.round() as i32, r.h.round() as i32)).collect();
    gtk::cairo::Region::create_rectangles(&ints)
}

/// Where the engine draws through GDK, without accelerated compositing (see [`crate::gtk_compositing`]), a native child
/// window that is shown whole stops changing on screen: a closed menu left its picture behind and a page shown again after
/// a dialog stayed empty. With any part of it cut out it draws, so there the page goes without its first pixel.
fn without_a_pixel(keep: gtk::cairo::Region) -> gtk::cairo::Region {
    let _ = keep.subtract_rectangle(&gtk::cairo::RectangleInt::new(0, 0, 1, 1));
    keep
}

fn composited(page: &gtk::Widget) -> bool {
    page.downcast_ref::<webkit2gtk::WebView>().is_none_or(crate::gtk_compositing::composited)
}

/// No holes: the page fills its window, whatever size that gets.
fn whole(page: &gtk::Widget, win: &gtk::gdk::Window) {
    if composited(page) {
        win.shape_combine_region(None, 0, 0);
    } else {
        // As large as an X11 window can be.
        let all = region(&[Rect { x: 0.0, y: 0.0, w: 32767.0, h: 32767.0 }]);
        win.shape_combine_region(Some(&without_a_pixel(all)), 0, 0);
        page.queue_draw();
    }
    // gdk's binding takes no `None` for the input shape; NULL is what removes it.
    unsafe { gtk::gdk::ffi::gdk_window_input_shape_combine_region(win.to_glib_none().0, std::ptr::null_mut(), 0, 0) };
}

/// The window a page is drawn through: the child window its `GtkOverlay` gives it. It is made native (an X11 child
/// window) on first use, because GDK does not clip what is drawn in a client-side window to its shape. X11 only:
/// elsewhere `None`, and the window keeps snapshots.
fn window_of(page: &gtk::Widget) -> Option<gtk::gdk::Window> {
    if !page.parent().is_some_and(|p| p.is::<gtk::Overlay>()) || Current::display() != crate::capabilities::Display::X11 {
        return None;
    }
    let win = page.parent_window()?;
    let toplevel = page.toplevel().and_then(|t| t.window());
    if Some(&win) == toplevel.as_ref() || !win.ensure_native() {
        return None;
    }
    Some(win)
}

/// Shape every page for the overlays now open. `false` when a shown page has no window of its own to shape yet (not
/// realized): the caller falls back to snapshots.
pub fn shape(shell: &gtk::Widget, pages: &[Page], g: &Geometry) -> bool {
    let key = format!("{g:?}|{:?}", pages.iter().map(|p| (p.widget.as_ptr() as usize, p.rect, p.shown, p.widget.parent_window().is_some())).collect::<Vec<_>>());
    if !changed(shell, Some(key)) {
        return true;
    }
    let mut ok = true;
    for p in pages {
        let Some(win) = window_of(&p.widget) else {
            ok &= !p.shown;
            continue;
        };
        if !p.shown {
            whole(&p.widget, &win);
            continue;
        }
        let mut keep = region(&kept(p.rect, &g.boxes));
        if !composited(&p.widget) {
            keep = without_a_pixel(keep);
        }
        win.shape_combine_region(Some(&keep), 0, 0);
        let input = if g.modal { gtk::cairo::Region::create() } else { keep };
        win.input_shape_combine_region(&input, 0, 0);
    }
    focus(shell, g.keyboard);
    ok
}

/// Every page whole again, and the keyboard back where it was before an overlay took it.
pub fn lower(shell: &gtk::Widget, pages: &[gtk::Widget]) {
    changed(shell, None);
    for w in pages {
        if let Some(win) = w.parent().is_some_and(|p| p.is::<gtk::Overlay>()).then(|| w.parent_window()).flatten() {
            if win.has_native() {
                whole(w, &win);
            }
        }
    }
    focus(shell, false);
}

/// `page` is about to be hidden: a keyboard it holds goes to the shell under it. GTK would leave it with nobody, and what
/// the person types into the dialog the page was hidden for (a menu gives the page its keyboard back first) would be lost.
pub fn leave_keyboard(page: &gtk::Widget) {
    if !page.is_focus() {
        return;
    }
    if let Some(shell) = page.parent().and_then(|p| p.downcast::<gtk::Overlay>().ok()).and_then(|o| o.child()) {
        shell.grab_focus();
    }
}

fn focus(shell: &gtk::Widget, take: bool) {
    FOCUS.with(|f| {
        let mut f = f.borrow_mut();
        f.retain(|e| e.shell.upgrade().is_some());
        let at = f.iter().position(|e| e.shell.upgrade().as_ref() == Some(shell));
        match (take, at) {
            (true, None) => {
                let restore = shell.toplevel().and_then(|t| t.downcast::<gtk::Window>().ok()).and_then(|t| t.focused_widget());
                let restore = restore.filter(|w| w != shell).map(|w| w.downgrade());
                shell.grab_focus();
                f.push(Focus { shell: shell.downgrade(), restore });
            }
            (false, Some(i)) => {
                let e = f.remove(i);
                if let Some(w) = e.restore.and_then(|w| w.upgrade()) {
                    if w.is_visible() && w.is_mapped() {
                        w.grab_focus();
                    }
                }
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    fn area(rs: &[Rect]) -> f64 {
        rs.iter().map(|r| r.w * r.h).sum()
    }

    #[test]
    fn a_box_over_a_corner_of_the_page_is_cut_out_in_page_coordinates() {
        // Page at (100, 50), 400 × 300; a toast at the window's (420, 300), 120 × 80 covers the page's bottom right.
        let keep = kept(r(100.0, 50.0, 400.0, 300.0), &[r(420.0, 300.0, 120.0, 80.0)]);
        assert_eq!(area(&keep), 400.0 * 300.0 - 80.0 * 50.0);
        assert!(keep.iter().all(|k| !(k.x < 400.0 && k.x + k.w > 320.0 && k.y < 300.0 && k.y + k.h > 250.0)));
    }

    /// Run under Xvfb: `xvfb-run cargo test -p mini-desktop --lib a_hidden_page_leaves -- --ignored`.
    #[test]
    #[ignore = "requires a live display"]
    fn a_hidden_page_leaves_the_keyboard_to_the_shell() {
        gtk::init().expect("open GTK display");
        let (window, overlay) = (gtk::Window::new(gtk::WindowType::Toplevel), gtk::Overlay::new());
        let (shell, page, other) = (gtk::Entry::new(), gtk::Entry::new(), gtk::Entry::new());
        overlay.add(&shell);
        overlay.add_overlay(&page);
        overlay.add_overlay(&other);
        window.add(&overlay);
        window.show_all();
        page.grab_focus();
        // A page without the keyboard changes nothing.
        leave_keyboard(other.upcast_ref());
        assert!(page.is_focus());
        leave_keyboard(page.upcast_ref());
        page.hide();
        assert!(shell.is_focus());
        window.close();
    }

    #[test]
    fn a_page_drawn_without_compositing_is_never_quite_whole() {
        let keep = without_a_pixel(region(&kept(r(0.0, 0.0, 400.0, 300.0), &[])));
        assert!(!keep.contains_point(0, 0));
        assert!(keep.contains_point(1, 0) && keep.contains_point(0, 1) && keep.contains_point(399, 299));
        // An overlay over that corner cut it out already.
        let keep = without_a_pixel(region(&kept(r(0.0, 0.0, 400.0, 300.0), &[r(0.0, 0.0, 10.0, 10.0)])));
        assert!(!keep.contains_point(9, 9) && keep.contains_point(10, 0));
    }

    #[test]
    fn holes_widen_to_whole_pixels_and_boxes_off_the_page_change_nothing() {
        let keep = kept(r(0.0, 0.0, 100.0, 100.0), &[r(10.4, 10.6, 5.2, 5.2)]);
        assert_eq!(area(&keep), 100.0 * 100.0 - 6.0 * 6.0);
        assert_eq!(kept(r(0.0, 0.0, 100.0, 100.0), &[r(200.0, 0.0, 50.0, 50.0)]), vec![r(0.0, 0.0, 100.0, 100.0)]);
        assert!(kept(r(0.0, 0.0, 100.0, 100.0), &[r(-10.0, -10.0, 200.0, 200.0)]).is_empty());
    }
}
